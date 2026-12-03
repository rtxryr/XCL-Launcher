/** 267 图标设置：本地验证（切页 / 截图 / 状态） */
const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 9333);
const OUT = process.argv[3] || path.join(__dirname, '..', '_work', 'shots-267');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const send = (method, params = {}) => {
    const mid = ++id;
    return new Promise((res) => { pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })); });
  };
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result && r.result.exceptionDetails) {
      console.log('EVAL ERR', JSON.stringify(r.result.exceptionDetails).slice(0, 400));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    if (!r.result || !r.result.data) { console.log('SHOT FAIL', name); return; }
    fs.mkdirSync(OUT, { recursive: true });
    const f = path.join(OUT, name + '.png');
    fs.writeFileSync(f, Buffer.from(r.result.data, 'base64'));
    console.log('shot →', f);
  };

  await send('Page.enable');
  await sleep(500);

  // 首页：看标题栏图标（已换成 SVG）
  await ev(`(function(){
    var b=document.querySelector('.rail-btn[data-page="home"]'); if(b) b.click();
    return 1;
  })()`);
  await sleep(800);
  await shot('01-home');

  // 设置 → 外观
  await ev(`(function(){
    var s=document.querySelector('.rail-btn[data-page="settings"]'); if(s) s.click();
    setTimeout(function(){
      var t=document.querySelector('#setSeg button[data-tab="appearance"]');
      if(t) t.click();
      var c=document.getElementById('m267Card');
      if(c) c.scrollIntoView({block:'center'});
    },300);
    return 1;
  })()`);
  await sleep(1400);
  await ev(`(function(){var c=document.getElementById('m267Card'); if(c) c.scrollIntoView({block:'center'}); return 1;})()`);
  await sleep(400);
  await shot('02-appearance-icon');

  const st1 = await ev(`(function(){
    var cs=getComputedStyle(document.documentElement);
    return {
      card: !!document.getElementById('m267Card'),
      mode: (document.getElementById('m267Card')||{}).getAttribute && document.getElementById('m267Card').getAttribute('data-mode'),
      varIc: cs.getPropertyValue('--xcl-ic').trim(),
      wbarTag: (document.getElementById('wbarLogo')||{}).tagName,
      wbarSvg: !!document.querySelector('#wbarLogo svg'),
      railSvg: !!document.querySelector('#rail .logo svg'),
      abSvg: !!document.querySelector('.ab-logo svg'),
      brandSvg: !!document.querySelector('#m200Dock .m200-brand svg'),
      shape: (document.querySelector('#rail .logo')||{}).getAttribute && document.querySelector('#rail .logo').getAttribute('data-m267')
    };
  })()`);
  console.log('STATE1', JSON.stringify(st1));

  // 切自定义 + 经典橙
  await ev(`(function(){
    var seg=document.getElementById('m267Mode');
    var b=seg && seg.querySelector('button[data-mode="custom"]');
    if(b) b.click();
    var sw=document.querySelector('#m267Colors .m267-sw[data-hex="#e88a1f"]');
    if(sw) sw.click();
    var c=document.getElementById('m267Card'); if(c) c.scrollIntoView({block:'center'});
    return 1;
  })()`);
  await sleep(700);
  await shot('03-custom-orange');

  const st2 = await ev(`(function(){
    var cs=getComputedStyle(document.documentElement);
    return {
      varIc: cs.getPropertyValue('--xcl-ic').trim(),
      soft: cs.getPropertyValue('--xcl-ic-soft').trim(),
      railColor: getComputedStyle(document.querySelector('#rail .logo svg')).color,
      mode: document.getElementById('m267Card').getAttribute('data-mode'),
      saved: [localStorage.getItem('mc.icon.mode'), localStorage.getItem('mc.icon.color'), localStorage.getItem('mc.icon.shape')]
    };
  })()`);
  console.log('STATE2', JSON.stringify(st2));

  // 换图形：镂空
  await ev(`(function(){
    var b=document.querySelector('#m267Shapes .m267-sh[data-shape="frame"]');
    if(b) b.click();
    var c=document.getElementById('m267Card'); if(c) c.scrollIntoView({block:'center'});
    return 1;
  })()`);
  await sleep(700);
  await shot('04-frame');

  const st3 = await ev(`(function(){
    return {
      shape: document.querySelector('#rail .logo').getAttribute('data-m267'),
      wbarPathCount: document.querySelectorAll('#wbarLogo svg path').length,
      saved: localStorage.getItem('mc.icon.shape')
    };
  })()`);
  console.log('STATE3', JSON.stringify(st3));

  // 回滚到「跟随主题」看是否恢复
  await ev(`(function(){
    var b=document.querySelector('#m267Mode button[data-mode="theme"]'); if(b) b.click();
    var b2=document.querySelector('#m267Shapes .m267-sh[data-shape="solid"]'); if(b2) b2.click();
    return 1;
  })()`);
  await sleep(600);
  const st4 = await ev(`(function(){
    var cs=getComputedStyle(document.documentElement);
    return { varIc: cs.getPropertyValue('--xcl-ic').trim(), attr: cs.getPropertyValue('--xcl-ic') === '' ? 'inherit-ok' : 'inline' };
  })()`);
  console.log('STATE4', JSON.stringify(st4));

  ws.close();
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
