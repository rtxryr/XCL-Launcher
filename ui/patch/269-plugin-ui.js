/* ------------------------------------------------------------------
 * patch/269-plugin-ui.js — 「插件」页：云端市场 / 我的插件 / 发布 / 开发入口
 *
 * 依赖 patch/268-plugin-runtime.js 暴露的 window.XCLPluginHost：
 *   market.list/get/upload/mine/remove、installed.*、on('change')
 *
 * 设计约束（跟启动器其它页保持一致）：
 *   · 全圆角，颜色一律走 CSS 变量，深/浅主题自动适配
 *   · 图标只用内联 SVG，不用 emoji
 *   · 云端不可达时给可读的兜底文案，不是白屏或英文异常
 * ------------------------------------------------------------------ */
(function () {
  'use strict';

  var doc = document;
  var SPEC_MD = "# X Craft Launcher 插件开发规范 · API v1\n\n> 适用于 X Craft Launcher 1.1.8 及以上版本。插件是**一段 JavaScript**，在启动器内的受限沙箱中运行，不接触 Node.js、不读写任意文件、不启动进程。\n\n---\n\n## 一、什么是插件\n\n插件可以：\n\n- 往启动器里加**命令**（Ctrl+K 能搜到，也能绑定快捷键）\n- 往「插件」页加**面板**（自己的一块界面）\n- 读当前实例、账号信息，发起启动\n- 弹自己的提示、确认框\n- 存自己的小数据（按插件隔离，互不干扰）\n- 在**声明过的域名**下发网络请求\n\n插件**不能**：\n\n- `require` / `import` 任何模块，不能用 `process`、`fs`、`child_process`\n- 读写插件存储以外的任何本地数据\n- 修改启动器自身的界面结构、其他插件的数据\n- 后台常驻偷偷联网（只允许响应用户操作或生命周期钩子时请求）\n\n---\n\n## 二、插件清单\n\n上传到插件市场时，除源码外还要填这些元信息。它们构成一条市场记录：\n\n| 字段 | 必填 | 说明 |\n|---|---|---|\n| `id` | 是 | 唯一标识，反向域名风格，如 `com.you.hello`。一经发布不可改 |\n| `name` | 是 | 显示名，2–24 字 |\n| `version` | 是 | 语义化版本，如 `1.0.0` |\n| `author` | 是 | 作者名 |\n| `summary` | 是 | 一句话简介，≤ 60 字，市场列表里显示 |\n| `description` | 否 | 详细说明，支持换行与简单 Markdown（`#` `-` `**粗体**` `` `代码` ``） |\n| `category` | 是 | `工具` / `界面` / `游戏` / `效率` / `其他` 五选一 |\n| `tags` | 否 | 逗号分隔，最多 5 个 |\n| `icon` | 否 | 内置图标名，见下表；不填按 `cube` |\n| `permissions` | 否 | 权限数组，不声明就用不了对应能力，见第三节 |\n\n**内置图标名**（不能用 emoji，市场统一走矢量图标）：\n\n`cube` `spark` `gear` `chart` `terminal` `palette` `bolt` `leaf` `book` `clock`\n\n---\n\n## 三、权限\n\n| 权限 | 开放的能力 |\n|---|---|\n| `storage` | `xcl.storage.*` |\n| `notify` | `xcl.ui.toast` / `xcl.ui.notify` |\n| `ui.panel` | `xcl.panels.register` |\n| `ui.command` | `xcl.commands.register` |\n| `game.read` | `xcl.game.info()` / `xcl.instances.*` / `xcl.account.current()` |\n| `game.launch` | `xcl.game.launch()` |\n| `net:<host>` | `xcl.net.fetch` 访问该域名，如 `net:api.example.com`。支持 `net:*` 但审核会额外核实用途 |\n| `events` | `xcl.events.on/off` |\n\n没声明的权限被调用时**直接抛错**，错误会出现在「插件 → 我的插件 → 运行日志」里，不会静默失败。\n\n---\n\n## 四、API 参考\n\n插件代码里有一个全局对象 `xcl`。**不要**假设它有 `window`、`document`——`document` 是可用的（面板里要渲染界面），但请不要操作启动器自身的 DOM 节点，只操作 `mount(el)` 交给你的那个 `el`。\n\n### 4.1 基础\n\n```js\nxcl.version            // '1'，API 版本号\nxcl.plugin.id          // 当前插件 id\nxcl.plugin.name        // 当前插件名\nxcl.plugin.version     // 当前插件版本\nxcl.log(...args)       // 写运行日志（不进控制台，进「我的插件」日志面板）\n```\n\n### 4.2 命令\n\n```js\nxcl.commands.register({\n  id: 'hello.say',      // 插件内唯一\n  title: '说声你好',     // 命令面板里显示\n  desc: '弹一句问候',    // 可省略\n  keys: 'Ctrl+Alt+H',   // 可省略，绑定全局快捷键\n  run() {\n    xcl.ui.toast('你好');\n  }\n});\n\nxcl.commands.unregister('hello.say');\n```\n\n注册后按 Ctrl+K 搜索命令标题即可执行。\n\n### 4.3 面板\n\n「插件」页每个已启用插件可以挂一块面板，用户点插件卡片进入。\n\n```js\nxcl.panels.register({\n  id: 'main',\n  title: '你好世界',\n  icon: 'spark',\n  mount(el, ctx) {\n    el.innerHTML = '<button id=\"hi\">点我</button>';\n    el.querySelector('#hi').onclick = () => xcl.ui.toast('你好');\n  },\n  unmount(el) {\n    // 可选：清理定时器、事件监听\n  }\n});\n```\n\n- `el` 是一个空的 `<div>`，宽度撑满内容区，样式请用启动器的 CSS 变量（见第六节）以保持观感一致。\n- `mount` 在用户打开你的插件面板时调用，`unmount` 在切走时调用。\n- 一个插件最多注册 1 块面板。\n\n### 4.4 提示与对话框\n\n```js\nxcl.ui.toast('已保存', 'ok');        // 第二参：ok / warn / err，默认 info\nawait xcl.ui.confirm({ title: '确认删除？', text: '不可恢复', ok: '删除', danger: true }); // → boolean\nawait xcl.ui.prompt({ title: '输入名称', value: '', placeholder: '名称' });              // → string | null\n```\n\n### 4.5 存储（需 `storage` 权限）\n\n```js\nxcl.storage.get('key', 默认值)   // 不存在返回默认值；值按 JSON 存取，支持对象\nxcl.storage.set('key', 值)\nxcl.storage.remove('key')\nxcl.storage.keys()              // 本插件自己的 key 列表\n```\n\n数据存在本机，按插件 id 隔离，卸载插件时一并清除。\n\n### 4.6 游戏与实例（需 `game.read`）\n\n```js\nxcl.game.info()\n// → { instance: '1.20.1-Forge', version: '1.20.1', loader: 'forge',\n//     java: '17', running: false, status: 'idle' }\n\nxcl.instances.list()\n// → [{ id, name, version, loader, lastPlayed }]\n\nxcl.instances.active()   // → 当前选中实例 id\nxcl.account.current()    // → { name, uuid, type: 'microsoft' | 'offline' } | null\n```\n\n### 4.7 启动（需 `game.launch`）\n\n```js\nawait xcl.game.launch();          // 启动当前实例，返回 { ok, error? }\n```\n\n调用前建议用 `xcl.ui.confirm` 让用户确认。\n\n### 4.8 网络（需 `net:<host>`）\n\n```js\nconst data = await xcl.net.fetch('https://api.example.com/list', {\n  method: 'GET',                  // GET / POST / PUT / DELETE\n  headers: { 'Accept': 'application/json' },\n  body: { page: 1 },              // 对象会被 JSON 序列化；传字符串则原样发送\n  timeout: 10000                  // 可选，默认 10000，上限 15000\n});\n// → { status: 200, headers: {...}, text: '...', json: <解析结果 | null> }\n```\n\n限制：只允许 `https`；只能访问清单里声明过的域名（含子域）；响应体上限 1 MB；不能带 `Cookie`。\n\n### 4.9 主题\n\n```js\nxcl.theme.get()   // → { theme: 'sky', accent: '#0f9fcd', radius: 18, dark: false }\n```\n\n### 4.10 事件（需 `events` 权限）\n\n```js\nconst off = xcl.events.on('launch:exit', (data) => {\n  xcl.log('游戏退出了', data.code);\n});\n\n// 可用事件：instance:change / launch:start / launch:exit / account:change / theme:change\n// off() 取消订阅；插件卸载时自动全部解绑，但手动清理是好习惯\n```\n\n---\n\n## 五、生命周期\n\n```js\nxcl.lifecycle.onLoad(() => { /* 插件启用时，注册命令与面板 */ });\nxcl.lifecycle.onUnload(() => { /* 禁用/卸载时清理 */ });\n```\n\n也可以不写钩子，直接顶层执行注册代码——加载时执行一次，够用。\n\n加载顺序固定：先执行插件代码（顶层），再依次触发 `onLoad`，最后把注册表挂到界面上。\n\n---\n\n## 六、样式\n\n面板里请用下面这些 CSS 变量，深浅主题自动适配，不要写死颜色：\n\n| 变量 | 用途 |\n|---|---|\n| `var(--txt)` | 正文 |\n| `var(--txt-2)` | 次要文字 |\n| `var(--txt-3)` | 弱化文字 |\n| `var(--panel)` / `var(--panel-2)` | 卡片底 / 次级底 |\n| `var(--stroke)` | 描边 |\n| `var(--accent)` | 强调色 |\n| `var(--accent-soft)` | 强调色淡底 |\n| `var(--r-m)` | 中等圆角 |\n| `var(--fx-blur)` | 毛玻璃模糊值 |\n\n约定：\n\n- 所有可见元素圆角跟随 `var(--r-m)`，**不要出现直角**\n- 不要用 emoji 当图标，用内联 SVG（`stroke=\"currentColor\"`）\n- 字号正文 13px，标题 15px，说明 12px\n\n---\n\n## 七、完整示例\n\n### 示例 A：最小插件（一条命令）\n\n```js\nxcl.commands.register({\n  id: 'hi',\n  title: '打个招呼',\n  run() {\n    xcl.ui.toast('插件跑起来了');\n  }\n});\n```\n\n清单：\n\n```json\n{\n  \"id\": \"com.demo.hi\",\n  \"name\": \"打个招呼\",\n  \"version\": \"1.0.0\",\n  \"author\": \"你\",\n  \"summary\": \"最小可用的插件示例\",\n  \"category\": \"工具\",\n  \"permissions\": [\"ui.command\", \"notify\"]\n}\n```\n\n### 示例 B：带面板的实例信息卡\n\n```js\nxcl.panels.register({\n  id: 'main',\n  title: '实例速览',\n  icon: 'cube',\n  mount(el) {\n    const i = xcl.game.info();\n    const a = xcl.account.current();\n    el.innerHTML =\n      '<div style=\"display:grid;gap:10px\">' +\n      card('当前实例', i.instance || '未选择') +\n      card('游戏版本', i.version || '—') +\n      card('加载器', (i.loader || '原版').toUpperCase()) +\n      card('登录账号', a ? a.name : '未登录') +\n      '</div>';\n\n    function card(k, v) {\n      return '<div style=\"padding:14px 16px;border-radius:var(--r-m);background:var(--panel);' +\n        'border:1px solid var(--stroke)\">' +\n        '<div style=\"font-size:11.5px;color:var(--txt-3)\">' + k + '</div>' +\n        '<div style=\"margin-top:4px;font-size:15px;color:var(--txt)\">' + v + '</div></div>';\n    }\n  }\n});\n```\n\n清单权限：`[\"ui.panel\", \"game.read\"]`\n\n### 示例 C：联网 + 存储 + 事件\n\n```js\nlet timer = null;\n\nxcl.lifecycle.onLoad(async () => {\n  const cache = xcl.storage.get('motd', null);\n  if (cache) xcl.log('上次拿到的公告：', cache);\n\n  await refresh();\n  timer = setInterval(refresh, 30 * 60 * 1000);\n});\n\nasync function refresh() {\n  try {\n    const r = await xcl.net.fetch('https://api.example.com/motd');\n    if (r.status === 200 && r.json) {\n      xcl.storage.set('motd', r.json.text);\n      xcl.ui.toast('公告已更新', 'ok');\n    }\n  } catch (e) {\n    xcl.log('拉取失败', e.message);\n  }\n}\n\nxcl.commands.register({\n  id: 'refresh',\n  title: '刷新公告',\n  run: refresh\n});\n\nxcl.lifecycle.onUnload(() => clearInterval(timer));\n```\n\n清单权限：`[\"net:api.example.com\", \"storage\", \"notify\", \"ui.command\"]`\n\n---\n\n## 八、提交流程\n\n1. 客户端左侧「插件」→ 右上「开发我的插件」\n2. 选「我自己写」：读完本文档，把代码贴进上传编辑器（或选择本地 `.js` 文件）\n3. 填清单字段 → 「提交审核」\n4. 状态变 `待审核`；管理员在后台点通过后，状态变 `已上架`，所有用户都能在插件市场搜到并**一键启用，代码不落盘**，直接从云端加载进沙箱\n5. 被驳回会带审核意见，改完重新提交即可（同一 `id` 覆盖更新，版本号需递增）\n\n**审核底线**：不收集用户隐私、不未经允许联网、不篡改启动器界面、不绕过权限、不夹带下载执行外部代码。\n\n---\n\n## 九、调试\n\n- 「插件 → 我的插件」有每个插件的**运行日志**（`xcl.log` 的输出 + 报错堆栈）\n- 插件面板里可以直接 `throw` 看错误是否被捕获：错误只会影响当前插件，不会让启动器崩溃\n- 上线前建议在浅色、深色两套主题下各看一遍\n\n---\n\n## 十、版本\n\n| API 版本 | 启动器版本 | 变化 |\n|---|---|---|\n| 1 | 1.1.8 | 首个版本：命令、面板、提示、存储、实例信息、启动、网络、事件、主题 |\n";   /* 构建时由 _work/bake-spec.js 注入 */
  var LS_AUTHOR = 'mc.plugins.author';

  function $(s, r) { return (r || doc).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || doc).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function toast(msg) {
    if (typeof window.toast === 'function') { try { window.toast(msg); return; } catch (e) {} }
    var w = doc.getElementById('toastWrap');
    if (!w) return;
    var d = doc.createElement('div');
    d.className = 'toast';
    d.textContent = msg;
    w.appendChild(d);
    setTimeout(function () { d.remove(); }, 2600);
  }

  /* ---------------- 图标（10 个内置名，与规范一致） ---------------- */
  var ICONS = {
    cube: '<path d="M12 2.9 20.3 7.7v8.6L12 21.1 3.7 16.3V7.7Z"/><path d="M12 12 3.7 7.7M12 12l8.3-4.3M12 12v9.1" opacity=".72"/>',
    spark: '<path d="M12 3.2v4M12 16.8v4M3.2 12h4M16.8 12h4M6 6l2.6 2.6M15.4 15.4 18 18M18 6l-2.6 2.6M8.6 15.4 6 18"/>',
    gear: '<circle cx="12" cy="12" r="3.1"/><path d="M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.9 1.9M16.6 16.6l1.9 1.9M18.5 5.5l-1.9 1.9M7.4 16.6l-1.9 1.9"/>',
    chart: '<path d="M4 19.2h16"/><path d="M7.5 16V11M12 16V6.8M16.5 16v-3.4"/>',
    terminal: '<rect x="3.4" y="4.6" width="17.2" height="14.8" rx="3"/><path d="m7.6 9.6 2.6 2.4-2.6 2.4M13 14.6h3.4"/>',
    palette: '<path d="M12 20.6a8.6 8.6 0 1 1 8.6-8.6c0 2.6-2 3.4-3.6 3.4h-1.6a1.9 1.9 0 0 0-1.2 3.4c.5.5.2 1.8-2.2 1.8Z"/><circle cx="8.4" cy="10.4" r="1.1" fill="currentColor" stroke="none"/><circle cx="12" cy="7.8" r="1.1" fill="currentColor" stroke="none"/><circle cx="15.8" cy="10" r="1.1" fill="currentColor" stroke="none"/>',
    bolt: '<path d="M13.4 2.8 5.6 13.4h5.2l-1.2 7.8 8-10.8h-5.3Z"/>',
    leaf: '<path d="M20 4.2c-8.6-.6-14.6 3.4-14.6 9.4A6.4 6.4 0 0 0 12 20c6 0 8.6-6.4 8-15.8Z"/><path d="M5 21c1.6-4.6 4.8-7.8 9.2-9.6"/>',
    book: '<path d="M4 5.4A2.4 2.4 0 0 1 6.4 3H20v15.4H6.4A2.4 2.4 0 0 0 4 20.8Z"/><path d="M4 18.4h16"/><path d="M8.4 7.4h7.6M8.4 11h5.4"/>',
    clock: '<circle cx="12" cy="12" r="8.6"/><path d="M12 7.4V12l3.2 2"/>'
  };
  function iconSvg(name, size) {
    var p = ICONS[name] || ICONS.cube;
    return '<svg viewBox="0 0 24 24" width="' + (size || 22) + '" height="' + (size || 22) + '" fill="none" ' +
      'stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
  }
  var ICON_NAMES = ['cube', 'spark', 'gear', 'chart', 'terminal', 'palette', 'bolt', 'leaf', 'book', 'clock'];
  var CATS = ['工具', '界面', '游戏', '效率', '其他'];
  var PERMS = [
    { k: 'ui.command', t: '注册命令', d: 'Ctrl+K 可搜索执行' },
    { k: 'ui.panel', t: '添加面板', d: '在插件页挂一块自己的界面' },
    { k: 'notify', t: '弹提示', d: 'toast / 确认框' },
    { k: 'storage', t: '本地存储', d: '按插件隔离的小数据' },
    { k: 'game.read', t: '读实例信息', d: '版本、加载器、账号' },
    { k: 'game.launch', t: '发起启动', d: '需要用户确认' },
    { k: 'events', t: '订阅事件', d: '实例切换、启动退出、主题变化' }
  ];

  /* ---------------- 状态 ---------------- */
  var state = {
    tab: 'market',
    q: '',
    cat: '',
    market: [],
    marketErr: '',
    mine: [],
    pubs: [],
    loading: false,
    detailId: '',
    built: false,
    panelOf: ''
  };

  function host() { return window.XCLPluginHost || null; }

  function norm(p) {
    if (!p) return null;
    var perms = p.permissions || p.perms || [];
    if (typeof perms === 'string') {
      try { perms = JSON.parse(perms); } catch (e) { perms = perms ? perms.split(',') : []; }
    }
    if (!Array.isArray(perms)) perms = [];
    return {
      id: p.id || p.pluginId || '',
      name: p.name || p.title || p.id || '',
      version: p.version || '1.0.0',
      author: p.author || p.author_name || p.authorId || '匿名',
      authorId: p.author_id || p.authorId || '',
      summary: p.summary || '',
      description: p.description || '',
      category: p.category || '工具',
      tags: p.tags || '',
      icon: ICONS[p.icon] ? p.icon : 'cube',
      code: p.code || '',
      permissions: perms,
      status: p.status || 'approved',
      reviewNote: p.review_note || p.reviewNote || '',
      installs: Number(p.installs || 0),
      createdAt: p.created_at || p.createdAt || '',
      raw: p
    };
  }

  /* ---------------- 样式 ---------------- */
  function injectCss() {
    if (doc.getElementById('patch-269-style')) return;
    var css = [
      /* 顶部工具条 */
      '#page-plugins .plg-top{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin:2px 0 16px}',
      '#page-plugins .plg-title{font-size:21px;font-weight:650;color:var(--txt);margin:0 2px 0 0;letter-spacing:-.01em}',
      '#page-plugins .plg-sub{font-size:12px;color:var(--txt-3);margin-right:auto}',

      '.plg-seg{display:inline-flex;gap:2px;padding:3px;border-radius:var(--r-pill);background:var(--panel-2);border:1px solid var(--stroke)}',
      '.plg-seg button{height:32px;padding:0 15px;border:0;border-radius:var(--r-pill);background:transparent;color:var(--txt-2);',
      '  font-size:12.5px;cursor:pointer;font-family:inherit;transition:calc(.2s * var(--anim-k)) var(--ease)}',
      '.plg-seg button:hover{color:var(--txt)}',
      '.plg-seg button.on{background:var(--accent);color:#fff;box-shadow:0 4px 14px var(--accent-soft)}',
      /* 胶囊是 round，不是 squircle：容器和按钮必须同一形状，否则选中块看着比外框方 */
      '#page-plugins .plg-seg,#page-plugins .plg-seg button{',
      '  border-radius:var(--r-pill);corner-shape:round}',

      '.plg-search{display:flex;align-items:center;gap:8px;height:36px;padding:0 14px;border-radius:var(--r-pill);',
      '  background:var(--panel);border:1px solid var(--stroke);min-width:230px;flex:0 1 300px}',
      '.plg-search svg{width:15px;height:15px;color:var(--txt-3);flex-shrink:0}',
      '.plg-search input{flex:1;min-width:0;height:100%;border:0;background:transparent;color:var(--txt);',
      '  font-size:12.5px;font-family:inherit;outline:none}',
      '.plg-search input::placeholder{color:var(--txt-3)}',

      '.plg-dev-btn{height:36px;padding:0 16px;border-radius:var(--r-pill);border:1px solid var(--stroke);',
      '  background:var(--panel);color:var(--txt);font-size:12.5px;font-family:inherit;cursor:pointer;',
      '  display:inline-flex;align-items:center;gap:7px;transition:calc(.2s * var(--anim-k)) var(--ease)}',
      '.plg-dev-btn:hover{background:var(--panel-2);border-color:var(--accent);color:var(--accent);transform:translateY(-1px)}',
      '.plg-dev-btn svg{width:15px;height:15px}',

      /* 分类 */
      '.plg-cats{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 14px}',
      '.plg-cats button{height:29px;padding:0 13px;border-radius:var(--r-pill);border:1px solid var(--stroke);',
      '  background:transparent;color:var(--txt-2);font-size:12px;font-family:inherit;cursor:pointer;',
      '  transition:calc(.2s * var(--anim-k)) var(--ease)}',
      '.plg-cats button:hover{background:var(--panel-2);color:var(--txt)}',
      '.plg-cats button.on{background:var(--accent-soft);border-color:var(--accent);color:var(--accent);font-weight:600}',

      /* 市场网格 */
      '.plg-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(322px,1fr));gap:14px}',
      '.plg-card{display:flex;align-items:flex-start;gap:13px;padding:16px 17px;border-radius:var(--r-l);',
      '  background:var(--panel);border:1px solid var(--stroke);cursor:pointer;position:relative;',
      '  transition:calc(.24s * var(--anim-k)) var(--ease)}',
      '.plg-card:hover{background:var(--panel-2);border-color:var(--accent);transform:translateY(-2px);',
      '  box-shadow:0 12px 30px rgba(0,0,0,.10)}',
      '.plg-ic{width:44px;height:44px;flex-shrink:0;border-radius:var(--r-m);display:grid;place-items:center;',
      '  background:var(--accent-soft);color:var(--accent)}',
      '.plg-ic.sm{width:36px;height:36px;border-radius:var(--r-s)}',
      '.plg-info{flex:1;min-width:0}',
      '.plg-name{display:flex;align-items:baseline;gap:7px;min-width:0}',
      '.plg-name b{font-size:13.5px;font-weight:620;color:var(--txt);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.plg-name span{font-size:10.5px;color:var(--txt-3);flex-shrink:0;padding:1px 6px;border-radius:var(--r-pill);',
      '  background:var(--panel-2);border:1px solid var(--stroke)}',
      '.plg-sum{margin:5px 0 0;font-size:12px;line-height:1.55;color:var(--txt-2);',
      '  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
      '.plg-meta{display:flex;gap:12px;margin-top:8px;font-size:11px;color:var(--txt-3)}',
      '.plg-meta i{font-style:normal;display:inline-flex;align-items:center;gap:4px}',
      '.plg-meta svg{width:11px;height:11px}',

      /* 卡片右侧按钮 */
      '.plg-btn{height:29px;padding:0 13px;border-radius:var(--r-pill);border:1px solid var(--accent);',
      '  background:transparent;color:var(--accent);font-size:11.5px;font-family:inherit;cursor:pointer;',
      '  flex-shrink:0;align-self:center;transition:calc(.2s * var(--anim-k)) var(--ease);white-space:nowrap}',
      '.plg-btn:hover{background:var(--accent);color:#fff}',
      '.plg-btn.done{border-color:var(--ok-line);color:var(--ok);background:var(--ok-soft)}',
      '.plg-btn.done:hover{background:var(--ok-soft);color:var(--ok)}',
      '.plg-btn:disabled{opacity:.55;cursor:default;border-color:var(--stroke);color:var(--txt-3);background:transparent}',

      /* 列表（我的插件 / 我的发布） */
      '.plg-list{display:flex;flex-direction:column;gap:10px}',
      '.plg-row{display:flex;align-items:center;gap:13px;padding:13px 16px;border-radius:var(--r-l);',
      '  background:var(--panel);border:1px solid var(--stroke)}',
      '.plg-row .plg-info b{font-size:13px;font-weight:600;color:var(--txt)}',
      '.plg-row .plg-info span{display:block;margin-top:3px;font-size:11.5px;color:var(--txt-3)}',
      /* 只作用于行内的说明文字，别把 b 里嵌的徽章也块级化（否则徽章会撑满整行） */
      '.plg-row .plg-info > span{display:block}',
      '.plg-row .plg-info b .plg-badge{display:inline-block;margin:0 0 0 6px;vertical-align:1px}',
      '.plg-row.pending{border-color:rgba(232,138,31,.42)}',
      '.plg-row.rejected{border-color:rgba(220,80,80,.40)}',

      '.plg-mini{height:28px;padding:0 12px;border-radius:var(--r-pill);border:1px solid var(--stroke);',
      '  background:transparent;color:var(--txt-2);font-size:11.5px;font-family:inherit;cursor:pointer;',
      '  flex-shrink:0;transition:calc(.2s * var(--anim-k)) var(--ease)}',
      '.plg-mini:hover{background:var(--panel-2);color:var(--txt)}',
      '.plg-mini.danger:hover{border-color:rgba(220,80,80,.5);color:#d85050;background:rgba(220,80,80,.07)}',

      /* 开关 */
      '.plg-sw{width:38px;height:21px;border-radius:var(--r-pill);background:var(--panel-2);border:1px solid var(--stroke);',
      '  position:relative;cursor:pointer;flex-shrink:0;transition:calc(.22s * var(--anim-k)) var(--ease)}',
      '.plg-sw::after{content:"";position:absolute;top:2px;left:2px;width:15px;height:15px;border-radius:50%;',
      '  background:var(--txt-3);transition:calc(.22s * var(--anim-k)) var(--ease)}',
      '.plg-sw.on{background:var(--accent);border-color:var(--accent)}',
      '.plg-sw.on::after{left:19px;background:#fff}',

      /* 空状态 / 骨架 */
      '.plg-empty{display:grid;place-items:center;gap:9px;padding:52px 20px;border-radius:var(--r-l);',
      '  background:var(--panel);border:1px dashed var(--stroke);text-align:center}',
      '.plg-empty .e-ic{width:46px;height:46px;border-radius:var(--r-m);display:grid;place-items:center;',
      '  background:var(--panel-2);color:var(--txt-3)}',
      '.plg-empty b{font-size:13.5px;color:var(--txt)}',
      '.plg-empty p{margin:0;font-size:12px;color:var(--txt-3);line-height:1.6;max-width:400px}',
      '.plg-skel{height:76px;border-radius:var(--r-l);background:var(--panel);border:1px solid var(--stroke);',
      '  animation:plgPulse 1.3s var(--ease) infinite}',
      '@keyframes plgPulse{0%,100%{opacity:.55}50%{opacity:.85}}',

      /* 发布表单 */
      '.plg-form{display:grid;gap:14px;max-width:760px}',
      '.plg-sec{padding:18px 20px;border-radius:var(--r-l);background:var(--panel);border:1px solid var(--stroke)}',
      '.plg-sec>h4{margin:0 0 14px;font-size:12.5px;font-weight:600;color:var(--txt-2);letter-spacing:.02em}',
      '.plg-f{display:grid;gap:6px;margin-bottom:12px}',
      '.plg-f:last-child{margin-bottom:0}',
      '.plg-f>label{font-size:11.5px;color:var(--txt-3)}',
      '.plg-f input[type=text],.plg-f textarea,.plg-f select{width:100%;box-sizing:border-box;padding:9px 12px;',
      '  border-radius:var(--r-m);border:1px solid var(--stroke);background:var(--panel-2);color:var(--txt);',
      '  font-size:12.5px;font-family:inherit;outline:none;transition:border-color calc(.2s * var(--anim-k))}',
      '.plg-f input[type=text]:focus,.plg-f textarea:focus,.plg-f select:focus{border-color:var(--accent)}',
      '.plg-f textarea{resize:vertical;line-height:1.6}',
      '.plg-f .hint{font-size:11px;color:var(--txt-3)}',
      /* 两列字段：左列带 hint 时右列会被拉伸对齐，导致输入框上下错位 */
      '.plg-two{display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:start}',
      '.plg-icons{display:flex;gap:8px;flex-wrap:wrap}',
      '.plg-icons button{width:40px;height:40px;border-radius:var(--r-m);border:1px solid var(--stroke);',
      '  background:var(--panel-2);color:var(--txt-2);cursor:pointer;display:grid;place-items:center;',
      '  transition:calc(.2s * var(--anim-k)) var(--ease)}',
      '.plg-icons button:hover{color:var(--accent)}',
      '.plg-icons button.on{border-color:var(--accent);background:var(--accent-soft);color:var(--accent)}',
      '.plg-perms{display:grid;grid-template-columns:1fr 1fr;gap:8px}',
      '.plg-perm{display:flex;align-items:flex-start;gap:9px;padding:9px 11px;border-radius:var(--r-m);',
      '  background:var(--panel-2);border:1px solid var(--stroke);cursor:pointer}',
      '.plg-perm input{margin:2px 0 0;accent-color:var(--accent)}',
      '.plg-perm b{display:block;font-size:12px;color:var(--txt);font-weight:600}',
      '.plg-perm span{display:block;margin-top:2px;font-size:11px;color:var(--txt-3)}',
      '.plg-code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace!important;font-size:12px!important;',
      '  line-height:1.65!important;min-height:190px}',
      '.plg-form-foot{display:flex;align-items:center;gap:12px}',
      '.plg-form-foot .grow{flex:1;font-size:11.5px;color:var(--txt-3)}',
      '.plg-submit{height:36px;padding:0 22px;border-radius:var(--r-pill);border:0;background:var(--accent);',
      '  color:#fff;font-size:12.5px;font-family:inherit;cursor:pointer;font-weight:600;',
      '  transition:calc(.2s * var(--anim-k)) var(--ease)}',
      '.plg-submit:hover{filter:brightness(1.08);transform:translateY(-1px)}',
      '.plg-submit:disabled{opacity:.6;cursor:default;transform:none}',

      '.plg-badge{font-size:10.5px;padding:2px 8px;border-radius:var(--r-pill);border:1px solid var(--stroke);',
      '  color:var(--txt-3);flex-shrink:0}',
      '.plg-badge.ok{color:var(--ok);border-color:var(--ok-line);background:var(--ok-soft)}',
      '.plg-badge.wait{color:#b4761a;border-color:rgba(232,138,31,.4);background:rgba(232,138,31,.10)}',
      '.plg-badge.bad{color:#c94b4b;border-color:rgba(220,80,80,.4);background:rgba(220,80,80,.08)}',

      /* 弹窗 */
      '.plg-mask{position:fixed;inset:0;z-index:9000;background:rgba(6,9,12,.55);backdrop-filter:blur(6px);',
      '  display:grid;place-items:center;padding:28px;animation:plgFade .22s var(--ease)}',
      '@keyframes plgFade{from{opacity:0}to{opacity:1}}',
      '.plg-dlg{width:min(720px,100%);max-height:calc(100vh - 56px);display:flex;flex-direction:column;',
      '  border-radius:var(--r-xl);background:var(--panel);border:1px solid var(--stroke);',
      '  box-shadow:0 32px 80px rgba(0,0,0,.42);overflow:hidden;animation:plgPop .26s var(--ease)}',
      '.plg-dlg.wide{width:min(880px,100%)}',
      /* 插件面板一般只放几行信息，用 880 的宽窗会空掉右半边 */
      '.plg-dlg.narrow{width:min(560px,100%)}',
      '@keyframes plgPop{from{opacity:0;transform:translateY(12px) scale(.985)}to{opacity:1;transform:none}}',
      '.plg-dlg-h{display:flex;align-items:center;gap:12px;padding:18px 22px 14px;border-bottom:1px solid var(--stroke)}',
      '.plg-dlg-h .plg-ic{width:40px;height:40px}',
      '.plg-dlg-h b{font-size:15px;color:var(--txt)}',
      '.plg-dlg-h span{display:block;margin-top:2px;font-size:11.5px;color:var(--txt-3)}',
      '.plg-dlg-h .x{margin-left:auto;width:30px;height:30px;border-radius:50%;border:1px solid var(--stroke);',
      '  background:transparent;color:var(--txt-2);cursor:pointer;display:grid;place-items:center;flex-shrink:0}',
      '.plg-dlg-h .x:hover{background:var(--panel-2);color:var(--txt)}',
      '.plg-dlg-b{padding:18px 22px;overflow:auto;flex:1}',
      '.plg-dlg-f{display:flex;align-items:center;gap:10px;padding:14px 22px;border-top:1px solid var(--stroke)}',
      '.plg-dlg-f .grow{flex:1}',

      '.plg-doc{font-size:13px;line-height:1.75;color:var(--txt-2)}',
      '.plg-doc h1{font-size:19px;margin:0 0 14px;color:var(--txt)}',
      '.plg-doc h2{font-size:15.5px;margin:26px 0 10px;color:var(--txt);padding-bottom:7px;border-bottom:1px solid var(--stroke)}',
      '.plg-doc h3{font-size:13.5px;margin:20px 0 8px;color:var(--txt)}',
      '.plg-doc p{margin:8px 0}',
      '.plg-doc ul,.plg-doc ol{margin:8px 0;padding-left:20px}',
      '.plg-doc li{margin:4px 0}',
      '.plg-doc code{font-family:ui-monospace,Consolas,monospace;font-size:11.5px;padding:1.5px 5px;',
      '  border-radius:6px;background:var(--panel-2);border:1px solid var(--stroke);color:var(--txt)}',
      '.plg-doc pre{margin:10px 0;padding:13px 15px;border-radius:var(--r-m);background:var(--panel-2);',
      '  border:1px solid var(--stroke);overflow:auto}',
      '.plg-doc pre code{padding:0;border:0;background:transparent;font-size:11.8px;line-height:1.65}',
      '.plg-doc table{width:100%;border-collapse:collapse;margin:10px 0;font-size:12px}',
      '.plg-doc th,.plg-doc td{padding:7px 10px;border:1px solid var(--stroke);text-align:left;vertical-align:top}',
      '.plg-doc th{background:var(--panel-2);color:var(--txt);font-weight:600}',
      '.plg-doc blockquote{margin:10px 0;padding:8px 14px;border-left:3px solid var(--accent);',
      '  background:var(--accent-soft);border-radius:0 var(--r-s) var(--r-s) 0;color:var(--txt-2)}',
      '.plg-doc hr{border:0;border-top:1px solid var(--stroke);margin:18px 0}',

      /* 开发入口的双路径 */
      '.plg-ways{display:grid;grid-template-columns:1fr 1fr;gap:14px}',
      '.plg-way{padding:18px;border-radius:var(--r-l);background:var(--panel-2);border:1px solid var(--stroke);',
      '  display:flex;flex-direction:column;gap:10px}',
      '.plg-way .n{font-size:10.5px;letter-spacing:.08em;color:var(--txt-3)}',
      '.plg-way b{font-size:14px;color:var(--txt)}',
      '.plg-way p{margin:0;font-size:12px;line-height:1.65;color:var(--txt-3);flex:1}',
      '.plg-way .acts{display:flex;flex-wrap:wrap;gap:8px}',
      '.plg-way .acts button{height:30px;padding:0 13px;border-radius:var(--r-pill);border:1px solid var(--stroke);',
      '  background:var(--panel);color:var(--txt-2);font-size:11.5px;font-family:inherit;cursor:pointer}',
      '.plg-way .acts button:hover{border-color:var(--accent);color:var(--accent)}',
      '.plg-way .acts button.primary{background:var(--accent);border-color:var(--accent);color:#fff}',

      '.plg-log{font-family:ui-monospace,Consolas,monospace;font-size:11.5px;line-height:1.7;',
      '  background:var(--panel-2);border:1px solid var(--stroke);border-radius:var(--r-m);padding:12px 14px;',
      '  max-height:320px;overflow:auto;white-space:pre-wrap;word-break:break-all;color:var(--txt-2)}',

      /* 插件面板容器：给插件一块干净的画布，内边距交给它自己 */
      /* 插件弹窗的遮罩在 9000 层，而全局提示条只有 90：
         不抬高层级的话，点「复制提示词」的反馈会被遮罩的毛玻璃糊住，看着像没反应。 */
      '.toast-wrap{z-index:10001}',
      '.plg-mask ~ .toast-wrap{z-index:10001}',
      '.plg-tag{display:inline-block;margin:0 5px 5px 0;padding:3px 9px;border-radius:var(--r-pill);',
      '  background:var(--panel-2);border:1px solid var(--stroke);color:var(--txt-2);',
      '  font-family:ui-monospace,Consolas,monospace;font-size:11px}',
      '.plg-row .plg-info.clickable{cursor:pointer}',
      '.plg-row .plg-info.clickable:hover b{color:var(--accent)}'
    ].join('\n');

    var st = doc.createElement('style');
    st.id = 'patch-269-style';
    st.textContent = css;
    doc.head.appendChild(st);
  }

  /* ---------------- 极简 Markdown 渲染（够用即可） ---------------- */
  function mdInline(s) {
    return esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  }
  function mdToHtml(md) {
    var lines = String(md).split(/\r?\n/);
    var out = [];
    var i = 0;
    var inCode = false, codeBuf = [], codeLang = '';
    var listType = '', inTable = false, tableBuf = [];

    function flushTable() {
      if (!tableBuf.length) return;
      var rows = tableBuf.filter(function (r) { return !/^\s*\|?[\s:|-]+\|?\s*$/.test(r) || r.indexOf('---') < 0; });
      var html = '<table>';
      rows.forEach(function (r, idx) {
        var cells = r.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|');
        html += '<tr>' + cells.map(function (c) {
          return (idx === 0 ? '<th>' : '<td>') + mdInline(c.trim()) + (idx === 0 ? '</th>' : '</td>');
        }).join('') + '</tr>';
      });
      html += '</table>';
      out.push(html);
      tableBuf = [];
      inTable = false;
    }

    for (; i < lines.length; i++) {
      var ln = lines[i];

      if (inCode) {
        if (/^```/.test(ln)) {
          out.push('<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>');
          inCode = false; codeBuf = []; codeLang = '';
        } else codeBuf.push(ln);
        continue;
      }
      if (/^```/.test(ln)) {
        if (inTable) flushTable();
        inCode = true; codeLang = ln.slice(3).trim();
        continue;
      }

      if (/^\s*\|/.test(ln)) { inTable = true; tableBuf.push(ln); continue; }
      if (inTable) flushTable();

      if (/^---+\s*$/.test(ln)) { out.push('<hr>'); continue; }
      if (!ln.trim()) { if (listType) { out.push('</' + listType + '>'); listType = ''; } continue; }

      var m;
      if ((m = /^(#{1,4})\s+(.*)$/.exec(ln))) {
        if (listType) { out.push('</' + listType + '>'); listType = ''; }
        var lv = Math.min(4, m[1].length);
        out.push('<h' + lv + '>' + mdInline(m[2]) + '</h' + lv + '>');
        continue;
      }
      if (/^>\s?/.test(ln)) {
        if (listType) { out.push('</' + listType + '>'); listType = ''; }
        out.push('<blockquote>' + mdInline(ln.replace(/^>\s?/, '')) + '</blockquote>');
        continue;
      }
      if ((m = /^\s*[-*]\s+(.*)$/.exec(ln))) {
        if (listType !== 'ul') { if (listType) out.push('</' + listType + '>'); out.push('<ul>'); listType = 'ul'; }
        out.push('<li>' + mdInline(m[1]) + '</li>');
        continue;
      }
      if ((m = /^\s*\d+\.\s+(.*)$/.exec(ln))) {
        if (listType !== 'ol') { if (listType) out.push('</' + listType + '>'); out.push('<ol>'); listType = 'ol'; }
        out.push('<li>' + mdInline(m[1]) + '</li>');
        continue;
      }
      if (listType) { out.push('</' + listType + '>'); listType = ''; }
      out.push('<p>' + mdInline(ln) + '</p>');
    }
    if (listType) out.push('</' + listType + '>');
    if (inCode && codeBuf.length) out.push('<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>');
    if (inTable) flushTable();
    return out.join('');
  }

  /* ---------------- 页面骨架 ---------------- */
  function buildRoot() {
    var root = doc.getElementById('plgRoot');
    if (!root || state.built) return root;
    root.innerHTML =
      '<div class="plg-top">' +
        '<h2 class="plg-title">插件</h2>' +
        '<span class="plg-sub">云端市场 · 装完即用，代码不落本地磁盘</span>' +
        '<div class="plg-seg" id="plgSeg">' +
          '<button type="button" data-tab="market" class="on">插件市场</button>' +
          '<button type="button" data-tab="mine">我的插件</button>' +
          '<button type="button" data-tab="publish">发布</button>' +
        '</div>' +
        '<div class="plg-search">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="6.6"/><path d="m20 20-3.7-3.7"/></svg>' +
          '<input id="plgSearch" type="text" placeholder="搜索插件名、简介或作者" autocomplete="off" spellcheck="false">' +
        '</div>' +
        '<button type="button" class="plg-dev-btn" id="plgDevBtn">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 8.4-3.9 3.6L9 15.6M15 8.4l3.9 3.6L15 15.6"/></svg>' +
          '开发我的插件' +
        '</button>' +
      '</div>' +
      '<div class="plg-cats" id="plgCats"></div>' +
      '<div class="plg-body" id="plgBody"></div>';

    state.built = true;

    /* 分段 */
    $('#plgSeg').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-tab]');
      if (!b) return;
      state.tab = b.getAttribute('data-tab');
      $$('#plgSeg button').forEach(function (x) { x.classList.toggle('on', x === b); });
      $('#plgCats').style.display = state.tab === 'market' ? '' : 'none';
      if (state.tab === 'publish') renderPublish();
      else renderBody();
    });

    /* 搜索（防抖） */
    var timer = null;
    $('#plgSearch').addEventListener('input', function (e) {
      var v = e.target.value.trim();
      clearTimeout(timer);
      timer = setTimeout(function () {
        state.q = v;
        if (state.tab === 'market') loadMarket();
        else renderBody();
      }, 260);
    });

    /* 开发我的插件 */
    $('#plgDevBtn').addEventListener('click', openDevDialog);

    return root;
  }

  function renderCats() {
    var wrap = doc.getElementById('plgCats');
    if (!wrap) return;
    var html = '<button type="button" data-cat=""' + (state.cat === '' ? ' class="on"' : '') + '>全部</button>';
    CATS.forEach(function (c) {
      html += '<button type="button" data-cat="' + c + '"' + (state.cat === c ? ' class="on"' : '') + '>' + c + '</button>';
    });
    wrap.innerHTML = html;
    if (!wrap.dataset.bound) {
      wrap.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-cat]');
        if (!b) return;
        state.cat = b.getAttribute('data-cat');
        renderCats();
        loadMarket();
      });
      wrap.dataset.bound = '1';
    }
  }

  /* ---------------- 市场 ---------------- */
  function loadMarket() {
    var H = host();
    var body = doc.getElementById('plgBody');
    if (!body) return;

    if (!H || !H.market) {
      body.innerHTML = emptyBox('spark', '插件运行时未就绪',
        '负责加载插件的模块没有启动，可能是版本不完整。重启启动器试试。');
      return;
    }

    state.loading = true;
    body.innerHTML = '<div class="plg-grid">' +
      '<div class="plg-skel"></div><div class="plg-skel"></div><div class="plg-skel"></div></div>';

    H.market.list({ q: state.q, category: state.cat, status: 'approved', limit: 200 })
      .then(function (list) {
        state.loading = false;
        state.market = (list || []).map(norm).filter(Boolean);
        state.marketErr = '';
        renderMarket();
      })
      .catch(function (err) {
        state.loading = false;
        state.market = [];
        state.marketErr = (err && err.message) || '未知错误';
        renderMarket();
      });
  }

  function renderMarket() {
    var body = doc.getElementById('plgBody');
    if (!body) return;

    if (state.marketErr) {
      body.innerHTML = emptyBox('bolt', '连不上插件市场',
        '云端返回：' + state.marketErr + '。检查网络后重试，或稍后再来。', '重试');
      var rb = body.querySelector('.plg-empty button');
      if (rb) rb.addEventListener('click', loadMarket);
      return;
    }

    var q = state.q.toLowerCase();
    var list = state.market.filter(function (p) {
      if (state.cat && p.category !== state.cat) return false;
      if (!q) return true;
      return (p.name + ' ' + p.summary + ' ' + p.author + ' ' + (p.tags || '')).toLowerCase().indexOf(q) >= 0;
    });

    if (!list.length) {
      body.innerHTML = emptyBox('cube',
        state.q || state.cat ? '没有匹配的插件' : '市场还空着',
        state.q || state.cat
          ? '换个关键词，或者点「全部」看看。'
          : '插件要经过人工审核才会上架，第一批正在排队。你也可以点右上角「开发我的插件」，自己做一个。');
      return;
    }

    var installed = {};
    (state.mine || []).forEach(function (p) { installed[p.id] = p; });

    body.innerHTML = '<div class="plg-grid">' + list.map(function (p) {
      var on = !!installed[p.id];
      return '<article class="plg-card" data-id="' + esc(p.id) + '">' +
        '<div class="plg-ic">' + iconSvg(p.icon, 22) + '</div>' +
        '<div class="plg-info">' +
          '<div class="plg-name"><b>' + esc(p.name) + '</b><span>v' + esc(p.version) + '</span></div>' +
          '<p class="plg-sum">' + esc(p.summary || '作者还没写简介') + '</p>' +
          '<div class="plg-meta">' +
            '<i>' + esc(p.author) + '</i>' +
            '<i>' + (p.installs ? p.installs + ' 次启用' : '新上架') + '</i>' +
          '</div>' +
        '</div>' +
        '<button type="button" class="plg-btn' + (on ? ' done' : '') + '" data-act="enable" data-id="' + esc(p.id) + '"' + (on ? ' disabled' : '') + '>' +
          (on ? '已启用' : '启用') +
        '</button>' +
      '</article>';
    }).join('') + '</div>';

    body.querySelector('.plg-grid').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-act="enable"]');
      if (btn) {
        e.stopPropagation();
        enablePlugin(btn.getAttribute('data-id'), btn);
        return;
      }
      var card = e.target.closest('.plg-card');
      if (card) openDetail(card.getAttribute('data-id'));
    });
  }

  function enablePlugin(id, btn) {
    var H = host();
    var p = state.market.filter(function (x) { return x.id === id; })[0];
    if (!H || !p) return;
    if (btn) { btn.disabled = true; btn.textContent = '启用中…'; }
    H.installed.enable(id).then(function (r) {
      if (r && r.ok === false) {
        toast('启用失败：' + (r.error || '未知原因'));
        if (btn) { btn.disabled = false; btn.textContent = '启用'; }
        return;
      }
      toast('已启用「' + p.name + '」');
      if (btn) { btn.classList.add('done'); btn.textContent = '已启用'; }
      refreshMine();
    }).catch(function (err) {
      toast('启用失败：' + ((err && err.message) || '网络异常'));
      if (btn) { btn.disabled = false; btn.textContent = '启用'; }
    });
  }

  /* ---------------- 我的插件 ---------------- */
  function refreshMine() {
    var H = host();
    if (!H || !H.installed) { state.mine = []; renderBody(); return; }
    try {
      state.mine = (H.installed.list() || []).map(function (x) {
        var m = norm(x.meta || x);
        if (!m) return null;
        m.enabled = x.enabled !== false;
        m.loadError = x.error || '';
        m.builtin = !!x.builtin;
        return m;
      }).filter(Boolean);
    } catch (e) { state.mine = []; }
    var cnt = doc.getElementById('popPluginCount');
    if (cnt) cnt.textContent = state.mine.filter(function (p) { return p.enabled; }).length + ' 个';
    if (state.tab === 'mine') renderBody();
  }

  function renderMine() {
    var body = doc.getElementById('plgBody');
    if (!body) return;

    if (!state.mine.length) {
      body.innerHTML = emptyBox('cube', '还没有启用任何插件',
        '去「插件市场」挑一个，或者点右上角「开发我的插件」自己写一个。');
      return;
    }

    body.innerHTML = '<div class="plg-list">' + state.mine.map(function (p) {
      return '<div class="plg-row" data-id="' + esc(p.id) + '">' +
        '<div class="plg-ic sm">' + iconSvg(p.icon, 18) + '</div>' +
        '<div class="plg-info clickable" data-act="panel" title="打开插件面板">' +
          '<b>' + esc(p.name) + (p.builtin ? ' <span class="plg-badge">内置</span>' : '') + '</b>' +
          '<span>' + esc(p.author) + ' · v' + esc(p.version) +
            (p.loadError ? ' · <span style="color:#c94b4b">加载失败</span>' : '') + '</span>' +
        '</div>' +
        '<button type="button" class="plg-mini" data-act="log">日志</button>' +
        (p.builtin ? '' : '<button type="button" class="plg-mini danger" data-act="rm">移除</button>') +
        '<div class="plg-sw' + (p.enabled ? ' on' : '') + '" data-act="sw" role="switch" aria-checked="' + (p.enabled ? 'true' : 'false') + '"></div>' +
      '</div>';
    }).join('') + '</div>';

    body.querySelector('.plg-list').addEventListener('click', function (e) {
      var row = e.target.closest('.plg-row');
      if (!row) return;
      var id = row.getAttribute('data-id');
      var p = state.mine.filter(function (x) { return x.id === id; })[0];
      var act = (e.target.closest('[data-act]') || {}).getAttribute
        ? e.target.closest('[data-act]').getAttribute('data-act') : '';

      if (act === 'sw') {
        var H = host();
        if (!H) return;
        if (p.enabled) { H.installed.disable(id); toast('已停用「' + p.name + '」'); }
        else {
          H.installed.enable(id).then(function (r) {
            toast(r && r.ok === false ? '启用失败：' + (r.error || '') : '已启用「' + p.name + '」');
            refreshMine();
          });
        }
        setTimeout(refreshMine, 120);
        return;
      }
      if (act === 'panel') { openPanelDialog(p); return; }
      if (act === 'log') { openLog(id, p); return; }
      if (act === 'rm') {
        var HH = host();
        if (!HH) return;
        HH.installed.uninstall(id);
        toast('已移除「' + p.name + '」');
        setTimeout(refreshMine, 120);
      }
    });
  }

  function openLog(id, p) {
    var H = host();
    var logs = H && H.logs ? (H.logs(id) || []) : [];
    openDialog({
      icon: p.icon,
      title: p.name + ' · 运行日志',
      sub: '只保留最近 200 条',
      body: '<div class="plg-log">' + (logs.length ? esc(logs.join('\n')) : '（还没有日志）') + '</div>',
      foot: '<div class="grow"></div><button type="button" class="plg-mini" data-x="close">关闭</button>'
    });
  }

  /* ---------------- 发布 ---------------- */
  function renderPublish() {
    var body = doc.getElementById('plgBody');
    if (!body) return;

    var author = '';
    try { author = localStorage.getItem('mc.user.name') || ''; } catch (e) {}
    if (!author) {
      try { author = (doc.getElementById('userName') || {}).textContent || ''; } catch (e) {}
    }

    body.innerHTML =
      '<div class="plg-form">' +
        '<div class="plg-sec">' +
          '<h4>插件信息</h4>' +
          '<div class="plg-two">' +
            '<div class="plg-f"><label>插件名称</label><input type="text" id="pfName" maxlength="24" placeholder="如：实例速览"></div>' +
            '<div class="plg-f"><label>插件 ID（唯一，发布后不可改）</label><input type="text" id="pfId" placeholder="com.you.hello"><div class="hint">反向域名风格，小写字母、数字、点、短横线</div></div>' +
          '</div>' +
          '<div class="plg-two">' +
            '<div class="plg-f"><label>版本</label><input type="text" id="pfVer" value="1.0.0"></div>' +
            '<div class="plg-f"><label>作者</label><input type="text" id="pfAuthor" value="' + esc(author) + '" maxlength="24"></div>' +
          '</div>' +
          '<div class="plg-f"><label>一句话简介（列表里显示）</label><input type="text" id="pfSum" maxlength="60" placeholder="60 字以内，说清它解决什么问题"></div>' +
          '<div class="plg-f"><label>详细说明（选填）</label><textarea id="pfDesc" rows="4" placeholder="支持换行；说明用法、限制、注意事项"></textarea></div>' +
        '</div>' +

        '<div class="plg-sec">' +
          '<h4>分类与图标</h4>' +
          '<div class="plg-f"><label>分类</label><select id="pfCat">' +
            CATS.map(function (c) { return '<option value="' + c + '">' + c + '</option>'; }).join('') +
          '</select></div>' +
          '<div class="plg-f"><label>图标</label><div class="plg-icons" id="pfIcons">' +
            ICON_NAMES.map(function (n, i) {
              return '<button type="button" data-icon="' + n + '"' + (i === 0 ? ' class="on"' : '') + '>' + iconSvg(n, 18) + '</button>';
            }).join('') +
          '</div><div class="hint">图标统一用内置矢量图形，不支持上传图片或 emoji</div></div>' +
        '</div>' +

        '<div class="plg-sec">' +
          '<h4>权限（用到什么勾什么，审核会核对）</h4>' +
          '<div class="plg-perms" id="pfPerms">' +
            PERMS.map(function (p) {
              return '<label class="plg-perm"><input type="checkbox" value="' + p.k + '">' +
                '<span><b>' + p.t + '</b><span>' + p.d + '</span></span></label>';
            }).join('') +
          '</div>' +
          '<div class="plg-f" style="margin-top:10px"><label>联网域名（选填，逗号分隔，如 api.example.com）</label>' +
            '<input type="text" id="pfNet" placeholder="不联网就留空"></div>' +
        '</div>' +

        '<div class="plg-sec">' +
          '<h4>插件代码</h4>' +
          '<div class="plg-f">' +
            '<label>单文件 JavaScript，只能用规范里给的 xcl API</label>' +
            '<textarea id="pfCode" class="plg-code" spellcheck="false" placeholder="xcl.commands.register({&#10;  id: \'hello\',&#10;  title: \'说声你好\',&#10;  run: function(){ xcl.ui.toast(\'你好\'); }&#10;});"></textarea>' +
            '<div class="hint" style="display:flex;align-items:center;gap:10px">' +
              '<label class="plg-mini" style="display:inline-flex;align-items:center;cursor:pointer">' +
                '从文件读取<input type="file" id="pfFile" accept=".js,.txt" style="display:none">' +
              '</label>' +
              '<span id="pfSize">0 字符</span>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="plg-form-foot">' +
          '<span class="grow">提交后进入人工审核，通过即对所有用户可见。同一个 ID 再次提交视为更新，版本号需递增。</span>' +
          '<button type="button" class="plg-submit" id="pfSend">提交审核</button>' +
        '</div>' +

        '<div id="pfPubs" style="margin-top:6px"></div>' +
      '</div>';

    var iconPick = 'cube';
    doc.getElementById('pfIcons').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-icon]');
      if (!b) return;
      iconPick = b.getAttribute('data-icon');
      $$('#pfIcons button').forEach(function (x) { x.classList.toggle('on', x === b); });
    });

    var codeEl = doc.getElementById('pfCode');
    var sizeEl = doc.getElementById('pfSize');
    codeEl.addEventListener('input', function () {
      sizeEl.textContent = codeEl.value.length + ' 字符' + (codeEl.value.length > 200000 ? '（超出 200KB 上限）' : '');
    });
    doc.getElementById('pfFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        codeEl.value = String(rd.result || '');
        sizeEl.textContent = codeEl.value.length + ' 字符';
        toast('已读取 ' + f.name);
      };
      rd.readAsText(f, 'utf-8');
    });

    doc.getElementById('pfSend').addEventListener('click', function () {
      submitPlugin(iconPick);
    });

    loadPubs();
  }

  function submitPlugin(icon) {
    var H = host();
    if (!H || !H.market) { toast('插件运行时未就绪'); return; }

    var g = function (id) { var e = doc.getElementById(id); return e ? e.value.trim() : ''; };
    var name = g('pfName'), id = g('pfId'), ver = g('pfVer'), author = g('pfAuthor');
    var sum = g('pfSum'), desc = g('pfDesc'), cat = g('pfCat');
    var code = doc.getElementById('pfCode').value;
    var net = g('pfNet');

    if (!name) { toast('先填插件名称'); return; }
    if (!/^[a-z0-9]+(\.[a-z0-9-]+)+$/.test(id)) { toast('插件 ID 要像 com.you.hello 这样'); return; }
    if (!/^\d+\.\d+\.\d+$/.test(ver)) { toast('版本号写成 1.0.0 这种格式'); return; }
    if (!sum) { toast('写一句话简介'); return; }
    if (!code.trim()) { toast('插件代码不能为空'); return; }
    if (code.length > 204800) { toast('代码超过 200KB 上限'); return; }

    var perms = $$('#pfPerms input:checked').map(function (x) { return x.value; });
    net.split(/[,，\s]+/).filter(Boolean).forEach(function (h) {
      perms.push('net:' + h.replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
    });

    var btn = doc.getElementById('pfSend');
    btn.disabled = true;
    btn.textContent = '提交中…';

    H.market.upload({
      id: id, name: name, version: ver, author: author || '匿名',
      summary: sum, description: desc, category: cat,
      icon: icon, code: code, permissions: perms, status: 'pending'
    }).then(function (r) {
      btn.disabled = false;
      btn.textContent = '提交审核';
      if (r && r.ok === false) { toast('提交失败：' + (r.error || '未知原因')); return; }
      toast('已提交，等待审核');
      doc.getElementById('pfCode').value = '';
      doc.getElementById('pfSum').value = '';
      loadPubs();
    }).catch(function (err) {
      btn.disabled = false;
      btn.textContent = '提交审核';
      toast('提交失败：' + ((err && err.message) || '网络异常'));
    });
  }

  function loadPubs() {
    var H = host();
    var box = doc.getElementById('pfPubs');
    if (!box) return;
    if (!H || !H.market || !H.whoami) return;
    var me = H.whoami();
    box.innerHTML = '<div class="plg-sec"><h4>我提交的插件</h4><div class="plg-list" id="pfPubList">' +
      '<div class="plg-empty" style="padding:26px"><b>加载中…</b></div></div></div>';

    H.market.mine(me).then(function (list) {
      var rows = (list || []).map(norm).filter(Boolean);
      var wrap = doc.getElementById('pfPubList');
      if (!wrap) return;
      if (!rows.length) {
        wrap.innerHTML = '<div class="plg-empty" style="padding:26px"><b>还没有提交过</b>' +
          '<p>填完上面的信息点「提交审核」，这里会显示审核进度。</p></div>';
        return;
      }
      wrap.innerHTML = rows.map(function (p) {
        var cls = p.status === 'pending' ? 'pending' : (p.status === 'rejected' ? 'rejected' : '');
        var badge = p.status === 'approved'
          ? '<span class="plg-badge ok">已上架</span>'
          : (p.status === 'rejected' ? '<span class="plg-badge bad">已驳回</span>' : '<span class="plg-badge wait">待审核</span>');
        return '<div class="plg-row ' + cls + '">' +
          '<div class="plg-ic sm">' + iconSvg(p.icon, 18) + '</div>' +
          '<div class="plg-info"><b>' + esc(p.name) + ' ' + badge + '</b>' +
            '<span>v' + esc(p.version) + ' · ' + esc(p.category) +
            (p.reviewNote ? ' · 审核意见：' + esc(p.reviewNote) : '') + '</span></div>' +
          '<button type="button" class="plg-mini" data-pub="' + esc(p.id) + '">查看代码</button>' +
        '</div>';
      }).join('');

      wrap.addEventListener('click', function (e) {
        var b = e.target.closest('[data-pub]');
        if (!b) return;
        var one = rows.filter(function (x) { return x.id === b.getAttribute('data-pub'); })[0];
        if (!one) return;
        openDialog({
          icon: one.icon, title: one.name, sub: 'v' + one.version + ' · ' + one.author,
          body: '<pre style="margin:0;padding:14px;border-radius:var(--r-m);background:var(--panel-2);border:1px solid var(--stroke);' +
            'font-family:ui-monospace,Consolas,monospace;font-size:11.8px;line-height:1.65;overflow:auto;max-height:420px">' +
            esc(one.code || '（没有代码）') + '</pre>',
          foot: '<div class="grow"></div><button type="button" class="plg-mini" data-x="close">关闭</button>'
        });
      });
    }).catch(function () {
      var wrap = doc.getElementById('pfPubList');
      if (wrap) wrap.innerHTML = '<div class="plg-empty" style="padding:26px"><b>暂时读不到</b><p>云端连接失败，稍后再试。</p></div>';
    });
  }

  /* ---------------- 通用：渲染当前 tab ---------------- */
  function renderBody() {
    if (!state.built) return;
    var cats = doc.getElementById('plgCats');
    if (cats) cats.style.display = state.tab === 'market' ? '' : 'none';
    if (state.tab === 'market') { if (!state.market.length && !state.marketErr) loadMarket(); else renderMarket(); }
    else if (state.tab === 'mine') renderMine();
    else if (state.tab === 'publish') renderPublish();
  }

  function emptyBox(icon, title, text, btnText) {
    return '<div class="plg-empty">' +
      '<div class="e-ic">' + iconSvg(icon, 22) + '</div>' +
      '<b>' + esc(title) + '</b>' +
      '<p>' + esc(text) + '</p>' +
      (btnText ? '<button type="button" class="plg-btn" style="margin-top:4px">' + esc(btnText) + '</button>' : '') +
    '</div>';
  }

  /* ---------------- 详情弹窗 ---------------- */
  function openDetail(id) {
    var p = state.market.filter(function (x) { return x.id === id; })[0];
    if (!p) return;
    var on = (state.mine || []).some(function (x) { return x.id === id; });

    var desc = p.description ? mdToHtml(p.description) : '<p style="color:var(--txt-3)">作者没写详细说明。</p>';
    var permRow = p.permissions.length
      ? p.permissions.map(function (k) { return '<span class="plg-tag">' + esc(k) + '</span>'; }).join('')
      : '<span style="color:var(--txt-3)">未申请任何权限（纯展示型）</span>';

    openDialog({
      icon: p.icon,
      title: p.name,
      sub: 'v' + p.version + ' · ' + p.author + (p.installs ? ' · ' + p.installs + ' 次启用' : ''),
      wide: true,
      body:
        '<div class="plg-doc">' + desc + '</div>' +
        '<div style="margin-top:18px;padding-top:16px;border-top:1px solid var(--stroke)">' +
          '<div style="font-size:11.5px;color:var(--txt-3);margin-bottom:7px">申请的权限</div>' +
          '<div style="display:flex;flex-wrap:wrap;gap:6px">' + permRow + '</div>' +
        '</div>' +
        '<div style="margin-top:16px;padding:12px 14px;border-radius:var(--r-m);background:var(--accent-soft);' +
        'font-size:11.8px;line-height:1.65;color:var(--txt-2)">' +
          '插件代码不下载到本地磁盘，启用后由云端直接加载进沙箱运行；停用即从内存卸载。' +
        '</div>',
      foot: '<div class="grow"></div>' +
        '<button type="button" class="plg-mini" data-x="close">关闭</button>' +
        (on ? '<button type="button" class="plg-mini" data-openpanel="' + esc(p.id) + '">打开面板</button>' : '') +
        '<button type="button" class="plg-submit" data-enable="' + esc(p.id) + '"' + (on ? ' disabled' : '') + '>' +
          (on ? '已启用' : '启用这个插件') + '</button>'
    });

    var ob = doc.querySelector('.plg-mask [data-openpanel]');
    if (ob) {
      ob.addEventListener('click', function () {
        closeDialog();
        setTimeout(function () { openPanelDialog(p); }, 90);
      });
    }

    var eb = doc.querySelector('.plg-mask [data-enable]');
    if (eb) {
      eb.addEventListener('click', function () {
        eb.disabled = true;
        eb.textContent = '启用中…';
        var H2 = host();
        var pr = H2 && H2.installed ? H2.installed.enable(p.id)
          : Promise.reject(new Error('插件运行时未就绪'));
        pr.then(function (r) {
          if (r && r.ok === false) {
            toast('启用失败：' + (r.error || '未知原因'));
            eb.disabled = false;
            eb.textContent = '启用这个插件';
            return;
          }
          eb.textContent = '已启用';
          refreshMine();
          /* 装完直接把面板推到眼前，省得用户再去「我的插件」里找一遍 */
          setTimeout(function () {
            closeDialog();
            openPanelDialog(p);
          }, 260);
        })['catch'](function (err) {
          toast('启用失败：' + ((err && err.message) || '网络异常'));
          eb.disabled = false;
          eb.textContent = '启用这个插件';
        });
      });
    }
  }

  /* ---------------- 弹窗基座 ---------------- */
  function openDialog(opt) {
    closeDialog();
    var mask = doc.createElement('div');
    mask.className = 'plg-mask';
    mask.innerHTML =
      '<div class="plg-dlg' + (opt.wide ? ' wide' : '') + (opt.narrow ? ' narrow' : '') + '" role="dialog" aria-modal="true">' +
        '<div class="plg-dlg-h">' +
          '<div class="plg-ic">' + iconSvg(opt.icon || 'cube', 20) + '</div>' +
          '<div><b>' + esc(opt.title || '') + '</b><span>' + esc(opt.sub || '') + '</span></div>' +
          '<button type="button" class="x" data-x="close" aria-label="关闭">' +
            '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>' +
          '</button>' +
        '</div>' +
        '<div class="plg-dlg-b">' + (opt.body || '') + '</div>' +
        (opt.foot ? '<div class="plg-dlg-f">' + opt.foot + '</div>' : '') +
      '</div>';

    mask.addEventListener('click', function (e) {
      if (e.target === mask || (e.target.closest && e.target.closest('[data-x="close"]'))) closeDialog();
    });
    doc.body.appendChild(mask);

    doc.addEventListener('keydown', escHandler);
    return mask;
  }
  function escHandler(e) { if (e.key === 'Escape') closeDialog(); }
  function closeDialog() {
    /* 弹窗里如果是插件面板，关掉要把面板卸载，否则插件的定时器会留在后台 */
    if (state.panelOf) {
      try { host() && host().panels && host().panels.unmount(state.panelOf); } catch (e) {}
      state.panelOf = '';
    }
    var m = doc.querySelector('.plg-mask');
    if (m) m.remove();
    doc.removeEventListener('keydown', escHandler);
  }

  /* 插件面板：主界面本来没有挂载点，这里开一个弹窗承载 */
  function openPanelDialog(p) {
    var H = host();
    if (!H || !H.panels) { toast('插件运行时未就绪'); return; }

    var panels = H.panels.list() || [];
    if (!panels.some(function (x) { return x.pluginId === p.id; })) {
      toast('这个插件没有面板');
      return;
    }

    openDialog({
      icon: p.icon,
      title: p.name,
      sub: '插件面板',
      narrow: true,
      body: '<div id="plgPanelHost" class="plg-panel"></div>',
      foot: '<div class="grow"></div><button type="button" class="plg-mini" data-x="close">关闭</button>'
    });

    var el = doc.getElementById('plgPanelHost');
    state.panelOf = p.id;
    var ok = false;
    try { ok = H.panels.mount(p.id, el); } catch (e) {}
    if (!ok) {
      el.innerHTML = '<div class="plg-empty" style="padding:34px 20px">' +
        '<b>面板没有渲染出来</b>' +
        '<p>到「我的插件 → 日志」看具体报错，一般是插件代码在 mount 里抛了异常。</p></div>';
    }
  }

  /* ---------------- 开发我的插件 ---------------- */
  var PROMPT_HEAD =
    '你是 X Craft Launcher（一个 Windows 桌面版我的世界启动器）的插件开发者。\n' +
    '请为我开发一个插件，完成后把插件提交到插件市场，并更新官网与 GitHub 仓库。\n\n' +
    '【我要的插件】\n' +
    '（在这里写清楚需求，例如：一个面板，显示今天各个实例各玩了多久，按累计时长排序）\n\n' +
    '【必须遵守的开发规范】\n' +
    '下面是从官方规范复制的完整内容，请严格按它写代码：\n\n';

  var PROMPT_TAIL =
    '\n\n【交付要求】\n' +
    '1. 输出 plugin.js 源码：单文件，只用全局对象 xcl，不 require / import 任何模块，不用 process、fs、fetch、localStorage\n' +
    '2. 输出插件清单：id、name、version、author、summary、description、category、icon、permissions\n' +
    '3. 逐个说明申请的权限分别用来干什么，不要多申请\n' +
    '4. 面板界面只用规范第六节里的 CSS 变量，全圆角、不用 emoji 图标，浅色与深色主题都要能看\n' +
    '5. 更新官网 xcl-site/index.html 的插件市场板块数据源与开发文档页\n' +
    '6. 把改动提交到 GitHub 仓库，commit message 说明这次加了什么插件、改了什么\n';

  function openDevDialog() {
    openDialog({
      icon: 'terminal',
      title: '开发我的插件',
      sub: 'API v1 · 单文件 JavaScript，沙箱运行',
      wide: true,
      body:
        '<div class="plg-ways">' +
          '<div class="plg-way">' +
            '<span class="n">方式一</span>' +
            '<b>自己写</b>' +
            '<p>读一遍开发规范，照着示例写一个单文件 JS，贴进「发布」提交审核。熟悉前端的话十分钟能跑起来。</p>' +
            '<div class="acts">' +
              '<button type="button" class="primary" data-dev="doc">阅读开发文档</button>' +
              '<button type="button" data-dev="txt">下载规范 TXT</button>' +
            '</div>' +
          '</div>' +
          '<div class="plg-way">' +
            '<span class="n">方式二</span>' +
            '<b>交给 Agent / Harness</b>' +
            '<p>把提示词复制到 DeepSeek Harness 或任意 Agent 的输入框，它会带着完整规范去写，写完还能顺手改官网和仓库。</p>' +
            '<div class="acts">' +
              '<button type="button" class="primary" data-dev="prompt">复制提示词</button>' +
              '<button type="button" data-dev="prompttxt">下载提示词 TXT</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div style="margin-top:14px;padding:13px 15px;border-radius:var(--r-m);background:var(--panel-2);' +
        'border:1px solid var(--stroke);font-size:11.8px;line-height:1.7;color:var(--txt-3)">' +
          '提示词里已经包含：规范全文、交付要求、以及「更新官网和 GitHub 仓库」的指令。你只需要把最上面那句需求改成自己想做的功能。' +
        '</div>',
      foot: '<div class="grow" style="font-size:11.5px;color:var(--txt-3)">规范同时内置在本页，离线也能看</div>' +
        '<button type="button" class="plg-mini" data-x="close">关闭</button>'
    });

    doc.querySelector('.plg-mask').addEventListener('click', function (e) {
      var b = e.target.closest('[data-dev]');
      if (!b) return;
      var kind = b.getAttribute('data-dev');
      if (kind === 'doc') { closeDialog(); setTimeout(openDocDialog, 80); }
      else if (kind === 'txt') downloadText('XCL-插件开发规范-v1.md', SPEC_MD);
      else if (kind === 'prompt') copyText(PROMPT_HEAD + SPEC_MD + PROMPT_TAIL, '提示词已复制，粘贴到 Agent 输入框就能用');
      else if (kind === 'prompttxt') downloadText('XCL-插件开发提示词.txt', PROMPT_HEAD + SPEC_MD + PROMPT_TAIL);
    });
  }

  function openDocDialog() {
    openDialog({
      icon: 'book',
      title: '插件开发文档',
      sub: 'API v1 · 对应启动器 1.1.8',
      wide: true,
      body: '<div class="plg-doc">' + mdToHtml(SPEC_MD) + '</div>',
      foot: '<div class="grow"></div>' +
        '<button type="button" class="plg-mini" data-x="close">关闭</button>' +
        '<button type="button" class="plg-submit" id="plgDocDl">下载 TXT</button>'
    });
    var dl = doc.getElementById('plgDocDl');
    if (dl) dl.addEventListener('click', function () { downloadText('XCL-插件开发规范-v1.md', SPEC_MD); });
  }

  function copyText(text, okMsg) {
    function fallback() {
      var ta = doc.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0';
      doc.body.appendChild(ta);
      ta.select();
      try { doc.execCommand('copy'); toast(okMsg); }
      catch (e) { toast('复制失败，请手动选择'); }
      ta.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(okMsg); }).catch(fallback);
    } else fallback();
  }

  function downloadText(filename, text) {
    try {
      var blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      var a = doc.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      doc.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1200);
      toast('已开始下载 ' + filename);
    } catch (e) { toast('下载失败：' + e.message); }
  }

  /* ---------------- 入口 ---------------- */
  function boot() {
    var page = doc.getElementById('page-plugins');
    if (!page) return;
    injectCss();
    buildRoot();
    renderCats();

    /* 切到本页时才拉数据：避免启动时多打一次网络 */
    function enter() {
      if (!page.classList.contains('active')) return;
      refreshMine();
      if (!state.market.length || state.q || state.cat) loadMarket();
      else renderBody();
    }

    var mo = new MutationObserver(function () { enter(); });
    mo.observe(page, { attributes: true, attributeFilter: ['class'] });

    /* 宿主状态变化（启用/停用/加载失败）时同步列表 */
    function bindHost() {
      var H = host();
      if (!H || !H.on) return false;
      H.on('change', function () {
        refreshMine();
        if (state.tab === 'market') renderMarket();
      });
      return true;
    }
    if (!bindHost()) {
      var tries = 0;
      var t = setInterval(function () {
        if (bindHost() || ++tries > 40) clearInterval(t);
      }, 250);
    }

    if (page.classList.contains('active')) enter();
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
