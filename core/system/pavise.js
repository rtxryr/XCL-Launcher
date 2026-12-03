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
//   - 应用启动时不预热；只有用户切到「性能」面板并点启动才拉起进程
//   - 内置引擎以后台进程运行、不显示它自己的原生窗口；用户看到的操作界面只有
//     XCL「性能」页这一套自绘面板，不会弹出 PAVIS 原版（或独立版）面板
//   - 默认以当前用户权限启动，不主动弹 UAC；仅当系统强制要求提权时才回退到 RunAs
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
const { spawn, execFile } = require('child_process');

const EXE_NAME = 'XCL-GameBoost.exe';
const MIN_BYTES = 100 * 1024; // 小于 100KB 视为文件损坏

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
  const pids = await listPidsByName();
  if (!pids.length) return [];
  const dirLower = boostDir().toLowerCase();
  const owned = [];
  for (const pid of pids) {
    const p = await pidImagePath(pid);
    if (p && p.toLowerCase().startsWith(dirLower)) owned.push(pid);
  }
  return owned;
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

/** 用 PowerShell 以管理员身份启动（仅在系统强制提权时兜底） */
function launchElevated(exe, dir) {
  const esc = (s) => String(s).replace(/"/g, '`"');
  const ps = 'Start-Process -FilePath "' + esc(exe) + '" -WorkingDirectory "' + esc(dir) + '" -Verb RunAs';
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

async function launch() {
  const exe = boostExePath();
  if (!fs.existsSync(exe)) fail('not-bundled', '安装包里没找到内置加速组件，请重新安装');

  // 已经在跑就不再重复拉起，直接返回现有进程
  const already = await ownedPids();
  if (already.length) return { running: true, pids: already, reused: true };

  const dir = boostDir();
  let spawned = false;
  try {
    const child = spawn(exe, [], {
      cwd: dir,
      detached: true,
      stdio: 'ignore',
      /* 只保留后台调度，不弹出改造版 PAVIS 自己的窗口；界面统一走 XCL 性能页 */
      windowsHide: true,
    });
    child.on('error', () => { /* 交由下面的等待逻辑判断 */ });
    child.unref();
    spawned = true;
  } catch (e) {
    spawned = false;
  }

  // 等进程出现；普通权限起不来说明清单强制提权，再走一次 RunAs
  let pids = [];
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 600));
    pids = await ownedPids();
    if (pids.length) return { running: true, pids };
  }

  if (spawned) {
    // 启动后被系统拒绝（ERROR_ELEVATION_REQUIRED = 740）时兜底提权
    await launchElevated(exe, dir);
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 700));
      pids = await ownedPids();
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
  return { running: false, pids: [] };
}

module.exports = { status, install, launch, stop };
