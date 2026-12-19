/* ------------------------------------------------------------------
 * patch/274-pavis-settings-launch.js — 每次进入「设置」页以管理员权限启动加速引擎
 *
 * 需求：打开设置页（不是性能页）时，用管理员权限把内置 PAVIS 引擎拉起来。
 * 只在「不可见 → 可见」的切换点触发一次，设置页内部切标签不会重复弹 UAC。
 * ------------------------------------------------------------------ */
(function () {
  'use strict';

  if (window.__xclPatch274) return;
  window.__xclPatch274 = true;

  /* 1.2.7 起加速引擎只从「性能」页拉起（patch/275-perf-hub.js），
     设置页不再有引擎入口；沿用旧的内嵌坐标会让原生面板浮在页面上，所以直接退出。 */
  if (window.__xclPerfHubV2) return;

  var doc = document;
  var PAGE_ID = 'page-settings';
  var lastVisible = null;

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
    t.style.cssText = 'position:fixed;right:22px;bottom:22px;z-index:9999;padding:10px 16px;' +
      'border-radius:14px;background:var(--panel-2,#222);color:var(--txt,#fff);' +
      'border:1px solid var(--stroke,#444);font-size:12px;max-width:320px';
    t.textContent = msg;
    doc.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 3200);
  }
  function visible() {
    var page = doc.getElementById(PAGE_ID);
    return !!(page && !doc.hidden && page.offsetParent !== null);
  }
  function savedRect() {
    if (window.__xclPavisEmbedRect) return window.__xclPavisEmbedRect;
    try {
      var raw = localStorage.getItem('mc.pavisEmbedRect');
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function launchElevated() {
    var payload = { elevated: true };
    var rect = savedRect();
    if (rect) payload.embed = rect;
    bridge('pavise:launch', payload).then(function (r) {
      if (!r || r.ok) return;
      var code = r.code || '';
      if (code === 'elevation-denied' || code === 'uac-denied') {
        toast('已取消管理员授权，加速引擎没有启动。');
      } else if (code !== 'not-bundled') {
        toast('加速引擎启动失败：' + (r.error || '未知错误'));
      }
    });
  }

  function watch() {
    var now = visible();
    if (lastVisible === null) { lastVisible = now; return; }
    if (now && !lastVisible) launchElevated();
    lastVisible = now;
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', function () { setTimeout(watch, 300); });
  else setTimeout(watch, 300);
  setInterval(watch, 700);
})();
