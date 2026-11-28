// ---------------------------------------------------------------------------
// 游戏加速（Pavise）主进程模块
//
// Pavise 是 GitHub 上的开源 Windows 游戏调度器（GPL-3.0-only）：
//   https://github.com/dulaiduwang003/Pavise-Game
// 出于许可证与体积考虑，不把 Pavise.exe 打进安装包，而是在用户首次使用时
// 从官方 GitHub Release 下载到 userData/pavise/，独立进程运行。
//
// 对 main.js 暴露四个方法，返回值统一为普通对象，错误用 e.pavise = true
// 的 Error 抛出（main.js 会收敛成 { ok:false, error, code } 给渲染层）：
//   status()                -> { installed, running, version, path, pids }
//   install(onProgress)     -> { installed:true, version, path }
//   launch()                -> { running:true, pids:[...] }
//   stop({ elevated })      -> { running:false, pids:[] }
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');

const REPO = 'dulaiduwang003/Pavise-Game';
const UA = 'XCL-Launcher';
const REQ_TIMEOUT = 20000;
const MIN_BYTES = 100 * 1024; // 小于 100KB 视为下载不完整
const EXE_NAME = 'Pavise.exe';

let appRef = null;
function app() {
  if (!appRef) {
    try { appRef = require('electron').app; } catch (e) { appRef = null; }
  }
  return appRef;
}

function userDataDir() {
  const a = app();
  return a && a.getPath ? a.getPath('userData') : path.join(process.env.APPDATA || '.', 'xcraft-launcher');
}

function paviseDir() {
  return path.join(userDataDir(), 'pavise');
}

function paviseExePath() {
  return path.join(paviseDir(), EXE_NAME);
}

function fail(code, message) {
  const e = new Error(message);
  e.pavise = true;
  e.code = code;
  throw e;
}

function fetchJson(url) {
  return fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(REQ_TIMEOUT),
  }).then(async (r) => {
    if (!r.ok) fail('network', 'GitHub 接口返回 ' + r.status);
    return r.json();
  });
}

function listPavisePids() {
  return new Promise((resolve) => {
    // tasklist 精确匹配完整路径做不到，退而求其次：映像名 + 之后按路径校验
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

// 用 wmic 校验某 PID 的可执行文件路径是否属于本应用的 pavise 目录
function pidImagePath(pid) {
  return new Promise((resolve) => {
    execFile('wmic', ['process', 'where', 'ProcessId=' + pid, 'get', 'ExecutablePath', '/FORMAT:LIST'],
      { timeout: 8000, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) return resolve(null);
        const m = stdout.match(/ExecutablePath=(.+)/i);
        resolve(m ? m[1].trim() : null);
      });
  });
}

async function ownedPids() {
  const pids = await listPavisePids();
  if (!pids.length) return [];
  const dirLower = paviseDir().toLowerCase();
  const owned = [];
  for (const pid of pids) {
    const p = await pidImagePath(pid);
    if (p && p.toLowerCase().startsWith(dirLower)) owned.push(pid);
  }
  return owned;
}

function readLocalVersion() {
  // Pavise 没有稳定的版本查询方式，用下载时记录的 release tag（存 sidecar 文件）
  try {
    const j = JSON.parse(fs.readFileSync(path.join(paviseDir(), 'version.json'), 'utf8'));
    return j.version || null;
  } catch { return null; }
}

async function status() {
  const exe = paviseExePath();
  const installed = fs.existsSync(exe);
  const pids = installed ? await ownedPids() : [];
  return {
    installed,
    running: pids.length > 0,
    version: readLocalVersion() || '未知',
    path: installed ? exe : null,
    pids,
  };
}

async function install(onProgress) {
  const notify = (info) => { try { onProgress && onProgress(info); } catch {} };

  notify({ stage: 'query', percent: 2 });
  let rel;
  try { rel = await fetchJson('https://api.github.com/repos/' + REPO + '/releases/latest'); }
  catch (e) { if (e.pavise) fail('network', '无法获取 Pavise 发布信息：' + e.message); throw e; }

  const assets = (rel.assets || []).filter(a => /\.exe$/i.test(a.name || ''));
  if (!assets.length) fail('network', '发布页里没有可用的 exe 资产');
  const asset = assets.find(a => /pavise/i.test(a.name)) || assets[0];

  notify({ stage: 'download', percent: 5, version: rel.tag_name });
  const dir = paviseDir();
  fs.mkdirSync(dir, { recursive: true });
  const exe = paviseExePath();
  const tmp = exe + '.part';
  if (fs.existsSync(tmp)) { try { fs.unlinkSync(tmp); } catch {} }

  let buf = null;
  // 最多重试 1 次
  for (let attempt = 0; attempt < 2 && buf === null; attempt++) {
    try {
      const r = await fetch(asset.browser_download_url, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(10 * 60 * 1000),
      });
      if (!r.ok) fail('network', '下载失败：HTTP ' + r.status);
      buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < MIN_BYTES) fail('network', '下载内容不完整（' + buf.length + ' 字节）');
    } catch (e) {
      buf = null;
      if (attempt === 1) {
        try { fs.unlinkSync(tmp); } catch {}
        if (e && e.pavise) throw e;
        fail('network', '下载失败：' + ((e && e.message) || e));
      }
    }
  }

  fs.writeFileSync(tmp, buf);
  notify({ stage: 'download', percent: 92, version: rel.tag_name });
  fs.renameSync(tmp, exe);
  fs.writeFileSync(path.join(dir, 'version.json'),
    JSON.stringify({ version: rel.tag_name || '未知', updatedAt: Date.now() }, null, 1));
  notify({ stage: 'done', percent: 100, version: rel.tag_name });
  return { installed: true, version: rel.tag_name || '未知', path: exe };
}

async function launch() {
  const exe = paviseExePath();
  if (!fs.existsSync(exe)) fail('not-installed', 'Pavise 尚未下载，请先安装');
  const dir = paviseDir();
  // 通过 PowerShell Start-Process -Verb RunAs 提权启动；用户取消 UAC 会触发 reject
  const ps = 'Start-Process -FilePath "' + exe.replace(/"/g, '`"') + '" -WorkingDirectory "' + dir.replace(/"/g, '`"') + '" -Verb RunAs';
  await new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps],
      { timeout: 60000, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          const text = ((err.message || '') + ' ' + (stderr || '')).toLowerCase();
          if (text.includes('canceled') || text.includes('denied') || text.includes('拒绝')) {
            fail('uac-denied', '你没有允许管理员权限，加速未启动');
          }
          fail('launch', '启动失败：' + (err.message || err));
        }
        resolve();
      });
  });
  // 等进程起来（UAC 确认后 1-3 秒内出现）
  let pids = [];
  for (let i = 0; i < 8; i++) {
    await new Promise(r => setTimeout(r, 700));
    pids = await ownedPids();
    if (pids.length) break;
  }
  if (!pids.length) fail('launch', '启动后未检测到 Pavise 进程，请检查是否被安全软件拦截');
  return { running: true, pids };
}

async function stop() {
  const pids = await ownedPids();
  for (const pid of pids) {
    try { process.kill(pid); } catch { /* 已退出则忽略 */ }
  }
  await new Promise(r => setTimeout(r, 500));
  const left = await ownedPids();
  if (left.length) {
    const args = ['/F'];
    for (const p of left) args.push('/PID', String(p));
    execFile('taskkill', args, { timeout: 8000, windowsHide: true }, () => {});
  }
  return { running: false, pids: [] };
}

module.exports = { status, install, launch, stop };
