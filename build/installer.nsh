; ---------------------------------------------------------------------------
; X Craft Launcher —— NSIS 安装向导定制（自绘版）
;
; 本文件被 electron-builder 以 `include: build/installer.nsh` 注入，注入位置在
; common.nsh / MUI2.nsh / multiUser.nsh **之前**，因此：
;   * 顶层只允许 !include / !define / Var，不能出现任何指令（StrCpy / Call ...）
;   * 依赖 $mui.*、${INSTALL_REGISTRY_KEY}、${SHORTCUT_NAME}、$installMode 等
;     由后续模板定义的符号，只能写在宏体 / 函数体里（展开时才解析）
;
; 同一份文件会被编译两次：先编译卸载器（BUILD_UNINSTALLER 有定义），再编译
; 安装器，所以必须用 !ifndef / !else / !endif 分段。
;
; 实现内容：
;   1. 尺寸固定（清除 WS_THICKFRAME / WS_MAXIMIZEBOX）
;   2. Win11 圆角（DwmSetWindowAttribute 33）
;   3. 背景纯色跟随系统深浅色（HKCU ...\Personalize\AppsUseLightTheme）
;   4. 页眉整体隐藏，欢迎页完全自绘（图标 + 品牌标题 + 描述）
;   5. 完成页三个选项改成「点一下切换」的卡片行——不再用原生 checkbox，
;      从根上修掉深色主题下复选框发黑的问题
;   6. 按钮文案固定为中文（下一步 / 上一步 / 取消 / 完成）
; ---------------------------------------------------------------------------

!include LogicLib.nsh
!include nsDialogs.nsh
!include FileFunc.nsh

!ifndef BUILD_UNINSTALLER

  ; =========================================================================
  ; 安装器
  ; =========================================================================

  ; 运行期颜色变量（MUI 在 SetCtlColors 里按运行期字符串取值，所以可以先
  ; 定义成变量占位，再在 customInit 里按主题赋值）
  Var XclBg      ; 页面底色
  Var XclFg      ; 正文颜色
  Var XclAcc     ; 品牌强调色（经典绿）
  Var XclDim     ; 弱化说明文字
  Var XclCard    ; 顶部玻璃层的底色（比页面底色亮一档）
  Var XclLine    ; 分隔线颜色
  Var XclFontB   ; 大标题字体
  Var XclFontM   ; 正文字体

  ; 完成页句柄与状态
  Var XclFinishDlg
  Var XclChkDesktop   ; 勾选标记（●/○）
  Var XclChkTaskbar
  Var XclChkRun
  Var XclTxtDesktop   ; 选项文字
  Var XclTxtTaskbar
  Var XclTxtRun
  Var XclSelDesktop   ; 1=勾选 0=不勾
  Var XclSelTaskbar
  Var XclSelRun
  Var XclIcon
  Var XclExe
  Var XclDesktopLnk
  Var XclLaunch

  ; ---- 覆盖 MUI 配色：必须在 MUI2.nsh 之前定义（MUI_DEFAULT 带 !ifndef） ----
  ; 注意：不要在这里用 $XclBg 这类运行期变量。MUI 在 GUI 初始化阶段就会拿它
  ; 去 SetCtlColors，若此时变量还没赋值，整页会被刷成纯黑。颜色统一在
  ; XclLoadTheme 里就地赋值，页面函数 / GUI 初始化各自先调一次。

  ; ---- 原生页面文案（自绘页在部分环境下控件不创建，改用原生页面保证可见） ----
  !define MUI_WELCOMEPAGE_TITLE "欢迎安装 X Craft Launcher"
  !define MUI_WELCOMEPAGE_TEXT "把折腾留给启动器：开服、下载、联机、游戏加速，装完即用。$\r$\n$\r$\n支持微软正版与离线账号，安装过程需要写入应用目录。"
  ; ---- .onGUIInit 钩子（MUI 的 .onGUIInit 会 Call 这个名字） ----
  !define MUI_CUSTOMFUNCTION_GUIINIT "XclGuiInit"

  ; ---- 目录页文案（define 会在模板插入 MUI_PAGE_DIRECTORY 时被消费） ----
  !define MUI_DIRECTORYPAGE_TEXT_TOP "选择安装位置。默认装在系统应用目录，也可以换到别的盘。"
  !define MUI_DIRECTORYPAGE_TEXT_DESTINATION "安装位置"

  ; -------------------------------------------------------------------------
  ; 主题检测：在 .onInit 里跑，必须早于 MUI_GUIINIT_OUTERDIALOG 里的
  ; SetCtlColors，否则 $XclBg 还是空串。
  ; -------------------------------------------------------------------------
  ; -------------------------------------------------------------------------
  ; 主题取值：每次绘制页面前就地调用。不能再依赖「只在 .onInit 里赋值」，
  ; 因为页面回调运行时变量可能还是空的（表现为整页纯黑、文字透明）。
  ; -------------------------------------------------------------------------
  !macro XclThemeLoad
    StrCpy $XclBg  0xF8F6F5
    StrCpy $XclFg  0x1A1614
    StrCpy $XclAcc 0x62BF2F
    StrCpy $XclDim 0x978D86
    StrCpy $XclCard 0xFFFFFF
    StrCpy $XclLine 0xECE7E4

    ; 固定浅色：深色分支在 NSIS 下会让文字不可见

    CreateFont $XclFontB "$(^Font)" "15" "700"
    CreateFont $XclFontM "$(^Font)" "9" "400"
  !macroend

  !macro customInit
    !insertmacro XclThemeLoad
  !macroend

  ; -------------------------------------------------------------------------
  ; 卸载入口：转发器（XCL-Uninstall.exe）+ 收尾器（XCL-WaitAndClean.exe）
  ;
  ; 为什么要把 UninstallString 改指向转发器：
  ;   installUtil.nsh:155-175 在升级时只从 UninstallString 里截**第一对引号内的
  ;   exe**，单独复制成 $PLUGINSDIR\old-uninstaller.exe 再 ExecWait。指向 Electron
  ;   主程序的话，复制出来的 exe 脱离 resources/app.asar 起不来 —— 升级会卡在
  ;   「卸载旧版本」那一步。
  ;
  ; 为什么 QuietUninstallString 也要改：
  ;   customRemoveFiles 已经改成空宏（见文件末尾），原生卸载器**不再删任何文件**。
  ;   如果静默卸载还绕过转发器直接跑原生卸载器，就只会删注册表、文件全留下。
  ;   走转发器才有 WaitAndClean 去把这个目录整棵 rd 掉。
  ;
  ; 为什么改在这里而不是 customInit：
  ;   registryAddInstallInfo 在 installSection.nsh:67 写 UninstallString，
  ;   customInstall 在 :82 才插入，所以这里的 WriteRegStr 才是最后生效的那次。
  ; -------------------------------------------------------------------------
  !macro customInstall
    SetOutPath "$INSTDIR"
    File "${BUILD_RESOURCES_DIR}\uninstaller-stub\XCL-Uninstall.exe"
    File "${BUILD_RESOURCES_DIR}\uninstaller-stub\XCL-WaitAndClean.exe"

    ; 转发器靠这两条定位原生卸载器 / 判断该用哪个注册表根
    WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "NativeUninstaller" "$INSTDIR\${UNINSTALL_FILENAME}"
    ${if} $installMode == "all"
      WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "InstallMode" "/allusers"
      WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "UninstallString" '"$INSTDIR\XCL-Uninstall.exe" /allusers'
      WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "QuietUninstallString" '"$INSTDIR\XCL-Uninstall.exe" /allusers /S'
    ${else}
      WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "InstallMode" "/currentuser"
      WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "UninstallString" '"$INSTDIR\XCL-Uninstall.exe" /currentuser'
      WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "QuietUninstallString" '"$INSTDIR\XCL-Uninstall.exe" /currentuser /S'
    ${endIf}
  !macroend

  ; -------------------------------------------------------------------------
  ; .onGUIInit：窗口已创建，处理固定尺寸 / 圆角 / 深色标题栏 / 页眉 / 按钮
  ; -------------------------------------------------------------------------
  Function XclGuiInit
    !insertmacro XclThemeLoad
    ; 0) 主窗口底色（MUI 默认白，深色主题下要跟着换）
    ; 主窗口底色交给各控件，整体刷色会被 DWM 合成吃掉
    ; 1) 防御性清除 WS_THICKFRAME(0x00040000) 与 WS_MAXIMIZEBOX(0x00010000)
    System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -16) i .r0'
    IntOp $0 $0 & 0xFFFBFFFF
    IntOp $0 $0 & 0xFFFEFFFF
    System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -16, i r0)'
    ; 让样式修改立即生效（SWP_FRAMECHANGED 等 = 39）
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i 0, i 0, i 0, i 0, i 39)'

    ; 2) Win11 连续曲率圆角：DWMWA_WINDOW_CORNER_PREFERENCE(33) = DWMWCP_ROUND(2)
    ;    Win10 及更早版本返回错误码，静默忽略（窗口退化为直角/系统默认）。
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 33, *i 2, i 4) i .r0'

    ; 3) 标题栏液态玻璃：DWMWA_SYSTEMBACKDROP_TYPE(38) = 3(Acrylic)
    ;    Win11 22H2 起支持；不支持的版本返回非 0，静默忽略，客户区仍是纯色底。
    ; Acrylic 背景材质对普通 Win32 对话框会让客户区整片发黑，禁用

    ; 4) 深色模式下同时把标题栏切深色：DWMWA_USE_IMMERSIVE_DARK_MODE(20) = 1
    ${If} $XclBg == "0x1C1816"
      System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4) i .r0'
    ${EndIf}

    ; 5) 页眉整体隐藏（标题 1037 / 副标题 1038 / 页眉图像 1039）
    GetDlgItem $0 $HWNDPARENT 1037
    ${If} $0 != 0
      ShowWindow $0 ${SW_HIDE}
    ${EndIf}
    GetDlgItem $0 $HWNDPARENT 1038
    ${If} $0 != 0
      ShowWindow $0 ${SW_HIDE}
    ${EndIf}
    GetDlgItem $0 $HWNDPARENT 1039
    ${If} $0 != 0
      ShowWindow $0 ${SW_HIDE}
    ${EndIf}

    ; 5) 按钮文案固定中文（MUI 语言包不保证中文，这里直接指定）
    GetDlgItem $0 $HWNDPARENT 1
    ${If} $0 != 0
      SendMessage $0 ${WM_SETTEXT} 0 "STR:下一步"
    ${EndIf}
    GetDlgItem $0 $HWNDPARENT 2
    ${If} $0 != 0
      SendMessage $0 ${WM_SETTEXT} 0 "STR:取消"
    ${EndIf}
    GetDlgItem $0 $HWNDPARENT 3
    ${If} $0 != 0
      SendMessage $0 ${WM_SETTEXT} 0 "STR:上一步"
    ${EndIf}
  FunctionEnd

  ; -------------------------------------------------------------------------
  ; 自绘欢迎页（替换掉 MUI_PAGE_WELCOME）
  ; -------------------------------------------------------------------------
  !macro XclDisabledWelcomePage
    Page custom XclWelcomeShow
  !macroend

  Function XclWelcomeShow
    !insertmacro XclThemeLoad
    GetDlgItem $0 $HWNDPARENT 3
    ${If} $0 != 0
      EnableWindow $0 0
    ${EndIf}

    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    SetCtlColors $0 "$XclFg" "$XclBg"

    ; 顶部玻璃层：比页面底色亮一档的纯色带（配合 Win11 标题栏 Acrylic，
    ; 整体是「纯色底 + 亮面」的液态玻璃层次，不依赖真透明）
    ${NSD_CreateLabel} 0u 0u 100% 46u ""
    Pop $1
    SetCtlColors $1 "" "$XclCard"

    ; 应用图标（build/icon.ico 由 electron-builder 生成，${BUILD_RESOURCES_DIR}
    ; 指向 buildResources 目录）
    File /oname=$PLUGINSDIR\xcl.ico "${BUILD_RESOURCES_DIR}\icon.ico"
    ${NSD_CreateIcon} 10u 11u 22u 22u "$PLUGINSDIR\xcl.ico"
    Pop $XclIcon

    ; 品牌标题 + 版本
    ${NSD_CreateLabel} 40u 12u 240u 14u "X Craft Launcher"
    Pop $1
    SendMessage $1 ${WM_SETFONT} $XclFontB 0
    SetCtlColors $1 "$XclFg" "$XclCard"

    ${NSD_CreateLabel} 40u 30u 240u 10u "v1.2.3 · 公测"
    Pop $1
    SetCtlColors $1 "$XclAcc" "$XclCard"

    ; 描述
    ${NSD_CreateLabel} 10u 58u 277u 34u "把折腾留给启动器：开服、下载、联机、游戏加速，装完即用。$\r$\n支持微软正版与离线账号，安装过程可能需要管理员权限。"
    Pop $1
    SendMessage $1 ${WM_SETFONT} $XclFontM 0
    SetCtlColors $1 "$XclFg" "$XclBg"

    ; 分隔线
    ${NSD_CreateLabel} 10u 96u 277u 1u ""
    Pop $1
    SetCtlColors $1 "" "$XclLine"

    ; 底部提示
    ${NSD_CreateLabel} 10u 104u 277u 10u "点「下一步」继续。"
    Pop $1
    SetCtlColors $1 "$XclDim" "$XclBg"

    nsDialogs::Show
  FunctionEnd

  ; -------------------------------------------------------------------------
  ; 自定义完成页：选项是「点一下切换」的卡片行，不用原生 checkbox
  ; （原生 checkbox 的背景色刷不动，深色主题下会发黑，这是它的老毛病）
  ; -------------------------------------------------------------------------
  Function XclFinishShow
    !insertmacro XclThemeLoad
    ; 最后一页：Next 变「完成」，Cancel 和 Back 隐藏
    GetDlgItem $0 $HWNDPARENT 1
    ${If} $0 != 0
      SendMessage $0 ${WM_SETTEXT} 0 "STR:完成"
    ${EndIf}
    GetDlgItem $0 $HWNDPARENT 2
    ${If} $0 != 0
      ShowWindow $0 ${SW_HIDE}
    ${EndIf}
    GetDlgItem $0 $HWNDPARENT 3
    ${If} $0 != 0
      EnableWindow $0 0
    ${EndIf}

    nsDialogs::Create 1018
    Pop $XclFinishDlg
    ${If} $XclFinishDlg == error
      Abort
    ${EndIf}
    SetCtlColors $XclFinishDlg "$XclFg" "$XclBg"

    ; 默认勾选状态：桌面 = 开，任务栏 = 关，运行 = 开
    StrCpy $XclSelDesktop 1
    StrCpy $XclSelTaskbar 0
    StrCpy $XclSelRun 1

    ; 顶部玻璃层（与欢迎页保持同一视觉层级）
    ${NSD_CreateLabel} 0u 0u 100% 40u ""
    Pop $1
    SetCtlColors $1 "" "$XclCard"

    ${NSD_CreateLabel} 10u 12u 277u 16u "安装完成"
    Pop $1
    SendMessage $1 ${WM_SETFONT} $XclFontB 0
    SetCtlColors $1 "$XclFg" "$XclCard"

    ${NSD_CreateLabel} 10u 50u 277u 10u "X Craft Launcher 已经装好。点一下选项即可切换勾选状态。"
    Pop $1
    SetCtlColors $1 "$XclDim" "$XclBg"

    ; ---- 选项行 1：桌面快捷方式（安装阶段已按 createDesktopShortcut 建好） ----
    ${NSD_CreateLabel} 10u 72u 16u 12u "●"
    Pop $XclChkDesktop
    ${NSD_OnClick} $XclChkDesktop XclToggleDesktop
    ${NSD_CreateLabel} 28u 72u 260u 12u "在桌面创建快捷方式"
    Pop $XclTxtDesktop
    ${NSD_OnClick} $XclTxtDesktop XclToggleDesktop

    ; ---- 选项行 2：任务栏固定（默认不勾，Win11 上大概率不生效） ----
    ${NSD_CreateLabel} 10u 92u 16u 12u "○"
    Pop $XclChkTaskbar
    ${NSD_OnClick} $XclChkTaskbar XclToggleTaskbar
    ${NSD_CreateLabel} 28u 92u 260u 12u "添加到任务栏（部分系统可能不生效）"
    Pop $XclTxtTaskbar
    ${NSD_OnClick} $XclTxtTaskbar XclToggleTaskbar

    ; ---- 选项行 3：立即运行 ----
    ${NSD_CreateLabel} 10u 112u 16u 12u "●"
    Pop $XclChkRun
    ${NSD_OnClick} $XclChkRun XclToggleRun
    ${NSD_CreateLabel} 28u 112u 260u 12u "运行 X Craft Launcher"
    Pop $XclTxtRun
    ${NSD_OnClick} $XclTxtRun XclToggleRun

    ; 底部备注
    ${NSD_CreateLabel} 10u 134u 277u 10u "任务栏固定受系统限制，勾了也可能不生效。"
    Pop $1
    SetCtlColors $1 "$XclDim" "$XclBg"

    Call XclRefreshOpts
    nsDialogs::Show
  FunctionEnd

  ; 按 $XclSel* 刷新三行的标记与文字颜色
  Function XclRefreshOpts
    ${If} $XclSelDesktop == 1
      ${NSD_SetText} $XclChkDesktop "●"
      SetCtlColors $XclChkDesktop "$XclAcc" "$XclBg"
      SetCtlColors $XclTxtDesktop "$XclFg" "$XclBg"
    ${Else}
      ${NSD_SetText} $XclChkDesktop "○"
      SetCtlColors $XclChkDesktop "$XclDim" "$XclBg"
      SetCtlColors $XclTxtDesktop "$XclDim" "$XclBg"
    ${EndIf}

    ${If} $XclSelTaskbar == 1
      ${NSD_SetText} $XclChkTaskbar "●"
      SetCtlColors $XclChkTaskbar "$XclAcc" "$XclBg"
      SetCtlColors $XclTxtTaskbar "$XclFg" "$XclBg"
    ${Else}
      ${NSD_SetText} $XclChkTaskbar "○"
      SetCtlColors $XclChkTaskbar "$XclDim" "$XclBg"
      SetCtlColors $XclTxtTaskbar "$XclDim" "$XclBg"
    ${EndIf}

    ${If} $XclSelRun == 1
      ${NSD_SetText} $XclChkRun "●"
      SetCtlColors $XclChkRun "$XclAcc" "$XclBg"
      SetCtlColors $XclTxtRun "$XclFg" "$XclBg"
    ${Else}
      ${NSD_SetText} $XclChkRun "○"
      SetCtlColors $XclChkRun "$XclDim" "$XclBg"
      SetCtlColors $XclTxtRun "$XclDim" "$XclBg"
    ${EndIf}
  FunctionEnd

  Function XclToggleDesktop
    ${If} $XclSelDesktop == 1
      StrCpy $XclSelDesktop 0
    ${Else}
      StrCpy $XclSelDesktop 1
    ${EndIf}
    Call XclRefreshOpts
  FunctionEnd

  Function XclToggleTaskbar
    ${If} $XclSelTaskbar == 1
      StrCpy $XclSelTaskbar 0
    ${Else}
      StrCpy $XclSelTaskbar 1
    ${EndIf}
    Call XclRefreshOpts
  FunctionEnd

  Function XclToggleRun
    ${If} $XclSelRun == 1
      StrCpy $XclSelRun 0
    ${Else}
      StrCpy $XclSelRun 1
    ${EndIf}
    Call XclRefreshOpts
  FunctionEnd

  Function XclFinishLeave
    ; 路径在这里取，避免依赖模板里 Var 的声明顺序；$DESKTOP / $SMPROGRAMS 此时
    ; 仍是安装模式对应的 shell context，所以先把它们落成字符串再改动 context。
    StrCpy $XclExe "$INSTDIR\X Craft Launcher.exe"
    StrCpy $XclDesktopLnk "$DESKTOP\${SHORTCUT_NAME}.lnk"
    StrCpy $XclLaunch "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
    ${IfNot} ${FileExists} "$XclLaunch"
      StrCpy $XclLaunch "$XclExe"
    ${EndIf}

    ; ---- 桌面快捷方式：勾选则保留（缺失时补建），取消则删除 ----
    ${If} $XclSelDesktop == 1
      ${IfNot} ${FileExists} "$XclDesktopLnk"
        ClearErrors
        CreateShortCut "$XclDesktopLnk" "$XclExe"
      ${EndIf}
    ${Else}
      Delete "$XclDesktopLnk"
      System::Call 'shell32::SHChangeNotify(i 134217728, i 0, i 0, i 0)'
    ${EndIf}

    ; ---- 任务栏固定：尽力而为 ----
    ${If} $XclSelTaskbar == 1
      ; a) shell 动词（Win10 部分版本可用；Win11 一般静默失败）
      ClearErrors
      ExecShell "taskbarpin" "$XclExe"

      ; b) 退路：直接把 lnk 丢进 User Pinned\TaskBar
      SetShellVarContext current
      InitPluginsDir
      ClearErrors
      CreateShortCut "$PLUGINSDIR\XclPinTmp.lnk" "$XclExe"
      CreateDirectory "$APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"
      CopyFiles /SILENT "$PLUGINSDIR\XclPinTmp.lnk" "$APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\${SHORTCUT_NAME}.lnk"
      Delete "$PLUGINSDIR\XclPinTmp.lnk"

      ; c) 通知 shell 刷新
      System::Call 'shell32::SHChangeNotify(i 134217728, i 0, i 0, i 0)'
    ${EndIf}

    ; ---- 运行程序：升级场景带 --updated ----
    ; 不用 StdUtils 插件（部分 electron-builder NSIS 缓存不带它），
    ; 改用 NSIS 自带的 FileFunc 判参数，Exec 直接启动。
    ${If} $XclSelRun == 1
      ${GetParameters} $R9
      ClearErrors
      ${GetOptions} $R9 "--updated" $R8
      HideWindow
      ${IfNot} ${Errors}
        Exec '"$XclExe" --updated'
      ${Else}
        Exec '"$XclLaunch"'
      ${EndIf}
    ${EndIf}
  FunctionEnd

  !macro XclDisabledFinishPage
    Page custom XclFinishShow XclFinishLeave
  !macroend

!else

  ; =========================================================================
  ; 卸载器：与安装器同一套视觉（纯色底跟随系统 + 连续曲率圆角 + 玻璃标题栏）
  ; =========================================================================
  Var UnBg
  Var UnFg
  Var UnDim
  Var UnCard
  Var UnDark
  Var UnFontB

  ; 同安装器：颜色就地赋值，避免页面回调时变量为空导致整页发黑
  !macro UnThemeLoad
    StrCpy $UnBg   0xF8F6F5
    StrCpy $UnFg   0x1A1614
    StrCpy $UnDim  0x978D86
    StrCpy $UnCard 0xFFFFFF
    StrCpy $UnDark 0
    ; 固定浅色：深色分支在 NSIS 下会让文字不可见
    CreateFont $UnFontB "$(^Font)" "15" "700"
  !macroend

  !macro customUnInit
    !insertmacro UnThemeLoad
  !macroend

  !macro XclDisabledUnWelcomePage
    Page custom UnWelcomeShow
  !macroend

  Function UnWelcomeShow
    !insertmacro UnThemeLoad
    ; 窗口样式：固定尺寸 + 连续曲率圆角 + 玻璃标题栏
    System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -16) i .r0'
    IntOp $0 $0 & 0xFFFBFFFF
    IntOp $0 $0 & 0xFFFEFFFF
    System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -16, i r0)'
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i 0, i 0, i 0, i 0, i 39)'
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 33, *i 2, i 4) i .r0'
    ; Acrylic 背景材质对普通 Win32 对话框会让客户区整片发黑，禁用
    ${If} $UnDark == 1
      System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4) i .r0'
    ${EndIf}

    ; 页眉隐藏
    GetDlgItem $0 $HWNDPARENT 1037
    ${If} $0 != 0
      ShowWindow $0 ${SW_HIDE}
    ${EndIf}
    GetDlgItem $0 $HWNDPARENT 1038
    ${If} $0 != 0
      ShowWindow $0 ${SW_HIDE}
    ${EndIf}
    GetDlgItem $0 $HWNDPARENT 1039
    ${If} $0 != 0
      ShowWindow $0 ${SW_HIDE}
    ${EndIf}

    ; 按钮文案：Next 改「卸载」、隐藏 Back
    GetDlgItem $0 $HWNDPARENT 1
    ${If} $0 != 0
      SendMessage $0 ${WM_SETTEXT} 0 "STR:卸载"
    ${EndIf}
    GetDlgItem $0 $HWNDPARENT 2
    ${If} $0 != 0
      SendMessage $0 ${WM_SETTEXT} 0 "STR:取消"
    ${EndIf}
    GetDlgItem $0 $HWNDPARENT 3
    ${If} $0 != 0
      ShowWindow $0 ${SW_HIDE}
    ${EndIf}

    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    SetCtlColors $0 "$UnFg" "$UnBg"

    CreateFont $UnFontB "$(^Font)" "15" "700"

    ${NSD_CreateLabel} 0u 0u 100% 46u ""
    Pop $1
    SetCtlColors $1 "" "$UnCard"

    ${NSD_CreateLabel} 10u 14u 277u 16u "卸载 X Craft Launcher"
    Pop $1
    SendMessage $1 ${WM_SETFONT} $UnFontB 0
    SetCtlColors $1 "$UnFg" "$UnCard"

    ${NSD_CreateLabel} 10u 58u 277u 34u "将从这台电脑移除启动器本体与快捷方式。$\r$\n你的游戏、整合包和账号配置不会被删除。"
    Pop $1
    SetCtlColors $1 "$UnFg" "$UnBg"

    ${NSD_CreateLabel} 10u 104u 277u 10u "点「卸载」开始，点「取消」退出。"
    Pop $1
    SetCtlColors $1 "$UnDim" "$UnBg"

    nsDialogs::Show
  FunctionEnd

  ; 清除任务栏固定项（不会动桌面 / 开始菜单，那两块由模板自己处理）
  !macro customUnInstall
    SetShellVarContext current
    Delete "$APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\${SHORTCUT_NAME}.lnk"
    System::Call 'shell32::SHChangeNotify(i 134217728, i 0, i 0, i 0)'
  !macroend

  ; -------------------------------------------------------------------------
  ; 跳过「应用正在运行」检查 —— 不加这个，UI 卸载 100% 失败
  ;
  ; 原生卸载器的默认检查（_CHECK_APP_RUNNING）拿 $INSTDIR 前缀去匹配进程，
  ; 而卸载界面本身就跑在 $INSTDIR\X Craft Launcher.exe 里，会被匹配到；
  ; 再加 /SD IDOK 在静默下自动确认 → KILL_PROCESS 直接 Stop-Process 把界面自己
  ; 杀掉：用户看到的是「正在清理程序文件」之后窗口凭空消失，done 永远发不出去，
  ; 目录也就永远没人清。
  ;
  ; 其他实例由 uninstall-ui.js 的 killOtherInstances() 负责（按 PID、只杀主进程，
  ; 不会误杀自己的 GPU/renderer 子进程）。
  ;
  ; 必须放在 !else（卸载器）分支里：放到安装器分支会把覆盖安装时的占用检查
  ; 一起跳过，覆盖安装会因文件被占用而失败。
  ; -------------------------------------------------------------------------
  !macro customCheckAppRunning
    DetailPrint "Skip app-running check: the uninstall UI is hosted by the app itself."
  !macroend

  ; -------------------------------------------------------------------------
  ; 真卸载时一个文件都不删
  ;
  ; 默认逻辑在这里是 atomicRMDir + RMDir /r $INSTDIR —— 而卸载界面就住在
  ; $INSTDIR 里，删到 app.asar 立刻白屏，done 也发不出去。
  ; 所以整段换成空操作，文件清理由 uninstall-ui.js 在 app.exit() 之后
  ; 派发的「两次 ping + 两次 rd /s /q」完成（见 scheduleDirRemoval）。
  ;
  ; 注意这带来一个连锁要求：QuietUninstallString 必须指向转发器（见 customInstall），
  ; 否则静默卸载只删注册表、文件全留。
  ; -------------------------------------------------------------------------
  !macro customRemoveFiles
    DetailPrint "Skip file removal: $INSTDIR will be cleaned by the uninstall UI after exit."
  !macroend

!endif
