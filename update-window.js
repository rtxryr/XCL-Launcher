'use strict';
/**
 * 更新器窗口进程（--xcl-updater，1.2.8 起）。
 *
 * 为什么不用 PowerShell + WinForms 了：
 *   2026-12-13 实测这台机器上 Node/Electron 直接 spawn 出来的 powershell.exe 会被拦掉，
 *   脚本连第一行都不执行 —— 表现就是「点了更新，窗口一个字都不出现」。
 *   现在改用启动器自己再拉起一个「更新器模式」的进程：Electron 自己的 BrowserWindow
 *   画进度、直接 spawn 安装包 /S，不经过 PowerShell，也就不会被那条策略拦住。
 *
 * 流程：
 *   等旧主进程退出（宽限 20s，超时强杀）→ 运行 Setup /S --updated
 *   → 退出码 0/3010 视为成功 → 拉起新版本 → 自己退出
 *   失败 → 窗口显示「更新没有完成」→ 拉起旧版本 → 自己退出
 *
 * 参数（都由 update-installer.js 的 launchUpdater 传入）：
 *   --upd-setup=<安装包绝对路径> --upd-dest=<安装目录> --upd-exe=<主程序名>
 *   --upd-pid=<旧主进程 PID>     --upd-ver=<目标版本>
 *
 * 日志：%TEMP%\xcl-installer-update.log（沿用原来的日志文件，便于排查）
 */

const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

const WAIT_APP_SEC = 20;
const SETUP_TIMEOUT_SEC = 300;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function arg(argv, key) {
  const p = '--' + key + '=';
  const hit = (argv || []).find((a) => typeof a === 'string' && a.indexOf(p) === 0);
  return hit ? hit.slice(p.length) : '';
}

function log(m) {
  try {
    fs.appendFileSync(path.join(os.tmpdir(), 'xcl-installer-update.log'),
      '[' + new Date().toISOString() + '] ' + m + '\n');
  } catch (e) { /* 忽略 */ }
}

function pidAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return !!(e && e.code === 'EPERM'); }
}

/**
 * @param {string[]} argv  process.argv.slice(1)
 */
function run(argv) {
  const setup = arg(argv, 'upd-setup');
  const dest = arg(argv, 'upd-dest');
  const exeName = arg(argv, 'upd-exe') || 'X Craft Launcher.exe';
  const waitPid = Number(arg(argv, 'upd-pid')) || 0;
  const version = arg(argv, 'upd-ver');

  // 更新器用独立的 userData：不和正在退出的主进程抢同一份缓存与锁
  try { app.setPath('userData', path.join(os.tmpdir(), 'xcl-updater-profile')); } catch (e) { /* 忽略 */ }

  let win = null;

  function ui(pct, msg, state) {
    if (!win || win.isDestroyed()) return;
    const js = 'window.__upd&&window.__upd(' + JSON.stringify(pct) + ',' +
      JSON.stringify(msg || '') + ',' + JSON.stringify(state || '') + ')';
    win.webContents.executeJavaScript(js, true).catch(function () { /* 页面还没就绪 */ });
  }

  function findExe() {
    const cands = [];
    if (dest) cands.push(path.join(dest, exeName));
    const lad = process.env.LOCALAPPDATA;
    if (lad) cands.push(path.join(lad, 'Programs', 'X Craft Launcher', exeName));
    for (const c of cands) {
      try { if (fs.existsSync(c)) return c; } catch (e) { /* 忽略 */ }
    }
    return '';
  }

  function relaunch() {
    const exe = findExe();
    if (!exe) { log('relaunch skipped: exe not found'); return ''; }
    try {
      const c = spawn(exe, [], { detached: true, stdio: 'ignore', cwd: path.dirname(exe) });
      c.unref();
      log('relaunch ' + exe);
      return exe;
    } catch (e) {
      log('relaunch failed: ' + ((e && e.message) || e));
      return '';
    }
  }

  async function waitOldExit() {
    if (!waitPid) return;
    const t0 = Date.now();
    let shown = 1;
    while (pidAlive(waitPid)) {
      const el = (Date.now() - t0) / 1000;
      const p = Math.min(7, 1 + el * 0.5);
      if (Math.floor(p) !== Math.floor(shown)) { shown = p; ui(p, '正在关闭启动器…', 'work'); }
      if (el > WAIT_APP_SEC) {
        log('app still alive after ' + WAIT_APP_SEC + 's, force kill pid=' + waitPid);
        try { process.kill(waitPid); } catch (e) { /* 忽略 */ }
        await sleep(600);
        break;
      }
      await sleep(150);
    }
  }

  function runSetup() {
    return new Promise(function (resolve) {
      let child;
      try {
        child = spawn(setup, ['/S', '--updated'], {
          cwd: path.dirname(setup),
          stdio: 'ignore',
          windowsHide: true,
        });
      } catch (e) {
        resolve({ ok: false, code: -1, error: String((e && e.message) || e) });
        return;
      }
      let done = false;
      const t0 = Date.now();
      const finish = function (r) { if (done) return; done = true; resolve(r); };

      const timer = setInterval(function () {
        if (done) return;
        const el = (Date.now() - t0) / 1000;
        if (el > SETUP_TIMEOUT_SEC) {
          log('setup timeout after ' + SETUP_TIMEOUT_SEC + 's');
          try { child.kill(); } catch (e) { /* 忽略 */ }
          finish({ ok: false, code: -2, error: 'timeout' });
          return;
        }
        ui(8 + Math.min(82, el * 1.8), '正在安装新版本…', 'work');
      }, 250);

      child.on('error', function (e) {
        clearInterval(timer);
        finish({ ok: false, code: -1, error: String((e && e.message) || e) });
      });
      child.on('exit', function (code, signal) {
        clearInterval(timer);
        log('setup exit code=' + code + ' signal=' + signal);
        finish({ ok: code === 0 || code === 3010, code: code });
      });
    });
  }

  async function fail(reason) {
    log('update failed: ' + reason);
    ui(100, '更新没有完成，正在打开启动器…', 'fail');
    relaunch();
    await sleep(2600);
    app.quit();
  }

  async function flow() {
    log('updater start; setup=' + setup + ' dest=' + dest + ' pid=' + waitPid + ' ver=' + version);
    if (!setup || !fs.existsSync(setup)) { await fail('setup missing'); return; }

    await waitOldExit();
    ui(8, '正在准备安装…', 'work');

    const r = await runSetup();
    if (r.ok) {
      ui(93, '正在启动新版本…', 'work');
      await sleep(500);
      ui(100, '更新完成', 'done');
      relaunch();
      await sleep(900);
      app.quit();
    } else {
      await fail('setup exit=' + r.code + (r.error ? ' ' + r.error : ''));
    }
  }

  app.whenReady().then(async function () {
    win = new BrowserWindow({
      width: 420,
      height: 300,
      frame: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      show: false,
      backgroundColor: '#0c1116',
      title: '正在更新',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        devTools: false,
      },
    });
    win.on('closed', function () { win = null; });
    win.once('ready-to-show', function () { try { win.show(); } catch (e) { /* 忽略 */ } });

    await win.loadFile(path.join(__dirname, 'ui', 'updater.html'));
    if (version) {
      try {
        await win.webContents.executeJavaScript('window.__ver&&window.__ver(' + JSON.stringify(version) + ')', true);
      } catch (e) { /* 忽略 */ }
    }
    await sleep(120);
    await flow();
  });
}

module.exports = { run };
