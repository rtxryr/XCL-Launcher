// ---------------------------------------------------------------------------
// 游戏加速（内置 PAVIS 引擎）主进程模块
//
// 上游是 GitHub 上的开源 Windows 游戏调度器 Pavise（GPL-3.0-only）：
//   https://github.com/dulaiduwang003/Pavise-Game
// XCL 1.2.3 起改为**随安装包内置**：二进制放在 resources/pavis/XCL-GameBoost.exe，
// 只改了配色主题、窗口标题、设置存储位置（注册表 → 本地 JSON）并关闭自更新，
// 调度逻辑未改动。完整源码与修改说明见同目录 SOURCE.txt。
//
// 行为约束（对应产品需求）：
//   - 不联网下载、不检查上游更新（避免把改过界面的内置版覆盖回官方原版）
//   - 不写注册表、不注册开机自启、不调用卸载器
//   - 性能页：原生窗体通过 SetParent 真正嵌进 XCL 窗口的占位区，不是独立窗口
//   - 设置页：每次切进设置页都会以管理员权限重新拉起引擎（会弹一次 UAC）
//   - 内嵌坐标写在 %TEMP%\xcl-pavis-embed.txt，引擎每 300ms 轮询并跟随父窗口
//   - 只有内嵌失败时才退回普通独立进程，保证调度功能不受影响
//
// 对 main.js 暴露四个方法，返回值统一为普通对象，错误用 e.pavise = true
// 的 Error 抛出（main.js 会收敛成 { ok:false, error, code } 给渲染层）：
//   status()                -> { installed, running, version, path, pids, bundled }
//   install(onProgress)     -> { installed:true, version, path, bundled:true }
//   launch()                -> { running:true, pids:[...] }
//   stop({ elevated })      -> { running:false, pids:[] }
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFile } = require('child_process');

const EXE_NAME = 'XCL-GameBoost.exe';
const MIN_BYTES = 100 * 1024; // 小于 100KB 视为文件损坏
/** 内嵌协议：引擎启动时读这个文件，拿到父窗口 HWND 和相对位置（物理像素）。 */
const EMBED_FILE = path.join(os.tmpdir(), 'xcl-pavis-embed.txt');
/** 记住最近一次是否以管理员权限启动，供界面显示「以管理员停止」。 */
let launchedElevated = false;
/** 记住最近一次内嵌位置：从设置页提权重启时沿用，避免弹出独立窗口。 */
let lastEmbed = null;

let appRef = null;
function app() {
  if (!appRef) {
    try { appRef = require('electron').app; } catch (e) { appRef = null; }
  }
  return appRef;
}

/**
 * 内置资源根目录：
 *   打包后  -> <安装目录>/resources
 *   开发时  -> <项目根>/resources
 */
function resourceRoot() {
  const a = app();
  if (a && a.isPackaged) return process.resourcesPath;
  return path.join(__dirname, '..', '..', 'resources');
}

function boostDir() {
  return path.join(resourceRoot(), 'pavis');
}

function boostExePath() {
  return path.join(boostDir(), EXE_NAME);
}

function fail(code, message) {
  const e = new Error(message);
  e.pavise = true;
  e.code = code;
  throw e;
}

/* ---------------------------------------------------------------------------
 * 内嵌协议：渲染层给出 CSS 像素矩形，主进程换算成物理像素后写进临时文件；
 * 引擎侧每 300ms 读一次，用 SetParent 把原生窗体挂到 XCL 主窗口上。
 * ------------------------------------------------------------------------ */
function normalizeEmbed(p) {
  if (!p || p.hwnd == null) return null;
  const nums = ['left', 'top', 'width', 'height'].map((k) => Math.round(Number(p[k]) || 0));
  /* left/top 允许为负（页面滚动后占位区可能部分移出视口），宽高必须有效 */
  if (!Number.isFinite(Number(p.hwnd)) || nums.some((n) => !Number.isFinite(n))) return null;
  if (nums[2] < 80 || nums[3] < 80) return null;
  return {
    hwnd: String(p.hwnd),
    left: nums[0], top: nums[1], width: nums[2], height: nums[3],
  };
}

function writeEmbed(spec) {
  if (!spec) return;
  fs.mkdirSync(path.dirname(EMBED_FILE), { recursive: true });
  fs.writeFileSync(EMBED_FILE,
    [spec.hwnd, spec.left, spec.top, spec.width, spec.height].join(','), 'utf8');
}

function clearEmbed() {
  try { fs.unlinkSync(EMBED_FILE); } catch (e) { /* 已删或不存在 */ }
}

/** 只更新内嵌位置，不重启进程；窗口缩放/滚动时由渲染层调用。 */
async function embed(p) {
  const spec = normalizeEmbed((p && p.embed) || p);
  if (!spec) fail('bad-embed', '内嵌位置参数不完整');
  lastEmbed = spec;
  writeEmbed(spec);
  return { embedded: true, spec };
}

/** 内置版本号：随包分发的 VERSION.txt，缺失时回落到 package.json 的 version */
function bundledVersion() {
  try {
    const v = fs.readFileSync(path.join(boostDir(), 'VERSION.txt'), 'utf8').trim();
    if (v) return v;
  } catch { /* 回落到 package.json */ }
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8'));
    return pkg.version || '未知';
  } catch { return '未知'; }
}

function listPidsByName() {
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', 'IMAGENAME eq ' + EXE_NAME, '/FO', 'CSV', '/NH'],
      { timeout: 8000, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) return resolve([]);
        const pids = [];
        for (const line of stdout.split(/\r?\n/)) {
          const m = line.match(/^"([^"]*)","(\d+)"/);
          if (m && m[1] === EXE_NAME) pids.push(Number(m[2]));
        }
        resolve(pids);
      });
  });
}

/**
 * 校验某 PID 的可执行文件路径是否属于本应用的内置目录。
 * 优先 wmic（老系统快），Win11 24H2 起 wmic 已移除，回退 PowerShell。
 */
function pidImagePath(pid) {
  return new Promise((resolve) => {
    execFile('wmic', ['process', 'where', 'ProcessId=' + pid, 'get', 'ExecutablePath', '/FORMAT:LIST'],
      { timeout: 8000, windowsHide: true },
      (err, stdout) => {
        if (!err && stdout) {
          const m = stdout.match(/ExecutablePath=(.+)/i);
          if (m) return resolve(m[1].trim());
        }
        const ps = 'Get-Process -Id ' + pid + ' -ErrorAction SilentlyContinue | ' +
          'Select-Object -ExpandProperty Path';
        execFile('powershell.exe',
          ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps],
          { timeout: 10000, windowsHide: true },
          (e2, out2) => {
            if (e2 || !out2) return resolve(null);
            resolve(String(out2).trim() || null);
          });
      });
  });
}

async function ownedPids() {
  /* XCL-GameBoost.exe 是随包内置的专有文件名；Win11 24H2 已移除 wmic，
     PowerShell 回退在部分环境里取不到路径，导致明明起来却判成没起来。
     这里按进程名认定，避免「启动后检测不到 → 误报失败 → 又弹一次提权」。 */
  return listPidsByName();
}

async function status() {
  const exe = boostExePath();
  let installed = false;
  try {
    installed = fs.existsSync(exe) && fs.statSync(exe).size >= MIN_BYTES;
  } catch { installed = false; }
  const pids = installed ? await ownedPids() : [];
  return {
    installed,
    running: pids.length > 0,
    version: installed ? bundledVersion() : '未知',
    path: installed ? exe : null,
    pids,
    bundled: true,
    elevated: launchedElevated && pids.length > 0,
  };
}

/**
 * 内置版没有「下载安装」这一步，保留该方法只为兼容界面与旧版调用。
 * 文件缺失说明安装包损坏，直接报错让用户重装。
 */
async function install(onProgress) {
  const notify = (info) => { try { onProgress && onProgress(info); } catch { /* 界面已关 */ } };
  notify({ stage: 'check', percent: 40 });
  const exe = boostExePath();
  let ok = false;
  try { ok = fs.existsSync(exe) && fs.statSync(exe).size >= MIN_BYTES; } catch { ok = false; }
  if (!ok) fail('not-bundled', '安装包里没找到内置加速组件，请重新运行安装程序修复');
  notify({ stage: 'done', percent: 100, version: bundledVersion() });
  return { installed: true, version: bundledVersion(), path: exe, bundled: true };
}

/** 用 PowerShell 以管理员身份启动（设置页每次进入都走这条） */
function launchElevated(exe, dir, args) {
  const esc = (s) => String(s).replace(/"/g, '`"');
  const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
  const list = args && args.length
    ? ' -ArgumentList ' + args.map(q).join(',')
    : '';
  const ps = 'Start-Process -FilePath "' + esc(exe) + '" -WorkingDirectory "' + esc(dir) + '"' +
    list + ' -Verb RunAs';
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps],
      { timeout: 60000, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          const text = ((err.message || '') + ' ' + (stderr || '')).toLowerCase();
          if (text.includes('canceled') || text.includes('cancelled') || text.includes('拒绝')) {
            fail('elevation-denied', '系统要求管理员权限，但你取消了授权，加速没有启动');
          }
          fail('launch', '启动失败：' + (err.message || err));
        }
        resolve();
      });
  });
}

async function launch(o) {
  const opts = o || {};
  const exe = boostExePath();
  if (!fs.existsSync(exe)) fail('not-bundled', '安装包里没找到内置加速组件，请重新安装');

  let spec = null;
  if (opts.embed) {
    spec = normalizeEmbed(opts.embed);
    if (!spec) fail('bad-embed', '内嵌位置参数不完整');
  } else if (lastEmbed) {
    spec = lastEmbed;
  }
  if (spec) {
    lastEmbed = spec;
    writeEmbed(spec);
  }
  const args = spec ? ['--xcl-embedded'] : [];
  const dir = boostDir();

  // 已经在跑：只有「设置页要求管理员、但当前不是管理员」时才重启一次
  const already = await ownedPids();
  if (already.length) {
    if (!opts.elevated || launchedElevated) {
      return { running: true, pids: already, reused: true, elevated: launchedElevated };
    }
    await stop();
    // stop() 会删掉内嵌坐标文件，提权重启前要重新写回
    if (spec) writeEmbed(spec);
  }

  if (opts.elevated) {
    await launchElevated(exe, dir, args);
    launchedElevated = true;
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 700));
      const pids = await ownedPids();
      if (pids.length) return { running: true, pids, elevated: true };
    }
    launchedElevated = false;
    fail('elevation-denied', '已取消管理员授权，加速没有启动');
  }

  let spawned = false;
  try {
    const child = spawn(exe, args, {
      cwd: dir,
      detached: true,
      stdio: 'ignore',
      /* 内嵌模式不能用 CREATE_NO_WINDOW，否则引擎自己的窗体也永远创建不出来；
         由引擎在 OnHandleCreated 里立刻 SetParent，不会闪出独立窗口。 */
      windowsHide: !spec,
    });
    child.on('error', () => { /* 交由下面的等待逻辑判断 */ });
    child.unref();
    spawned = true;
  } catch (e) {
    spawned = false;
  }
  launchedElevated = false;

  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 600));
    const pids = await ownedPids();
    if (pids.length) return { running: true, pids, elevated: false };
  }

  if (spawned) {
    // 启动后被系统拒绝（ERROR_ELEVATION_REQUIRED = 740）时兜底提权
    await launchElevated(exe, dir, args);
    launchedElevated = true;
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 700));
      const pids = await ownedPids();
      if (pids.length) return { running: true, pids, elevated: true };
    }
  }

  fail('launch', '启动后没检测到加速进程，可能被安全软件拦截了');
}

async function stop() {
  const pids = await ownedPids();
  for (const pid of pids) {
    try { process.kill(pid); } catch { /* 已退出则忽略 */ }
  }
  await new Promise((r) => setTimeout(r, 500));
  const left = await ownedPids();
  if (left.length) {
    const args = ['/F'];
    for (const p of left) args.push('/PID', String(p));
    execFile('taskkill', args, { timeout: 8000, windowsHide: true }, () => {});
  }
  launchedElevated = false;
  clearEmbed();
  return { running: false, pids: [] };
}

module.exports = { status, install, launch, stop, embed };
