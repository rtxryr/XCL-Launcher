/** 在开发态页面里执行一段 JS 并打印结果：node scripts/ev.cjs 9333 "<expr>" */
const PORT = Number(process.argv[2] || 9333);
const EXPR = process.argv[3];

(async () => {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && /desktop-app|index\.html/.test(t.url || ''));
  if (!page) throw new Error('no page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const p = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && p.has(m.id)) { p.get(m.id)(m); p.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise((res) => {
    const i = ++id; p.set(i, res); ws.send(JSON.stringify({ id: i, method, params }));
  });
  const r = await send('Runtime.evaluate', { expression: EXPR, awaitPromise: true, returnByValue: true });
  const out = r.result && r.result.result ? r.result.result.value : r.result;
  console.log(typeof out === 'string' ? out : JSON.stringify(out));
  ws.close();
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
