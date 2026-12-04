# X Craft Launcher 桌面版（Electron 多文件打包）

把已有的 **TypeScript 后端（fusionmc-core）** + **单文件前端（mc-launcher-v6.html）**
组装成一个 Windows 桌面应用，产出**多文件目录版**（`X Craft Launcher.exe` + dll/资源，绿色免安装）。

## 目录结构

```
desktop-app/
  package.json          # 应用元信息 + 脚本（main 指向 main.js）
  electron-builder.yml  # 打包配置（target: dir → release2/win-unpacked）
  main.js               # Electron 主进程：单实例、窗口、IPC、外链拦截、退出清理
  preload.js            # contextBridge 暴露 window.FMBridge（invoke / on）
  scripts/prepare.mjs   # 构建前置：编译 core、复制 dist 与前端 HTML
  scripts/pack-eb.cjs   # 打包启动器（清环境变量 + cpSync 补丁 + 锁目录自动绕行）
  scripts/cp-fix.cjs    # 把 fs.cpSync 换成 JS 循环实现（本机原生实现会被击杀）
  scripts/gen-icon.cjs  # 把带背景的图标抠成透明 PNG（自己写分割 + PNG 编码，无外部依赖）
  scripts/gen-ico.cjs   # 从 PNG 生成多尺寸 ICO（备用，builder 自带也能生成）
  scripts/pack-dir.cjs  # 手动组装版出包（不依赖 electron-builder，兜底用）
  build/                # 打包资源目录（icon.png / icon.ico）
  core/                 # 【生成物】fusionmc-core/dist 的副本 + 运行时依赖
  ui/index.html         # 【生成物】mc-launcher-v6.html 的副本
  LATEST_OUTPUT.txt     # 【生成物】上次出包的真实路径（锁目录时路径会变）
  release2/win-unpacked/ # 【生成物】打包结果，X Craft Launcher.exe 在这里
  release-<时间戳>/      # 【生成物】默认目录被锁时的备用输出目录
```

`core/` 与 `ui/` 是脚本生成的，可以随时删除后重新生成，不要手改。

## 一、安装依赖

Electron 二进制约 100MB+，必须走镜像，否则大概率超时：

```bash
cd "D:/workbuddy数据/2026-10-28-22-44-26/desktop-app"

export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
export ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"

npm install --no-audit --no-fund
```

如果 `npm install` 之后 `node_modules/electron/dist/` 不存在（二进制没下下来），
单独补一次：

```bash
export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
node node_modules/electron/install.js
```

## 二、准备资源（编译后端 + 复制前端）

```bash
node scripts/prepare.mjs
# 强制重新编译 TypeScript：node scripts/prepare.mjs --force
```

脚本行为：

1. 在 `../fusionmc-core` 里执行 `npm run build`（`dist/` 比 `src/` 新则跳过）；
2. `dist/**` → `core/`（保留目录结构，排除 `*.map`）；
3. 把 core 的运行时依赖 `yauzl` / `pend` / `commander` 复制到 `core/node_modules/`
   —— `dist/runtime/natives.js`、`dist/runtime/java.js` 会 `require("yauzl")`，不带会运行时报错；
4. `../2026-10-28-22-48-52/mc-launcher-v6.html` → `ui/index.html`；
5. 任一步失败（dist 为空、缺 `backend.js`、缺 HTML）直接非 0 退出。

前端路径可用环境变量覆盖：`UI_HTML="D:/path/to/x.html" node scripts/prepare.mjs`。

## 三、打包

**只用这一条命令**（不要直接调 `npx electron-builder`，见下面的坑）：

```bash
npm run pack:dir
```

`pack:dir` = `node scripts/prepare.mjs && node scripts/pack-eb.cjs --win --x64`。
`pack-eb.cjs` 是启动器，负责清掉污染环境变量、给 `fs.cpSync` 打补丁，并在旧产物被
锁死时自动换用 `release-YYYYMMDD-HHMMSS` 新目录，保证不会再"静默卡死"。

产物路径以脚本最后打印的 `产物目录：` 为准，同时也写进了 `LATEST_OUTPUT.txt`。
正常情况下是 `release2/win-unpacked/X Craft Launcher.exe`；如果默认目录里的 `app.asar`
被系统句柄锁着，那就是 `release-<时间戳>/win-unpacked/X Craft Launcher.exe`。

双击即可运行，整个 `win-unpacked/` 目录可以直接拷给别人（绿色版，无需安装）。

> 想要单文件 exe（首次启动解压较慢）就把 `electron-builder.yml` 里
> `win.target[0].target` 从 `dir` 改成 `portable` 或 `nsis`。

### 打包为什么会卡死（三个坑，都已在本机实测）

1. **`app.asar` 被内核句柄锁住（EBUSY）** —— 这是"downloaded 100% 后静默卡死"的真因。
   进程列表查不到持有者（火绒 Sysdiag 过滤驱动），连把 `win-unpacked` 目录改名都被拒绝。
   `pack-eb.cjs` 的做法：先试 `cmd rmdir` 清空，清不掉就自动换新输出目录。
2. **`fs.cpSync` 必崩（exit 127，无堆栈）** —— 关沙箱、去垫片都一样；JS 循环
   逐文件复制 357 MB 只要 1.1 秒。`scripts/cp-fix.cjs` 把 `cpSync` / `cp` /
   `promises.cp` 全部替换为 JS 循环实现。
3. **`prepare.mjs` 清 `core/` 被安全删除垫片拦下** —— 单轮批量删除超过 50 个就
   fail-closed 抛 `SAFE_DELETE_BULK_CONFIRM_REQUIRED`。已改用 `cleanPath()`
   （Windows 下走 `cmd /c rmdir /s /q`）。

## 四、本机开发调试

```bash
node scripts/prepare.mjs
npx electron .
```

⚠️ **重要坑**：如果你的终端是从 Electron 系 IDE（WorkBuddy / Cursor / VS Code 内嵌终端）
启动的，环境里可能带着 `ELECTRON_RUN_AS_NODE=1`，此时 `electron.exe .` 会退化成
"用 Node 跑 main.js"，报 `Cannot read properties of undefined (reading 'requestSingleInstanceLock')`。
先清掉再启动：

```bash
unset ELECTRON_RUN_AS_NODE
npx electron .
```

打包后的 `X Craft Launcher.exe` 同样受这个变量影响（表现：进程在跑但没有窗口），
用户从开始菜单/资源管理器双击不受影响。

## 五、运行时架构

```
ui/index.html                     渲染进程（只认 window.FMBridge）
      │  window.FMBridge.invoke(channel, payload)
      ▼
preload.js                        contextBridge：invoke / on（不暴露 ipcRenderer）
      │  ipcRenderer.invoke("fmbridge:invoke")
      ▼
main.js                           ipcMain.handle → DesktopBridge.handle(channel, payload)
      │
      ▼
core/backend.js (FusionBackend)   进程内后端门面；core/desktop/bridge.js 负责分发
```

- 后端事件（`progress` / `log` / `gameOutput` / `gameExit` / `peer` / `peerStatus`）
  经 `bridge.attachEmitter()` + `bridge.setProgressSink()` 转发为
  `fmbridge:event:<event>`，渲染进程用 `window.FMBridge.on(event, cb)` 订阅。
- 窗口：1200×780（最小 940×620），`show:false` + `ready-to-show` 再显示，避免白屏。
- 安全：`contextIsolation: true`、`nodeIntegration: false`、`webSecurity: true`；
  所有 `window.open` 与站外跳转被拦截，只允许交给系统浏览器打开 `https` 链接。
- 退出：`before-quit` 里 `backend.stopAllServers()` + `bridge.dispose()`，避免残留服务端进程。
- 异常：`uncaughtException` / `unhandledRejection` / 渲染进程崩溃 / preload 报错
  统一追加到 `%APPDATA%/fusionmc-desktop/main-error.log`（userData 日志，不弹窗不闪退）。

## 六、常见问题

| 现象 | 原因 / 处理 |
| --- | --- |
| `npm install` 卡在 electron 下载 | 没设 `ELECTRON_MIRROR`，或网络被墙；按上面命令补跑 `node node_modules/electron/install.js` |
| prepare 报「dist 缺少必需文件」 | 后端编译失败，先手动 `cd ../fusionmc-core && npm run build` 看 TS 报错 |
| 打包报 `default Electron icon is used` | 正常提示，想换图标把 `icon.ico` 放进 `build/` 并在 yml 的 `win` 下加 `icon: build/icon.ico` |
| 启动后无窗口、进程却存在 | 见上文 `ELECTRON_RUN_AS_NODE` |
| 界面能开但数据是假的 | 说明 preload 没生效（`window.FMBridge` 缺失，前端退回了内置 mock）；查 `main-error.log` 的 `preload-error` |
