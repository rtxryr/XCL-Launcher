/* ------------------------------------------------------------------
 * patch/275-perf-hub.js — 左侧「性能」页（1.2.7 全新前端）
 *
 * 与 1.2.4~1.2.6 的区别：
 *   旧版把 PAVIS 的原生 WinForms 面板 SetParent 进页面，观感和启动器对不上；
 *   这里改成启动器自己渲染的 HTML 页面，PAVIS 只当后台引擎，界面不出它一个字。
 *
 * 页面内容按需求收敛为三块：概览 / 进程规则 / 环境。
 *   - 去掉了游戏库、设置、访问官网、捐赠、深浅色切换（颜色跟随系统/启动器主题）；
 *   - 只保留 Minecraft 一个游戏入口；
 *   - 概览中央是一键加速；
 *   - 进本页时以管理员权限静默拉起引擎（窗口挂在屏幕外，不弹独立窗口）。
 *
 * 数据一律来自主进程 phub:* 通道，页面不编造数字：
 *   phub:stats       整机 CPU / 内存 / 显卡 / 游戏进程 / 引擎状态
 *   phub:boost       一键加速（提权拉引擎 + 提优先级 + 保存环境）
 *   phub:env:save    环境开关
 *   phub:rules:save  进程规则
 *   phub:engine:start / stop
 * ------------------------------------------------------------------ */
(function () {
  'use strict';

  if (window.__xclPerfHubV2) return;
  window.__xclPerfHubV2 = true;

  var doc = document;
  var ROOT_ID = 'phubRoot';
  var CSS_ID = 'patch-275-style';
  var PAGE_ID = 'page-perf';
  var WRAP_ID = 'perfBoostWrap';
  var POLL_MS = 3000;

  var state = {
    stats: null,
    busy: false,
    started: false,
    visible: null,
    timer: 0
  };

  function $(s, r) { return (r || doc).querySelector(s); }
  function byId(id) { return doc.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function bridgeReady() {
    return !!(window.FMBridge && window.FMBridge.available !== false &&
      typeof window.FMBridge.invoke === 'function');
  }
  function bridge(ch, p) {
    if (!bridgeReady()) return Promise.resolve(null);
    return Promise.resolve(window.FMBridge.invoke(ch, p || {})).catch(function (e) {
      return { ok: false, error: String((e && e.message) || e) };
    });
  }
  function toast(msg) {
    if (typeof window.toast === 'function') {
      try { window.toast(msg); return; } catch (e) { /* 走兜底 */ }
    }
    var t = doc.createElement('div');
    t.className = 'ph-toast';
    t.textContent = msg;
    doc.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 3400);
  }

  /* ------------------------------------------------------------------ *
   * 图标（全部内联，不用 emoji）
   * ------------------------------------------------------------------ */
  var I = {
    bolt: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M13.4 2.8 5.2 13.1h5.1L9.9 21.2l8.3-10.5h-5.2l.4-7.9Z"/></svg>',
    gauge: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8.4"/><path d="M12 7.4V12l3 1.8"/></svg>',
    rules: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h7M15 7h5M4 17h5M13 17h7"/><circle cx="13" cy="7" r="2.2"/><circle cx="11" cy="17" r="2.2"/></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3.2 4.6 6.4v5.2c0 4.3 3 7.6 7.4 9.2 4.4-1.6 7.4-4.9 7.4-9.2V6.4L12 3.2Z"/><path d="m8.8 12 2.2 2.2 4.2-4.4"/></svg>',
    chip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="7" y="7" width="10" height="10" rx="2.4"/><path d="M10 2.8v4M14 2.8v4M10 17.2v4M14 17.2v4M2.8 10h4M2.8 14h4M17.2 10h4M17.2 14h4"/></svg>',
    mem: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="3.2" y="7" width="17.6" height="10" rx="2.4"/><path d="M7 7v10M12 7v10M17 7v10"/></svg>',
    bars: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 18V9M9 18V5M14 18v-6M19 18v-9"/></svg>',
    cube: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M3.2 8.6 12 3.6l8.8 5-8.8 5-8.8-5Z"/><path d="M3.2 8.6v6.8l8.8 5 8.8-5V8.6"/><path d="M12 13.6v6.8"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="m5 12.5 4.4 4.5L19 7"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="6.6"/><path d="m16 16 4 4"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    win: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3.4" y="4.6" width="17.2" height="14.8" rx="2.6"/><path d="M8 9h8M8 13h5"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="8.4"/><path d="M12 8v4.4l2.8 1.7"/></svg>',
    wave: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 12h4l2.6-6 3.4 12 2.4-6H20"/></svg>'
  };

  /* ------------------------------------------------------------------ *
   * 样式：全部作用在 #phubRoot 下，颜色只引用启动器变量
   * ------------------------------------------------------------------ */
  function injectCss() {
    if (byId(CSS_ID)) return;
    var b = '#' + ROOT_ID;
    var css = [
      /* 266 建的空壳标题不要了：本页自带标题行 */
      '#' + PAGE_ID + ' > .sec-head{display:none}',

      b + '{display:flex;flex-direction:column;gap:14px;padding-bottom:8px}',

      /* 标题行 */
      b + ' .ph-head{display:flex;align-items:flex-end;gap:14px;flex-wrap:wrap}',
      b + ' .ph-head h2{margin:0;font-size:19px;font-weight:650;letter-spacing:-.02em;color:var(--txt)}',
      b + ' .ph-sub{margin:5px 0 0;font-size:11.5px;line-height:1.5;color:var(--txt-3)}',
      b + ' .ph-head .ph-sp{flex:1 1 auto}',

      /* 分段标签 */
      b + ' .ph-seg{display:inline-flex;padding:3px;gap:2px;border-radius:var(--r-pill);corner-shape:round;',
      b + '  background:var(--panel-2);border:1px solid var(--stroke)}',
      b + ' .ph-seg label{height:28px;padding:0 15px;display:inline-flex;align-items:center;gap:6px;cursor:pointer;',
      b + '  border-radius:var(--r-pill);corner-shape:round;font-size:12px;color:var(--txt-3);white-space:nowrap;',
      b + '  transition:color .18s var(--ease,ease),background .18s var(--ease,ease)}',
      b + ' .ph-seg label:hover{color:var(--txt-2)}',
      b + ' .ph-seg svg{width:14px;height:14px;opacity:.9}',
      b + ' #phT1:checked ~ .ph-head label[for="phT1"],',
      b + ' #phT2:checked ~ .ph-head label[for="phT2"],',
      b + ' #phT3:checked ~ .ph-head label[for="phT3"]{color:var(--txt);background:var(--panel-3);',
      b + '  box-shadow:inset 0 0 0 1px var(--stroke-2,var(--stroke))}',
      b + ' #phT1:checked ~ .ph-head label[for="phT1"] svg,',
      b + ' #phT2:checked ~ .ph-head label[for="phT2"] svg,',
      b + ' #phT3:checked ~ .ph-head label[for="phT3"] svg{color:var(--accent)}',

      /* 视图切换 */
      b + ' .ph-view{display:none;flex-direction:column;gap:12px;min-height:0}',
      b + ' #phT1:checked ~ .ph-views .ph-ov,',
      b + ' #phT2:checked ~ .ph-views .ph-rules,',
      b + ' #phT3:checked ~ .ph-views .ph-envp{display:flex}',

      /* 卡片 */
      b + ' .ph-card{border-radius:var(--r-l);corner-shape:squircle;border:1px solid var(--stroke);',
      b + '  background:linear-gradient(168deg,var(--glass-a,rgba(255,255,255,.05)),var(--glass-b,transparent));',
      b + '  backdrop-filter:blur(22px) saturate(140%);-webkit-backdrop-filter:blur(22px) saturate(140%)}',

      /* 概览主区 */
      b + ' .ph-hero{display:grid;grid-template-columns:206px minmax(0,1fr) 238px;overflow:hidden;',
      b + '  border-radius:var(--r-xl,23px);corner-shape:squircle;border:1px solid var(--stroke);',
      b + '  background:radial-gradient(520px 300px at 50% 6%,var(--accent-soft),transparent 70%),',
      b + '    linear-gradient(170deg,var(--glass-a,rgba(255,255,255,.05)),var(--glass-b,transparent));',
      b + '  backdrop-filter:blur(24px) saturate(145%);-webkit-backdrop-filter:blur(24px) saturate(145%)}',
      b + ' .ph-col{padding:16px 16px 18px;min-width:0}',
      b + ' .ph-col + .ph-col{border-left:1px solid var(--stroke)}',
      b + ' .ph-t{font-size:10px;letter-spacing:.16em;color:var(--txt-3);text-transform:uppercase}',

      b + ' .ph-hw{margin-top:12px;display:flex;flex-direction:column;gap:12px}',
      b + ' .ph-hw>div{display:flex;flex-direction:column;gap:3px;min-width:0}',
      b + ' .ph-hw i{font-style:normal;font-size:9.5px;letter-spacing:.1em;color:var(--txt-3)}',
      b + ' .ph-hw b{font-size:11.5px;font-weight:600;color:var(--txt);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      b + ' .ph-hw b small{font-weight:400;font-size:10px;color:var(--txt-3)}',

      /* 中央：圆环 + 一键加速 */
      b + ' .ph-core{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:13px;padding:18px 10px 20px}',
      b + ' .ph-ring{position:relative;width:208px;height:208px;flex:0 0 auto}',
      b + ' .ph-ring>svg{position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg)}',
      b + ' .ph-ring .trk{fill:none;stroke:var(--panel-3,rgba(255,255,255,.1));stroke-width:7}',
      b + ' .ph-ring .ticks{fill:none;stroke:var(--stroke-2,var(--stroke));stroke-width:1}',
      b + ' .ph-ring .val{fill:none;stroke:var(--accent);stroke-width:7;stroke-linecap:round;',
      b + '  filter:drop-shadow(0 0 8px var(--accent-soft));transition:stroke-dashoffset .5s var(--ease,ease)}',
      b + ' .ph-ring-in{position:absolute;inset:22px;display:flex;flex-direction:column;align-items:center;justify-content:center}',
      b + ' .ph-num{font-size:33px;font-weight:680;letter-spacing:-.03em;line-height:1;color:var(--txt);font-variant-numeric:tabular-nums}',
      b + ' .ph-num i{font-style:normal;font-size:13px;font-weight:600;color:var(--txt-3);margin-left:2px}',
      b + ' .ph-cap{margin-top:6px;font-size:10.5px;color:var(--txt-3);letter-spacing:.04em}',
      b + ' .ph-boost{height:42px;padding:0 22px 0 18px;display:inline-flex;align-items:center;gap:8px;cursor:pointer;',
      b + '  border:0;border-radius:var(--r-pill);corner-shape:round;font-family:inherit;font-size:13px;font-weight:640;',
      b + '  color:var(--accent-ink,#03230f);background:var(--accent);',
      b + '  box-shadow:0 12px 26px -14px var(--accent-line),inset 0 1px 0 rgba(255,255,255,.25);',
      b + '  transition:transform .18s var(--ease,ease),filter .18s}',
      b + ' .ph-boost:hover:not(:disabled){filter:brightness(1.05);transform:translateY(-1px)}',
      b + ' .ph-boost:disabled{opacity:.6;cursor:progress}',
      b + ' .ph-boost svg{width:16px;height:16px}',
      b + ' .ph-note{font-size:10.5px;line-height:1.6;color:var(--txt-3);text-align:center;max-width:260px}',
      b + ' .ph-note .dot{display:inline-block;width:5px;height:5px;margin-right:5px;vertical-align:1px;',
      b + '  border-radius:50%;corner-shape:round;background:var(--accent)}',
      b + ' .ph-note .dot.off{background:var(--txt-3)}',

      /* 右侧：当前游戏 + 状态项 */
      b + ' .ph-game{margin-top:10px;display:flex;align-items:center;gap:11px;padding:11px;',
      b + '  border-radius:var(--r-m);corner-shape:squircle;border:1px solid var(--accent-line);',
      b + '  background:linear-gradient(150deg,var(--accent-soft),transparent 78%)}',
      b + ' .ph-game-ico{width:38px;height:38px;flex:0 0 auto;display:grid;place-items:center;color:var(--accent);',
      b + '  border-radius:11px;corner-shape:squircle;background:var(--panel-2);border:1px solid var(--stroke)}',
      b + ' .ph-game-ico svg{width:19px;height:19px}',
      b + ' .ph-game-tx{min-width:0}',
      b + ' .ph-game-tx b{display:block;font-size:12px;font-weight:620;color:var(--txt)}',
      b + ' .ph-game-tx span{display:block;margin-top:2px;font-size:10px;color:var(--txt-3);',
      b + '  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      b + ' .ph-opts{margin-top:13px;display:flex;flex-direction:column;gap:9px}',
      b + ' .ph-opt{display:flex;align-items:center;gap:9px;font-size:11px;color:var(--txt-2);min-width:0}',
      b + ' .ph-opt .ok{width:17px;height:17px;flex:0 0 auto;display:grid;place-items:center;color:var(--accent);',
      b + '  border-radius:50%;corner-shape:round;background:var(--accent-soft);border:1px solid var(--accent-line)}',
      b + ' .ph-opt .ok svg{width:10px;height:10px}',
      b + ' .ph-opt .todo{width:17px;height:17px;flex:0 0 auto;border-radius:50%;corner-shape:round;',
      b + '  border:1px dashed var(--stroke-2,var(--stroke))}',
      b + ' .ph-opt span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',

      /* 三块指标 */
      b + ' .ph-tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}',
      b + ' .ph-tile{padding:13px 15px 14px}',
      b + ' .ph-tile-top{display:flex;align-items:center;gap:7px;font-size:11px;color:var(--txt-3)}',
      b + ' .ph-tile-top svg{width:13px;height:13px}',
      b + ' .ph-tile-top em{margin-left:auto;font-style:normal;font-size:11px;color:var(--txt-2);font-variant-numeric:tabular-nums}',
      b + ' .ph-tile-num{margin-top:8px;font-size:22px;font-weight:660;letter-spacing:-.025em;line-height:1;',
      b + '  color:var(--txt);font-variant-numeric:tabular-nums}',
      b + ' .ph-tile-num small{font-size:11px;font-weight:500;color:var(--txt-3);margin-left:3px}',
      b + ' .ph-bar{margin-top:11px;height:5px;border-radius:var(--r-pill);corner-shape:round;overflow:hidden;',
      b + '  background:var(--panel-3,rgba(255,255,255,.1))}',
      b + ' .ph-bar i{display:block;height:100%;border-radius:var(--r-pill);corner-shape:round;',
      b + '  background:var(--accent);transition:width .5s var(--ease,ease)}',
      b + ' .ph-bar.warm i{background:color-mix(in srgb,var(--accent) 62%,#e5a44c)}',

      /* 守护条 */
      b + ' .ph-guard{display:flex;align-items:center;gap:12px;padding:13px 16px}',
      b + ' .ph-guard-ico{width:32px;height:32px;flex:0 0 auto;display:grid;place-items:center;color:var(--accent);',
      b + '  border-radius:10px;corner-shape:squircle;background:var(--accent-soft);border:1px solid var(--accent-line)}',
      b + ' .ph-guard-ico svg{width:16px;height:16px}',
      b + ' .ph-guard-tx b{display:block;font-size:12px;font-weight:600;color:var(--txt)}',
      b + ' .ph-guard-tx span{display:block;margin-top:2px;font-size:10.5px;color:var(--txt-3)}',
      b + ' .ph-guard-meta{margin-left:auto;display:flex;align-items:center;gap:14px;font-size:10.5px;color:var(--txt-3)}',
      b + ' .ph-guard-meta b{font-weight:600;color:var(--txt-2);font-variant-numeric:tabular-nums}',

      /* 开关（全局类名，唯一，不需要作用域前缀） */
      '.ph-sw{position:relative;display:inline-flex;flex:0 0 auto;cursor:pointer}',
      '.ph-sw input{position:absolute;opacity:0;width:0;height:0}',
      '.ph-sw .t{width:42px;height:23px;display:flex;align-items:center;padding:2px;border-radius:var(--r-pill);corner-shape:round;background:var(--panel-3,rgba(255,255,255,.1));border:1px solid var(--stroke);transition:background .2s var(--ease,ease),border-color .2s}',
      '.ph-sw .t i{width:17px;height:17px;border-radius:50%;corner-shape:round;background:var(--txt-3);transition:transform .22s var(--ease,ease),background .2s}',
      '.ph-sw input:checked + .t{background:var(--accent);border-color:transparent}',
      '.ph-sw input:checked + .t i{transform:translateX(19px);background:#fff}',

      /* 进程规则 */
      b + ' .ph-toolbar{display:flex;align-items:center;gap:9px;flex-wrap:wrap;padding:12px 14px}',
      b + ' .ph-search{flex:1 1 220px;min-width:150px;height:32px;display:flex;align-items:center;gap:8px;padding:0 12px;',
      b + '  border-radius:var(--r-pill);corner-shape:round;background:var(--panel-2);border:1px solid var(--stroke);',
      b + '  color:var(--txt-3);font-size:11.5px}',
      b + ' .ph-search svg{width:13px;height:13px;flex:0 0 auto}',
      b + ' .ph-search input{flex:1 1 auto;min-width:0;border:0;outline:0;background:transparent;',
      b + '  font-family:inherit;font-size:11.5px;color:var(--txt)}',
      b + ' .ph-search input::placeholder{color:var(--txt-3)}',
      b + ' .ph-chip{height:26px;padding:0 12px;display:inline-flex;align-items:center;cursor:pointer;',
      b + '  border-radius:var(--r-pill);corner-shape:round;font-size:11px;color:var(--txt-3);',
      b + '  background:transparent;border:1px solid var(--stroke);transition:color .18s,background .18s,border-color .18s}',
      b + ' .ph-chip:hover{color:var(--txt-2)}',
      b + ' .ph-chip.on{color:var(--accent);background:var(--accent-soft);border-color:var(--accent-line)}',
      b + ' .ph-btn{height:30px;padding:0 14px;display:inline-flex;align-items:center;gap:6px;cursor:pointer;',
      b + '  border-radius:var(--r-pill);corner-shape:round;font-family:inherit;font-size:11.5px;color:var(--txt-2);',
      b + '  background:var(--panel-2);border:1px solid var(--stroke);',
      b + '  transition:color .18s,background .18s,border-color .18s,filter .18s}',
      b + ' .ph-btn:hover:not(:disabled){color:var(--txt);border-color:var(--stroke-2,var(--stroke))}',
      b + ' .ph-btn:disabled{opacity:.55;cursor:not-allowed}',
      b + ' .ph-btn.pri{color:var(--accent-ink,#03230f);background:var(--accent);border-color:transparent;font-weight:600}',
      b + ' .ph-btn.pri:hover:not(:disabled){filter:brightness(1.05);color:var(--accent-ink,#03230f)}',
      b + ' .ph-btn svg{width:13px;height:13px}',

      b + ' .ph-rows{display:flex;flex-direction:column;flex:1 1 auto}',
      b + ' .ph-row{display:grid;grid-template-columns:30px minmax(0,1fr) 84px 92px 46px;align-items:center;gap:12px;',
      b + '  padding:11px 15px;border-top:1px solid var(--stroke);transition:background .16s}',
      b + ' .ph-row:first-child{border-top:0}',
      b + ' .ph-row:hover{background:var(--panel)}',
      b + ' .ph-row-ico{width:30px;height:30px;display:grid;place-items:center;color:var(--txt-2);',
      b + '  border-radius:9px;corner-shape:squircle;background:var(--panel-2);border:1px solid var(--stroke)}',
      b + ' .ph-row-ico svg{width:15px;height:15px}',
      b + ' .ph-row-ico.hot{color:var(--accent);background:var(--accent-soft);border-color:var(--accent-line)}',
      b + ' .ph-row-tx{min-width:0}',
      b + ' .ph-row-tx b{display:block;font-size:11.5px;font-weight:600;color:var(--txt);',
      b + '  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      b + ' .ph-row-tx span{display:block;margin-top:2px;font-size:10px;color:var(--txt-3);',
      b + '  font-family:"Cascadia Mono",Consolas,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      b + ' .ph-tag{justify-self:start;height:20px;padding:0 9px;display:inline-flex;align-items:center;',
      b + '  border-radius:var(--r-pill);corner-shape:round;font-size:9.5px;color:var(--txt-3);',
      b + '  background:var(--panel-3);border:1px solid var(--stroke)}',
      b + ' .ph-tag.game{color:var(--accent);background:var(--accent-soft);border-color:var(--accent-line)}',
      b + ' .ph-tag.hold{color:color-mix(in srgb,var(--accent) 45%,#e5a44c);',
      b + '  background:color-mix(in srgb,var(--accent) 10%,transparent);',
      b + '  border-color:color-mix(in srgb,var(--accent) 24%,transparent)}',
      b + ' .ph-row-use{font-size:10.5px;color:var(--txt-3);text-align:right;font-variant-numeric:tabular-nums}',
      b + ' .ph-foot{padding:12px 15px 13px;border-top:1px solid var(--stroke);',
      b + '  font-size:10.5px;line-height:1.7;color:var(--txt-3)}',
      b + ' .ph-empty{padding:26px 16px;text-align:center;font-size:11.5px;color:var(--txt-3)}',

      /* 环境 */
      b + ' .ph-env-card{display:flex;flex-direction:column;flex:1 1 auto}',
      b + ' .ph-env-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));flex:1 1 auto}',
      b + ' .ph-env{padding:13px 16px;border-top:1px solid var(--stroke);display:flex;flex-direction:column;gap:5px;min-height:76px}',
      b + ' .ph-env:nth-child(1),' + b + ' .ph-env:nth-child(2){border-top:0}',
      b + ' .ph-env-top{display:flex;align-items:center;gap:9px}',
      b + ' .ph-env-top b{font-size:11.5px;font-weight:600;color:var(--txt);min-width:0}',
      b + ' .ph-env-top .ph-sw{margin-left:auto}',
      b + ' .ph-env p{margin:0;font-size:10.5px;line-height:1.6;color:var(--txt-3);padding-right:26px}',
      b + ' .ph-sel{margin-top:4px;height:27px;max-width:190px;padding:0 8px;font-family:inherit;font-size:10.5px;',
      b + '  color:var(--txt-2);background:var(--panel-2);border:1px solid var(--stroke);',
      b + '  border-radius:var(--r-s,9px);corner-shape:squircle}',
      b + ' .ph-split{grid-column:1/-1;display:flex;align-items:center;gap:10px;padding:11px 16px 9px;',
      b + '  border-top:1px solid var(--stroke);font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--txt-3)}',
      b + ' .ph-split:after{content:"";flex:1 1 auto;height:1px;background:var(--stroke)}',
      b + ' .ph-split em{font-style:normal;letter-spacing:0;text-transform:none;font-size:10px;',
      b + '  color:color-mix(in srgb,var(--accent) 40%,#e5a44c)}',
      b + ' .ph-env-foot{padding:12px 16px 14px;border-top:1px solid var(--stroke);display:flex;align-items:center;',
      b + '  gap:14px;flex-wrap:wrap;font-size:10.5px;color:var(--txt-3)}',
      b + ' .ph-env-foot b{color:var(--txt-2);font-weight:600;font-variant-numeric:tabular-nums}',
      b + ' .ph-env-foot .r{margin-left:auto;display:flex;align-items:center;gap:8px}',

      /* 提示条 */
      '.ph-toast{position:fixed;right:22px;bottom:22px;z-index:9999;padding:11px 18px;max-width:360px;border-radius:var(--r-m);background:var(--panel-2);color:var(--txt);border:1px solid var(--stroke);font-size:12px;line-height:1.6;box-shadow:0 20px 44px -24px rgba(0,0,0,.5)}',

      /* 窄窗口 */
      '@media (max-width:1000px){',
      b + ' .ph-hero{grid-template-columns:180px minmax(0,1fr) 210px}',
      b + ' .ph-ring{width:186px;height:186px}',
      b + ' .ph-num{font-size:29px}',
      '}',
      '@media (max-width:860px){',
      b + ' .ph-hero{grid-template-columns:minmax(0,1fr)}',
      b + ' .ph-col + .ph-col{border-left:0;border-top:1px solid var(--stroke)}',
      b + ' .ph-core{order:-1}',
      b + ' .ph-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}',
      b + ' .ph-env-grid{grid-template-columns:minmax(0,1fr)}',
      b + ' .ph-row{grid-template-columns:30px minmax(0,1fr) 76px 46px}',
      b + ' .ph-row-use{display:none}',
      '}',
      'html[data-motion="off"] ' + b + ' *{animation:none!important;transition:none!important}'
    ].join('\n');

    /* 多行规则的第二行起也会带上作用域前缀（因为每一行都拼了 b），
       这里把「上一行以分号结尾、本行以 #phubRoot 开头且没有 {」的行还原成
       纯声明，否则整条规则会被浏览器判为无效。 */
    var lines = css.split('\n');
    for (var li = 1; li < lines.length; li++) {
      var prev = (lines[li - 1] || '').replace(/\s+$/, '');
      if (lines[li].indexOf('#phubRoot') === 0 &&
          lines[li].indexOf('{') < 0 &&
          /;$/.test(prev)) {
        lines[li] = '  ' + lines[li].slice('#phubRoot'.length).replace(/^\s+/, '');
      }
    }
    css = lines.join('\n');

    var st = doc.createElement('style');
    st.id = CSS_ID;
    st.textContent = css;
    (doc.head || doc.documentElement).appendChild(st);
  }

  /* ------------------------------------------------------------------ *
   * 骨架
   * ------------------------------------------------------------------ */
  function skeleton() {
    return [
      '<input type="radio" id="phT1" name="phTab" checked hidden>',
      '<input type="radio" id="phT2" name="phTab" hidden>',
      '<input type="radio" id="phT3" name="phTab" hidden>',

      '<div class="ph-head">',
      '  <div>',
      '    <h2>性能</h2>',
      '    <p class="ph-sub">全局加速 · Minecraft 专属优化，进入本页自动以管理员权限启动</p>',
      '  </div>',
      '  <div class="ph-sp"></div>',
      '  <div class="ph-seg">',
      '    <label for="phT1">' + I.gauge + '概览</label>',
      '    <label for="phT2">' + I.rules + '进程规则</label>',
      '    <label for="phT3">' + I.shield + '环境</label>',
      '  </div>',
      '</div>',

      '<div class="ph-views">',
      '  <section class="ph-view ph-ov">',
      '    <div class="ph-hero">',
      '      <div class="ph-col">',
      '        <div class="ph-t">本机</div>',
      '        <div class="ph-hw" id="phHw"></div>',
      '      </div>',
      '      <div class="ph-core">',
      '        <div class="ph-ring">',
      '          <svg viewBox="0 0 220 220" aria-hidden="true">',
      '            <circle class="trk" cx="110" cy="110" r="96"/>',
      '            <circle class="ticks" cx="110" cy="110" r="83" stroke-dasharray="1 11"/>',
      '            <circle class="val" id="phRing" cx="110" cy="110" r="96"',
      '              stroke-dasharray="603" stroke-dashoffset="603"/>',
      '          </svg>',
      '          <div class="ph-ring-in">',
      '            <div class="ph-num" id="phScore">--<i>%</i></div>',
      '            <div class="ph-cap" id="phScoreCap">正在读取</div>',
      '          </div>',
      '        </div>',
      '        <button type="button" class="ph-boost" id="phBoost">' + I.bolt + '一键加速</button>',
      '        <div class="ph-note" id="phNote"><span class="dot off"></span>正在检查加速引擎</div>',
      '      </div>',
      '      <div class="ph-col">',
      '        <div class="ph-t">当前游戏</div>',
      '        <div class="ph-game">',
      '          <div class="ph-game-ico">' + I.cube + '</div>',
      '          <div class="ph-game-tx">',
      '            <b id="phGameName">Minecraft</b>',
      '            <span id="phGameState">未运行</span>',
      '          </div>',
      '        </div>',
      '        <div class="ph-opts" id="phOpts"></div>',
      '      </div>',
      '    </div>',

      '    <div class="ph-tiles">',
      '      <div class="ph-card ph-tile">',
      '        <div class="ph-tile-top">' + I.chip + 'CPU 占用 <em id="phCpuMeta">—</em></div>',
      '        <div class="ph-tile-num" id="phCpu">—<small>%</small></div>',
      '        <div class="ph-bar"><i id="phCpuBar" style="width:0"></i></div>',
      '      </div>',
      '      <div class="ph-card ph-tile">',
      '        <div class="ph-tile-top">' + I.mem + '内存占用 <em id="phMemMeta">—</em></div>',
      '        <div class="ph-tile-num" id="phMem">—<small>GB</small></div>',
      '        <div class="ph-bar"><i id="phMemBar" style="width:0"></i></div>',
      '      </div>',
      '      <div class="ph-card ph-tile">',
      '        <div class="ph-tile-top">' + I.bars + '压制规则 <em id="phHoldMeta">—</em></div>',
      '        <div class="ph-tile-num" id="phHold">—<small>条</small></div>',
      '        <div class="ph-bar warm"><i id="phHoldBar" style="width:0"></i></div>',
      '      </div>',
      '    </div>',

      '    <div class="ph-card ph-guard">',
      '      <div class="ph-guard-ico">' + I.shield + '</div>',
      '      <div class="ph-guard-tx">',
      '        <b>游戏守护</b>',
      '        <span>游戏运行时自动接管调度，退出后自动还原</span>',
      '      </div>',
      '      <div class="ph-guard-meta">',
      '        <span>引擎 <b id="phEngineVer">—</b></span>',
      '        <span>更新于 <b id="phUpdated">—</b></span>',
      '      </div>',
      '      <label class="ph-sw"><input type="checkbox" id="phGuard"><span class="t"><i></i></span></label>',
      '    </div>',
      '  </section>',

      '  <section class="ph-view ph-rules">',
      '    <div class="ph-card ph-toolbar">',
      '      <div class="ph-search">' + I.search + '<input id="phSearch" type="text" placeholder="搜索进程名或路径"></div>',
      '      <span class="ph-chip on" data-chip="all" id="phChipAll">全部</span>',
      '      <span class="ph-chip" data-chip="allow" id="phChipAllow">白名单</span>',
      '      <span class="ph-chip" data-chip="hold" id="phChipHold">压制</span>',
      '      <button type="button" class="ph-btn" id="phAddRule" disabled title="规则来源由加速引擎提供">' + I.plus + '添加进程</button>',
      '    </div>',
      '    <div class="ph-card ph-rows" id="phRows"></div>',
      '    <div class="ph-card ph-foot">规则在游戏启动时生效，退出后还原。白名单里的进程永不调整；被压制的进程只降低调度权重与可用核心，不会被结束。</div>',
      '  </section>',

      '  <section class="ph-view ph-envp">',
      '    <div class="ph-card ph-env-card">',
      '      <div class="ph-env-grid" id="phEnvGrid"></div>',
      '      <div class="ph-env-foot">',
      '        <span>已启用 <b id="phEnvOn">0</b> 项 · 待应用 <b id="phEnvDirty">0</b> 项</span>',
      '        <div class="r">',
      '          <button type="button" class="ph-btn" id="phEnvReset">恢复默认</button>',
      '          <button type="button" class="ph-btn pri" id="phEnvApply">应用更改</button>',
      '        </div>',
      '      </div>',
      '    </div>',
      '  </section>',
      '</div>'
    ].join('');
  }

  /* ------------------------------------------------------------------ *
   * 渲染
   * ------------------------------------------------------------------ */
  function hwRow(k, v, small) {
    return '<div><i>' + esc(k) + '</i><b>' + esc(v) +
      (small ? ' <small>· ' + esc(small) + '</small>' : '') + '</b></div>';
  }

  function renderHw(s) {
    var box = byId('phHw');
    if (!box || !s) return;
    var hw = s.hw || {};
    var disp = s.display || null;
    var rows = [];
    rows.push(hwRow('CPU', hw.cpu || '—', hw.threads ? hw.threads + ' 线程' : ''));
    rows.push(hwRow('GPU', hw.gpu || '—', hw.gpuMem || ''));
    rows.push(hwRow('内存', hw.memTotalText || '—', ''));
    if (disp) rows.push(hwRow('显示', disp.width + ' × ' + disp.height, disp.hz ? disp.hz + ' Hz' : ''));
    rows.push(hwRow('系统', hw.os || '—', ''));
    box.innerHTML = rows.join('');
  }

  function score(s) {
    /* 只是把当前占用折算成一个直观的“状态”读数，不代表已优化多少 */
    if (!s) return 0;
    var cpu = Number(s.cpu) || 0;
    var mem = (s.mem && s.mem.percent) || 0;
    var v = 100 - (cpu * 0.45 + mem * 0.45);
    return Math.max(18, Math.min(99, Math.round(v)));
  }

  function renderOverview(s) {
    if (!s) return;
    renderHw(s);

    var v = score(s);
    var ring = byId('phRing');
    if (ring) ring.setAttribute('stroke-dashoffset', String(Math.round(603 * (1 - v / 100))));
    var num = byId('phScore');
    if (num) num.innerHTML = v + '<i>%</i>';
    var cap = byId('phScoreCap');
    if (cap) cap.textContent = v >= 85 ? '当前状态良好' : v >= 65 ? '当前状态一般' : '当前占用偏高';

    var g = s.game || {};
    var gs = byId('phGameState');
    if (gs) gs.textContent = g.running ? '运行中 · 已接管调度' : '已加入加速 · 未运行';

    var eng = s.engine || {};
    var note = byId('phNote');
    if (note) {
      note.innerHTML = eng.running
        ? '<span class="dot"></span>守护已开启，游戏启动时自动接管调度'
        : '<span class="dot off"></span>加速引擎未运行，点「一键加速」启动';
    }
    var gc = byId('phGuard');
    if (gc) gc.checked = !!eng.running;
    var ver = byId('phEngineVer');
    if (ver) ver.textContent = eng.version || '—';
    var up = byId('phUpdated');
    if (up) {
      var d = new Date(s.updatedAt || Date.now());
      up.textContent = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    }

    var cpu = Math.round(Number(s.cpu) || 0);
    var cpuEl = byId('phCpu');
    if (cpuEl) cpuEl.innerHTML = cpu + '<small>%</small>';
    var cpuBar = byId('phCpuBar');
    if (cpuBar) cpuBar.style.width = cpu + '%';
    var cpuMeta = byId('phCpuMeta');
    if (cpuMeta) cpuMeta.textContent = (s.hw && s.hw.threads ? s.hw.threads + ' 线程' : '—');

    var mem = s.mem || {};
    var memEl = byId('phMem');
    if (memEl) memEl.innerHTML = (mem.usedGB || 0) + '<small>/' + (mem.totalGB || 0) + ' GB</small>';
    var memBar = byId('phMemBar');
    if (memBar) memBar.style.width = (mem.percent || 0) + '%';
    var memMeta = byId('phMemMeta');
    if (memMeta) memMeta.textContent = (mem.totalGB || 0) + ' GB';

    var rules = s.rules || [];
    var holds = rules.filter(function (r) { return r.kind === 'hold' && r.on; });
    var holdEl = byId('phHold');
    if (holdEl) holdEl.innerHTML = holds.length + '<small>条</small>';
    var holdBar = byId('phHoldBar');
    if (holdBar) holdBar.style.width = Math.min(100, holds.length * 12) + '%';
    var holdMeta = byId('phHoldMeta');
    if (holdMeta) holdMeta.textContent = rules.length ? '共 ' + rules.length + ' 条' : '—';

    /* 右侧状态项：只写真的已经发生的事 */
    var opts = [];
    opts.push(eng.running
      ? { ok: true, t: '加速引擎已启动（管理员）' }
      : { ok: false, t: '加速引擎未启动' });
    opts.push({ ok: rules.length > 0, t: '进程规则已配置 ' + rules.length + ' 条' });
    opts.push(g.running
      ? { ok: true, t: 'Minecraft 进程优先级已提升' }
      : { ok: false, t: 'Minecraft 未运行，启动时自动应用' });
    var ob = byId('phOpts');
    if (ob) {
      ob.innerHTML = opts.map(function (o) {
        return '<div class="ph-opt">' +
          (o.ok ? '<span class="ok">' + I.check + '</span>' : '<span class="todo"></span>') +
          '<span>' + esc(o.t) + '</span></div>';
      }).join('');
    }
  }

  var filter = 'all';
  var keyword = '';

  function renderRules(s) {
    var box = byId('phRows');
    if (!box || !s) return;
    var rules = (s.rules || []).filter(function (r) {
      if (filter === 'allow' && r.kind !== 'allow') return false;
      if (filter === 'hold' && r.kind !== 'hold') return false;
      if (!keyword) return true;
      var k = keyword.toLowerCase();
      return (r.name || '').toLowerCase().indexOf(k) >= 0 || (r.match || '').toLowerCase().indexOf(k) >= 0;
    });

    var all = s.rules || [];
    var cAll = byId('phChipAll');
    var cAllow = byId('phChipAllow');
    var cHold = byId('phChipHold');
    if (cAll) cAll.textContent = '全部 ' + all.length;
    if (cAllow) cAllow.textContent = '白名单 ' + all.filter(function (r) { return r.kind === 'allow'; }).length;
    if (cHold) cHold.textContent = '压制 ' + all.filter(function (r) { return r.kind === 'hold'; }).length;

    if (!rules.length) {
      box.innerHTML = '<div class="ph-empty">没有匹配的规则</div>';
      return;
    }
    box.innerHTML = rules.map(function (r) {
      var ico = r.kind === 'game' ? I.cube : r.kind === 'hold' ? I.clock : I.win;
      var tag = r.kind === 'game' ? '游戏' : r.kind === 'hold' ? '压制' : '白名单';
      var tagCls = r.kind === 'game' ? 'ph-tag game' : r.kind === 'hold' ? 'ph-tag hold' : 'ph-tag';
      return '<div class="ph-row">' +
        '<div class="ph-row-ico' + (r.kind === 'game' ? ' hot' : '') + '">' + ico + '</div>' +
        '<div class="ph-row-tx"><b>' + esc(r.name) + '</b><span>' + esc(r.match) + '</span></div>' +
        '<span class="' + tagCls + '">' + tag + '</span>' +
        '<span class="ph-row-use">' + esc(r.note || '') + '</span>' +
        '<label class="ph-sw"><input type="checkbox" data-rule="' + esc(r.id) + '"' +
          (r.on ? ' checked' : '') + '><span class="t"><i></i></span></label>' +
        '</div>';
    }).join('');
  }

  var ENV_ITEMS = [
    { k: 'gameDvr', t: '关闭 Game DVR 与 Xbox 后台录制', d: '系统自带的录制会周期性抓取画面，关掉可减少帧时间抖动。', sw: true },
    { k: 'powerPlan', t: '电源计划切到高性能', d: '游戏运行期间临时切换，退出后恢复原来的电源计划。', sw: true },
    { k: 'fullscreenOpt', t: '关闭全屏优化', d: '避免系统用额外的合成层接管全屏，减少输入延迟。', sw: true },
    { k: 'hwSched', t: '显卡硬件调度', d: '需要显卡与驱动支持；不支持时引擎会自动跳过。', sw: true },
    { k: 'cpuIdle', t: 'CPU 空闲策略', d: '游戏期间使用的处理器空闲策略。', sel: [['follow', '跟随原策略'], ['high', '保持高频'], ['eco', '保守省电']] },
    { k: 'priority', t: '进程优先级提升', d: '对游戏进程使用的调度优先级。', sel: [['high', '高'], ['above', '高于正常'], ['realtime', '实时（不推荐）']] },
    { split: '需重启生效', note: '2 项' },
    { k: 'timerRes', t: '计时器分辨率', d: '把系统计时器精度提到 1 ms，改善高帧率下的帧间隔稳定性。', sw: true },
    { k: 'sysEnhance', t: '系统增强项', d: '一组保守的系统微调，仅在游戏运行期间生效。', sw: true }
  ];

  function renderEnv(env) {
    var grid = byId('phEnvGrid');
    if (!grid || !env) return;
    grid.innerHTML = ENV_ITEMS.map(function (it) {
      if (it.split) {
        return '<div class="ph-split">' + esc(it.split) + ' <em>' + esc(it.note) + '</em></div>';
      }
      var ctrl;
      if (it.sw) {
        ctrl = '<label class="ph-sw"><input type="checkbox" data-env="' + it.k + '"' +
          (env[it.k] ? ' checked' : '') + '><span class="t"><i></i></span></label>';
      } else {
        ctrl = '';
      }
      var body = '<div class="ph-env-top"><b>' + esc(it.t) + '</b>' + ctrl + '</div>' +
        '<p>' + esc(it.d) + '</p>';
      if (it.sel) {
        body += '<select class="ph-sel" data-envsel="' + it.k + '">' +
          it.sel.map(function (o) {
            return '<option value="' + o[0] + '"' + (env[it.k] === o[0] ? ' selected' : '') + '>' +
              esc(o[1]) + '</option>';
          }).join('') + '</select>';
      }
      return '<div class="ph-env">' + body + '</div>';
    }).join('');
    var on = 0;
    ENV_ITEMS.forEach(function (it) { if (it.sw && env[it.k]) on++; });
    var onEl = byId('phEnvOn');
    if (onEl) onEl.textContent = on;
    var dirtyEl = byId('phEnvDirty');
    if (dirtyEl) dirtyEl.textContent = '0';
  }

  /* ------------------------------------------------------------------ *
   * 数据
   * ------------------------------------------------------------------ */
  function paint(r) {
    if (!r || !r.ok || !r.data) return;
    state.stats = r.data;
    renderOverview(r.data);
    renderRules(r.data);
    if (!byId('phEnvGrid') || !byId('phEnvGrid').children.length) renderEnv(r.data.env || {});
  }

  function refresh() {
    if (!bridgeReady()) return Promise.resolve();
    return bridge('phub:stats', {}).then(function (r) {
      paint(r);
      return r;
    });
  }

  function startPolling() {
    if (state.timer) return;
    state.timer = setInterval(function () {
      var wrap = byId(ROOT_ID);
      if (!wrap || doc.hidden || wrap.offsetParent === null) return;
      refresh();
    }, POLL_MS);
  }

  /* 首次进入本页：以管理员权限静默拉起引擎（一个会话只做一次） */
  function ensureEngine() {
    if (state.started) return Promise.resolve();
    state.started = true;
    return bridge('phub:engine:start', {}).then(function (r) {
      if (r && r.ok && r.data && r.data.running) {
        setTimeout(refresh, 600);
        return;
      }
      if (r && !r.ok) {
        /* 用户取消了 UAC 或引擎缺失：不打扰，只在状态区说明 */
        var note = byId('phNote');
        if (note) note.innerHTML = '<span class="dot off"></span>加速引擎未启动，点「一键加速」重试';
      }
    });
  }

  /* ------------------------------------------------------------------ *
   * 交互
   * ------------------------------------------------------------------ */
  function doBoost() {
    if (state.busy) return;
    state.busy = true;
    var btn = byId('phBoost');
    if (btn) { btn.disabled = true; btn.textContent = '正在加速…'; }
    bridge('phub:boost', {}).then(function (r) {
      state.busy = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = I.bolt + '一键加速';
      }
      if (!r || !r.ok) {
        toast('加速没完成：' + ((r && r.error) || '未知原因'));
        return;
      }
      var steps = (r.data && r.data.steps) || [];
      var failed = steps.filter(function (s) { return s.state === 'fail'; });
      if (failed.length) toast(failed[0].label);
      else toast('加速完成 · ' + steps.filter(function (s) { return s.state === 'done'; }).length + ' 项已生效');
      refresh();
    });
  }

  function saveRules() {
    if (!state.stats) return;
    bridge('phub:rules:save', { rules: state.stats.rules || [] });
  }

  function saveEnv() {
    if (!state.stats) return;
    bridge('phub:env:save', { env: state.stats.env || {} }).then(function (r) {
      if (r && r.ok) {
        state.stats.env = r.data;
        refresh();
        toast('环境设置已保存，游戏启动时生效');
      }
    });
  }

  function bind() {
    var root = byId(ROOT_ID);
    if (!root) return;

    var boost = byId('phBoost');
    if (boost) boost.addEventListener('click', doBoost);

    var guard = byId('phGuard');
    if (guard) {
      guard.addEventListener('change', function () {
        if (guard.checked) {
          ensureEngine().then(refresh);
        } else {
          bridge('phub:engine:stop', {}).then(function () {
            toast('已停止加速引擎');
            refresh();
          });
        }
      });
    }

    /* 规则：搜索 / 筛选 / 开关 */
    var search = byId('phSearch');
    if (search) {
      search.addEventListener('input', function () {
        keyword = search.value.trim();
        renderRules(state.stats);
      });
    }
    root.addEventListener('click', function (e) {
      var chip = e.target.closest ? e.target.closest('.ph-chip') : null;
      if (chip) {
        filter = chip.getAttribute('data-chip') || 'all';
        Array.prototype.slice.call(root.querySelectorAll('.ph-chip')).forEach(function (c) {
          c.classList.toggle('on', c === chip);
        });
        renderRules(state.stats);
        return;
      }
      if (e.target.closest && e.target.closest('#phEnvApply')) { saveEnv(); return; }
      if (e.target.closest && e.target.closest('#phEnvReset')) {
        if (!state.stats) return;
        var d = {
          gameDvr: true, powerPlan: true, fullscreenOpt: false, hwSched: false,
          timerRes: true, sysEnhance: false, cpuIdle: 'follow', priority: 'high'
        };
        state.stats.env = d;
        renderEnv(d);
        bridge('phub:env:save', { env: d }).then(function () { toast('已恢复默认环境设置'); refresh(); });
        return;
      }
    });

    root.addEventListener('change', function (e) {
      var t = e.target;
      if (!t) return;
      var ruleId = t.getAttribute && t.getAttribute('data-rule');
      if (ruleId && state.stats) {
        (state.stats.rules || []).forEach(function (r) { if (r.id === ruleId) r.on = !!t.checked; });
        saveRules();
        return;
      }
      var envKey = t.getAttribute && (t.getAttribute('data-env') || t.getAttribute('data-envsel'));
      if (envKey && state.stats) {
        state.stats.env = state.stats.env || {};
        state.stats.env[envKey] = t.hasAttribute('data-env') ? !!t.checked : t.value;
        var on = 0;
        ENV_ITEMS.forEach(function (it) { if (it.sw && state.stats.env[it.k]) on++; });
        var onEl = byId('phEnvOn');
        if (onEl) onEl.textContent = on;
        var dirty = byId('phEnvDirty');
        if (dirty) dirty.textContent = '1';
      }
    });
  }

  /* ------------------------------------------------------------------ *
   * 挂载 + 可见性监听
   * ------------------------------------------------------------------ */
  function mount() {
    var wrap = byId(WRAP_ID);
    if (!wrap) return false;
    if (byId(ROOT_ID)) return true;
    injectCss();
    var root = doc.createElement('div');
    root.id = ROOT_ID;
    root.innerHTML = skeleton();
    wrap.appendChild(root);
    bind();
    refresh();
    startPolling();
    renderEnv((state.stats && state.stats.env) || {
      gameDvr: true, powerPlan: true, fullscreenOpt: false, hwSched: false,
      timerRes: true, sysEnhance: false, cpuIdle: 'follow', priority: 'high'
    });
    return true;
  }

  function watch() {
    var wrap = byId(WRAP_ID);
    if (!wrap) return;
    if (!byId(ROOT_ID)) { mount(); return; }
    var visible = !doc.hidden && wrap.offsetParent !== null;
    if (state.visible === null) {
      state.visible = visible;
      if (visible) ensureEngine();   /* 启动器一开就停在本页时也要拉起引擎 */
      return;
    }
    if (visible && !state.visible) {
      ensureEngine();
      refresh();
    }
    state.visible = visible;
  }

  function boot() {
    mount();
    var tries = 0;
    var retry = function () {
      if (byId(ROOT_ID) || !byId(WRAP_ID)) {
        if (byId(ROOT_ID)) return;
      }
      if (mount()) return;
      if ((tries++ | 0) < 40) setTimeout(retry, 200);
    };
    retry();
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
  setTimeout(boot, 600);
  setTimeout(boot, 1500);
  setTimeout(boot, 3200);
  setInterval(watch, 1000);
  doc.addEventListener('visibilitychange', function () {
    if (!doc.hidden) refresh();
  });
})();
