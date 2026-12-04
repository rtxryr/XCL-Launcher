/* ------------------------------------------------------------------
 * patch/266-perf-live.js — 侧栏「性能」入口 + 独立页面骨架
 *
 * 1.2.4 起这一栏不再是「实时 CPU / 内存曲线」：曲线卡与采样定时器已整体
 * 取消，页面本体改为内置的游戏加速面板（内容由 271-game-boost.js 渲染）。
 * 本文件只负责：
 *   1) 左侧 rail 的「性能」按钮（图标改成更直观的加速闪电 + 速度线）
 *   2) #page-perf 页面骨架与 #perfBoostWrap 容器
 *   3) 动态按钮的导航绑定（index.html 的 go() 只绑定加载时已存在的按钮）
 *
 * 加速引擎仍是随安装包内置的 PAVIS 改造版；只在切进本页时才按需拉起。
 * ------------------------------------------------------------------ */
(function () {
  'use strict';

  if (window.__xclPatch266) return;
  window.__xclPatch266 = true;

  var doc = document;
  var RAIL_ID = 'railPerf';
  var PAGE_ID = 'page-perf';
  var WRAP_ID = 'perfBoostWrap';

  /* 闪电 + 左侧速度线：比原来的柱状图更明确地指向「加速」，纯内联 SVG */
  var RAIL_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M4.6 8.2h3.2M3.6 12h2.6M4.6 15.8h3.2"/>' +
    '<path d="M13.8 2.9 8.1 12.4h4.1l-1.1 8.4 6.1-10.8h-4.3l.9-7.1Z"/>' +
    '</svg>';

  function $(s, r) { return (r || doc).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || doc).querySelectorAll(s)); }

  function railBtn(page) {
    return $('.rail-btn[data-page="' + page + '"]');
  }

  /* 复刻 index.html 闭包内的 go()：动态按钮拿不到它的绑定 */
  function showPerf() {
    try {
      $$('.rail-btn[data-page]').forEach(function (x) {
        x.classList.toggle('active', x.id === RAIL_ID);
      });
      $$('.page').forEach(function (p) {
        p.classList.toggle('active', p.id === PAGE_ID);
      });
      var lbl = doc.getElementById('pageLabel');
      if (lbl) lbl.textContent = 'Game Boost';
      var pages = doc.getElementById('pages');
      if (pages && pages.scrollTo) pages.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) { console.warn('[patch 266] nav', e); }
  }

  function buildPage() {
    if (doc.getElementById(PAGE_ID)) return true;
    var pages = doc.getElementById('pages');
    if (!pages) return false;
    var sec = doc.createElement('section');
    sec.className = 'page';
    sec.id = PAGE_ID;
    sec.innerHTML =
      '<style>#' + PAGE_ID + '{max-width:var(--content-max)}</style>' +
      '<div class="sec-head" style="margin-top:2px">' +
      '  <h2>游戏加速</h2>' +
      '</div>' +
      '<div id="' + WRAP_ID + '"></div>';
    pages.appendChild(sec);
    return true;
  }

  function buildRail() {
    if (doc.getElementById(RAIL_ID)) return true;
    var notices = railBtn('notices');
    if (!notices || !notices.parentNode) return false;
    var b = doc.createElement('button');
    b.className = 'rail-btn';
    b.type = 'button';
    b.id = RAIL_ID;
    b.setAttribute('data-page', 'perf');
    b.setAttribute('aria-label', '性能 · 游戏加速');
    b.innerHTML =
      '<span class="rb-ico">' + RAIL_ICON + '</span>' +
      '<span class="rb-label">性能</span>' +
      '<span class="rail-pop">' +
        '<span class="pop-t">' + RAIL_ICON + '游戏加速</span>' +
        '<span class="pop-d">内置加速引擎 · 游戏进程 CPU 与优先级调度</span>' +
      '</span>';
    b.addEventListener('click', function (e) {
      try { e.preventDefault(); } catch (err) {}
      showPerf();
    });
    notices.parentNode.insertBefore(b, notices.nextSibling);
    return true;
  }

  function boot() {
    buildPage();
    if (buildRail()) return;
    var n = 0;
    var retry = function () {
      if (buildRail()) return;
      if ((n++ | 0) < 40) setTimeout(retry, 200);
    };
    retry();
  }

  window.__m266ShowPerf = showPerf;

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
  window.addEventListener('load', function () { buildPage(); boot(); });
  setTimeout(boot, 600);
})();
