# 内置游戏加速引擎（resources/pavis）

「性能」面板里的游戏加速不再是运行期下载的独立程序，而是随安装包分发的一个可执行文件：

| 文件 | 是否入库 | 说明 |
| --- | --- | --- |
| `XCL-GameBoost.exe` | 是（4.6 MB，`.gitignore` 已单独开白名单） | 改造后的成品，克隆下来即可直接打包 |
| `VERSION.txt` | 是 | 与启动器版本保持一致 |
| `LICENSE` / `NOTICE` / `SOURCE.txt` | 是 | GPL-3.0 分发必须随附的合规文件 |

## 缺了这个 exe 会怎样

正常情况下不会缺——`XCL-GameBoost.exe` 已随仓库分发。若被手动删除，启动器仍能正常启动和运行，
只有切到「性能」面板时加速引擎不可用，界面会提示组件缺失。
`electron-builder.yml` 通过 `extraResources` 把本目录整体复制到安装目录的 `resources/pavis/`，
`core/system/pavise.js` 只从这个固定位置取可执行文件，不再联网下载。

## 怎么重新编译（升级上游改造版时）

上游项目：[Pavise-Game](https://github.com/dulaiduwang003/Pavise-Game)（分支 `pavise3x`，GPL-3.0）。

本仓库这一版做了四处改造，**没有改动调度逻辑**：

1. 配色与窗口标题改成 XCL 的样式（`src/UI/DesignSystem/Theme/Theme.cs`、`src/UI/Panel/Shell/PanelForm.PageComposition.cs`）。
2. 关闭自更新（`src/Update/SelfUpdate/UpdateChecker.cs` 直接返回 `bundled`），避免改过的界面被官方原版覆盖。
3. 设置从注册表改存 `%LOCALAPPDATA%\XCL-GameBoost\settings.json`（`src/Infrastructure/Storage/Settings.cs`）。
4. 去掉开机自启与注册表写入，清单里的 `requestedExecutionLevel` 保持 `asInvoker`，启动时不再弹 UAC。

编译（需要 Windows + .NET Framework 4.x 的 `csc.exe`；本机没有 MSVC 链接器时用 IL 模式）：

```
cd Pavise-Game-pavise3x
build.cmd -b prod build\pavise-il.exe --il-only
```

把产物重命名为 `XCL-GameBoost.exe` 放进本目录即可。`build.cmd` 与 `tools/*.ps1` 必须是 CRLF 行尾。
