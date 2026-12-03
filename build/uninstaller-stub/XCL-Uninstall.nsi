; ===========================================================================
; XCL-Uninstall.exe —— 卸载入口转发器（NSIS，约 39KB）
;
; 【为什么需要这个壳（C+ 形态）】
;   1. electron-builder 升级旧版本时（installUtil.nsh:155-175）只从 UninstallString
;      里截出**第一对引号内的 exe**，单独复制成 $PLUGINSDIR\old-uninstaller.exe，
;      再 ExecWait 它并传 /S。如果 UninstallString 指向 Electron 主程序，复制出来的
;      就是一个脱离 resources/app.asar 的光杆 exe，起不来 —— 要么立刻非 0 退出
;      （升级弹 uninstallFailed 中断），要么弹 "Unable to find Electron app" 把
;      ExecWait 卡死、安装程序永久无响应。所以升级路径必须有一个
;      「单文件、自包含」的壳。
;   2. 卸载界面本身跑在主程序里（方案 C），而安装包里的原生卸载器
;      Uninstall X Craft Launcher.exe 是不带界面的。用户点「卸载」得有人把这两者
;      接起来 —— 也是这个壳。
;
; 【行为】
;   带 /S   → 把开关原样转给原生卸载器，退出码原样回传（升级链路只认退出码）
;   不带 /S → Exec '"$EXEDIR\X Craft Launcher.exe" --uninstall-ui'，然后立刻退出
;             界面不在这个壳里画，壳也不等它 —— 一退出就释放了自己的 exe，
;             主程序那边最后那条 rd /s /q 才不会卡在它身上。
;
; 【四条必须守住的约束】
;   1. 退出码原样回传。installUtil.nsh:128 判的是 $R0 != 0，任何非 0 都会让升级
;      中断；反过来把非 0 改成 0 会让升级在"没真卸载"的情况下继续装，留下混合状态。
;      用 SetErrorLevel + Quit，不用 Quit 的默认值。
;   2. cwd 必须切走。Windows 不允许删除进程的当前目录，cwd 留在 $INSTDIR 会让
;      收尾那条 rd 失败。所以进 Section 第一件事 SetOutPath "$TEMP"。
;   3. $INSTDIR 不能靠 _?=。实测（NSIS 3.0.4.1）：_?= 只被 *卸载器* 识别，
;      installer 类型的脚本会忽略它，$INSTDIR 仍是编译期常量。所以这里自己从
;      $CMDLINE 解析 _?=（它是最后一个参数，可能含空格），解析不到再读注册表。
;      用的是 ${StrStr}，注意它返回的是「从匹配处截到行尾的子串」而不是下标
;      （StrFunc.nsh:1030 就是 StrCpy $R0 $R1 `` $R4），找不到时返回空串。
;      踩过的坑：把返回值当下标做 IntOp $R4 $R3 + 2，字符串转数字得 0，
;      $Dir 变成从参数串第 3 个字符起截，FileExists 必然失败，静默退化成读注册表。
;   4. 壳自己不能把 $INSTDIR 钉住。Windows 不许删正在运行的 exe：
;        交互路径 —— 壳 Exec 完主程序就退出，几毫秒内就自由了，不用管；
;        直接 /S  —— 壳要 ExecWait 拿退出码，整段时间都钉着
;                    $INSTDIR\XCL-Uninstall.exe，原生卸载器删不掉它，
;                    目录也删不掉。所以退出前叫 XCL-WaitAndClean.exe 来收尾
;                    （它先把自己搬到 %TEMP% 再干活，见那个脚本的注释）。
;      升级路径（调用方带了 _?=）什么都不用做：那时壳是被复制到
;      $PLUGINSDIR 里跑的，$INSTDIR 里没有它；而且 _?= 本身就意味着
;      "别删目录，新版本要直接覆盖进去"。
;
; 【为什么只对静默路径转发 _?=】
;   升级路径传进来的是 "/S /KEEP_APP_DATA /currentuser _?=<dir>"（installUtil.nsh:224），
;   这里必须原样转给原生卸载器 —— 丢了 /KEEP_APP_DATA 会把用户存档一起删掉。
;   而用户/脚本直接 XCL-Uninstall.exe /S 时命令行里没有 _?=，这时**不能**补：
;   补了原生卸载器就不复制自己到 %TEMP%、也就不会自删，白白留下残余。
;
; 编译：makensis -INPUTCHARSET UTF8 XCL-Uninstall.nsi
;       -INPUTCHARSET UTF8 不能省，中文注释会被判 "Bad text encoding"。
;
; 【怎么验证，不用真卸】
;   1) 解析自测：加 -DXCL_STUB_TEST 编译，得到一个只写 %TEMP%\xcl-stub-selftest.txt、
;      绝不启动任何进程的版本，用它跑：
;        XCL-Uninstall.exe /S /KEEP_APP_DATA /currentuser "_?=C:\Program Files\X"
;        XCL-Uninstall.exe /S
;        XCL-Uninstall.exe
;      期望 HadQMark 分别为 1/0/0，Dir 为 _?= 目录 / 注册表目录。
;   2) 转发自测：把两个假 NSIS exe（一个写 $CMDLINE 后 SetErrorLevel 7 退出，
;      一个 SetErrorLevel 3 退出）按标准名放进一个假目录，再
;        XCL-Uninstall.exe /S /KEEP_APP_DATA /currentuser _?=<假目录>
;      已实测（NSIS 3.0.4.1）：退出码 7 原样回传，假原生卸载器收到
;      `/S /KEEP_APP_DATA /currentuser _?=<假目录>`（_?= 在最后）；
;      _?= 的三种写法（整体加引号 / 不加引号 / 只给值加引号）都能正确落进 $Dir。
; ===========================================================================

Unicode true

!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "StrFunc.nsh"

; StrFunc 需要显式声明用到哪几个（会生成对应函数）
${StrStr}

Name "XCL Uninstall"
OutFile "XCL-Uninstall.exe"
; 默认值仅作兜底：真实目录由 _?= 或注册表决定
InstallDir "$LOCALAPPDATA\Programs\X Craft Launcher"
RequestExecutionLevel user   ; 不主动提权；/allusers 时由原生卸载器自己弹 UAC
SilentInstall silent

!define GUID       "f659e31a-2963-523b-9ca4-ed0b25be458e"
!define APP_EXE    "X Craft Launcher.exe"
!define NATIVE_EXE "Uninstall X Craft Launcher.exe"
!define WAITER     "XCL-WaitAndClean.exe"

Var Silent      ; 1 = 静默（转发给原生卸载器）
Var KeepData    ; 1 = 带 /KEEP_APP_DATA（升级路径要保留用户存档）
Var Mode        ; "all" / "currentuser"
Var Dir         ; 已解析出的安装目录
Var Native      ; 原生卸载器全路径
Var Args        ; 拼好的参数串
Var Ret         ; 子进程退出码
Var HadQMark    ; 1 = 调用方自己带了 _?=（说明是 electron-builder 的升级链路）
Var Params      ; 原始参数串（${StrStr} 会清掉 $R0，所以参数单独存一份）

Section
  ; ---- 0) cwd 立刻切走（见文件头约束 2）----
  SetOutPath "$TEMP"

  ${GetParameters} $Params

  ; ---- 1) 开关 ----
  StrCpy $Silent "0"
  ${GetOptions} $Params "/S" $R1
  ${IfNot} ${Errors}
    StrCpy $Silent "1"
  ${EndIf}

  StrCpy $KeepData "0"
  ${GetOptions} $Params "/KEEP_APP_DATA" $R1
  ${IfNot} ${Errors}
    StrCpy $KeepData "1"
  ${EndIf}

  ; ---- 2) 模式：命令行 > 注册表 > currentuser ----
  StrCpy $Mode ""
  ${GetOptions} $Params "/allusers" $R1
  ${IfNot} ${Errors}
    StrCpy $Mode "all"
  ${EndIf}
  ${If} $Mode == ""
    ${GetOptions} $Params "/currentuser" $R1
    ${IfNot} ${Errors}
      StrCpy $Mode "currentuser"
    ${EndIf}
  ${EndIf}
  ${If} $Mode == ""
    ; InstallMode 由 customInstall 写入，可能是 "all"/"currentuser"，
    ; 也可能带斜杠写成 "/allusers"/"/currentuser"，两种都认。
    ReadRegStr $R2 HKCU "Software\${GUID}" "InstallMode"
    ${StrStr} $R3 $R2 "allusers"
    ${If} $R2 == "all"
    ${OrIf} $R3 != ""
      StrCpy $Mode "all"
    ${Else}
      StrCpy $Mode "currentuser"
    ${EndIf}
  ${EndIf}

  ; ---- 3) 安装目录：_?= > 注册表 > 编译期 $INSTDIR ----
  ; ${StrStr} 返回「从匹配处截到行尾」的子串（不是下标），找不到返回空串。
  ; 所以跳过前 3 个字符拿到的就是 _?= 的值；_?= 是最后一个参数，值里的空格原样保留。
  StrCpy $Dir ""
  StrCpy $HadQMark "0"
  ${StrStr} $R3 $Params "_?="
  ${If} $R3 != ""
    StrCpy $HadQMark "1"
    StrCpy $Dir $R3 "" 3
    ; 引号位置（实测 cmd 传 "_?=C:\a b" 的情形）：
    ;   ${GetParameters} 不剥引号，但它跳过的是 exe 路径那一段，
    ;   所以 "_?=C:\a b" 拿到的尾巴是 `_?=C:\a b"` —— 引号只在**尾部**，开头没有。
    ;   而如果有人写成 `_?="C:\a b"`，开头就会多一个。两头都削一遍最省事。
    StrCpy $R5 $Dir 1
    ${If} $R5 == '"'
      StrCpy $Dir $Dir "" 1
    ${EndIf}
    StrCpy $R5 $Dir 1 -1
    ${If} $R5 == '"'
      StrCpy $Dir $Dir -1
    ${EndIf}
  ${EndIf}

  ${If} $Dir == ""
    StrCpy $Dir "$INSTDIR"
  ${EndIf}

  ; 目录里没有主程序就说明解析错了，退回注册表（自定义安装位置的情况）
  ${IfNot} ${FileExists} "$Dir\${APP_EXE}"
    ReadRegStr $R6 HKCU "Software\${GUID}" "InstallLocation"
    ${If} $R6 != ""
    ${AndIf} ${FileExists} "$R6\${APP_EXE}"
      StrCpy $Dir "$R6"
    ${Else}
      ReadRegStr $R6 HKLM "Software\${GUID}" "InstallLocation"
      ${If} $R6 != ""
      ${AndIf} ${FileExists} "$R6\${APP_EXE}"
        StrCpy $Dir "$R6"
      ${EndIf}
    ${EndIf}
  ${EndIf}

  ; ---- 4) 原生卸载器：目录内标准名 > 注册表 NativeUninstaller ----
  StrCpy $Native "$Dir\${NATIVE_EXE}"
  ${IfNot} ${FileExists} "$Native"
    ReadRegStr $Native HKCU "Software\${GUID}" "NativeUninstaller"
  ${EndIf}
  ${IfNot} ${FileExists} "$Native"
    ReadRegStr $Native HKLM "Software\${GUID}" "NativeUninstaller"
  ${EndIf}

!ifdef XCL_STUB_TEST
  ; ---- 自测构建：只把解析结果写文件，绝不启动任何进程 ----
  StrCpy $R8 "no"
  ${If} ${FileExists} "$Native"
    StrCpy $R8 "yes"
  ${EndIf}
  StrCpy $R9 "no"
  ${If} ${FileExists} "$Dir\${APP_EXE}"
    StrCpy $R9 "yes"
  ${EndIf}
  FileOpen $R7 "$TEMP\xcl-stub-selftest.txt" w
  FileWrite $R7 "CMDLINE=[$CMDLINE]$\r$\n"
  FileWrite $R7 "Silent=$Silent$\r$\nKeepData=$KeepData$\r$\nMode=$Mode$\r$\nHadQMark=$HadQMark$\r$\n"
  FileWrite $R7 "Dir=[$Dir]$\r$\nAppExists=$R9$\r$\nNative=[$Native]$\r$\nNativeExists=$R8$\r$\n"
  FileClose $R7
  SetErrorLevel 0
  Quit
!endif

  ${If} $Silent == "1"
    ; ---- 静默：转给原生卸载器 ----
    ${IfNot} ${FileExists} "$Native"
      ; 残装：放行升级（返回 0），别把升级链路打断
      SetErrorLevel 0
      Quit
    ${EndIf}

    StrCpy $Args "/S"
    ${If} $KeepData == "1"
      StrCpy $Args "$Args /KEEP_APP_DATA"
    ${EndIf}
    ${If} $Mode == "all"
      StrCpy $Args "$Args /allusers"
    ${Else}
      StrCpy $Args "$Args /currentuser"
    ${EndIf}
    ; _?= 必须是最后一个参数，且不加引号（NSIS 的 _?= 由行尾取整个值）。
    ; 只在调用方自己带了 _?= 时才转发 —— 理由见文件头「为什么只对静默路径转发 _?=」。
    ${If} $HadQMark == "1"
      StrCpy $Args "$Args _?=$Dir"
    ${EndIf}

    ExecWait '"$Native" $Args' $Ret

    ${If} $HadQMark != "1"
      ; 直接 /S 调用：原生卸载器只会清注册表（customRemoveFiles 是空宏），
      ; 文件得由 WaitAndClean 在我们退出后整棵删掉。
      Call ScheduleCleanup
    ${EndIf}

    SetErrorLevel $Ret
    Quit
  ${Else}
    ; ---- 交互：交给主程序的卸载界面，**不等待** ----
    ${IfNot} ${FileExists} "$EXEDIR\${APP_EXE}"
      ; 主程序都不在，没什么可卸的
      SetErrorLevel 0
      Quit
    ${EndIf}
    ; 不 ExecWait 是有意的：一等待，壳就整场钉着 $INSTDIR\XCL-Uninstall.exe，
    ; 主程序最后那条 rd /s /q 会删不掉它、留个空目录。Exec 完立刻退，文件立即可删。
    Exec '"$EXEDIR\${APP_EXE}" --uninstall-ui'
    SetErrorLevel 0
    Quit
  ${EndIf}
SectionEnd

; 叫 XCL-WaitAndClean.exe 来收尾。
; 两个参数：我们的 pid（等它退出）、安装目录（等我们退出后整棵删）。
; 目录不可信（里面没有主程序）时只传 pid，让 WaitAndClean 什么都别删。
;
; 必须先把 WaitAndClean 复制到 %TEMP% 再执行：它要删的 $INSTDIR 里就有它自己，
; 而 Windows 不许删正在运行的 exe，留在原地跑 rd /s /q 会卡在自己身上。
; （踩过的坑：让 WaitAndClean 自己搬自己、搬完再 Exec 一个新实例，
;   实测那条路走不通 —— 第二个实例根本没干活，父进程直接以 2 退出。）
Function ScheduleCleanup
  System::Call 'kernel32::GetCurrentProcessId() i .r0'
  StrCpy $R1 ""
  ${If} ${FileExists} "$Dir\${APP_EXE}"
    StrCpy $R1 '"$Dir"'
  ${EndIf}
  ${If} ${FileExists} "$EXEDIR\${WAITER}"
    StrCpy $R2 "$TEMP\${WAITER}"
    Delete "$R2"
    CopyFiles /SILENT "$EXEDIR\${WAITER}" "$R2"
    ${If} ${FileExists} "$R2"
      Exec '"$R2" $R0 $R1'
    ${EndIf}
  ${EndIf}
FunctionEnd
