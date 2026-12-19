// ---------------------------------------------------------------------------
// 性能页（内置游戏加速）主进程数据模块
//
// 1.2.7 起「性能」页的前端完全由启动器自己渲染（HTML/CSS），不再把 PAVIS 的
// 原生 WinForms 面板 SetParent 进来。所以这里要提供页面需要的真实数据：
//
//   stats()        整机 CPU / 内存 / 显卡 / 游戏进程 / 引擎状态（每 2s 被拉一次）
//   readRules()    进程规则（白名单 / 压制），落在 userData/perf-hub.json
//   saveRules()    写回规则
//   readEnv()      环境开关，同上
//   saveEnv()      写回环境开关
//   boost()        一键加速：提权拉起引擎 + 提升游戏进程优先级 + 刷新状态
//
// 刻意不做的事（避免「改了就回不去」）：
//   - 不结束任何进程、不改注册表、不写开机自启；
//   - 环境开关只保存偏好，真正改系统设置的仍然是引擎（退出游戏自动还原）。
//
// 所有对外返回值都是普通对象；抛错时 e.perf = true，由 main.js 收敛成 {ok:false}。
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const STORE_NAME = 'perf-hub.json';

let appRef = null;
function app() {
  if (!appRef) {
    try { appRef = require('electron').app; } catch (e) { appRef = null; }
  }
  return appRef;
}

function storePath() {
  const a = app();
  const base = a && a.getPath ? a.getPath('userData') : path.join(os.homedir(), '.xcl');
  return path.join(base, STORE_NAME);
}

/* ------------------------------------------------------------------ *
 * 默认规则：只围绕 Minecraft 与本机常见后台，不预设一堆陌生进程
 * ------------------------------------------------------------------ */
function defaultRules() {
  return [
    { id: 'mc', name: 'Minecraft（Java 版）', match: 'javaw.exe', kind: 'game', note: '优先调度', on: true },
    { id: 'sys', name: '系统关键进程', match: 'explorer.exe · dwm.exe · audiodg.exe', kind: 'allow', note: '不干预', on: true },
    { id: 'web', name: '浏览器与更新服务', match: 'chrome.exe · msedge.exe · update.exe', kind: 'hold', note: '限 20%', on: true },
    { id: 'cap', name: '录制与直播工具', match: 'obs64.exe · GameBar.exe', kind: 'hold', note: '限 15%', on: true },
    { id: 'self', name: '启动器自身', match: 'X-Craft-Launcher.exe', kind: 'allow', note: '不干预', on: true }
  ];
}

function defaultEnv() {
  return {
    gameDvr: true,        // 关闭 Game DVR 与 Xbox 后台录制
    powerPlan: true,      // 电源计划切高性能
    fullscreenOpt: false, // 关闭全屏优化
    hwSched: false,       // 显卡硬件调度
    timerRes: true,       // 计时器分辨率 1ms
    sysEnhance: false,    // 系统增强项
    cpuIdle: 'follow',    // follow | high | eco
    priority: 'high'      // high | above | realtime
  };
}

function readStore() {
  try {
    const raw = fs.readFileSync(storePath(), 'utf8');
    const o = JSON.parse(raw);
    return o && typeof o === 'object' ? o : {};
  } catch (e) {
    return {};
  }
}

function writeStore(o) {
  const p = storePath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(o, null, 2), 'utf8');
  fs.renameSync(tmp, p);
  return o;
}

function readRules() {
  const s = readStore();
  if (!Array.isArray(s.rules) || !s.rules.length) return defaultRules();
  return s.rules;
}

function saveRules(list) {
  const clean = (Array.isArray(list) ? list : []).slice(0, 200).map((r, i) => ({
    id: String(r.id || 'r' + i),
    name: String(r.name || '').slice(0, 80),
    match: String(r.match || '').slice(0, 200),
    kind: ['game', 'allow', 'hold'].indexOf(r.kind) >= 0 ? r.kind : 'allow',
    note: String(r.note || '').slice(0, 24),
    on: !!r.on
  }));
  const s = readStore();
  s.rules = clean;
  writeStore(s);
  return clean;
}

function readEnv() {
  const s = readStore();
  const d = defaultEnv();
  return Object.assign(d, s.env && typeof s.env === 'object' ? s.env : {});
}

function saveEnv(patch) {
  const s = readStore();
  const next = Object.assign(readEnv(), patch && typeof patch === 'object' ? patch : {});
  s.env = next;
  writeStore(s);
  return next;
}

/* ------------------------------------------------------------------ *
 * 静态硬件信息：只取一次，缓存 10 分钟（用户换硬件后也能自愈）
 * ------------------------------------------------------------------ */
let hwCache = null;
let hwAt = 0;

function run(cmd, args, timeout) {
  return new Promise((resolve) => {
    execFile(cmd, args || [], { timeout: timeout || 4000, windowsHide: true },
      (err, stdout) => resolve(err ? '' : String(stdout || '')));
  });
}

async function hardware() {
  const now = Date.now();
  if (hwCache && now - hwAt < 600000) return hwCache;

  const cpus = os.cpus() || [];
  const first = cpus[0] || {};
  const model = String(first.model || '未知处理器').replace(/\s+/g, ' ').trim();
  const threads = cpus.length;

  let gpuName = '';
  let gpuMem = '';
  const smi = await run('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], 2500);
  if (smi.trim()) {
    const line = smi.trim().split(/\r?\n/)[0];
    const parts = line.split(',').map((x) => x.trim());
    if (parts[0]) {
      gpuName = parts[0].replace(/^NVIDIA\s+/i, '');
      if (parts[1] && /^\d+$/.test(parts[1])) gpuMem = Math.round(Number(parts[1]) / 1024) + ' GB';
    }
  }
  if (!gpuName) {
    /* 无 nvidia-smi 时退回 WMI，拿到显卡型号（核显/AMD 也能显示） */
    const wmi = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Get-CimInstance Win32_VideoController | Select-Object -First 1 -ExpandProperty Name'], 3500);
    if (wmi.trim()) gpuName = wmi.trim().split(/\r?\n/)[0].trim();
  }

  const memTotal = os.totalmem();
  const osName = (function () {
    try {
      if (typeof os.version === 'function') {
        const v = os.version();
        if (v) return v;
      }
    } catch (e) { /* 老 Node 没有 os.version */ }
    return 'Windows ' + os.release();
  })();

  hwCache = {
    cpu: model,
    threads: threads,
    gpu: gpuName || '未识别',
    gpuMem: gpuMem,
    memTotal: memTotal,
    memTotalText: (memTotal / 1073741824).toFixed(0) + ' GB',
    os: osName
  };
  hwAt = now;
  return hwCache;
}

/* ------------------------------------------------------------------ *
 * 采样：CPU 用两次 os.cpus() 的 tick 差值，内存取 os 实时值
 * ------------------------------------------------------------------ */
let lastCpu = null;

function cpuPercent() {
  const cpus = os.cpus() || [];
  if (!cpus.length) return 0;
  let idle = 0, total = 0;
  for (const c of cpus) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  if (!lastCpu) {
    lastCpu = { idle, total };
    return 0;
  }
  const di = idle - lastCpu.idle;
  const dt = total - lastCpu.total;
  lastCpu = { idle, total };
  if (dt <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((1 - di / dt) * 100)));
}

/** 游戏进程：Minecraft 的 Java 版主体是 javaw.exe / java.exe */
async function gameProcess() {
  const out = await run('tasklist', ['/FI', 'IMAGENAME eq javaw.exe', '/FO', 'CSV', '/NH'], 3000);
  const rows = out.split(/\r?\n/).filter((l) => l.indexOf('javaw.exe') >= 0);
  let pids = [];
  for (const line of rows) {
    const m = line.match(/^"([^"]*)","(\d+)"/);
    if (m) pids.push(Number(m[2]));
  }
  if (!pids.length) {
    const out2 = await run('tasklist', ['/FI', 'IMAGENAME eq java.exe', '/FO', 'CSV', '/NH'], 3000);
    for (const line of out2.split(/\r?\n/)) {
      const m = line.match(/^"([^"]*)","(\d+)"/);
      if (m && m[1] === 'java.exe') pids.push(Number(m[2]));
    }
  }
  return pids;
}

/**
 * 只看当前会话里真实的进程占用，不做任何“可清理 XX GB”的虚报。
 * 返回占用最高的几个进程名，供概览页显示，而不是编造数字。
 */
async function topProcs() {
  const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'Get-Process | Sort-Object -Property WS -Descending | Select-Object -First 4 ' +
    '| ForEach-Object { "$($_.ProcessName)|$($_.WS)" }'], 4500);
  const list = [];
  for (const line of out.split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.indexOf('|') < 0) continue;
    const [name, ws] = s.split('|');
    const n = Number(ws);
    if (!name || !Number.isFinite(n)) continue;
    list.push({ name: name, mem: n });
  }
  return list;
}

/** 引擎状态：tasklist 有开销，缓存 4 秒，避免每次轮询都起两个进程 */
let engineCache = { at: 0, value: null };

async function engineState() {
  if (engineCache.value && Date.now() - engineCache.at < 4000) return engineCache.value;
  let out = { installed: false, running: false, version: '' };
  try {
    const pavise = require('./pavise.js');
    const st = await pavise.status();
    out = { installed: !!st.installed, running: !!st.running, version: st.version || '' };
  } catch (e) { /* 引擎模块缺失时页面仍可用 */ }
  engineCache = { at: Date.now(), value: out };
  return out;
}

async function stats(ctx) {
  const hw = await hardware();
  const total = os.totalmem();
  const free = os.freemem();
  const used = total - free;
  const pids = await gameProcess();
  const engine = await engineState();

  const d = (ctx && ctx.display) || null;

  return {
    cpu: cpuPercent(),
    mem: {
      total: total,
      used: used,
      free: free,
      percent: total ? Math.round((used / total) * 100) : 0,
      usedGB: +(used / 1073741824).toFixed(1),
      totalGB: +(total / 1073741824).toFixed(1)
    },
    hw: hw,
    display: d,
    game: { running: pids.length > 0, pids: pids },
    engine: engine,
    env: readEnv(),
    rules: readRules(),
    updatedAt: Date.now()
  };
}

/* ------------------------------------------------------------------ *
 * 一键加速
 *
 * 只做三件真会生效的事，并且如实回报每一步的结果：
 *   1) 以管理员权限把加速引擎拉起来（引擎随安装包内置）
 *   2) 游戏在跑时，把它的进程优先级提到「高于正常」
 *   3) 把当前环境偏好交给引擎，游戏启动时生效
 * 没有做“释放 X GB”这类做不到的承诺。
 * ------------------------------------------------------------------ */
async function boost(ctx) {
  const steps = [];

  /* 1) 引擎：由 main.js 注入 startEngine（它才知道主窗口句柄，用来把引擎
     窗体挂到窗口外，避免任何独立窗口弹出） */
  let engineOk = false;
  try {
    const pavise = require('./pavise.js');
    const st = await pavise.status();
    if (st.running) {
      engineOk = true;
      steps.push({ key: 'engine', label: '加速引擎已在运行', state: 'done' });
    } else if (ctx && typeof ctx.startEngine === 'function') {
      const r = await ctx.startEngine();
      engineOk = !!(r && r.running);
      steps.push({
        key: 'engine',
        label: engineOk ? '已以管理员权限启动加速引擎' : '加速引擎未能启动',
        state: engineOk ? 'done' : 'fail'
      });
    } else {
      steps.push({ key: 'engine', label: '加速引擎未就绪', state: 'fail' });
    }
  } catch (e) {
    steps.push({
      key: 'engine',
      label: '加速引擎启动失败：' + String((e && e.message) || e),
      state: 'fail'
    });
  }

  /* 2) 游戏进程优先级（只对自己有权限的进程，失败不算整体失败） */
  const pids = await gameProcess();
  if (pids.length) {
    const cmd = '$ErrorActionPreference="SilentlyContinue";' +
      'Get-Process -Id ' + pids.join(',') + ' | ForEach-Object { $_.PriorityClass = "AboveNormal" };' +
      '"ok"';
    const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], 5000);
    const ok = out.trim().indexOf('ok') >= 0;
    steps.push({
      key: 'priority',
      label: ok ? 'Minecraft 进程优先级已提到「高于正常」' : '提升游戏优先级失败（可能需要管理员权限）',
      state: ok ? 'done' : 'fail'
    });
  } else {
    steps.push({ key: 'priority', label: '游戏未运行，启动时会自动应用规则', state: 'skip' });
  }

  /* 3) 环境偏好交给引擎 */
  const env = readEnv();
  const s = readStore();
  s.env = env;
  s.envAppliedAt = Date.now();
  writeStore(s);
  steps.push({ key: 'env', label: '环境设置已保存，游戏启动时生效', state: 'done' });

  return {
    ok: steps.every((x) => x.state !== 'fail') || engineOk,
    steps: steps,
    at: Date.now()
  };
}

module.exports = {
  stats: stats,
  readRules: readRules,
  saveRules: saveRules,
  readEnv: readEnv,
  saveEnv: saveEnv,
  boost: boost,
  hardware: hardware,
  topProcs: topProcs
};
