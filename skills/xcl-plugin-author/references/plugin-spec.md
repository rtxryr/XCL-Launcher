# X Craft Launcher 插件开发规范 · API v1

> 适用于 X Craft Launcher 1.1.8 及以上版本。插件是**一段 JavaScript**，在启动器内的受限沙箱中运行，不接触 Node.js、不读写任意文件、不启动进程。

---

## 一、什么是插件

插件可以：

- 往启动器里加**命令**（Ctrl+K 能搜到，也能绑定快捷键）
- 往「插件」页加**面板**（自己的一块界面）
- 读当前实例、账号信息，发起启动
- 弹自己的提示、确认框
- 存自己的小数据（按插件隔离，互不干扰）
- 在**声明过的域名**下发网络请求

插件**不能**：

- `require` / `import` 任何模块，不能用 `process`、`fs`、`child_process`
- 读写插件存储以外的任何本地数据
- 修改启动器自身的界面结构、其他插件的数据
- 后台常驻偷偷联网（只允许响应用户操作或生命周期钩子时请求）

---

## 二、插件清单

上传到插件市场时，除源码外还要填这些元信息。它们构成一条市场记录：

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | 是 | 唯一标识，反向域名风格，如 `com.you.hello`。一经发布不可改 |
| `name` | 是 | 显示名，2–24 字 |
| `version` | 是 | 语义化版本，如 `1.0.0` |
| `author` | 是 | 作者名 |
| `summary` | 是 | 一句话简介，≤ 60 字，市场列表里显示 |
| `description` | 否 | 详细说明，支持换行与简单 Markdown（`#` `-` `**粗体**` `` `代码` ``） |
| `category` | 是 | `工具` / `界面` / `游戏` / `效率` / `其他` 五选一 |
| `tags` | 否 | 逗号分隔，最多 5 个 |
| `icon` | 否 | 内置图标名，见下表；不填按 `cube` |
| `permissions` | 否 | 权限数组，不声明就用不了对应能力，见第三节 |

**内置图标名**（不能用 emoji，市场统一走矢量图标）：

`cube` `spark` `gear` `chart` `terminal` `palette` `bolt` `leaf` `book` `clock`

---

## 三、权限

| 权限 | 开放的能力 |
|---|---|
| `storage` | `xcl.storage.*` |
| `notify` | `xcl.ui.toast` / `xcl.ui.notify` |
| `ui.panel` | `xcl.panels.register` |
| `ui.command` | `xcl.commands.register` |
| `game.read` | `xcl.game.info()` / `xcl.instances.*` / `xcl.account.current()` |
| `game.launch` | `xcl.game.launch()` |
| `net:<host>` | `xcl.net.fetch` 访问该域名，如 `net:api.example.com`。支持 `net:*` 但审核会额外核实用途 |
| `events` | `xcl.events.on/off` |

没声明的权限被调用时**直接抛错**，错误会出现在「插件 → 我的插件 → 运行日志」里，不会静默失败。

---

## 四、API 参考

插件代码里有一个全局对象 `xcl`。**不要**假设它有 `window`、`document`——`document` 是可用的（面板里要渲染界面），但请不要操作启动器自身的 DOM 节点，只操作 `mount(el)` 交给你的那个 `el`。

### 4.1 基础

```js
xcl.version            // '1'，API 版本号
xcl.plugin.id          // 当前插件 id
xcl.plugin.name        // 当前插件名
xcl.plugin.version     // 当前插件版本
xcl.log(...args)       // 写运行日志（不进控制台，进「我的插件」日志面板）
```

### 4.2 命令

```js
xcl.commands.register({
  id: 'hello.say',      // 插件内唯一
  title: '说声你好',     // 命令面板里显示
  desc: '弹一句问候',    // 可省略
  keys: 'Ctrl+Alt+H',   // 可省略，绑定全局快捷键
  run() {
    xcl.ui.toast('你好');
  }
});

xcl.commands.unregister('hello.say');
```

注册后按 Ctrl+K 搜索命令标题即可执行。

### 4.3 面板

「插件」页每个已启用插件可以挂一块面板，用户点插件卡片进入。

```js
xcl.panels.register({
  id: 'main',
  title: '你好世界',
  icon: 'spark',
  mount(el, ctx) {
    el.innerHTML = '<button id="hi">点我</button>';
    el.querySelector('#hi').onclick = () => xcl.ui.toast('你好');
  },
  unmount(el) {
    // 可选：清理定时器、事件监听
  }
});
```

- `el` 是一个空的 `<div>`，宽度撑满内容区，样式请用启动器的 CSS 变量（见第六节）以保持观感一致。
- `mount` 在用户打开你的插件面板时调用，`unmount` 在切走时调用。
- 一个插件最多注册 1 块面板。

### 4.4 提示与对话框

```js
xcl.ui.toast('已保存', 'ok');        // 第二参：ok / warn / err，默认 info
await xcl.ui.confirm({ title: '确认删除？', text: '不可恢复', ok: '删除', danger: true }); // → boolean
await xcl.ui.prompt({ title: '输入名称', value: '', placeholder: '名称' });              // → string | null
```

### 4.5 存储（需 `storage` 权限）

```js
xcl.storage.get('key', 默认值)   // 不存在返回默认值；值按 JSON 存取，支持对象
xcl.storage.set('key', 值)
xcl.storage.remove('key')
xcl.storage.keys()              // 本插件自己的 key 列表
```

数据存在本机，按插件 id 隔离，卸载插件时一并清除。

### 4.6 游戏与实例（需 `game.read`）

```js
xcl.game.info()
// → { instance: '1.20.1-Forge', version: '1.20.1', loader: 'forge',
//     java: '17', running: false, status: 'idle' }

xcl.instances.list()
// → [{ id, name, version, loader, lastPlayed }]

xcl.instances.active()   // → 当前选中实例 id
xcl.account.current()    // → { name, uuid, type: 'microsoft' | 'offline' } | null
```

### 4.7 启动（需 `game.launch`）

```js
await xcl.game.launch();          // 启动当前实例，返回 { ok, error? }
```

调用前建议用 `xcl.ui.confirm` 让用户确认。

### 4.8 网络（需 `net:<host>`）

```js
const data = await xcl.net.fetch('https://api.example.com/list', {
  method: 'GET',                  // GET / POST / PUT / DELETE
  headers: { 'Accept': 'application/json' },
  body: { page: 1 },              // 对象会被 JSON 序列化；传字符串则原样发送
  timeout: 10000                  // 可选，默认 10000，上限 15000
});
// → { status: 200, headers: {...}, text: '...', json: <解析结果 | null> }
```

限制：只允许 `https`；只能访问清单里声明过的域名（含子域）；响应体上限 1 MB；不能带 `Cookie`。

### 4.9 主题

```js
xcl.theme.get()   // → { theme: 'sky', accent: '#0f9fcd', radius: 18, dark: false }
```

### 4.10 事件（需 `events` 权限）

```js
const off = xcl.events.on('launch:exit', (data) => {
  xcl.log('游戏退出了', data.code);
});

// 可用事件：instance:change / launch:start / launch:exit / account:change / theme:change
// off() 取消订阅；插件卸载时自动全部解绑，但手动清理是好习惯
```

---

## 五、生命周期

```js
xcl.lifecycle.onLoad(() => { /* 插件启用时，注册命令与面板 */ });
xcl.lifecycle.onUnload(() => { /* 禁用/卸载时清理 */ });
```

也可以不写钩子，直接顶层执行注册代码——加载时执行一次，够用。

加载顺序固定：先执行插件代码（顶层），再依次触发 `onLoad`，最后把注册表挂到界面上。

---

## 六、样式

面板里请用下面这些 CSS 变量，深浅主题自动适配，不要写死颜色：

| 变量 | 用途 |
|---|---|
| `var(--txt)` | 正文 |
| `var(--txt-2)` | 次要文字 |
| `var(--txt-3)` | 弱化文字 |
| `var(--panel)` / `var(--panel-2)` | 卡片底 / 次级底 |
| `var(--stroke)` | 描边 |
| `var(--accent)` | 强调色 |
| `var(--accent-soft)` | 强调色淡底 |
| `var(--r-m)` | 中等圆角 |
| `var(--fx-blur)` | 毛玻璃模糊值 |

约定：

- 所有可见元素圆角跟随 `var(--r-m)`，**不要出现直角**
- 不要用 emoji 当图标，用内联 SVG（`stroke="currentColor"`）
- 字号正文 13px，标题 15px，说明 12px

---

## 七、完整示例

### 示例 A：最小插件（一条命令）

```js
xcl.commands.register({
  id: 'hi',
  title: '打个招呼',
  run() {
    xcl.ui.toast('插件跑起来了');
  }
});
```

清单：

```json
{
  "id": "com.demo.hi",
  "name": "打个招呼",
  "version": "1.0.0",
  "author": "你",
  "summary": "最小可用的插件示例",
  "category": "工具",
  "permissions": ["ui.command", "notify"]
}
```

### 示例 B：带面板的实例信息卡

```js
xcl.panels.register({
  id: 'main',
  title: '实例速览',
  icon: 'cube',
  mount(el) {
    const i = xcl.game.info();
    const a = xcl.account.current();
    el.innerHTML =
      '<div style="display:grid;gap:10px">' +
      card('当前实例', i.instance || '未选择') +
      card('游戏版本', i.version || '—') +
      card('加载器', (i.loader || '原版').toUpperCase()) +
      card('登录账号', a ? a.name : '未登录') +
      '</div>';

    function card(k, v) {
      return '<div style="padding:14px 16px;border-radius:var(--r-m);background:var(--panel);' +
        'border:1px solid var(--stroke)">' +
        '<div style="font-size:11.5px;color:var(--txt-3)">' + k + '</div>' +
        '<div style="margin-top:4px;font-size:15px;color:var(--txt)">' + v + '</div></div>';
    }
  }
});
```

清单权限：`["ui.panel", "game.read"]`

### 示例 C：联网 + 存储 + 事件

```js
let timer = null;

xcl.lifecycle.onLoad(async () => {
  const cache = xcl.storage.get('motd', null);
  if (cache) xcl.log('上次拿到的公告：', cache);

  await refresh();
  timer = setInterval(refresh, 30 * 60 * 1000);
});

async function refresh() {
  try {
    const r = await xcl.net.fetch('https://api.example.com/motd');
    if (r.status === 200 && r.json) {
      xcl.storage.set('motd', r.json.text);
      xcl.ui.toast('公告已更新', 'ok');
    }
  } catch (e) {
    xcl.log('拉取失败', e.message);
  }
}

xcl.commands.register({
  id: 'refresh',
  title: '刷新公告',
  run: refresh
});

xcl.lifecycle.onUnload(() => clearInterval(timer));
```

清单权限：`["net:api.example.com", "storage", "notify", "ui.command"]`

---

## 八、提交流程

1. 客户端左侧「插件」→ 右上「开发我的插件」
2. 选「我自己写」：读完本文档，把代码贴进上传编辑器（或选择本地 `.js` 文件）
3. 填清单字段 → 「提交审核」
4. 状态变 `待审核`；管理员在后台点通过后，状态变 `已上架`，所有用户都能在插件市场搜到并**一键启用，代码不落盘**，直接从云端加载进沙箱
5. 被驳回会带审核意见，改完重新提交即可（同一 `id` 覆盖更新，版本号需递增）

**审核底线**：不收集用户隐私、不未经允许联网、不篡改启动器界面、不绕过权限、不夹带下载执行外部代码。

---

## 九、调试

- 「插件 → 我的插件」有每个插件的**运行日志**（`xcl.log` 的输出 + 报错堆栈）
- 插件面板里可以直接 `throw` 看错误是否被捕获：错误只会影响当前插件，不会让启动器崩溃
- 上线前建议在浅色、深色两套主题下各看一遍

---

## 十、版本

| API 版本 | 启动器版本 | 变化 |
|---|---|---|
| 1 | 1.1.8 | 首个版本：命令、面板、提示、存储、实例信息、启动、网络、事件、主题 |
