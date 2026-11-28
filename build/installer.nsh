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
  !define MUI_BGCOLOR   "$XclBg"
  !define MUI_TEXTCOLOR "$XclFg"

  ; ---- .onGUIInit 钩子（MUI 的 .onGUIInit 会 Call 这个名字） ----
  !define MUI_CUSTOMFUNCTION_GUIINIT "XclGuiInit"

  ; ---- 目录页文案（define 会在模板插入 MUI_PAGE_DIRECTORY 时被消费） ----
  !define MUI_DIRECTORYPAGE_TEXT_TOP "选择安装位置。默认装在系统应用目录，也可以换到别的盘。"
  !define MUI_DIRECTORYPAGE_TEXT_DESTINATION "安装位置"

  ; -------------------------------------------------------------------------
  ; 主题检测：在 .onInit 里跑，必须早于 MUI_GUIINIT_OUTERDIALOG 里的
  ; SetCtlColors，否则 $XclBg 还是空串。
  ; -------------------------------------------------------------------------
  !macro customInit
    StrCpy $XclBg  "FFFFFF"
    StrCpy $XclFg  "1A1A1A"
    StrCpy $XclAcc "2FBF62"
    StrCpy $XclDim "9A9A9A"

    ClearErrors
    ReadRegDWORD $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Themes\Personalize" "AppsUseLightTheme"
    ${If} ${Errors}
      StrCpy $0 1
    ${EndIf}
    ${If} $0 == 0
      ; 深色：近黑的纯色底 + 浅灰字
      StrCpy $XclBg  "1E1E1E"
      StrCpy $XclFg  "E8E8E8"
      StrCpy $XclDim "787878"
    ${EndIf}
  !macroend

  ; -------------------------------------------------------------------------
  ; .onGUIInit：窗口已创建，处理固定尺寸 / 圆角 / 深色标题栏 / 页眉 / 按钮
  ; -------------------------------------------------------------------------
  Function XclGuiInit
    ; 1) 防御性清除 WS_THICKFRAME(0x00040000) 与 WS_MAXIMIZEBOX(0x00010000)
    System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -16) i .r0'
    IntOp $0 $0 & 0xFFFBFFFF
    IntOp $0 $0 & 0xFFFEFFFF
    System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -16, i r0)'
    ; 让样式修改立即生效（SWP_FRAMECHANGED 等 = 39）
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i 0, i 0, i 0, i 0, i 39)'

    ; 2) Win11 圆角：DWMWA_WINDOW_CORNER_PREFERENCE(33) = DWMWCP_ROUND(2)
    ;    Win10 及更早版本返回错误码，静默忽略。
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 33, *i 2, i 4) i .r0'

    ; 3) 深色模式下同时把标题栏切深色：DWMWA_USE_IMMERSIVE_DARK_MODE(20) = 1
    ${If} $XclBg == "1E1E1E"
      System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4) i .r0'
    ${EndIf}

    ; 4) 页眉整体隐藏（标题 1037 / 副标题 1038 / 页眉图像 1039）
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
  !macro customWelcomePage
    Page custom XclWelcomeShow
  !macroend

  Function XclWelcomeShow
    GetDlgItem $0 $HWNDPARENT 3
    ${If} $0 != 0
      EnableWindow $0 0
    ${EndIf}

    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    SetCtlColors $0 "" "$XclBg"

    CreateFont $XclFontB "$(^Font)" "15" "700"
    CreateFont $XclFontM "$(^Font)" "9" "400"

    ; 应用图标（build/icon.ico 由 electron-builder 生成，${BUILD_RESOURCES_DIR}
    ; 指向 buildResources 目录）
    File /oname=$PLUGINSDIR\xcl.ico "${BUILD_RESOURCES_DIR}\icon.ico"
    ${NSD_CreateIcon} 0u 4u 22u 22u "$PLUGINSDIR\xcl.ico"
    Pop $XclIcon

    ; 品牌标题 + 版本
    ${NSD_CreateLabel} 30u 6u 250u 14u "X Craft Launcher"
    Pop $1
    SendMessage $1 ${WM_SETFONT} $XclFontB 0
    SetCtlColors $1 "$XclFg" "$XclBg"

    ${NSD_CreateLabel} 30u 25u 250u 10u "v1.1.10 · 公测"
    Pop $1
    SetCtlColors $1 "$XclAcc" "$XclBg"

    ; 描述
    ${NSD_CreateLabel} 0u 48u 297u 34u "把折腾留给启动器：开服、下载、联机、游戏加速，装完即用。$\r$\n支持微软正版与离线账号，安装过程可能需要管理员权限。"
    Pop $1
    SetCtlColors $1 "$XclFg" "$XclBg"

    ; 底部提示
    ${NSD_CreateLabel} 0u 92u 297u 10u "点「下一步」继续。"
    Pop $1
    SetCtlColors $1 "$XclDim" "$XclBg"

    nsDialogs::Show
  FunctionEnd

  ; -------------------------------------------------------------------------
  ; 自定义完成页：选项是「点一下切换」的卡片行，不用原生 checkbox
  ; （原生 checkbox 的背景色刷不动，深色主题下会发黑，这是它的老毛病）
  ; -------------------------------------------------------------------------
  Function XclFinishShow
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
    SetCtlColors $XclFinishDlg "" "$XclBg"

    ; 默认勾选状态：桌面 = 开，任务栏 = 关，运行 = 开
    StrCpy $XclSelDesktop 1
    StrCpy $XclSelTaskbar 0
    StrCpy $XclSelRun 1

    ${NSD_CreateLabel} 0u 4u 297u 16u "安装完成"
    Pop $1
    SendMessage $1 ${WM_SETFONT} $XclFontB 0
    SetCtlColors $1 "$XclFg" "$XclBg"

    ${NSD_CreateLabel} 0u 24u 297u 10u "X Craft Launcher 已经装好。点一下选项即可切换勾选状态。"
    Pop $1
    SetCtlColors $1 "$XclDim" "$XclBg"

    ; ---- 选项行 1：桌面快捷方式（安装阶段已按 createDesktopShortcut 建好） ----
    ${NSD_CreateLabel} 0u 48u 16u 12u "●"
    Pop $XclChkDesktop
    ${NSD_OnClick} $XclChkDesktop XclToggleDesktop
    ${NSD_CreateLabel} 18u 48u 270u 12u "在桌面创建快捷方式"
    Pop $XclTxtDesktop
    ${NSD_OnClick} $XclTxtDesktop XclToggleDesktop

    ; ---- 选项行 2：任务栏固定（默认不勾，Win11 上大概率不生效） ----
    ${NSD_CreateLabel} 0u 68u 16u 12u "○"
    Pop $XclChkTaskbar
    ${NSD_OnClick} $XclChkTaskbar XclToggleTaskbar
    ${NSD_CreateLabel} 18u 68u 270u 12u "添加到任务栏（部分系统可能不生效）"
    Pop $XclTxtTaskbar
    ${NSD_OnClick} $XclTxtTaskbar XclToggleTaskbar

    ; ---- 选项行 3：立即运行 ----
    ${NSD_CreateLabel} 0u 88u 16u 12u "●"
    Pop $XclChkRun
    ${NSD_OnClick} $XclChkRun XclToggleRun
    ${NSD_CreateLabel} 18u 88u 270u 12u "运行 X Craft Launcher"
    Pop $XclTxtRun
    ${NSD_OnClick} $XclTxtRun XclToggleRun

    ; 底部备注
    ${NSD_CreateLabel} 0u 108u 297u 10u "任务栏固定受系统限制，勾了也可能不生效。"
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

  !macro customFinishPage
    Page custom XclFinishShow XclFinishLeave
  !macroend

!else

  ; =========================================================================
  ; 卸载器
  ; =========================================================================

  ; 清除任务栏固定项（不会动桌面 / 开始菜单，那两块由模板自己处理）
  !macro customUnInstall
    SetShellVarContext current
    Delete "$APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\${SHORTCUT_NAME}.lnk"
    System::Call 'shell32::SHChangeNotify(i 134217728, i 0, i 0, i 0)'
  !macroend

!endif
