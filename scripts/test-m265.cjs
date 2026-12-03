/** 验证 265 单层内存提示卡：注入补丁源码并暴露内部函数，用假数据渲染（不真的结束进程） */
const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 9333);
const OUT = process.argv[3] || 'D:/workbuddy数据/2026-11-06-18-38-00/_work/shots116';
let SRC = fs.readFileSync(path.join(__dirname, '..', 'ui/patch/265-memopt.js'), 'utf8');

/* 把 IIFE 的收尾改成先挂出内部函数，方便验证 */
/* 测试专用：让 bridge() 走假数据，避免真的去查/结束系统进程 */
SRC = SRC.replace(
  'return Promise.resolve(window.FMBridge.invoke(ch, p || {})).catch',
  'if (window.__fakeInvoke) return Promise.resolve(window.__fakeInvoke(ch, p || {}));\n    return Promise.resolve(window.FMBridge.invoke(ch, p || {})).catch'
);

const tail = SRC.lastIndexOf('})();');
SRC = SRC.slice(0, tail) +
  '  window.__m265 = { alarm: showAlarm, result: showResult, dismiss: dismissCard };\n' +
  SRC.slice(tail);

(async () => {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && /desktop-app/.test(t.url || ''));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const pend = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise((res) => {
    const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params }));
  });
  const ev = async (x) => {
    const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true });
    if (r.result && r.result.exceptionDetails) {
      const ex = r.result.exceptionDetails;
      return 'ERR ' + (ex.exception && (ex.exception.description || ex.exception.value));
    }
    return r.result && r.result.result ? r.result.result.value : r.result;
  };
  const shot = async (name) => {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(s.result.data, 'base64'));
    console.log('shot', name);
  };

  await send('Page.enable');

  console.log('inject:', await ev(`(function(){
    try {
      window.__xclPatch265 = false;
      localStorage.setItem('mc.memOpt','on');
      localStorage.removeItem('mc.memOptSnooze');
      window.__fakeInvoke = function (ch) {
        if (ch === 'mem:candidates') return { ok: true, data: [
          { pid: 1, name: 'WeChatAppEx', memMB: 486 },
          { pid: 2, name: 'QQPCTray', memMB: 375 },
          { pid: 3, name: 'Tabbit Browser', memMB: 312 },
          { pid: 4, name: 'Ditto', memMB: 96 },
          { pid: 5, name: 'Updater', memMB: 58 }
        ] };
        if (ch === 'mem:cleanup') return { ok: true, data: { killed: [1, 2], freedMB: 812 } };
        if (ch === 'mem:status') return { ok: true, data: { freeMB: 2400, totalMB: 15900, ratio: 0.15 } };
        return null;
      };
      ${SRC}
      return typeof window.__m265;
    } catch (e) { return 'THROW ' + e.message; }
  })()`));

  console.log('alarm:', await ev(`(function(){
    try { window.__m265.alarm({ freeMB: 2400, totalMB: 15900 }); return 'ok'; }
    catch (e) { return 'THROW ' + e.message; }
  })()`));

  await new Promise((r) => setTimeout(r, 3200));
  console.log(await ev(`JSON.stringify({
    pop: !!document.querySelector('.m265-pop'),
    rows: document.querySelectorAll('.m265-pop .m265-row').length,
    okText: (document.querySelector('.m265-pop [data-act=ok]')||{}).textContent,
    dock: getComputedStyle(document.getElementById('m200Dock')).opacity
  })`));
  await shot('07-mem-card');

  /* 只切结果态，不真的清理进程 */
  console.log('result:', await ev(`(function(){
    try { window.__m265.result(812, 2); return 'ok'; }
    catch (e) { return 'THROW ' + e.message; }
  })()`));
  await new Promise((r) => setTimeout(r, 500));
  console.log(await ev(`JSON.stringify({
    text: (document.querySelector('.m265-pop')||{}).innerText,
    toasts: document.querySelectorAll('.m265-toast').length
  })`));
  await shot('08-mem-result');

  await new Promise((r) => setTimeout(r, 4800));
  console.log('after 5s pop =', await ev(`!!document.querySelector('.m265-pop')`));

  /* 收尾：关掉测试用的开关，避免真触发告警 */
  await ev(`(function(){ try{localStorage.setItem('mc.memOpt','off');}catch(e){} return 1; })()`);
  ws.close();
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
