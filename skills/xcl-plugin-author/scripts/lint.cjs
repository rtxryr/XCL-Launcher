#!/usr/bin/env node
/**
 * XCL 插件作者自检：读本地 plugin.js 与 manifest.json，输出结构问题。
 * 用法：node lint.cjs <plugin.js> [manifest.json] [--json]
 * 无外部依赖；level=error 必须修，level=warn 可保留但需说明。
 */
const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const files = args.filter((a) => a !== '--json');

if (!files.length) {
  console.error('用法：node lint.cjs <plugin.js> [manifest.json] [--json]');
  process.exit(1);
}

const codePath = files[0];
const manifestPath = files[1] || path.join(path.dirname(codePath), 'manifest.json');
const code = fs.readFileSync(codePath, 'utf8');
const manifest = fs.existsSync(manifestPath)
  ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  : {};

const ICONS = ['cube', 'spark', 'gear', 'chart', 'terminal', 'palette', 'bolt', 'leaf', 'book', 'clock'];
const CATS = ['工具', '界面', '游戏', '效率', '其他'];
const MAX_BYTES = 200 * 1024;
const issues = [];

const add = (level, rule, msg, line, snippet) =>
  issues.push({ level, rule, msg, line: line || null, snippet: snippet || '' });

function lineAt(text, idx) {
  let n = 1;
  for (let i = 0; i < idx && i < text.length; i++) if (text[i] === '\n') n++;
  return n;
}

function snippet(text, idx) {
  const from = Math.max(0, text.lastIndexOf('\n', idx) + 1);
  let to = text.indexOf('\n', idx);
  if (to < 0) to = text.length;
  return text.slice(from, Math.min(to, from + 160)).trim();
}

function scan(text, re) {
  const hits = [];
  const r = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  let m;
  while ((m = r.exec(text)) !== null) {
    hits.push({ index: m.index, text: m[0] });
    if (m.index === r.lastIndex) r.lastIndex++;
  }
  return hits;
}

if (!fs.existsSync(manifestPath)) add('error', 'meta.manifest', '清单文件不存在：' + manifestPath);

const perms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
if (!/^[a-z0-9]+(\.[a-z0-9-]+)+$/.test(manifest.id || '')) {
  add('error', 'meta.id', 'id 不符合反向域名格式（应类似 com.you.hello）');
}
if (!/^\d+\.\d+\.\d+$/.test(manifest.version || '')) {
  add('error', 'meta.version', '版本号不是 x.y.z 格式');
}
const nameLen = [...String(manifest.name || '')].length;
if (nameLen < 2 || nameLen > 24) add('error', 'meta.name', '名称长度 ' + nameLen + '，要求 2-24 字');
const sumLen = [...String(manifest.summary || '')].length;
if (!sumLen) add('error', 'meta.summary', '缺少一句话简介');
else if (sumLen > 60) add('error', 'meta.summary', '简介 ' + sumLen + ' 字，超过 60 字上限');
if (manifest.category && CATS.indexOf(manifest.category) < 0) {
  add('error', 'meta.category', '分类「' + manifest.category + '」不在允许的 ' + CATS.join(' / '));
}
if (manifest.icon && ICONS.indexOf(manifest.icon) < 0) {
  add('warn', 'meta.icon', '图标名「' + manifest.icon + '」不在内置白名单，客户端会回落到 cube');
}

const KNOWN = ['storage', 'notify', 'ui.panel', 'ui.command', 'game.read', 'game.launch', 'events'];
perms.forEach((p) => {
  if (!KNOWN.includes(p) && !/^net:[a-z0-9.*-]+$/i.test(p)) {
    add('error', 'perm.unknown', '未知权限声明：' + p);
  }
});

const bytes = Buffer.byteLength(code, 'utf8');
if (!code.trim()) add('error', 'code.empty', '插件代码为空');
if (bytes > MAX_BYTES) add('error', 'code.size', '代码 ' + (bytes / 1024).toFixed(1) + ' KB，超过 200 KB 上限');

const noProxy = code.replace(/xcl\s*\.\s*net\s*\.\s*fetch/g, 'xcl_net_FETCH');

const HARD = [
  [/\brequire\s*\(/, 'sandbox.require', '用了 require，沙箱里拿不到模块'],
  [/^\s*(import\s+[\w{*]|export\s+(default|const|function|class))/m, 'sandbox.esm', '用了 ESM 语法，插件按普通脚本执行'],
  [/\bimport\s*\(/, 'sandbox.dynamic-import', '用了动态 import()，规范禁止'],
  [/\bprocess\s*\./, 'sandbox.process', '访问了 process，越权'],
  [/child_process/, 'sandbox.child-process', '引用 child_process，越权'],
  [/\bfs\s*\.\s*(read|write|unlink|rm|readdir|createRead)/, 'sandbox.fs', '直接读写文件系统，越权'],
  [/\blocalStorage\b/, 'sandbox.localstorage', '直接用 localStorage，应改用 xcl.storage'],
  [/\bsessionStorage\b/, 'sandbox.sessionstorage', '直接用 sessionStorage，越权'],
  [/XMLHttpRequest/, 'sandbox.xhr', '用了 XMLHttpRequest，应改用 xcl.net.fetch'],
  [/(^|[^.\w])fetch\s*\(/, 'sandbox.fetch', '直接调用 fetch，应改用 xcl.net.fetch（要声明域名）'],
  [/\beval\s*\(/, 'sandbox.eval', '用了 eval，规范禁止动态执行代码'],
  [/new\s+Function/, 'sandbox.function', '用了 new Function，规范禁止动态执行代码'],
  [/window\s*\.\s*open/, 'sandbox.window-open', '调用了 window.open'],
  [/document\s*\.\s*(body|head)\s*\.\s*appendChild/, 'dom.inject-root', '往 document 根节点插节点，会污染启动器界面'],
  [/createElement\s*\(\s*['"]script['"]/, 'dom.inject-script', '动态创建 script 标签，禁止'],
  [/while\s*\(\s*(true|1)\s*\)/, 'loop.infinite', '有 while(true) 死循环'],
  [/for\s*\(\s*;\s*;\s*\)/, 'loop.infinite', '有 for(;;) 死循环'],
];

for (const [re, rule, msg] of HARD) {
  scan(noProxy, re).slice(0, 3).forEach((h) =>
    add('error', rule, msg, lineAt(noProxy, h.index), snippet(noProxy, h.index))
  );
}

const WARN = [
  [/document\s*\.\s*(querySelector|getElementById)/, 'dom.global-select', '用了 document 全局选择器，建议只用 mount(el) 给的 el'],
  [/innerHTML\s*=\s*[^;]{0,80}\+/, 'dom.innerhtml-concat', 'innerHTML 用字符串拼接，注意转义用户输入'],
  [/#[0-9a-fA-F]{6}\b/, 'style.hardcode-color', '写死十六进制颜色，深色主题下可能看不清，建议用 CSS 变量'],
  [/border-radius\s*:\s*0/, 'style.square', '出现直角（border-radius:0），启动器统一全圆角'],
  [/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, 'style.emoji', '出现 emoji，图标请用内联 SVG'],
];
for (const [re, rule, msg] of WARN) {
  scan(noProxy, re).slice(0, 2).forEach((h) =>
    add('warn', rule, msg, lineAt(noProxy, h.index), snippet(noProxy, h.index))
  );
}

if (/setInterval\s*\(/.test(code) && !/clearInterval\s*\(/.test(code)) {
  add('warn', 'timer.uncleared', '有 setInterval 但没找到 clearInterval，切走面板后会一直跑');
}

const USE = {
  storage: /xcl\s*\.\s*storage\s*\./,
  notify: /xcl\s*\.\s*ui\s*\.\s*(toast|notify|confirm|prompt)/,
  'ui.panel': /xcl\s*\.\s*panels\s*\.\s*register/,
  'ui.command': /xcl\s*\.\s*commands\s*\.\s*register/,
  'game.read': /xcl\s*\.\s*(game\s*\.\s*info|instances\s*\.|account\s*\.\s*current)/,
  'game.launch': /xcl\s*\.\s*game\s*\.\s*launch/,
  events: /xcl\s*\.\s*events\s*\.\s*(on|off)/,
};

Object.keys(USE).forEach((p) => {
  const used = USE[p].test(code);
  const declared = perms.indexOf(p) >= 0;
  if (used && !declared) {
    const m = USE[p].exec(code);
    add('error', 'perm.missing', '调用了需要 ' + p + ' 权限的 API，但清单没声明', m ? lineAt(code, m.index) : null);
  }
  if (!used && declared) add('warn', 'perm.unused', '声明了 ' + p + ' 权限，但代码里没用到');
});

const netPerms = perms.filter((p) => p.indexOf('net:') === 0).map((p) => p.slice(4).replace(/^https?:\/\//, ''));
const urls = scan(code, /xcl\s*\.\s*net\s*\.\s*fetch\s*\(\s*['"`](https?:\/\/[^'"`\s]+)/);
const seen = {};
urls.forEach((u) => {
  const raw = u.text.replace(/^.*?['"`]/, '');
  let host = '';
  try { host = new URL(raw).hostname; } catch (e) { /* 忽略解析失败 */ }
  if (!host || seen[host]) return;
  seen[host] = 1;
  const ok = netPerms.some((d) => d === '*' || d === host || (d.indexOf('*.') === 0 && host.endsWith(d.slice(1))) || host.endsWith('.' + d));
  if (!ok) add('error', 'net.undeclared', '请求了 ' + host + '，但没声明 net:' + host, lineAt(code, u.index), snippet(code, u.index));
  if (/^http:\/\//.test(raw)) add('error', 'net.insecure', '用了 http://，只允许 https', lineAt(code, u.index));
});
netPerms.forEach((d) => {
  if (d === '*') add('warn', 'net.wildcard', '申请了 net:* 通配，会重点看用途');
});

const errors = issues.filter((i) => i.level === 'error');
const warns = issues.filter((i) => i.level === 'warn');
const report = {
  code: codePath,
  manifest: manifestPath,
  bytes,
  perms,
  verdict: errors.length ? 'reject' : 'pass',
  counts: { error: errors.length, warn: warns.length },
  issues,
};

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log('插件文件：' + codePath);
  console.log('清单文件：' + manifestPath);
  console.log('代码 ' + (bytes / 1024).toFixed(1) + ' KB · 权限 ' + (perms.length ? perms.join(', ') : '无'));
  console.log('结论：' + (report.verdict === 'pass' ? '自检通过' : '必须修正') +
    '（error ' + errors.length + ' / warn ' + warns.length + '）\n');
  const fmt = (i) => '  [' + i.level + '] ' + (i.line ? '第 ' + i.line + ' 行 ' : '') + i.msg +
    (i.snippet ? '\n        ' + i.snippet : '');
  issues.forEach((i) => console.log(fmt(i)));
}

if (errors.length) process.exit(1);
