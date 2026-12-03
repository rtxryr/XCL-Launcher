; ===========================================================================
; XCL-WaitAndClean.exe —— 卸载收尾器（NSIS，约 39KB）
;
; 用法：XCL-WaitAndClean.exe <要等的 pid> ["<安装目录>"]
;
; 谁调它：XCL-Uninstall.exe 在「直接 /S」路径里，ExecWait 完原生卸载器之后。
;   那条路径上：
;     - customRemoveFiles 是空宏，原生卸载器一个文件都不删（只清注册表）
;     - 壳自己还在跑，钉着 $INSTDIR\XCL-Uninstall.exe
;   所以必须有人在壳退出之后把整个 $INSTDIR 删掉 —— 就是它。
;   升级路径（调用方带 _?=）不调它：那时壳在 $PLUGINSDIR 里，目录要留给新版本。
;
; 【谁把它放到 %TEMP%】
;   XCL-Uninstall.exe 的 ScheduleCleanup：先把本文件复制到 %TEMP%\XCL-WaitAndClean.exe，
;   再执行那份。因为要删的 $INSTDIR 里就有这个 exe 本身，而 Windows 不许删正在运行
;   的 exe —— 直接在 $INSTDIR 里跑，rd /s /q 会卡在自己身上，删一半失败。
;   所以本脚本假设自己是从 %TEMP% 跑的；被人从 $INSTDIR 直接调用时，
;   $INSTDIR 里会剩它自己一个文件（可接受，不会误删别的东西）。
;
; 【顺序】
;   1. 轮询 pid（最长 60 秒）直到壳退出
;   2. rd /s /q <目录>，失败隔 1.5 秒重试，共 3 次
;      第一次常因句柄还没完全释放而删一半，重试是必须的
;
; 【安全阀】
;   - 目录参数缺失、或长度 ≤ 3（防 C:\ 这种）、或里面没有主程序 → 不删目录
;   - 只删传进来的那一个绝对路径，不做任何扫描、不递归到别处
;
; 编译：makensis -INPUTCHARSET UTF8 XCL-WaitAndClean.nsi
; ===========================================================================

Unicode true

!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "StrFunc.nsh"

${StrStr}

Name "XCL WaitAndClean"
OutFile "XCL-WaitAndClean.exe"
InstallDir "$TEMP"
RequestExecutionLevel user
SilentInstall silent

!define APP_EXE "X Craft Launcher.exe"

Var Params    ; 原始参数串
Var WaitPid   ; 要等它退出的 pid
Var Dir       ; 要删的安装目录（可能为空）
Var Out       ; tasklist 的输出
Var Ret       ; nsExec 的退出码
Var Tries     ; 重试计数

Section
  SetOutPath "$TEMP"
  ${GetParameters} $Params

  ; ---- 1) 拆参数：第一个 token 是 pid，余下是目录 ----
  StrCpy $WaitPid ""
  StrCpy $Dir ""
  StrCpy $R1 0
  ${Do}
    StrCpy $R2 $Params 1 $R1
    ${If} $R2 == ""
    ${OrIf} $R2 == " "
      ${Break}
    ${EndIf}
    StrCpy $WaitPid $WaitPid$R2
    IntOp $R1 $R1 + 1
  ${Loop}
  IntOp $R1 $R1 + 1
  StrCpy $Dir $Params "" $R1
  ; 削两头引号（壳传的是 "$Dir"）
  StrCpy $R2 $Dir 1
  ${If} $R2 == '"'
    StrCpy $Dir $Dir "" 1
  ${EndIf}
  StrCpy $R2 $Dir 1 -1
  ${If} $R2 == '"'
    StrCpy $Dir $Dir -1
  ${EndIf}

  ; ---- 2) 等壳退出 ----
  StrCpy $Tries 0
  ${Do}
    IntOp $Tries $Tries + 1
    Call IsPidAlive
    ${If} $R0 == "0"
      ${Break}
    ${EndIf}
    Sleep 500
  ${LoopWhile} $Tries < 120

  ; ---- 3) 删目录（带安全阀 + 重试）----
  ${If} $Dir != ""
    StrLen $R3 $Dir
    ${If} $R3 > 3
      ${IfNot} ${FileExists} "$Dir\${APP_EXE}"
        StrCpy $Dir ""   ; 里面没有主程序，不信这个路径
      ${EndIf}
    ${Else}
      StrCpy $Dir ""
    ${EndIf}
  ${EndIf}

  ${If} $Dir != ""
    StrCpy $Tries 0
    ${Do}
      IntOp $Tries $Tries + 1
      nsExec::Exec 'cmd /c rd /s /q "$Dir"'
      Pop $Ret
      ${If} $Ret == 0
        ${Break}
      ${EndIf}
      Sleep 1500
    ${LoopWhile} $Tries < 3
  ${EndIf}

  SetErrorLevel 0
  Quit
SectionEnd

; 进程还在吗？$R0 = 1 在 / 0 不在。
; 用 tasklist 的 CSV 输出判断：进程存在时那行是 "名字","1234",...
; 不存在时 tasklist 打印的是本地化的「没有运行的任务…」，里面不可能出现 "1234"，
; 所以拿带引号的 pid 去匹配，不受系统语言影响。
Function IsPidAlive
  StrCpy $R0 "0"
  ${If} $WaitPid == ""
    Return
  ${EndIf}
  nsExec::ExecToStack 'cmd /c tasklist /FI "PID eq $WaitPid" /FO CSV /NH'
  Pop $Ret
  Pop $Out
  ${StrStr} $R1 $Out '"$WaitPid"'
  ${If} $R1 != ""
    StrCpy $R0 "1"
  ${EndIf}
FunctionEnd
