# X Craft Launcher（XCL）

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)

X Craft Launcher 是一个面向 Windows 的开源 Minecraft 启动器。它把版本管理、一键开服、多账号联机、资源下载与游戏加速放在同一个界面里，支持深浅主题跟随、自定义图标和插件扩展。

- 官网与安装包：https://softhub-rj.app.workbuddy.host/?sharecode=EVBZ4EXBZK
- 当前版本：v1.2.8
- 许可证：MITNC-1.0（MIT + NO CLAUDE，source-available；第三方组件见 [LICENSE-THIRD-PARTY.md](LICENSE-THIRD-PARTY.md)）

## 主要功能

- **版本管理**：安装、切换 Minecraft Java 版，支持离线启动与智能下载。
- **一键开服**：内置服务端管理，不需要公网 IP 也能和朋友联机。
- **多账号**：本地管理多个账号配置，快速切换。
- **资源与模组**：整合资源下载入口，支持插件扩展。
- **游戏加速**：「性能」页提供概览、进程规则、环境与一键加速，由启动器自绘界面，加速引擎后台静默运行。
- **外观**：全局连续曲率（squircle）圆角、毛玻璃质感、深浅主题跟随，图标可自定义。

## 下载与安装

从官网下载 `X-Craft-Launcher-Setup-<version>.exe` 安装即可；启动器会自动检查更新并校验 SHA-256。也可以从 [Releases](https://github.com/rtxryr/XCL-Launcher/releases) 获取目录绿色版。

## 项目结构

| 路径 | 说明 |
| --- | --- |
| `main.js` / `preload.js` | Electron 主进程与安全桥接 |
| `ui/index.html`、`ui/patch/` | 界面主体与按编号加载的功能补丁 |
| `core/`、`core-extra/` | 后端运行时与补充模块 |
| `update-service.js`、`update-installer.js` | 更新检查与安装 |
| `resources/pavis/` | 内置游戏加速引擎（GPL-3.0） |
| `docs/` | 构建、架构与补丁规范 |
| `PLUGIN-SPEC.md` | 插件 API 规范 |

## 从源码构建

需要 Windows 10/11 x64、Node.js 18+ 与 npm。设置镜像后安装依赖，再执行 `npm run pack:dir`（绿色目录版）或 `npm run dist`（NSIS 安装包）。完整命令、环境变量与常见坑见 [docs/BUILD.md](docs/BUILD.md)。

## 插件生态

插件按 [PLUGIN-SPEC.md](PLUGIN-SPEC.md) 开发，运行时按编号加载 `ui/patch/` 下的补丁文件。欢迎提交插件规范改进与第三方插件。

面向 Agent 的插件开发流程已沉淀为 [xcl-plugin-author](skills/xcl-plugin-author/SKILL.md) 技能：生成 `plugin.js` 与清单后，可用自带的本地自检脚本检查规范与权限。审核为维护者侧流程，不在仓库技能内。

## 参与贡献

欢迎提 Issue 和 Pull Request，流程见 [CONTRIBUTING.md](CONTRIBUTING.md)。前端改动请走 `ui/patch/` 补丁机制，避免在 `ui/index.html` 中堆积新功能。

## 许可

MITNC-1.0（MIT + NO CLAUDE，`LicenseRef-MITNC-1.0`，source-available 而非 OSI 开源；全文见根目录 `LICENSE`）。内置加速引擎基于 Pavise（GPL-3.0）改造，详见 [LICENSE-THIRD-PARTY.md](LICENSE-THIRD-PARTY.md)。
