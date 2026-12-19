/* ------------------------------------------------------------------
 * patch/271-game-boost.js — 左侧「性能」页 · 内置游戏加速面板
 *
 * 1.2.4：本面板从「设置 → 性能设置」迁到侧栏「性能」独立页（#page-perf），
 * 文案从「第三方组件」改为「内置组件」。上游署名仍保留在页脚（GPL-3.0 要求）。
 *
 * 功能边界不变：
 *   - 二进制随安装包分发（resources/pavis/XCL-GameBoost.exe），不联网下载；
 *   - 调用主进程 pavise:status / install / launch / stop，调度逻辑在教育层之外；
 *   - 打开启动器不预热，切进「性能」页时才按需拉起一次；
 *   - 所有图标为内联 SVG；颜色走 CSS 变量；圆角服从全局 squircle。
 * ------------------------------------------------------------------ */
(function () {
  'use strict';

  if (window.__xclPatch271) return;
  window.__xclPatch271 = true;

  /* 1.2.7 起「性能」页由 patch/275-perf-hub.js 接管（启动器自己渲染的页面）。
     275 会先加载并置上这个标记，这里直接退出，避免两套面板同时抢 #page-perf。 */
  if (window.__xclPerfHubV2) return;

  var doc = document;
  var CARD_ID = 'm271Card';
  var CSS_ID = 'patch-271-style';
  var MODAL_ID = 'm271Modal';
  var LS_CONSENT = 'mc.paviseConsent';   /* 记「已看过来源说明」，只弹一次 */
  var PAGE_ID = 'page-perf';
  var WRAP_ID = 'perfBoostWrap';

  var REPO = 'github.com/dulaiduwang003/Pavise-Game';

  var state = {
    busy: false,
    loading: false,
    status: null,
    autoDone: false,
    elevatedStop: false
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
      try { window.toast(msg); return; } catch (e) { /* 走下面的兜底 */ }
    }
    var t = doc.createElement('div');
    t.className = 'm271-toast';
    t.textContent = msg;
    doc.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 3200);
  }
  function fmtMB(n) {
    n = Number(n) || 0;
    if (!n) return '';
    return n >= 1024 * 1024 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB';
  }

  /* ------------------------------------------------------------------ *
   * 样式
   * ------------------------------------------------------------------ */
  function injectCss() {
    if (byId(CSS_ID)) return;
    var css = [
      '#' + CARD_ID + '{margin-bottom:16px;padding:0;border-radius:var(--r-l);overflow:hidden}',

      '#' + CARD_ID + ' .m271-hero{display:flex;align-items:center;gap:13px;flex-wrap:wrap;',
      '  padding:17px 18px 14px;background:linear-gradient(145deg,var(--accent-soft),transparent 72%)}',
      '#' + CARD_ID + ' .m271-hero-ico{width:44px;height:44px;flex:0 0 auto;border-radius:var(--r-m);display:grid;place-items:center;',
      '  color:var(--accent);background:var(--panel-2);border:1px solid var(--accent-line)}',
      '#' + CARD_ID + ' .m271-hero-ico svg{width:22px;height:22px}',
      '#' + CARD_ID + ' .m271-hero-txt{flex:1 1 180px;min-width:0}',
      '#' + CARD_ID + ' .m271-hero-txt b{display:flex;align-items:center;gap:8px;font-size:15px;font-weight:650;',
      '  color:var(--txt);letter-spacing:-.01em}',
      '#' + CARD_ID + ' .m271-tag{font-size:10px;font-weight:600;letter-spacing:.02em;padding:2px 8px;border-radius:var(--r-pill);',
      '  corner-shape:round;color:var(--accent);background:var(--accent-soft);border:1px solid var(--accent-line)}',
      '#' + CARD_ID + ' .m271-hero-txt>span{display:block;margin-top:4px;font-size:11px;line-height:1.5;color:var(--txt-3)}',
      '#' + CARD_ID + ' .m271-pill{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 12px;flex:0 0 auto;',
      '  border-radius:var(--r-pill);corner-shape:round;border:1px solid var(--stroke);background:var(--panel-2);',
      '  font-size:11px;color:var(--txt-2);white-space:nowrap}',
      '#' + CARD_ID + ' .m271-pill i{width:6px;height:6px;border-radius:50%;corner-shape:round;background:currentColor;flex:0 0 auto}',
      '#' + CARD_ID + ' .m271-pill.is-off{color:var(--txt-3);background:transparent;border-color:var(--stroke-2,var(--stroke))}',
      '#' + CARD_ID + ' .m271-pill.is-on{color:var(--accent);border-color:var(--accent-line);background:var(--accent-soft)}',
      '#' + CARD_ID + ' .m271-pill.is-on i{animation:m271blink calc(1.6s * var(--anim-k,1)) ease-in-out infinite}',
      '@keyframes m271blink{0%,100%{opacity:1}50%{opacity:.35}}',

      '#' + CARD_ID + ' .m271-body{padding:16px 18px 18px}',
      '#' + CARD_ID + ' .m271-lead{margin:0;font-size:12px;line-height:1.75;color:var(--txt-2)}',

      '#' + CARD_ID + ' .m271-status{display:flex;align-items:center;gap:12px;margin-top:14px;padding:13px 15px;',
      '  border-radius:var(--r-m);border:1px solid var(--stroke);background:var(--panel-2)}',
      '#' + CARD_ID + ' .m271-status.is-on{border-color:var(--accent-line);',
      '  background:linear-gradient(120deg,var(--accent-soft),var(--panel-2))}',
      '#' + CARD_ID + ' .m271-status-ico{width:38px;height:38px;flex:0 0 auto;border-radius:50%;corner-shape:round;',
      '  display:grid;place-items:center;color:var(--txt-3);background:var(--panel-3,var(--panel))}',
      '#' + CARD_ID + ' .m271-status.is-on .m271-status-ico{color:var(--accent);background:var(--accent-soft)}',
      '#' + CARD_ID + ' .m271-status-ico svg{width:18px;height:18px}',
      '#' + CARD_ID + ' .m271-status-main{flex:1 1 auto;min-width:0}',
      '#' + CARD_ID + ' .m271-status-main b{display:block;font-size:13.5px;font-weight:650;color:var(--txt)}',
      '#' + CARD_ID + ' .m271-status-main span{display:block;margin-top:3px;font-size:11px;line-height:1.5;color:var(--txt-3)}',

      '#' + CARD_ID + ' .m271-prog{display:flex;align-items:center;gap:10px;margin-top:12px}',
      '#' + CARD_ID + ' .m271-track{flex:1 1 auto;height:5px;border-radius:var(--r-pill);corner-shape:round;',
      '  background:var(--panel-3,rgba(255,255,255,.1));overflow:hidden}',
      '#' + CARD_ID + ' .m271-track i{display:block;height:100%;width:0;border-radius:var(--r-pill);corner-shape:round;',
      '  background:var(--accent);transition:width .25s var(--ease,ease)}',
      '#' + CARD_ID + ' .m271-pct{font-size:11px;color:var(--txt-2);font-variant-numeric:tabular-nums;min-width:74px;text-align:right}',

      '#' + CARD_ID + ' .m271-actions{display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin-top:16px}',
      '#' + CARD_ID + ' .m271-btn{height:32px;padding:0 17px;border-radius:var(--r-pill);corner-shape:round;font-size:12px;cursor:pointer;',
      '  border:1px solid var(--stroke);background:var(--panel);color:var(--txt-2);',
      '  transition:background calc(.18s * var(--anim-k,1)) var(--ease,ease),color .18s,border-color .18s,filter .18s}',
      '#' + CARD_ID + ' .m271-btn:hover:not(:disabled){color:var(--txt);background:var(--panel-2);border-color:var(--stroke-2,var(--stroke))}',
      '#' + CARD_ID + ' .m271-btn:disabled{opacity:.5;cursor:not-allowed}',
      '#' + CARD_ID + ' .m271-primary{color:var(--accent-ink,#08120e);background:var(--accent);border-color:transparent;font-weight:600}',
      '#' + CARD_ID + ' .m271-primary:hover:not(:disabled){filter:brightness(1.05);background:var(--accent);color:var(--accent-ink,#08120e)}',
      '#' + CARD_ID + ' .m271-danger{color:#e0705f;background:color-mix(in srgb,#e0705f 13%,transparent);',
      '  border-color:color-mix(in srgb,#e0705f 34%,transparent);font-weight:600}',
      '#' + CARD_ID + ' .m271-danger:hover:not(:disabled){color:#e8836f;background:color-mix(in srgb,#e0705f 20%,transparent);',
      '  border-color:color-mix(in srgb,#e0705f 46%,transparent)}',
      '#' + CARD_ID + ' .m271-cta{height:38px;min-width:154px;font-size:13px}',
      '#' + CARD_ID + ' .m271-mini{height:30px;padding:0 14px;font-size:11px}',

      '#' + CARD_ID + ' .m271-msg{margin-top:11px;font-size:11px;line-height:1.6;color:var(--txt-3);display:none}',
      '#' + CARD_ID + ' .m271-msg.show{display:block}',
      '#' + CARD_ID + ' .m271-msg.bad{color:#e0705f}',
      '#' + CARD_ID + ' .m271-msg.ok{color:var(--accent)}',

      '#' + CARD_ID + ' .m271-features{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:9px;margin-top:15px}',
      '#' + CARD_ID + ' .m271-feature{padding:11px 12px;border-radius:var(--r-m);border:1px solid var(--stroke);background:var(--panel)}',
      '#' + CARD_ID + ' .m271-feature svg{width:16px;height:16px;color:var(--accent)}',
      '#' + CARD_ID + ' .m271-feature b{display:block;margin-top:6px;font-size:11.5px;font-weight:600;color:var(--txt)}',
      '#' + CARD_ID + ' .m271-feature span{display:block;margin-top:3px;font-size:10.5px;line-height:1.55;color:var(--txt-3)}',

      '#' + CARD_ID + ' .m271-fine{margin-top:15px;padding-top:12px;border-top:1px solid var(--stroke);',
      '  display:flex;flex-direction:column;gap:4px;font-size:10.5px;line-height:1.65;color:var(--txt-3)}',
      '#' + CARD_ID + ' .m271-fine .m271-warn{color:color-mix(in srgb,var(--txt-3) 88%,#e0a34a)}',
      '#' + CARD_ID + ' .m271-fine a{color:inherit;text-decoration:none;border-bottom:1px dotted currentColor;cursor:pointer}',
      '#' + CARD_ID + ' .m271-fine a:hover{color:var(--txt-2)}',

      /* ---------- 原生加速面板的内嵌占位区 ---------- */
      '#' + CARD_ID + ' .m271-embed-wrap{margin-top:16px}',
      '#' + CARD_ID + ' .m271-embed-label{display:flex;align-items:center;gap:7px;margin-bottom:8px;',
      '  font-size:11.5px;font-weight:600;color:var(--txt-2)}',
      '#' + CARD_ID + ' .m271-embed-label svg{width:14px;height:14px;color:var(--accent)}',
      '#' + CARD_ID + ' .m271-embed-host{position:relative;height:520px;border-radius:var(--r-l);',
      '  overflow:hidden;border:1px solid var(--stroke);background:var(--panel-2);display:grid;place-items:center}',
      '#' + CARD_ID + ' .m271-embed-host>span{font-size:11.5px;line-height:1.7;color:var(--txt-3);',
      '  text-align:center;padding:0 24px}',

      /* ---------- 首次使用说明（单层，不叠两层弹窗） ---------- */
      '.m271-mask{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;',
      '  padding:24px;background:rgba(6,10,14,.42);backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);',
      '  animation:m271Fade .2s ease both}',
      '@keyframes m271Fade{from{opacity:0}to{opacity:1}}',
      '.m271-modal{width:min(430px,calc(100vw - 40px));border-radius:var(--r-xl,24px);padding:19px 20px 17px;',
      '  color:var(--txt);background:linear-gradient(165deg,var(--glass-a),var(--glass-b)),var(--panel-2);',
      '  border:1px solid var(--stroke);box-shadow:0 34px 80px -36px var(--shadow-2,rgba(0,0,0,.6));',
      '  backdrop-filter:blur(24px) saturate(150%);-webkit-backdrop-filter:blur(24px) saturate(150%);',
      '  animation:m271Pop .26s cubic-bezier(.2,1.1,.4,1) both}',
      '@keyframes m271Pop{from{opacity:0;transform:translateY(10px) scale(.98)}to{opacity:1;transform:none}}',
      '.m271-modal h3{margin:0;display:flex;align-items:center;gap:9px;font-size:14px;font-weight:650;letter-spacing:-.01em}',
      '.m271-modal h3 svg{width:18px;height:18px;flex:0 0 auto;color:var(--accent)}',
      '.m271-modal p{margin:11px 0 0;font-size:11.5px;line-height:1.75;color:var(--txt-2)}',
      '.m271-modal dl{margin:12px 0 0;display:grid;grid-template-columns:64px minmax(0,1fr);gap:7px 12px;',
      '  font-size:11px;line-height:1.55}',
      '.m271-modal dt{color:var(--txt-3)}',
      '.m271-modal dd{margin:0;color:var(--txt-2);word-break:break-word}',
      '.m271-modal .m271-note{margin-top:12px;padding:9px 11px;border-radius:var(--r-m);',
      '  border:1px solid var(--stroke);background:var(--panel);font-size:10.5px;line-height:1.65;color:var(--txt-3)}',
      '.m271-modal .m271-mft{display:flex;justify-content:flex-end;gap:9px;margin-top:16px}',
      '.m271-modal button{height:32px;padding:0 16px;border-radius:var(--r-pill);corner-shape:round;font-size:12px;cursor:pointer;',
      '  border:1px solid var(--stroke);background:var(--panel);color:var(--txt-2);transition:filter .18s,color .18s,background .18s}',
      '.m271-modal button:hover{color:var(--txt);background:var(--panel-2)}',
      '.m271-modal button.m271-go{color:var(--accent-ink,#08120e);background:var(--accent);border-color:transparent;font-weight:600}',
      '.m271-modal button.m271-go:hover{filter:brightness(1.05);background:var(--accent);color:var(--accent-ink,#08120e)}',
      'html[data-motion="off"] .m271-modal,html[data-motion="off"] .m271-mask{animation:none}',

      '.m271-toast{position:fixed;right:22px;bottom:22px;z-index:9999;padding:11px 18px;border-radius:var(--r-m);',
      '  background:var(--panel-2);color:var(--txt);border:1px solid var(--stroke);font-size:12.5px;',
      '  box-shadow:0 20px 44px -24px var(--shadow-2,rgba(0,0,0,.5));max-width:340px;line-height:1.6}'
    ].join('');
    var st = doc.createElement('style');
    st.id = CSS_ID;
    st.textContent = css;
    (doc.head || doc.documentElement).appendChild(st);
  }

  /* ------------------------------------------------------------------ *
   * 图标
   * ------------------------------------------------------------------ */
  var SVG_BOLT =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M13.4 2.8 5.2 13.1h5.1L9.9 21.2l8.3-10.5h-5.2l.4-7.9Z"/></svg>';
  var SVG_CHIP =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="7" y="7" width="10" height="10" rx="2.4"/>' +
    '<path d="M10 2.8v4M14 2.8v4M10 17.2v4M14 17.2v4M2.8 10h4M2.8 14h4M17.2 10h4M17.2 14h4"/></svg>';
  var SVG_WAVE =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M3 15.5c2.2 0 2.2-7 4.4-7s2.2 7 4.4 7 2.2-7 4.4-7 2.2 7 4.8 7"/></svg>';
  var SVG_UNDO =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M4.2 10.4h9.3a5.1 5.1 0 0 1 0 10.2H9.8"/>' +
    '<path d="M8 6.2 4.2 10.4 8 14.6"/></svg>';

  /* ------------------------------------------------------------------ *
   * 面板
   * ------------------------------------------------------------------ */
  function buildCard() {
    var card = doc.createElement('div');
    card.className = 'glass list-card';
    card.id = CARD_ID;
    card.innerHTML = [
      '<div class="m271-hero">',
      '  <div class="m271-hero-ico">' + SVG_BOLT + '</div>',
      '  <div class="m271-hero-txt">',
      '    <b>游戏加速<span class="m271-tag">内置组件</span></b>',
      '    <span id="m271Sub">内置 PAVIS 引擎 · 随安装包装好，无需下载</span>',
      '  </div>',
      '  <span class="m271-pill is-off" id="m271Pill"><i></i><span id="m271PillTxt">未启动</span></span>',
      '</div>',
      '<div class="m271-body">',
      '  <p class="m271-lead">调整游戏进程的 CPU 核心亲和性与后台优先级，退出加速时自动还原。' +
      '  引擎已经随启动器装好，原生面板直接嵌在本页；从设置页进入时会以管理员权限启动。</p>',
      '  <div class="m271-status" id="m271Status">',
      '    <span class="m271-status-ico" id="m271StatusIco">' + SVG_BOLT + '</span>',
      '    <span class="m271-status-main"><b id="m271StatusTitle">正在读取状态…</b>' +
      '      <span id="m271StatusHint">正在检查内置加速引擎</span></span>',
      '  </div>',
      '  <div class="m271-prog" id="m271Prog" hidden>',
      '    <span class="m271-track"><i id="m271Fill"></i></span>',
      '    <span class="m271-pct" id="m271Pct">0%</span>',
      '  </div>',
      '  <div class="m271-actions">',
      '    <button type="button" class="m271-btn m271-primary m271-cta" id="m271Main" disabled>读取中…</button>',
      '    <button type="button" class="m271-btn m271-mini" id="m271Refresh">刷新状态</button>',
      '  </div>',
      '  <div class="m271-msg" id="m271Msg"></div>',
      '  <div class="m271-embed-wrap">',
      '    <div class="m271-embed-label">' + SVG_BOLT + '游戏优化面板（内嵌）</div>',
      '    <div class="m271-embed-host" id="m271EmbedHost">',
      '      <span>点「启动加速」后，PAVIS 的原生面板会直接嵌在这里，<br>不会再弹出独立窗口。</span>',
      '    </div>',
      '  </div>',
      '  <div class="m271-features">',
      '    <div class="m271-feature">' + SVG_CHIP +
      '      <b>CPU 核心亲和性</b><span>让游戏进程优先使用指定核心</span></div>',
      '    <div class="m271-feature">' + SVG_WAVE +
      '      <b>后台优先级</b><span>调整游戏进程在系统中的调度优先级</span></div>',
      '    <div class="m271-feature">' + SVG_UNDO +
      '      <b>退出自动还原</b><span>停止加速后还原对这些进程的调整</span></div>',
      '  </div>',
      '  <div class="m271-fine">',
      '    <span class="m271-warn">Windows 10 2004 及以上；部分安全软件可能拦截，请自行判断是否放行。</span>',
      '    <span>加速引擎基于开源项目 PAVIS（' + esc(REPO) + '，GPL-3.0，作者 bdth）改造：' +
      'XCL 调整了配色、标题、设置存放位置，关闭自更新，并去掉官网/捐赠、鸣谢/关于和 AI 调优入口；原生面板改为内嵌，调度逻辑保持原样。</span>',
      '  </div>',
      '</div>'
    ].join('');
    return card;
  }

  /* 首次使用前的来源说明；返回 Promise<boolean>（true = 同意并继续） */
  function askConsent() {
    var seen = '';
    try { seen = localStorage.getItem(LS_CONSENT) || ''; } catch (e) { /* 隐私模式 */ }
    if (seen) return Promise.resolve(true);

    return new Promise(function (resolve) {
      var mask = doc.createElement('div');
      mask.className = 'm271-mask';
      mask.id = MODAL_ID;
      mask.innerHTML = [
        '<div class="m271-modal" role="dialog" aria-modal="true" aria-labelledby="m271MTitle">',
        '  <h3 id="m271MTitle">' + SVG_BOLT + '启用内置游戏加速</h3>',
        '  <p>游戏加速由开源项目 <b>PAVIS</b>（上游 Pavise）提供，已经随启动器一起安装好，' +
        '不需要再单独下载。启用后它的原生面板会嵌在本页，不会弹独立窗口；退出加速即停止。</p>',
        '  <dl>',
        '    <dt>来源</dt><dd>' + esc(REPO) + '（内置分发）</dd>',
        '    <dt>作者</dt><dd>bdth</dd>',
        '    <dt>许可证</dt><dd>GPL-3.0</dd>',
        '    <dt>权限</dt><dd>性能页普通权限；每次进入设置页会以管理员权限启动引擎</dd>',
        '  </dl>',
        '  <div class="m271-note">XCL 只调整了它的配色与设置存放位置以统一观感，调度逻辑保持原样；' +
        '调整只作用于游戏进程，退出加速后自动还原。部分安全软件可能拦截该程序，请自行判断是否放行。</div>',
        '  <div class="m271-mft">',
        '    <button type="button" data-act="cancel">暂不启用</button>',
        '    <button type="button" class="m271-go" data-act="ok">同意并启用</button>',
        '  </div>',
        '</div>'
      ].join('');

      function close(ok) {
        try { mask.remove(); } catch (e) { /* ignore */ }
        doc.removeEventListener('keydown', onKey, true);
        resolve(ok);
      }
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); close(false); }
      }
      mask.addEventListener('click', function (e) {
        if (e.target === mask) { close(false); return; }
        var b = e.target.closest && e.target.closest('[data-act]');
        if (!b) return;
        var act = b.getAttribute('data-act');
        if (act === 'cancel') { close(false); return; }
        if (act === 'ok') {
          try { localStorage.setItem(LS_CONSENT, String(Date.now())); } catch (e2) { /* ignore */ }
          close(true);
        }
      });
      doc.addEventListener('keydown', onKey, true);
      doc.body.appendChild(mask);
    });
  }

  /* ------------------------------------------------------------------ *
   * 渲染
   * ------------------------------------------------------------------ */
  function setMsg(text, kind) {
    var el = byId('m271Msg');
    if (!el) return;
    el.className = 'm271-msg' + (text ? ' show' : '') + (kind ? ' ' + kind : '');
    el.textContent = text || '';
  }

  function render() {
    var main = byId('m271Main');
    var pill = byId('m271Pill');
    var pillTxt = byId('m271PillTxt');
    var sub = byId('m271Sub');
    var box = byId('m271Status');
    var title = byId('m271StatusTitle');
    var hint = byId('m271StatusHint');
    if (!main || !pill || !box) return;

    var st = state.status || {};
    var installed = !!st.installed;
    var running = !!st.running;

    box.classList.toggle('is-on', running);
    if (sub) sub.textContent = '内置 PAVIS 引擎 · 随安装包装好，无需下载' +
      (installed && st.version && st.version !== '未知' ? ' · v' + st.version : '');

    if (!bridgeReady()) {
      main.disabled = true;
      main.textContent = '仅桌面版可用';
      main.className = 'm271-btn';
      if (title) title.textContent = '仅桌面版可用';
      if (hint) hint.textContent = '网页预览里没有进程管理能力';
      pill.className = 'm271-pill is-off';
      if (pillTxt) pillTxt.textContent = '不可用';
      return;
    }

    if (running) {
      if (title) title.textContent = '加速中';
      if (hint) hint.textContent = '引擎正在运行，游戏进程的 CPU 与优先级由它调度' +
        (st.pids && st.pids.length ? ' · PID ' + st.pids.join(', ') : '');
    } else if (installed) {
      if (title) title.textContent = '未启动';
      if (hint) hint.textContent = '引擎已就绪，点下方按钮开始加速';
    } else {
      if (title) title.textContent = '组件缺失';
      if (hint) hint.textContent = '安装包里没找到内置加速引擎，建议重新运行安装程序修复';
    }

    if (state.busy) {
      main.disabled = true;
      main.textContent = '正在启用…';
      main.className = 'm271-btn m271-primary m271-cta';
    } else if (!installed) {
      main.disabled = false;
      main.textContent = '启用加速';
      main.className = 'm271-btn m271-primary m271-cta';
    } else if (running) {
      main.disabled = false;
      main.textContent = state.elevatedStop ? '以管理员停止' : '停止加速';
      main.className = 'm271-btn m271-danger m271-cta';
    } else {
      main.disabled = false;
      main.textContent = '启动加速';
      main.className = 'm271-btn m271-primary m271-cta';
    }

    pill.className = 'm271-pill ' + (running ? 'is-on' : installed ? '' : 'is-off');
    if (pillTxt) pillTxt.textContent = running ? '加速中' : installed ? '已就绪' : '未安装';
  }

  function setProgress(percent, tail) {
    var box = byId('m271Prog');
    var fill = byId('m271Fill');
    var pct = byId('m271Pct');
    if (!box) return;
    if (percent == null) { box.hidden = true; return; }
    box.hidden = false;
    var v = Math.max(0, Math.min(100, Math.round(percent)));
    if (fill) fill.style.width = v + '%';
    if (pct) pct.textContent = tail ? v + '% · ' + tail : v + '%';
  }

  /* ------------------------------------------------------------------ *
   * 原生面板内嵌：渲染层只给 CSS 像素矩形，主进程换算成物理像素
   * ------------------------------------------------------------------ */
  function embedRect() {
    var host = byId('m271EmbedHost');
    if (!host || typeof host.getBoundingClientRect !== 'function') return null;
    if (!host.offsetParent) return null;
    var r = host.getBoundingClientRect();
    if (r.width < 80 || r.height < 80) return null;
    /* Win32 SetWindowPos 用物理像素，Electron 页面给的是 CSS 像素 */
    var dpr = Number(window.devicePixelRatio) || 1;
    var rect = {
      left: Math.round(r.left * dpr), top: Math.round(r.top * dpr),
      width: Math.round(r.width * dpr), height: Math.round(r.height * dpr)
    };
    window.__xclPavisEmbedRect = rect;
    try { localStorage.setItem('mc.pavisEmbedRect', JSON.stringify(rect)); } catch (e) { /* ignore */ }
    return rect;
  }
  function launchOptions(extra) {
    var o = Object.assign({}, extra || {});
    var rect = embedRect();
    if (rect) o.embed = rect;
    return o;
  }
  var syncTimer = 0;
  function syncEmbed() {
    if (syncTimer) return;
    syncTimer = setTimeout(function () {
      syncTimer = 0;
      var rect = embedRect(); /* 即使未启动也记录坐标，供设置页提权重启复用 */
      if (!bridgeReady() || !rect) return;
      var st = state.status || {};
      if (!st.running) return;
      bridge('pavise:embed', rect).catch(function () {});
    }, 160);
  }

  /* ------------------------------------------------------------------ *
   * 动作
   * ------------------------------------------------------------------ */
  function refresh() {
    if (state.loading || state.busy || !bridgeReady()) return Promise.resolve();
    state.loading = true;
    return bridge('pavise:status', {}).then(function (r) {
      state.loading = false;
      if (!r) { render(); return; }
      if (!r.ok) {
        setMsg('读取状态失败：' + (r.error || '未知错误'), 'bad');
        render();
        return;
      }
      state.status = r.data || {};
      if (!state.status.running) state.elevatedStop = false;
      render();
    });
  }

  function doInstall() {
    if (state.busy) return;
    askConsent().then(function (ok) {
      if (!ok) return;
      state.busy = true;
      state.elevatedStop = false;
      setMsg('正在启用内置加速引擎…');
      setProgress(0);
      render();

      bridge('pavise:install', {}).then(function (r) {
        state.busy = false;
        setProgress(null);
        if (!r || !r.ok) {
          var code = (r && r.code) || '';
          var msg = (r && r.error) || '启用失败，请重新运行安装程序';
          if (code === 'not-bundled') msg = '安装包里没找到内置加速组件，请重新运行安装程序修复';
          setMsg(msg, 'bad');
          render();
          return;
        }
        state.status = r.data || {};
        state.status.running = !!state.status.running;
        setMsg('加速引擎已就绪' + (state.status.version ? ' v' + state.status.version : '') +
          '，点「启动加速」开始', 'ok');
        render();
      });
    });
  }

  function doLaunch() {
    setMsg('正在启动加速引擎…');
    bridge('pavise:launch', launchOptions()).then(function (r) {
      if (!r || !r.ok) {
        var code = (r && r.code) || '';
        if (code === 'elevation-denied' || code === 'uac-denied') {
          setMsg('系统要求管理员权限，但你取消了授权，加速没有启动。', 'bad');
        } else if (code === 'not-bundled' || code === 'not-installed') {
          setMsg('安装包里没找到内置加速组件，请重新运行安装程序修复。', 'bad');
        } else {
          setMsg((r && r.error) || '启动失败，请稍后重试', 'bad');
        }
        return refresh();
      }
      state.status = Object.assign({}, state.status, { installed: true, running: true, pids: (r.data && r.data.pids) || [] });
      setMsg('加速已开启。游戏启动后会自动调整它的 CPU 亲和性与后台优先级，退出加速即还原。', 'ok');
      render();
      setTimeout(function () { syncEmbed(); refresh(); }, 1500);
    });
  }

  function doStop() {
    var elevated = state.elevatedStop;
    setMsg(elevated ? '正在请求管理员权限以结束加速进程…' : '正在结束加速进程…');
    bridge('pavise:stop', { elevated: elevated }).then(function (r) {
      if (!r || !r.ok) {
        var code = (r && r.code) || '';
        if (code === 'need-admin') {
          state.elevatedStop = true;
          setMsg('加速引擎以管理员权限运行，需要再确认一次管理员授权才能结束它。请再点一次按钮。', 'bad');
          render();
          return;
        }
        if (code === 'elevation-denied') {
          setMsg('已取消管理员授权，加速进程仍在运行。', 'bad');
          return refresh();
        }
        setMsg((r && r.error) || '停止失败，请在任务管理器里结束 XCL-GameBoost.exe', 'bad');
        return refresh();
      }
      state.elevatedStop = false;
      state.status = Object.assign({}, state.status, { running: false, pids: [] });
      setMsg('已停止加速，游戏进程的 CPU 亲和性与优先级已还原。', 'ok');
      render();
    });
  }

  function onMainClick() {
    var st = state.status || {};
    if (!bridgeReady()) return;
    if (state.busy) return;
    if (!st.installed) { doInstall(); return; }
    if (st.running) { doStop(); return; }
    doLaunch();
  }

  /* ------------------------------------------------------------------ *
   * 下载进度（兼容旧通道；内置版实际上没有下载步骤）
   * ------------------------------------------------------------------ */
  function subscribe() {
    if (!window.FMBridge || typeof window.FMBridge.on !== 'function') return;
    try {
      window.FMBridge.on('pavise:progress', function (info) {
        if (!info) return;
        var phase = info.phase || '';
        if (phase === 'done') { setProgress(100, '完成'); return; }
        if (!state.busy) return;
        var tail = '';
        if (phase === 'download' && info.total) {
          tail = fmtMB(info.received) + ' / ' + fmtMB(info.total);
        } else if (info.version) {
          tail = info.version;
        }
        setProgress(info.percent || 0, tail);
        if (info.message) setMsg(info.message);
      });
    } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------------ *
   * 挂载：只在左侧「性能」页
   * ------------------------------------------------------------------ */
  function pane() {
    return byId(WRAP_ID) || byId(PAGE_ID);
  }

  function mount() {
    var host = pane();
    if (!host) return false;
    injectCss();

    var card = byId(CARD_ID);
    if (card) {
      if (card.parentNode !== host) host.appendChild(card);
      return true;
    }

    card = buildCard();
    host.appendChild(card);

    byId('m271Main').addEventListener('click', onMainClick);
    byId('m271Refresh').addEventListener('click', function () {
      setMsg('');
      refresh();
    });

    render();
    refresh();
    return true;
  }

  /* 进入「性能」页才拉起一次：打开启动器本身不预热 */
  function autoLaunchOnEnter() {
    if (state.autoDone || !bridgeReady() || state.busy) return;
    state.autoDone = true;
    bridge('pavise:status', {}).then(function (r) {
      if (!r || !r.ok) return;
      var st = r.data || {};
      state.status = st;
      if (!st.installed || st.running) { render(); return; }
      setMsg('正在启动加速引擎…');
      render();
      bridge('pavise:launch', launchOptions()).then(function (r2) {
        if (!r2 || !r2.ok) {
          var code = (r2 && r2.code) || '';
          if (code === 'elevation-denied' || code === 'uac-denied') {
            setMsg('系统要求管理员权限，但你取消了授权，加速没有启动。', 'bad');
          } else {
            setMsg((r2 && r2.error) || '启动失败，可点「启动加速」重试', 'bad');
          }
          return refresh();
        }
        state.status = Object.assign({}, state.status, { installed: true, running: true });
        setMsg('加速已开启。游戏启动后会自动调整它的 CPU 亲和性与后台优先级，退出加速即还原。', 'ok');
        render();
        setTimeout(function () { syncEmbed(); refresh(); }, 1500);
      });
    });
  }

  var lastVisible = null;
  /* 每秒只做一次轻判断（读 offsetParent）；状态对表仍是 12 秒低频刷新 */
  function watch() {
    var host = pane();
    if (!host) return;
    var visible = !doc.hidden && host.offsetParent !== null;
    if (!byId(CARD_ID)) { mount(); return; }
    if (lastVisible === null) {
      lastVisible = visible; /* 首次只记录：启动器一开就停在本页时不算切换进来 */
      return;
    }
    if (visible && !lastVisible) {
      refresh();
      syncEmbed(); /* 记录当前占位区坐标，供设置页提权重启复用 */
      autoLaunchOnEnter();
    }
    lastVisible = visible;
  }

  function tick() {
    var host = pane();
    if (!host) return;
    var visible = !doc.hidden && host.offsetParent !== null;
    if (visible && !state.busy && !state.loading) refresh();
  }

  function boot() {
    mount();
    var tries = 0;
    var retry = function () {
      if (byId(CARD_ID) || !pane()) return;
      if (mount()) return;
      if ((tries++ | 0) < 40) setTimeout(retry, 200);
    };
    retry();
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
  setTimeout(boot, 600);
  setTimeout(boot, 1400);
  setTimeout(boot, 3200);
  subscribe();
  window.addEventListener('resize', syncEmbed);
  window.addEventListener('scroll', syncEmbed, true);
  if ('ResizeObserver' in window) {
    try {
      new ResizeObserver(syncEmbed).observe(byId('m271EmbedHost') || doc.body);
    } catch (e) { /* 老版本浏览器忽略 */ }
  }
  setInterval(watch, 1000);
  setInterval(tick, 12000);
  doc.addEventListener('visibilitychange', function () {
    if (!doc.hidden) refresh();
  });
})();
