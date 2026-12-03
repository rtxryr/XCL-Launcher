/** 单步：执行可选表达式后截图。用法：node scripts/shot-once.cjs <port> <out.png> "<expr>" */
const fs = require('fs');
const path = require('path');
const PORT = Number(process.argv[2] || 9333);
const OUT = process.argv[3];
const EXPR = process.argv[4] || '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && /index\.html/.test(t.url || ''));
  if (!page) throw new Error('no page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id;
    const t = setTimeout(() => { pending.delete(i); rej(new Error('timeout ' + method)); }, 20000);
    pending.set(i, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: i, method, params }));
  });

  const r = await send('Runtime.evaluate', { expression: EXPR, awaitPromise: true, returnByValue: true });
  console.log('EVAL', JSON.stringify((r.result && r.result.result) ? r.result.result.value : r.result).slice(0, 400));
  await sleep(700);
  try {
    await send('Page.enable');
    await send('Page.bringToFront');
    await sleep(400);
    const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, Buffer.from(s.result.data, 'base64'));
    console.log('shot →', OUT);
  } catch (e) {
    console.log('SHOT FAIL', e.message);
  }
  ws.close();
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
