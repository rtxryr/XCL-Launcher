/** 截取单个元素的放大图：node scripts/shot-el.cjs <port> <selector> <out.png> [scale] */
const fs = require('fs');
const path = require('path');
const PORT = Number(process.argv[2] || 9333);
const SEL = process.argv[3];
const OUT = process.argv[4];
const SCALE = Number(process.argv[5] || 3);

(async () => {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && /index\.html/.test(t.url || ''));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id;
    const t = setTimeout(() => { pending.delete(i); rej(new Error('timeout ' + method)); }, 25000);
    pending.set(i, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: i, method, params }));
  });

  const r = await send('Runtime.evaluate', {
    expression: `(function(){var e=document.querySelector(${JSON.stringify(SEL)});if(!e)return null;var b=e.getBoundingClientRect();var p=document.getElementById('pages');return {x:b.left,y:b.top,w:b.width,h:b.height,st:p?p.scrollTop:0,left:p?p.getBoundingClientRect().left:0,top:p?p.getBoundingClientRect().top:0};})()`,
    returnByValue: true,
  });
  const b = r.result.result.value;
  if (!b) { console.log('NO ELEMENT'); process.exit(1); }
  const clip = { x: Math.round(Math.max(0, b.x)), y: Math.round(Math.max(0, b.y)), width: Math.round(b.w), height: Math.round(b.h), scale: SCALE };
  await send('Page.enable');
  const s = await send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: false });
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, Buffer.from(s.result.data, 'base64'));
  console.log('shot →', OUT, JSON.stringify(clip));
  ws.close(); process.exit(0);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
