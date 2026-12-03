/**
 * X Craft Launcher 卸载界面 · 主进程模块（方案二：复用主程序）
 *
 * 只在 `X Craft Launcher.exe --uninstall-ui` 时被 main.js 顶层 require，
 * 不依赖主程序的任何模块，也不碰 updater / 主窗口 / 单实例锁。
 *
 * 入口有两种：
 *   A. 带 /S ── 静默转发给原生卸载器，退出码原样返回。
 *      主路径其实是 NSIS stub，这里是二道防线（用户手动加 /S 时也不能弹窗）。
 *   B. 不带 /S ── 开卸载窗口。
 *
 * 文件删除策略（方案二的关键）：
 *   卸载界面就跑在 $INSTDIR 里，原生卸载器删到一半会把我们自己的 app.asar 拆掉，
 *   界面当场白屏。而且运行中的 exe 本来就删不掉。所以：
 *     - 这里绝不递归删 $INSTDIR，只在内存里记住它（注册表之后会被删掉，读不到了）
 *     - 用户点「关闭」→ 派发脱离式 cmd，等 Electron 那三个子进程散干净后
 *       连续两次 rd /s /q，把整个目录收尾
 */

'use strict';

const { execFileSync, spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');

// --------------------------------------------------------------------------
// 常量
// --------------------------------------------------------------------------
const PRODUCT = 'X Craft Launcher';
const APP_EXE = 'X Craft Launcher.exe';
const NATIVE_NAME = 'Uninstall X Craft Launcher.exe';
const SELF_NAME = 'XCL-Uninstall.exe';

/** 「自己」不写死文件名：本模块跑在主程序里，自身就是主程序 exe。
 *  写反了会出现「把原生卸载器当自己跳过 → 点了卸载什么都不发生」。 */
const SELF_NAMES = new Set([
  path.basename(process.execPath).toLowerCase(),
  SELF_NAME.toLowerCase(),
]);

const GUID = 'f659e31a-2963-523b-9ca4-ed0b25be458e';
const INSTALL_KEY = 'Software\\' + GUID;
const UNINSTALL_ROOT = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall';

const TIMEOUT_MS = 300000;   // 原生卸载器总超时
const SHOW_GATE_MS = 4000;   // ready-to-show 兜底，避免不可见窗口

const UI_DIR = path.join(__dirname, 'ui-uninstall');

// --------------------------------------------------------------------------
// 注册表（只调系统 reg.exe，不引第三方库）
// --------------------------------------------------------------------------
/** reg.exe 按控制台代码页输出字节，中文系统是 936(GBK)；
 *  纯 ASCII 时 utf8 与 GBK 结果一致，所以先试 utf8，出现替换字符再退 GBK。 */
function decodeBuf(buf) {
  const utf8 = buf.toString('utf8');
  if (!utf8.includes('\uFFFD')) return utf8;
  try {
    return new TextDecoder('gbk').decode(buf);
  } catch (e) {
    return utf8;
  }
}

function regExec(args) {
  try {
    const buf = execFileSync('reg', args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 8 * 1024 * 1024,
    });
    return decodeBuf(buf);
  } catch (e) {
    return null; // 键/值不存在时 reg 返回非 0，按没有处理
  }
}

/** 解析 `reg query` 的值行：`    Name    REG_SZ    data`（分隔是 4 个空格）。 */
function parseRegValues(text) {
  const values = {};
  if (!text) return values;
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s+(\S.*?)\s{4}(REG_[A-Z_]+)\s{0,4}([\s\S]*)$/.exec(line);
    if (!m) continue;
    const name = m[1].trim();
    const data = m[3].trim();
    if (m[2] === 'REG_DWORD') {
      const n = parseInt(data.replace(/^0x/i, ''), 16);
      values[name] = Number.isNaN(n) ? data : n;
    } else {
      values[name] = data;
    }
  }
  return values;
}

function regGet(hive, subkey, name) {
  const v = parseRegValues(regExec(['query', hive + '\\' + subkey, '/v', name]))[name];
  return v === undefined ? null : v;
}

function regGetBoth(subkey, name) {
  const a = regGet('HKCU', subkey, name);
  if (a !== null && a !== '') return a;
  const b = regGet('HKLM', subkey, name);
  return b === null || b === '' ? null : b;
}

/** 枚举一棵卸载树的所有子键，解析成 [{key, hive, values}]。 */
function regTree(hive, subkey) {
  const text = regExec(['query', hive + '\\' + subkey, '/s']);
  if (!text) return [];
  const out = [];
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^HKEY_/i.test(line.trim())) {
      const full = line.trim();
      cur = { key: full.split('\\').pop(), hive, full, values: {} };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    const m = /^\s+(\S.*?)\s{4}(REG_[A-Z_]+)\s{0,4}([\s\S]*)$/.exec(line);
    if (!m) continue;
    const n = m[1].trim();
    cur.values[n] = m[2] === 'REG_DWORD'
      ? (parseInt(String(m[3]).trim().replace(/^0x/i, ''), 16) || 0)
      : m[3].trim();
  }
  return out;
}

/** 找 DisplayName == PRODUCT 的卸载项。 */
function findUninstallEntry() {
  const roots = [
    ['HKCU', UNINSTALL_ROOT],
    ['HKLM', UNINSTALL_ROOT],
    ['HKLM', 'Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'],
  ];
  for (const [hive, root] of roots) {
    for (const item of regTree(hive, root)) {
      if (String(item.values.DisplayName || '').trim() !== PRODUCT) continue;
      return {
        key: item.key,
        hive,
        version: String(item.values.DisplayVersion || '').trim(),
        estKb: Number(item.values.EstimatedSize) || 0,
        installLocation: String(item.values.InstallLocation || '').trim(),
        uninstallString: String(item.values.UninstallString || ''),
      };
    }
  }
  return null;
}

/**
 * 判断「算不算装过」并汇总界面要用的信息；没装返回 null。
 *
 * 判据只看两处 InstallLocation（先 Software\<guid>，再 Uninstall\<guid>）：
 * 两处都空就是没装。不用 UninstallString 反推目录 —— 它指向的是卸载入口，不是安装目录。
 */
function readInstallInfo() {
  const entry = findUninstallEntry();
  const loc = regGetBoth(INSTALL_KEY, 'InstallLocation') ||
    (entry && entry.installLocation) || '';
  if (!loc) return null;
  const dir = path.normalize(loc);

  let native = regGetBoth(INSTALL_KEY, 'NativeUninstaller');
  if (!(native && fs.existsSync(native) && !isSelf(native))) {
    const cand = path.join(dir, NATIVE_NAME);
    native = fs.existsSync(cand) && !isSelf(cand) ? cand : null;
  }

  // customInstall 写的是 "/currentuser" / "/allusers"，早先版本写的是
  // "currentuser" / "all"，两种都认，免得装完的对不上。
  const rawMode = String(regGetBoth(INSTALL_KEY, 'InstallMode') || '').toLowerCase();
  const isAll = rawMode === 'all' || rawMode.indexOf('allusers') >= 0;
  const estKb = (entry && entry.estKb) || 0;
  const size = estKb ? estKb * 1024 : 0;

  return {
    version: (entry && entry.version) || '',
    dir,
    size,
    native: native ? path.normalize(native) : null,
    mode: isAll ? 'all' : 'currentuser',
  };
}

// --------------------------------------------------------------------------
// 路径 / 自调自
// --------------------------------------------------------------------------
function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch (e) {
    return false;
  }
}

function strip(s) {
  return String(s == null ? '' : s).trim().replace(/^"+|"+$/g, '').trim();
}

/** 这个 exe 是不是本程序自己（三道判法：同名 / 路径相同 / 同一文件）。 */
function isSelf(p) {
  if (!p) return false;
  const s = strip(p);
  if (!s) return false;
  if (SELF_NAMES.has(path.basename(s).toLowerCase())) return true;
  try {
    if (path.resolve(s).toLowerCase() === path.resolve(process.execPath).toLowerCase()) return true;
  } catch (e) {
    /* ignore */
  }
  try {
    const a = fs.statSync(s);
    const b = fs.statSync(process.execPath);
    if (a.dev === b.dev && a.ino === b.ino) return true;
  } catch (e) {
    /* 文件不存在/没权限，当 False */
  }
  return false;
}

function humanSize(n) {
  const v = Number(n) || 0;
  if (v <= 0) return '';
  if (v < 1024) return v.toFixed(0) + ' B';
  const units = ['KB', 'MB', 'GB'];
  let x = v / 1024;
  let i = 0;
  while (x >= 1024 && i < units.length - 1) {
    x /= 1024;
    i++;
  }
  return x.toFixed(1) + ' ' + units[i];
}

/** `"C:\a b\x.exe" /arg` → ['C:\a b\x.exe', '/arg'] */
function splitCmd(raw) {
  const s = strip(raw);
  if (!s) return ['', ''];
  if (s.startsWith('"')) {
    const end = s.indexOf('"', 1);
    return end < 0 ? [s.slice(1), ''] : [s.slice(1, end), s.slice(end + 1).trim()];
  }
  const i = s.toLowerCase().indexOf('.exe');
  if (i >= 0) return [s.slice(0, i + 4), s.slice(i + 4).trim()];
  const sp = s.indexOf(' ');
  return sp < 0 ? [s, ''] : [s.slice(0, sp), s.slice(sp + 1).trim()];
}

/** 定位原生卸载器：标准名优先，再扫目录（只认名字带 uninstall 的，排除自身与主程序）。 */
function findNativeUninstaller(folder, rawString) {
  const dir = strip(folder);
  if (dir && isDir(dir)) {
    const want = path.join(dir, NATIVE_NAME);
    if (fs.existsSync(want) && !isSelf(want)) return want;
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch (e) {
      names = [];
    }
    for (const name of names) {
      const low = name.toLowerCase();
      if (!low.endsWith('.exe') || low === APP_EXE.toLowerCase()) continue;
      if (!low.includes('uninstall')) continue;
      const p = path.join(dir, name);
      if (fs.existsSync(p) && !isSelf(p)) return p;
    }
  }
  // 最后一路：只从 UninstallString 取目录，再拼标准名（它本身可能指向自己）
  const exe = splitCmd(rawString)[0];
  if (exe) {
    const cand = path.join(path.dirname(path.normalize(exe)), NATIVE_NAME);
    if (fs.existsSync(cand) && !isSelf(cand)) return cand;
  }
  return null;
}

/**
 * 回退顺序（_?= 在升级路径里最可信，排 NativeUninstaller 之前）：
 *   --uninstall-app → _?= + 标准名 → NativeUninstaller → InstallLocation + 标准名 → 目录扫描
 */
function resolveNative(opts, info) {
  const i = info || readInstallInfo() || {};
  if (opts.app) {
    const p = strip(opts.app);
    if (fs.existsSync(p) && !isSelf(p)) return path.normalize(p);
  }
  if (opts.dir) {
    const cand = path.join(strip(opts.dir), NATIVE_NAME);
    if (fs.existsSync(cand) && !isSelf(cand)) return cand;
  }
  if (i.native && fs.existsSync(i.native) && !isSelf(i.native)) return i.native;
  if (i.dir) {
    const cand = path.join(i.dir, NATIVE_NAME);
    if (fs.existsSync(cand) && !isSelf(cand)) return cand;
  }
  const entry = findUninstallEntry();
  return findNativeUninstaller(i.dir || opts.dir || '', entry ? entry.uninstallString : '');
}

function resolveMode(opts, info) {
  if (opts.mode) return opts.mode;
  const i = info || readInstallInfo() || {};
  return i.mode === 'all' ? 'all' : 'currentuser';
}

// --------------------------------------------------------------------------
// 命令行
// --------------------------------------------------------------------------
/** 拆参数。--uninstall-app / --uninstall-mode 吃掉不转发；
 *  _?= 记下目录但留在 passthrough 里（必须原样转发，且必须还在最后）。 */
function parseArgs(argv) {
  const out = { app: null, mode: null, dir: null, passthrough: [] };
  for (const tok of argv) {
    const low = String(tok).toLowerCase();
    if (low.startsWith('--uninstall-app=')) {
      out.app = strip(tok.split('=').slice(1).join('='));
    } else if (low.startsWith('--uninstall-mode=')) {
      out.mode = tok.split('=').slice(1).join('=').trim().toLowerCase() === 'all' ? 'all' : 'currentuser';
    } else if (low.startsWith('_?=')) {
      out.dir = strip(tok.slice(3));
      out.passthrough.push(tok);
    } else if (low === '--uninstall-ui') {
      /* 本模块的入口标志，不往下传 */
    } else {
      out.passthrough.push(tok);
    }
  }
  out.silent = argv.some((t) => String(t).toUpperCase() === '/S');
  return out;
}

// --------------------------------------------------------------------------
// 跑原生卸载器
// --------------------------------------------------------------------------
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** 同步跑（静默路径用），退出码原样返回，不归一化。 */
function runNativeSync(native, args) {
  const res = spawnSync(native, args, { windowsHide: true, stdio: 'ignore', timeout: TIMEOUT_MS });
  if (res.error) return 1;
  return typeof res.status === 'number' ? res.status : 1;
}

/** 异步跑（界面路径用），返回 {code} / {code:-1, error}。
 *  不做「等目录变空」的 drain：C 形态下 NSIS 被 customRemoveFiles 接管、根本不删文件，
 *  等下去只会让界面在 removing 态白卡两分钟。退出码就是唯一判据。 */
function runNative(native, args) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(native, args, { windowsHide: true, stdio: 'ignore' });
    } catch (e) {
      resolve({ code: -1, error: e.message });
      return;
    }
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        spawnSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { windowsHide: true });
      } catch (e) {
        /* ignore */
      }
      resolve({ code: -1, error: '卸载超时（超过 ' + TIMEOUT_MS / 1000 + ' 秒未结束）' });
    }, TIMEOUT_MS);

    child.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: -1, error: '无法启动原生卸载器：' + e.message });
    });

    child.on('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: typeof code === 'number' ? code : 1 });
    });
  });
}

/** 退出码 → 文案。message 里不放数字，数字走 code 字段由界面拼「（退出码 5）」。 */
function explain(code, extra) {
  if (extra) return { message: extra };
  if (code === -1) return { message: '卸载程序没有正常结束' };
  if (code === 1223) return { message: '卸载被取消，用户拒绝了管理员权限' };
  if (code === null || code === undefined) return { message: '卸载程序没有返回退出码' };
  return { message: '原生卸载器返回错误码', code };
}

// --------------------------------------------------------------------------
// 静默路径（二道防线：主路径是 NSIS stub）
// --------------------------------------------------------------------------
function runSilent(argv) {
  const opts = parseArgs(argv);
  const info = readInstallInfo() || {};
  const native = resolveNative(opts, info);

  // 解析不出原生卸载器 = 真没得卸，报 1 让调用方知道失败；
  // 解析出来的是自己 = 残装/自调自，必须放行升级，返回 0。
  if (!native || !fs.existsSync(native)) return 1;
  if (isSelf(native)) return 0;

  const args = opts.passthrough.slice();
  const low = args.map((t) => String(t).toLowerCase());
  // QuietUninstallString 没带模式参数时按 InstallMode 补一条：
  // 目的不是省 UAC，是让 un.onInit → SHELL_CONTEXT → DeleteRegKey 打到正确的注册表根。
  if (!low.includes('/currentuser') && !low.includes('/allusers')) {
    const flag = resolveMode(opts, info) === 'all' ? '/allusers' : '/currentuser';
    let pos = args.length;
    for (let i = 0; i < args.length; i++) {
      if (String(args[i]).toLowerCase().startsWith('_?=')) {
        pos = i; // _?= 必须最后，插在它前面
        break;
      }
    }
    args.splice(pos, 0, flag);
  }

  try {
    return runNativeSync(native, args);
  } catch (e) {
    return 1;
  }
}

// --------------------------------------------------------------------------
// 窗口 / 事件
// --------------------------------------------------------------------------
let win = null;
let busy = false;
let doneOk = false;
let closing = false;
let infoCache = null;
let optsCache = {};
let installDir = '';   // boot 时记下：原生卸载器会把注册表 InstallLocation 删掉

function send(event, data) {
  if (!win || win.isDestroyed()) return;
  try {
    win.webContents.send('xcl-uninstall:event', { event, data: data || {} });
  } catch (e) {
    /* 窗口没了就算了 */
  }
}

function systemIsDark() {
  const v = regGet('HKCU', 'Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize',
    'AppsUseLightTheme');
  return Number(v) === 0;
}

function resolveBoot() {
  send('checking', { text: '正在读取注册表。' });
  // 先定主题再渲染内容，深色系统下不会先画浅色再翻
  send('theme', { dark: systemIsDark() });

  let info;
  try {
    info = readInstallInfo();
  } catch (e) {
    send('error', { message: '读取注册表失败：' + e.message });
    return;
  }
  if (!info) {
    send('notinstalled', {});
    return;
  }

  const native = resolveNative(optsCache, info);
  if (!native || !fs.existsSync(native) || isSelf(native)) {
    // 注册表在、卸载器不在 → 残装：既不能显示「卸载」，也不能说「没装」
    send('error', { message: '安装信息不完整，请重新安装后再卸载' });
    return;
  }

  info.native = native;
  infoCache = info;
  installDir = info.dir || '';

  const data = { version: info.version || '', dir: info.dir || '' };
  const text = humanSize(info.size);
  if (text) data.size_text = text; // 取不到就整条不传，界面会自动少显示一行
  send('confirm', data);
}

async function doUninstall() {
  if (busy) return { ok: false, error: '正在处理中' };
  if (!infoCache || !infoCache.native) {
    send('error', { message: '没有找到可用的原生卸载器，请重新安装后再卸载' });
    return { ok: false, error: 'no native uninstaller' };
  }
  busy = true;
  try {
    const info = infoCache;
    const native = resolveNative(optsCache, info);
    if (!native || !fs.existsSync(native) || isSelf(native)) {
      throw new Error('没有找到可用的原生卸载器，请重新安装后再卸载');
    }
    const mode = resolveMode(optsCache, info);

    // 自己就是 X Craft Launcher.exe，绝不能无差别 taskkill（会把自己杀掉），
    // 只清掉别的实例，否则它们会占着文件让收尾的 rd 失败
    if (otherInstancesRunning()) {
      send('removing', { text: '正在关闭其他正在运行的 ' + PRODUCT + ' 窗口…' });
      killOtherInstances();
      await sleep(800);
    }

    send('removing', { text: '正在清理程序文件' });
    // 真卸载：不带 --updated（升级语义），不带 --delete-app-data（要保留存档）
    const res = await runNative(native, ['/S', mode === 'all' ? '/allusers' : '/currentuser']);

    if (res.code !== 0) {
      const e = explain(res.code, res.error);
      if (e.code !== undefined) send('error', { message: e.message, code: e.code });
      else send('error', { message: e.message });
      return { ok: false };
    }

    // 这里绝不去删 $INSTDIR：界面正跑在里面，删到 app.asar 就白屏。
    // 目录清理全部交给关窗后那条脱离式 rd（见 doClose）。
    doneOk = true;
    send('done', {});
    return { ok: true };
  } catch (e) {
    send('error', { message: e.message || String(e) });
    return { ok: false };
  } finally {
    busy = false;
  }
}

/** 安装目录合法性：必须是绝对路径、不是盘根、不是系统目录。
 *  卸载请求本身就来自注册表，这里只防「注册表被改成 C:\」这类离谱值。 */
function isSafeDir(dir) {
  if (!dir) return false;
  try {
    const p = path.resolve(dir);
    if (p === path.parse(p).root) return false;
    if (p.toLowerCase() === path.resolve(os.homedir()).toLowerCase()) return false;
    const win = path.resolve(process.env.SystemRoot || 'C:\\Windows');
    if (p.toLowerCase().startsWith(win.toLowerCase())) return false;
    return true;
  } catch (e) {
    return false;
  }
}

/** 脱离式收尾：Electron 退出后 renderer/GPU/utility 还会残留几百毫秒，
 *  所以连做两次「等 3 秒 → rd」，第一次删不掉第二次补。 */
function scheduleDirRemoval(dir) {
  if (!isSafeDir(dir)) return;
  const line = [
    'ping -n 4 127.0.0.1 >nul',
    'rd /s /q "' + dir + '"',
    'ping -n 4 127.0.0.1 >nul',
    'rd /s /q "' + dir + '"',
  ].join(' & ');
  try {
    const child = spawn('cmd', ['/c', line], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
  } catch (e) {
    /* ignore */
  }
}

function doClose() {
  if (closing) return { ok: true };
  closing = true;

  // 只有卸载成功才删目录；失败态一行都不能删，那可能就是用户还在用的程序。
  // 目录来源是 boot 时从注册表 InstallLocation 读到的值，这里再比对一次：
  // 键还在但值变了说明这中间被人改过，就不敢删了（键已被原生卸载器删掉时按记录值走）。
  if (doneOk && installDir) {
    const live = regGetBoth(INSTALL_KEY, 'InstallLocation');
    const same = !live ||
      path.resolve(live).toLowerCase() === path.resolve(installDir).toLowerCase();
    if (same) scheduleDirRemoval(installDir);
  }

  setTimeout(() => {
    try {
      if (win && !win.isDestroyed()) win.destroy();
    } catch (e) {
      /* ignore */
    }
    // 删除命令已经派发到脱离式子进程，进程立刻退，退出码用 app.exit 定死
    app.exit(0);
  }, 100);
  return { ok: true };
}

function createWindow() {
  win = new BrowserWindow({
    width: 620,
    height: 480,
    frame: false,
    transparent: true,
    resizable: false,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(UI_DIR, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  // 闸门：ready-to-show 没等到也放出来，绝不出现「点了没反应」的不可见窗口
  const gate = setTimeout(() => {
    if (win && !win.isDestroyed() && !win.isVisible()) win.show();
  }, SHOW_GATE_MS);
  win.once('ready-to-show', () => {
    clearTimeout(gate);
    if (win && !win.isDestroyed()) win.show();
  });

  win.loadFile(path.join(UI_DIR, 'index.html'), { query: { host: '1' } });
  win.on('closed', () => {
    win = null;
  });
}

/** 真正的主进程实例的 pid 列表。
 *
 *  坑：Electron 的 GPU / renderer / utility 子进程**也叫** X Craft Launcher.exe，
 *  各有独立 PID，命令行带 --type=gpu-process / --type=renderer / --type=utility。
 *  所以既不能用 tasklist 数行数（会数到 4 行，永远判成"还有别的实例"），
 *  也不能 taskkill /IM（会把 renderer 一起杀了 → 窗口白屏）。
 *  唯一可靠的区分办法是看命令行有没有 --type=。
 *
 *  用 PowerShell 的 Get-CimInstance 而不是 wmic：Win11 已经弃用 wmic。 */
function launcherMainPids() {
  const ps = "Get-CimInstance Win32_Process | " +
    "Where-Object { $_.Name -eq '" + APP_EXE + "' -and $_.CommandLine -notmatch '--type=' } | " +
    'ForEach-Object { $_.ProcessId }';
  try {
    const out = decodeBuf(execFileSync('powershell',
      ['-NoProfile', '-NonInteractive', '-Command', ps], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 15000,
    }));
    return String(out).split(/\r?\n/)
      .map((s) => Number(String(s).trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
  } catch (e) {
    // PowerShell 起不来 / 超时：当作"没有别的实例"，别因为探测失败把卸载挡住
    return [];
  }
}

/** 除自己之外还有没有主进程实例在跑 */
function otherInstancesRunning() {
  return launcherMainPids().some((pid) => pid !== process.pid);
}

/** 只杀主进程实例，按 PID 逐个杀；自己的 pid 跳过。
 *  不用 /IM，也不用 /FI "PID ne"：前者会连 renderer 一起杀，
 *  后者只排除了主进程 pid，GPU/renderer 仍然会被 /F 干掉。 */
function killOtherInstances() {
  for (const pid of launcherMainPids()) {
    if (pid === process.pid) continue;
    try {
      spawnSync('taskkill', ['/F', '/PID', String(pid)],
        { windowsHide: true, stdio: 'ignore' });
    } catch (e) {
      /* ignore */
    }
  }
}

function registerIpc() {
  ipcMain.handle('xcl-uninstall:boot', () => {
    resolveBoot(); // 异步推事件，立刻返回，别在调用栈里等
    return { ok: true };
  });
  ipcMain.handle('xcl-uninstall:uninstall', () => doUninstall());
  ipcMain.handle('xcl-uninstall:close', () => doClose());
  ipcMain.handle('xcl-uninstall:minimize', () => {
    try {
      if (win && !win.isDestroyed()) win.minimize();
    } catch (e) {
      /* ignore */
    }
    return { ok: true };
  });
}

// --------------------------------------------------------------------------
// 入口（由 main.js 顶层 require 后立即调用）
// --------------------------------------------------------------------------
function run(argv) {
  optsCache = parseArgs(argv);

  // 静默：原样转发，原样返回退出码，不建窗、不 await whenReady
  if (optsCache.silent) {
    const code = runSilent(argv);
    // app.exit 同步终止且退出码就是参数；quit() 异步、退出码恒 0，会让升级误判成功
    app.exit(code);
    return;
  }

  // 不要在用户的 %APPDATA% 里留 Electron 缓存（这里跑的是主程序产物）
  try {
    app.setPath('userData', path.join(os.tmpdir(), 'XCL-Uninstall-data'));
  } catch (e) {
    /* ignore */
  }

  app.whenReady().then(() => {
    registerIpc();
    createWindow();
  });
}

module.exports = { run };
