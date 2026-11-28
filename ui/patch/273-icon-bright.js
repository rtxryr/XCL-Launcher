/* ------------------------------------------------------------------
 * patch/273-icon-bright.js — 品牌图标提亮
 *
 * 现象：侧栏左上角那枚 XCL 方块在当前几个主题色下发闷，深色主题下尤其明显
 *       （--accent 本身就是中低明度色，直接当图标色用会显得脏）。
 *
 * 做法：不动 --accent（改它会连带按钮、描边、进度条一起变色），
 *       只给「图标宿主」叠一层 filter 提亮。深色主题给得多一点，
 *       浅色主题给得少一点，避免白底上过曝。
 *
 * 作用域：只命中 rail 品牌标 / 关于页 logo / 引导页品牌标 / 右下角工具栏品牌标。
 *         其余图标（导航项、按钮内图标）不受影响。
 * ------------------------------------------------------------------ */
(function () {
  'use strict';

  var STYLE_ID = 'patch-273-style';
  if (document.getElementById(STYLE_ID)) return;

  /* 深色系主题：dark 本体 + 三套深色渐变 */
  var DARK_THEMES = ['dark', 'grad-aurora', 'grad-plasma', 'grad-ocean'];

  var css = [
    /* 基准：浅色主题下轻微提亮，让图标从背景里跳出来 */
    '.rail .logo svg,',
    '.ab-logo svg,',
    '#p50Card .p50-brand svg,',
    '#wbarLogo,',
    '#m200Dock .m200-brand {',
    '  filter: brightness(1.1) saturate(1.04);',
    '  transition: filter calc(.3s * var(--anim-k, 1));',
    '}',

    /* 深色主题：提亮更多，顺带压一点点饱和，避免高亮后发荧光 */
    'html[data-theme="dark"] .rail .logo svg,',
    'html[data-theme="dark"] .ab-logo svg,',
    'html[data-theme="dark"] #p50Card .p50-brand svg,',
    'html[data-theme="dark"] #wbarLogo,',
    'html[data-theme="dark"] #m200Dock .m200-brand {',
    '  filter: brightness(1.32) saturate(.98);',
    '}'
  ].join('\n');

  /* 三套深色渐变主题单独生成，避免手抄一遍 */
  for (var i = 0; i < DARK_THEMES.length; i++) {
    var t = DARK_THEMES[i];
    if (t === 'dark') continue;
    css += '\n' + [
      'html[data-theme="' + t + '"] .rail .logo svg,',
      'html[data-theme="' + t + '"] .ab-logo svg,',
      'html[data-theme="' + t + '"] #p50Card .p50-brand svg,',
      'html[data-theme="' + t + '"] #wbarLogo,',
      'html[data-theme="' + t + '"] #m200Dock .m200-brand {',
      '  filter: brightness(1.3) saturate(.98);',
      '}'
    ].join('\n');
  }

  var st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = css;
  (document.head || document.documentElement).appendChild(st);
})();
