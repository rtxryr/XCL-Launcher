/**
 * 渲染进程适配层：让原样搬过来的界面不用改一行代码。
 *
 * 原界面是给 pywebview 写的，只认两样东西：
 *   window.pywebview.api.boot/uninstall/close/minimize   （它 call('xxx') 里取）
 *   window.__xclEvent({event, data})                      （宿主推事件）
 * 这里把 window.xcl（preload 暴露的）垫成上面两样，再补发一次 pywebviewready
 * 让它的启动逻辑（call('boot')）照常触发。
 */

(function () {
  var api = {
    boot: function () { return window.xcl.boot(); },
    uninstall: function () { return window.xcl.uninstall(); },
    close: function () { return window.xcl.close(); },
    minimize: function () { return window.xcl.minimize(); },
  };

  window.pywebview = { api: api };

  window.xcl.onEvent(function (msg) {
    if (typeof window.__xclEvent === 'function') window.__xclEvent(msg);
  });

  /* 页面脚本在本文件之后解析，所以延到本轮解析结束再发 ready */
  setTimeout(function () {
    window.dispatchEvent(new Event('pywebviewready'));
  }, 0);
})();
