/**
 * 卸载窗口的 preload（contextIsolation 开，只暴露四个方法 + 事件订阅）。
 * 界面本身是原样搬过来的 index.html，不改它的逻辑：
 * 同目录的 bridge.js 会在渲染进程里补一个 window.pywebview.api 适配层。
 */

'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('xcl', {
  boot: () => ipcRenderer.invoke('xcl-uninstall:boot'),
  uninstall: () => ipcRenderer.invoke('xcl-uninstall:uninstall'),
  close: () => ipcRenderer.invoke('xcl-uninstall:close'),
  minimize: () => ipcRenderer.invoke('xcl-uninstall:minimize'),

  /** 订阅宿主事件；返回取消订阅函数。msg = {event, data} */
  onEvent: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_evt, msg) => {
      try {
        cb(msg);
      } catch (e) {
        /* 渲染侧出错不影响后续事件 */
      }
    };
    ipcRenderer.on('xcl-uninstall:event', handler);
    return () => ipcRenderer.removeListener('xcl-uninstall:event', handler);
  },
});
