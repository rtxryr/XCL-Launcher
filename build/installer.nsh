; ---------------------------------------------------------------------------
; X Craft Launcher —— NSIS 安装向导定制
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
;   4. 完成页三个复选框（桌面快捷方式 / 任务栏 / 运行）
; ---------------------------------------------------------------------------

!include LogicLib.nsh
!include nsDialogs.nsh
!include FileFunc.nsh

!ifndef BUILD_UNINSTALLER

  ; =========================================================================
  ; 安装器
  ; =========================================================================

  ; 运行期颜色变量（MUI 在 SetCtlColors 里按运行期字符串取值，所以可以先
  ; 定义成变量占位，再在 .onInit 里按主题赋值）
  Var XclBg
  Var XclFg
  Var XclFont

  ; 完成页句柄与路径缓存
  Var XclFinishDlg
  Var XclChkDesktop
  Var XclChkTaskbar
  Var XclChkRun
  Var XclExe
  Var XclDesktopLnk
  Var XclLaunch

  ; ---- 覆盖 MUI 配色：必须在 MUI2.nsh 之前定义（MUI_DEFAULT 带 !ifndef） ----
  !define MUI_BGCOLOR   "$XclBg"
  !define MUI_TEXTCOLOR "$XclFg"

  ; ---- .onGUIInit 钩子（MUI 的 .onGUIInit 会 Call 这个名字） ----
  !define MUI_CUSTOMFUNCTION_GUIINIT "XclGuiInit"

  ; -------------------------------------------------------------------------
  ; 3) 主题检测：在 .onInit 里跑，必须早于 MUI_GUIINIT_OUTERDIALOG 里的
  ;    SetCtlColors，否则 $XclBg 还是空串。
  ; -------------------------------------------------------------------------
  !macro customInit
    StrCpy $XclBg "FFFFFF"
    StrCpy $XclFg "000000"

    ClearErrors
    ReadRegDWORD $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Themes\Personalize" "AppsUseLightTheme"
    ${If} ${Errors}
      StrCpy $0 1
    ${EndIf}
    ${If} $0 == 0
      ; 深色：近黑的纯色底 + 浅灰字
      StrCpy $XclBg "1E1E1E"
      StrCpy $XclFg "E8E8E8"
    ${EndIf}
  !macroend

  ; -------------------------------------------------------------------------
  ; .onGUIInit：窗口已创建，处理 1) 固定尺寸 与 2) Win11 圆角
  ; -------------------------------------------------------------------------
  Function XclGuiInit
    ; 1) 防御性清除 WS_THICKFRAME(0x00040000) 与 WS_MAXIMIZEBOX(0x00010000)
    System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -16) i .r0'
    IntOp $0 $0 & 0xFFFBFFFF
    IntOp $0 $0 & 0xFFFEFFFF
    System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -16, i r0)'
    ; 让样式修改立即生效（SWP_NOSIZE|NOSIZE|NOZORDER|FRAMECHANGED = 0x27 = 39）
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i 0, i 0, i 0, i 0, i 39)'

    ; 2) Win11 圆角：DWMWA_WINDOW_CORNER_PREFERENCE(33) = DWMWCP_ROUND(2)
    ;    Win10 及更早版本返回错误码，System::Call 只把 HRESULT 丢进 $0，静默忽略。
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 33, *i 2, i 4) i .r0'

    ; 3) 深色模式下同时把标题栏切深色：DWMWA_USE_IMMERSIVE_DARK_MODE(20) = 1
    ${If} $XclBg == "1E1E1E"
      System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4) i .r0'
    ${EndIf}
  FunctionEnd

  ; -------------------------------------------------------------------------
  ; 4) 自定义完成页
  ; -------------------------------------------------------------------------
  Function XclFinishShow
    ; 顶部横幅标题 / 副标题（控件 ID 与 MUI 模板一致）
    GetDlgItem $0 $HWNDPARENT 1037
    SendMessage $0 ${WM_SETTEXT} 0 "STR:安装完成"
    GetDlgItem $0 $HWNDPARENT 1038
    SendMessage $0 ${WM_SETTEXT} 0 "STR:X Craft Launcher 已经装好，请选择要执行的操作。"

    ; 最后一个页面：Next 变成「完成」，Cancel 隐藏
    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 ${WM_SETTEXT} 0 "STR:$(MUI_BUTTONTEXT_FINISH)"
    GetDlgItem $0 $HWNDPARENT 2
    ShowWindow $0 ${SW_HIDE}

    nsDialogs::Create 1018
    Pop $XclFinishDlg
    ${If} $XclFinishDlg == error
      Abort
    ${EndIf}
    SetCtlColors $XclFinishDlg "" "$XclBg"

    CreateFont $XclFont "$(^Font)" "14" "700"

    ${NSD_CreateLabel} 0u 6u 297u 18u "X Craft Launcher 安装完成"
    Pop $0
    SendMessage $0 ${WM_SETFONT} $XclFont 0
    SetCtlColors $0 "$XclFg" "$XclBg"

    ${NSD_CreateLabel} 0u 28u 297u 24u "勾选下面需要的项目，然后点「完成」结束安装。"
    Pop $0
    SetCtlColors $0 "$XclFg" "$XclBg"

    ; 桌面快捷方式（默认勾选：安装阶段已按 createDesktopShortcut 建好）
    ${NSD_CreateCheckBox} 0u 62u 297u 12u "在桌面创建快捷方式"
    Pop $XclChkDesktop
    ${NSD_Check} $XclChkDesktop
    SetCtlColors $XclChkDesktop "$XclFg" "$XclBg"

    ; 任务栏固定（默认不勾，Win11 上大概率不生效）
    ${NSD_CreateCheckBox} 0u 80u 297u 12u "添加到任务栏（部分系统可能不生效）"
    Pop $XclChkTaskbar
    SetCtlColors $XclChkTaskbar "$XclFg" "$XclBg"

    ; 立即运行（默认勾选）
    ${NSD_CreateCheckBox} 0u 98u 297u 12u "运行 X Craft Launcher"
    Pop $XclChkRun
    ${NSD_Check} $XclChkRun
    SetCtlColors $XclChkRun "$XclFg" "$XclBg"

    nsDialogs::Show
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
    ${NSD_GetState} $XclChkDesktop $0
    ${If} $0 == ${BST_CHECKED}
      ${IfNot} ${FileExists} "$XclDesktopLnk"
        ClearErrors
        CreateShortCut "$XclDesktopLnk" "$XclExe"
      ${EndIf}
    ${Else}
      Delete "$XclDesktopLnk"
      System::Call 'shell32::SHChangeNotify(i 134217728, i 0, i 0, i 0)'
    ${EndIf}

    ; ---- 任务栏固定：尽力而为 ----
    ${NSD_GetState} $XclChkTaskbar $0
    ${If} $0 == ${BST_CHECKED}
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
    ${NSD_GetState} $XclChkRun $0
    ${If} $0 == ${BST_CHECKED}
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
