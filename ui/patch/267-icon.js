/* ------------------------------------------------------------------
 * patch/267-icon.js — 品牌图标统一为矢量方块
 *
 * 需求（1.1.8 起只做这一件事）：
 *   把标题栏那枚 24×24 的 PNG 旧徽章换成矢量方块，并让标题栏 / 侧栏 /
 *   关于页 / 右下角工具栏 / 引导页四处的品牌标统一成同一枚图形。
 *
 *   早期版本还额外提供过一张「图标配色」设置卡（跟随主题 / 自定义颜色），
 *   现已下线：图标统一跟随 --accent，配色由「配色方案」统一决定。为了让
 *   老用户存过的自定义色不会再阴魂不散，启动时会把 mc.icon.mode /
 *   mc.icon.color / mc.icon.shape 三个键和 documentElement 上的内联
 *   --xcl-ic* 变量一起清掉，回落到主题色。
 *
 * 变量机制（保留）：
 *   · 全局只认一个变量 --xcl-ic（图标色），默认 var(--accent)，
 *     主题切换时 --accent 变了，图标自动跟着变，不用监听主题事件。
 *   · --xcl-ic-soft / --xcl-ic-line 是工具栏品牌块的底色与描边。
 *   · 侧栏 / 关于页 / 右下角工具栏 / 引导页的品牌标由 50 / 200 号补丁写入，
 *     它们可能比本补丁晚一点点执行，所以除了立即刷一遍，还留了一个
 *     轻量轮询兜底（只在图形对不上时才写 DOM，不会反复触发回流）。
 * ------------------------------------------------------------------ */
(function () {
  'use strict';
  var doc = document;
  var LS_MODE = 'mc.icon.mode';     /* 已下线：清掉 */
  var LS_COLOR = 'mc.icon.color';   /* 已下线：清掉 */
  var LS_SHAPE = 'mc.icon.shape';   /* 1.1.7 早期测试版遗留：清掉 */

  function $(s, r) { return (r || doc).querySelector(s); }

  /* ---------------- 图形：XCL 经典方块（等轴立方体 + 三条棱） ----------------
     和侧栏、关于页、工具栏一直在用的那枚完全一致，只是颜色跟着变量走。 */
  var ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<path d="M12 2.9 20.3 7.7v8.6L12 21.1 3.7 16.3V7.7Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>' +
    '<path d="M12 12 3.7 7.7M12 12l8.3-4.3M12 12v9.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" opacity=".85"/>' +
    '</svg>';

  /* ---------------- 颜色：一律回落到主题 ----------------
     以前这里按 localStorage 决定 custom / theme 两套值；卡片刻意下线后
     只剩「跟随主题」一种行为，顺带把老用户的自定义色擦干净。 */
  function resetColor() {
    var root = doc.documentElement;
    root.style.removeProperty('--xcl-ic');
    root.style.removeProperty('--xcl-ic-soft');
    root.style.removeProperty('--xcl-ic-line');
    root.setAttribute('data-ic', 'theme');
    try {
      localStorage.removeItem(LS_MODE);
      localStorage.removeItem(LS_COLOR);
      localStorage.removeItem(LS_SHAPE);
    } catch (e) {}
  }

  /* ---------------- 把图形铺到各个位置 ----------------
     容器里可能只有一枚 svg（.logo / .ab-logo / .m200-brand），
     也可能 svg 后面还跟着文字（引导页的 .p50-brand），所以只换 svg 本身。 */
  function paintInto(el) {
    if (!el) return;
    if (el.getAttribute('data-m267') === 'classic' && el.querySelector('svg')) return;
    var old = el.querySelector('svg');
    if (old) old.outerHTML = ICON_SVG;
    else el.innerHTML = ICON_SVG;
    el.setAttribute('data-m267', 'classic');
  }

  /* 标题栏那枚是 <img> + base64 PNG（旧橙色徽章），换成同尺寸 span */
  function swapWbar() {
    var el = doc.getElementById('wbarLogo');
    if (!el || el.tagName === 'SPAN') return;
    var span = doc.createElement('span');
    span.id = 'wbarLogo';
    span.className = el.className;
    span.setAttribute('role', 'img');
    span.setAttribute('aria-label', 'X Craft Launcher');
    if (el.parentNode) el.parentNode.replaceChild(span, el);
    else return;
    paintInto(span);
  }

  function paintAll() {
    swapWbar();
    paintInto($('#rail .logo'));
    paintInto($('.ab-logo'));
    paintInto($('#m200Dock .m200-brand'));
    paintInto($('#p50Card .p50-brand'));
    /* 引导页 / 其他位置如果也放了 logo 容器，一并带上 */
    var extra = doc.querySelectorAll('.onb-logo,.ob-logo');
    for (var i = 0; i < extra.length; i++) paintInto(extra[i]);
  }

  /* ---------------- 样式 ----------------
     只剩「变量回落 + 各处着色」。原来那一大坨 #m267Card 的卡片样式随卡片一起删。 */
  function injectCss() {
    if (doc.getElementById('patch-267-style')) return;
    var css = [
      /* 默认跟随主题；内联值已由 resetColor() 清掉，这里就是唯一来源 */
      'html{--xcl-ic:var(--accent);--xcl-ic-soft:var(--accent-soft);--xcl-ic-line:var(--accent-line)}',
      '.rail .logo svg,.ab-logo svg,#p50Card .p50-brand svg{color:var(--xcl-ic)}',
      '#m200Dock .m200-brand{color:var(--xcl-ic);border-color:var(--xcl-ic-line);',
      '  background:linear-gradient(150deg,var(--xcl-ic-soft),transparent)}',
      /* 标题栏图标：原来靠橙色辉光提亮，现在颜色自己带，辉光换成中性投影 */
      '#wbarLogo{display:inline-grid;place-items:center;color:var(--xcl-ic);',
      '  filter:drop-shadow(0 1px 3px rgba(0,0,0,.55))}',
      '#wbarLogo svg{width:24px;height:24px;display:block}'
    ].join('\n');
    var st = doc.createElement('style');
    st.id = 'patch-267-style';
    st.textContent = css;
    doc.head.appendChild(st);
  }

  function boot() {
    /* 颜色先落地：不进设置页也要生效 */
    resetColor();
    paintAll();
    /* 样式里只剩变量回落与各处着色，跟设置页无关，无条件注入 */
    injectCss();
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
  setTimeout(boot, 400);
  setTimeout(boot, 1200);

  /* 兜底：工具栏（200 号）建得晚、主题（205/210）可能重画 logo 容器 */
  var ticks = 0;
  var timer = setInterval(function () {
    ticks++;
    try { paintAll(); } catch (e) {}
    if (ticks > 40) clearInterval(timer);   /* 约 30 秒后收工 */
  }, 750);
})();
