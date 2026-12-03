/** 通过 CDP 驱动开发态启动器：切页 + 截图（仅用于本地验证） */
const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 9333);
const OUT = process.argv[3] || path.join(__dirname, 'shots');

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

(async () => {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && /desktop-app|index\.html/.test(t.url || ''));
  if (!page) throw new Error('没找到启动器页面');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });

  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch { return; }
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
  });

  function send(method, params = {}) {
    const mid = ++id;
    return new Promise((res) => {
      pending.set(mid, res);
      ws.send(JSON.stringify({ id: mid, method, params }));
    });
  }

  async function evalJs(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result && r.result.exceptionDetails) {
      console.log('EVAL ERR', JSON.stringify(r.result.exceptionDetails.exception || {}).slice(0, 300));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  }

  async function shot(name) {
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    if (!r.result || !r.result.data) { console.log('SHOT FAIL', name); return; }
    fs.mkdirSync(OUT, { recursive: true });
    const f = path.join(OUT, name + '.png');
    fs.writeFileSync(f, Buffer.from(r.result.data, 'base64'));
    console.log('shot →', f);
  }

  await send('Page.enable');
  await sleep(600);

  /* 1) 首页：看右下角工具栏 */
  await evalJs(`(function(){
    var b=document.querySelector('.rail-btn[data-page="home"]');
    if(b) b.click();
    var p=document.getElementById('pages'); if(p) p.scrollTop=0;
    return 1;
  })()`);
  await sleep(900);
  await shot('01-home-dock');

  /* 2) 性能设置页：看实时性能卡 + 内存优化卡 */
  await evalJs(`(function(){
    var s=document.querySelector('.rail-btn[data-page="settings"]');
    if(s) s.click();
    setTimeout(function(){
      var t=document.querySelector('#setSeg button[data-tab="perf"]');
      if(t) t.click();
      var p=document.getElementById('pages'); if(p) p.scrollTop=0;
    },260);
    return 1;
  })()`);
  await sleep(2600);
  await evalJs(`(function(){var p=document.getElementById('pages'); if(p) p.scrollTop=0; return 1;})()`);
  await sleep(300);
  await shot('02-perf-top');

  /* 3) 悬停提示：模拟 hover 最上面的按钮，检查提示条位置 */
  const box = await evalJs(`(function(){
    var d=document.getElementById('m200Dock');
    if(!d) return null;
    var btns=d.querySelectorAll('.m200-dock-btn');
    var r=btns[0].getBoundingClientRect();
    return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2),n:btns.length};
  })()`);
  console.log('dock', box);
  if (box) {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, button: 'none' });
    await sleep(350);
    await shot('03-dock-hover');
  }

  /* 4) 内存告警单层卡：直接调补丁内部入口不现实，这里用假数据走一遍渲染 */
  await evalJs(`(function(){
    try{
      if(window.FMBridge && !window.FMBridge.__stub){
        var orig=window.FMBridge.invoke.bind(window.FMBridge);
        window.FMBridge.invoke=function(ch,p){
          if(ch==='mem:candidates') return Promise.resolve({ok:true,data:[
            {pid:1001,name:'QQPCTray',mb:375,safe:true},
            {pid:1002,name:'WeChatApp',mb:420,safe:true},
            {pid:1003,name:'Notepad',mb:64,safe:false}
          ]});
          return orig(ch,p);
        };
      }
    }catch(e){}
    window.dispatchEvent(new Event('m265test'));
    return 1;
  })()`);

  const info = await evalJs(`(function(){
    return {
      dock: !!document.getElementById('m200Dock'),
      brand: !!document.querySelector('#m200Dock .m200-brand'),
      acts: document.querySelectorAll('.m200-dock-btn').length,
      perfCard: !!document.getElementById('m266Card'),
      cpu: (document.getElementById('m266Cpu')||{}).textContent,
      mem: (document.getElementById('m266Mem')||{}).textContent,
      memCard: !!document.getElementById('m265Card'),
      ver: (document.getElementById('aboutVer')||{}).textContent
    };
  })()`);
  console.log('STATE', JSON.stringify(info));

  ws.close();
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
