/* ------------------------------------------------------------------
 * patch/272-squircle.js — 全局连续曲率圆角（squircle）
 *
 * 目标：把全站「圆弧形」圆角换成 iOS / macOS 那种连续曲率（超椭圆）圆角。
 *
 * 做法：
 *   · 只改形状，不改配色：注入一段 <style>，给已知的圆角宿主统一
 *     corner-shape: squircle。半径不逐条重写，继续吃 index.html 里的
 *     --r-s / --r-m / --r-l / --r-xl / --r-2xl（230 号「界面圆角」滑杆
 *     写的就是这几个变量），所以用户调圆角、换主题、深浅色都自动跟随。
 *   · 一键开服（#fmsdMain）原本是胶囊（--r-pill:999px）；「MC 像素风」
 *     （html[data-mc="on"]，默认开启）又把它压到 2px。两种情况下都看不到
 *     14px 的圆角，这里单独钉成 min(14px, --r-m)，形状同样走 squircle。
 *   · 能力探测：CSS.supports('corner-shape','squircle')。不支持（Chromium
 *     < 139）时整个补丁静默退出，一个字节的样式都不注入，页面保持原样。
 *     注意 Chromium 把「默认圆角」序列化成 superellipse(1)，squircle 是
 *     superellipse(2)，判断支持与否只能靠 CSS.supports，不能读计算值。
 *   · 开关：localStorage mc.squircle = 'off' → 不启用；运行中改这个键
 *     （其它窗口写入触发 storage 事件）会即时启用 / 撤销。
 *   · 两处让路：MC 像素风刻意压到 0 / 2px 的少数构件（.fmsd-status、
 *     .fmsd-cell 等）半径太小，squircle 在上面本来就看不出差别，不去
 *     改它们的半径；html[data-radius="sharp"] 是 230 号把圆角调到 0 的
 *     结果，那种情况下也不碰半径，避免把用户主动选的直角改成圆角。
 *   · 不加任何过渡：corner-shape 本身不可动画，半径在首帧就是终值，
 *     没有动画就没有「无动效时要不要过渡」的问题（含 data-motion="off"）。
 * ------------------------------------------------------------------ */
(function () {
  'use strict';

  var doc = document;
  var root = doc.documentElement;
  var STYLE_ID = 'patch-272-style';
  var ATTR = 'data-squircle';

  /* ---------------- 能力探测 / 开关 ---------------- */
  function supported() {
    try {
      return !!(window.CSS && typeof window.CSS.supports === 'function' &&
        window.CSS.supports('corner-shape', 'squircle'));
    } catch (e) { return false; }
  }
  function disabled() {
    try { return localStorage.getItem('mc.squircle') === 'off'; } catch (e) { return false; }
  }

  /* ---------------- 圆角宿主 ----------------
     只列真正会画圆角、且圆角半径有意义的容器。
     胶囊类（.tag / .chip-v / .inp / .ver-btn / .mini-btn / .btn-primary …）
     半径是 999px，squircle 在胶囊上等于没有任何变化，列进来只为以后
     有人把某个胶囊改回小圆角时形状还能自动跟上。 */
  var HOSTS = [
    /* 卡片 / 面板 / 弹层 */
    '.glass', '.list-card', '.dlg', '#m220Card', '.nt-card', '.nt-fs-card', '.nt-bn',
    '.vcard', '.fms-card', '.va-card', '.fmp-panel', '.fbp-card', '.m100-glowable',
    /* 中小控件 */
    '.seg', '.rail-btn', '.opt-ico', '.inp', '.inp-sm', '.ver-btn', '.mini-btn',
    '.btn-primary', '.btn-ghost', '.tag', '.chip-v', '.kbd', '.avatar',
    /* 补丁自己建的块 */
    '.m220-preview', '.m220-btns button', '.m220-cd-x', '.m230-presets button',
    /* 兜底：类名里带 card 的（以后新加的卡不用再回来登记） */
    '[class*="card"]', '[class*="Card"]',
    /* 表单原语 */
    'button', 'input', 'select', 'textarea'
  ];

  function inject() {
    if (doc.getElementById(STYLE_ID)) return;
    var css = [
      /* 形状：统一连续曲率。半径继续由 --r-* 决定，这里一个字都不改。
         MC 像素风不排除：它只是把个别构件压成直角（半径 0～2px），
         squircle 在这些地方本来就看不出差别，排除反而让全站形状不统一。 */
      'html[' + ATTR + '="on"] :is(' + HOSTS.join(',') + '){',
      '  corner-shape: squircle;',
      '}',

      /* 一键开服：平时是 999px 胶囊，MC 像素风下被压成 2px，两种都看不到
         14px 圆角，这里统一钉成 14px 的方块按钮。
         圆角上限取 min(14px, --r-m)：230 号把圆角拉到 0（直角）时
         --r-m 会掉到 2px，这里跟着退回 2px，不跟用户的设置对着干。
         用户选「大圆角 / 超圆」时 --r-m 大于 14px，min() 仍然封在 14px，
         按钮不会胖成一个蛋。 */
      'html[' + ATTR + '="on"]:not([data-radius="sharp"])',
      '  .fmsd .fmsd-main#fmsdMain{',
      '  border-radius: min(14px, var(--r-m, 16px));',
      '  corner-shape: squircle;',
      '}',

      /* 同一排的次要按钮（重启）等高并排，形状跟着主按钮走，不然一个圆一个方 */
      'html[' + ATTR + '="on"]:not([data-radius="sharp"])',
      '  .fmsd .fmsd-sub-btn#fmsdRestart{',
      '  border-radius: min(14px, var(--r-m, 16px));',
      '  corner-shape: squircle;',
      '}'
    ].join('\n');
    var st = doc.createElement('style');
    st.id = STYLE_ID;
    st.setAttribute('data-patch', '272');
    st.textContent = css;
    (doc.head || root).appendChild(st);
  }

  function enable() {
    inject();
    if (root.getAttribute(ATTR) !== 'on') root.setAttribute(ATTR, 'on');
  }

  function disable() {
    if (root.getAttribute(ATTR) !== null) root.removeAttribute(ATTR);
    var st = doc.getElementById(STYLE_ID);
    if (st && st.parentNode) st.parentNode.removeChild(st);
  }

  function apply() {
    if (!supported() || disabled()) { disable(); return; }
    enable();
  }

  apply();

  /* 别的窗口改 mc.squircle（或整体清空 localStorage）时同步一次 */
  window.addEventListener('storage', function (e) {
    if (!e || e.key === null || e.key === 'mc.squircle') apply();
  });

  /* 调试 / 以后加设置项时可以直接调 */
  window.__m272squircle = {
    supported: supported,
    enable: enable,
    disable: disable,
    refresh: apply
  };
})();
