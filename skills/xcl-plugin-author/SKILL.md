---
name: xcl-plugin-author
description: 面向 X Craft Launcher（XCL）的插件开发技能。当需要为 XCL 开发插件、把插件想法变成 plugin.js 与清单、按官方 API v1 规范自检插件，或解释 XCL 插件能用哪些能力时使用。只做开发与自检，不包含维护者侧的审核后台。
display_name: XCL 插件开发
description_zh: 按 XCL 官方插件规范生成单文件插件与清单，并在提交前完成机械自检和人工复核。
category: productivity
version: "1.0.0"
agent_created: true
metadata:
  version: "1.0.0"
  date: "2026-12-19"
---

# XCL 插件开发

## 用途

把用户的需求变成可提交到 X Craft Launcher 插件市场的插件：一个单文件 `plugin.js`、一份 `manifest.json`，以及一份自检结论。适用于「帮我做个 XCL 插件」「这个想法能不能做成启动器插件」「按规范检查我的插件」这类任务。

审核是维护者侧的独立流程，不属于本技能。本技能只做作者自检，不包含云端端点、访问密钥或审核写回命令。

## 工作流程

### 1. 确认需求

从用户描述里提取：插件要做什么、触发方式（命令 / 面板 / 事件）、需要访问哪些数据或域名。信息不足时只问影响实现的关键点，不打断其他部分。

### 2. 读取规范

读取 `references/plugin-spec.md`（与仓库根目录 `PLUGIN-SPEC.md` 内容一致）。它定义了 API v1、权限表、清单字段、样式变量、三个完整示例和提交流程。写代码前先确认：

- 能力是否都在 `xcl` 全局对象里；插件运行在受限沙箱，不接触 Node.js 与任意文件。
- 所需权限是否都有对应声明；权限要最小够用。
- 面板是否只操作 `mount(el)` 传入的 `el`。

### 3. 产出文件

把结果写到仓库相对路径 `plugins/<插件id>/` 下：

- `plugin.js`：单文件 JavaScript，只用 `xcl`，不 `require` / `import`，不用 `process`、`fs`、`fetch`、`localStorage`。
- `manifest.json`：按规范第二节填字段，`permissions` 用数组。
- `README.md`（可选）：说明功能、权限用途、使用方法。

从 `assets/plugin.template.js` 与 `assets/manifest.template.json` 起步，按需求改写。所有路径一律用仓库相对路径，不要写入任何本机绝对路径或用户目录。

### 4. 本地自检

在仓库根目录运行：

```bash
node skills/xcl-plugin-author/scripts/lint.cjs plugins/<插件id>/plugin.js plugins/<插件id>/manifest.json
```

脚本检查元信息、沙箱越权调用、死循环、权限一致性、网络域名、样式硬编码与定时器清理。`level=error` 必须修掉；`level=warn` 可以保留，但要在交付说明里解释。加 `--json` 可拿到结构化结果。

### 5. 人工复核

自检通过后逐条确认：

1. 简介说的事与代码做的事一致，没有暗藏网络请求或外发数据。
2. 没有把账号标识、昵称、本机路径发往外部域名。
3. 调 `xcl.game.launch()` 之前有 `xcl.ui.confirm` 让用户确认。
4. 面板只用规范第六节的 CSS 变量，全圆角、无 emoji 图标，浅色与深色主题都能看清。
5. `setInterval` / `setTimeout` 在 `onUnload` 里清理。

### 6. 交付

给出：插件文件路径、清单内容、每项权限的用途说明、自检结论。提交审核由用户在启动器的「插件 → 开发我的插件」里完成；把审核结论写回市场不属于本技能。

## 硬性约束

- 单文件 JS，不引模块、不动态执行代码、不直接操作启动器自身 DOM。
- 权限只声明实际用到的；网络只允许 `https`，且域名必须在清单里声明。
- 面板圆角跟随 `var(--r-m)`，图标用内联 SVG，禁止 emoji 与写死颜色。
- 不写本机绝对路径；所有路径用仓库相对路径表达。
- 不输出访问密钥、端点凭据或审核后台命令。

## 资源

- `references/plugin-spec.md`：官方插件开发规范 API v1 全文。
- `scripts/lint.cjs`：本地机械自检，无外部依赖，Node 18+ 可运行。
- `assets/plugin.template.js`：最小命令插件模板。
- `assets/manifest.template.json`：清单模板。

## 边界

- 只生成与检查 XCL 插件，不修改启动器主进程或前端补丁。
- 不代替用户提交审核，不代替维护者做审核决定。
- 规范与代码行为冲突时，以规范为准并向用户指出冲突点。
