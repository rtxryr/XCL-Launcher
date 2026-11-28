/* ------------------------------------------------------------------
 * patch/270-langseg.js — 设置页「启动语言」控件的水平位置修正
 *
 * 现象：设置 → 通用设置 → 游戏与启动 里，「启动语言」的两个按钮
 *      （简体中文 / 英语）被推到整行的最右端，与左侧标签之间空出
 *      六百多像素，看着像这一行整体没对齐；而它上一行「游戏窗口」的
 *      输入框、下一行「安装路径」的输入框都紧跟在标签后面。
 *
 * 原因：index.html 里给设置页写的
 *        #page-settings .form-row > .seg:last-child{margin-left:auto}
 *      本意是让「分段按钮组」和开关行共用一条右边线。但开关行实际
 *      各走各的（输入框撑满剩余宽度、开关另有偏移），这条右边线并
 *      没有真的对齐；而分段组宽度差别很大——JVM 回收器 219px、
 *      并行下载数 256px 撑着还行，启动语言只有 142px，被顶到最右边
 *      就显得孤立。同一行里"控件"和"标签"断成两截。
 *
 * 处理：只把 #langSeg 的自动外边距去掉，让它紧跟标签栏，与上下两行
 *      的输入框落在同一条竖线上。其余分段行（控件较宽、观感可以）
 *      保持原样，避免波及设置页其它区域。
 *
 * 优先级：#page-settings .form-row > #langSeg 是 2 个 ID + 1 个类，
 *      高于原规则的 1 个 ID + 2 个类 + 1 个伪类，无需 !important。
 * ------------------------------------------------------------------ */
(function () {
  'use strict';

  if (window.__xclPatch270) return;
  window.__xclPatch270 = true;

  var STYLE_ID = 'patch-270-style';
  if (document.getElementById(STYLE_ID)) return;

  var CSS =
    /* 设置页「启动语言」：取消靠右，跟标签栏排在一起 */
    '#page-settings .form-row > #langSeg{margin-left:0}' +
    /* 窄屏下标签栏会独占一行、控件落到第二行；这时 margin 归零正好
       让它左对齐，不用再单独写一条断点规则。 */
    '#page-settings .form-row > #langSeg{margin-inline-start:0}';

  var st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = CSS;
  (document.head || document.documentElement).appendChild(st);
})();
