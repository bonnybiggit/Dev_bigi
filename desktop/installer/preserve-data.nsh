!include "FileFunc.nsh"
!include "LogicLib.nsh"
Var previewResolvedDirectory
Var previewDataDirectory
Var previewInstallDirectory
Var previewCursor
Var previewParent
Var previewSuffix
Var previewPart

; NSIS GetFullPathName returns empty for nonexistent paths. Win32 resolves
; absolute paths without creating anything; expand existing ancestors to
; prevent short-path aliases from bypassing the overlap checks.
!macro previewCanonicalPath PREFIX INPUT OUTPUT
  Push $0
  Push $1
  System::Call 'kernel32::GetFullPathNameW(w "${INPUT}\.", i ${NSIS_MAX_STRLEN}, w .r0, p 0) i .r1'
  ${If} $1 == 0
  ${OrIf} $1 >= ${NSIS_MAX_STRLEN}
    Goto ${PREFIX}_invalid
  ${EndIf}
  StrCpy $previewCursor $0
  StrCpy $previewSuffix ""
  ${PREFIX}_expand:
    System::Call 'kernel32::GetLongPathNameW(w "$previewCursor", w .r0, i ${NSIS_MAX_STRLEN}) i .r1'
    ${If} $1 > 0
    ${AndIf} $1 < ${NSIS_MAX_STRLEN}
      StrCpy ${OUTPUT} "$0$previewSuffix"
      Goto ${PREFIX}_done
    ${EndIf}
    ${GetParent} "$previewCursor" $previewParent
    StrCmp $previewParent "" ${PREFIX}_invalid
    StrCmp $previewParent $previewCursor ${PREFIX}_invalid
    ${GetFileName} "$previewCursor" $previewPart
    StrCpy $previewSuffix "\$previewPart$previewSuffix"
    StrLen $1 $previewParent
    ${If} $1 == 2
      StrCpy $previewParent "$previewParent\"
    ${EndIf}
    StrCmp $previewParent $previewCursor ${PREFIX}_invalid
    StrCpy $previewCursor $previewParent
    Goto ${PREFIX}_expand
  ${PREFIX}_invalid:
    MessageBox MB_OK|MB_ICONSTOP "BigiSchool could not validate a safe application folder. No school data was changed." /SD IDOK
    SetErrorLevel 2
    Abort
  ${PREFIX}_done:
  Pop $1
  Pop $0
!macroend

; Select a deterministic per-user application directory on fresh computers.
!macro previewSelectDirectory EXISTING EXPLICIT DEFAULT
  ${If} "${EXPLICIT}" != ""
    StrCpy $previewResolvedDirectory "${EXPLICIT}"
  ${ElseIf} "${EXISTING}" != ""
    StrCpy $previewResolvedDirectory "${EXISTING}"
  ${Else}
    StrCpy $previewResolvedDirectory "${DEFAULT}"
  ${EndIf}
  StrCpy $INSTDIR $previewResolvedDirectory
!macroend
!macro previewValidateDirectory PREFIX DATA
  !insertmacro previewCanonicalPath ${PREFIX}_data "${DATA}" $previewDataDirectory
  !insertmacro previewCanonicalPath ${PREFIX}_install "$INSTDIR" $previewInstallDirectory
  ${GetRoot} "$previewInstallDirectory" $previewParent
  StrCmp $previewInstallDirectory "$previewParent\" ${PREFIX}_unsafe
  StrCpy $previewCursor $previewDataDirectory
  ${PREFIX}_data_parent:
    StrCmp $previewCursor $previewInstallDirectory ${PREFIX}_unsafe
    ${GetParent} "$previewCursor" $previewParent
    StrCmp $previewParent "" ${PREFIX}_install_start
    StrCmp $previewParent $previewCursor ${PREFIX}_install_start
    StrCpy $previewCursor $previewParent
    Goto ${PREFIX}_data_parent
  ${PREFIX}_install_start:
    StrCpy $previewCursor $previewInstallDirectory
  ${PREFIX}_install_parent:
    StrCmp $previewCursor $previewDataDirectory ${PREFIX}_unsafe
    ${GetParent} "$previewCursor" $previewParent
    StrCmp $previewParent "" ${PREFIX}_safe
    StrCmp $previewParent $previewCursor ${PREFIX}_safe
    StrCpy $previewCursor $previewParent
    Goto ${PREFIX}_install_parent
  ${PREFIX}_unsafe:
    MessageBox MB_OK|MB_ICONSTOP "The application folder overlaps your school data. Installation stopped to protect your records. Existing installations require a separate, safe application folder." /SD IDOK
    SetErrorLevel 2
    Abort
  ${PREFIX}_safe:
!macroend
; Skip the install-mode page on fresh computers; retain an existing machine
; installation instead of relocating it to a different Windows account.
!macro customInstallMode
  ${If} $hasPerMachineInstallation == "1"
  ${AndIf} $hasPerUserInstallation == "0"
    StrCpy $isForceMachineInstall "1"
  ${Else}
    StrCpy $isForceCurrentInstall "1"
  ${EndIf}
!macroend
!macro customInit
  Push $R4
  Push $R0
  ReadRegStr $R4 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $R4 == ""
    ReadRegStr $R4 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${EndIf}
  ; An unsafe old uninstall location must never be bypassed with a safe /D.
  ${If} $R4 != ""
    StrCpy $INSTDIR $R4
    !insertmacro previewValidateDirectory registered_guard "$LOCALAPPDATA\SchoolManagementDesktopPreview"
  ${EndIf}
  !insertmacro GetDParameter $R0
  !insertmacro previewSelectDirectory "$R4" "$R0" "$LOCALAPPDATA\Programs\${PRODUCT_FILENAME}"
  !insertmacro previewValidateDirectory init_guard "$LOCALAPPDATA\SchoolManagementDesktopPreview"
  StrCpy $previewResolvedDirectory $previewInstallDirectory
  StrCpy $INSTDIR $previewResolvedDirectory
  Pop $R0
  Pop $R4
  DetailPrint "School databases, settings and backups remain outside the application folder."
!macroend

; Reapply the validated path after the assisted install-mode page and validate
; BEFORE old-version removal/extraction. Never force-kill a school server.
!macro customCheckAppRunning
  ${If} $previewResolvedDirectory != ""
    StrCpy $INSTDIR $previewResolvedDirectory
  ${EndIf}
  !insertmacro previewValidateDirectory running_guard "$LOCALAPPDATA\SchoolManagementDesktopPreview"
  System::Call 'Kernel32::SetEnvironmentVariableW(w "SCHOOL_PREVIEW_INSTALL_DIR", w "$INSTDIR") i .r0'
  nsExec::Exec '"$PowerShellPath" -NoProfile -NonInteractive -WindowStyle Hidden -Command "try { $$target=[IO.Path]::GetFullPath($$env:SCHOOL_PREVIEW_INSTALL_DIR).TrimEnd([char]92)+[char]92; $$p=@(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$target,[StringComparison]::OrdinalIgnoreCase) }); if($$p.Count -gt 0){exit 2}; exit 0 } catch { exit 3 }"'
  Pop $R0
  StrCmp $R0 0 preview_process_check_complete
  MessageBox MB_OK|MB_ICONSTOP "Close this installed ${PRODUCT_NAME} normally and wait for its database to stop before continuing. If process inspection is denied, use the same Windows account and check local policy." /SD IDOK
  SetErrorLevel 2
  Quit
  preview_process_check_complete:
!macroend

; Recreate missing links despite old KeepShortcuts values. Shell folder variables
; follow Windows/OneDrive desktop redirection; no hard-coded user directory.
!macro previewCreateShortcuts DESKTOP_LINK MENU_LINK TARGET
  !insertmacro previewCreateShortcut "${DESKTOP_LINK}" "${TARGET}"
  !insertmacro previewCreateShortcut "${MENU_LINK}" "${TARGET}"
!macroend
!macro previewCreateShortcut LINK TARGET
  Push $0
  ${GetParent} "${LINK}" $0
  CreateDirectory "$0"
  Pop $0
  CreateShortCut "${LINK}" "${TARGET}" "" "${TARGET}" 0 "" "" "${PRODUCT_NAME}"
!macroend
!macro customInstall
  !insertmacro previewCreateShortcut "$newStartMenuLink" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
  ; Silent installations have no finish page; retain the previous default.
  ${If} ${Silent}
    !insertmacro previewCreateShortcut "$newDesktopLink" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
  ${EndIf}
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
!macroend
!macro customFinishPage
  Function previewFinishStartApp
    Push $0
    Push $1
    ${If} ${isUpdated}
      StrCpy $1 "--updated"
    ${Else}
      StrCpy $1 ""
    ${EndIf}
    ${StdUtils.ExecShellAsUser} $0 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "open" "$1"
    Pop $1
    Pop $0
  FunctionEnd
  Function previewFinishDesktopShortcut
    !insertmacro previewCreateShortcut "$newDesktopLink" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  FunctionEnd
  ; MUI checks both options by default. No NOTCHECKED defines are used.
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_TEXT "Launch BigiSchool now"
  !define MUI_FINISHPAGE_RUN_FUNCTION previewFinishStartApp
  !define MUI_FINISHPAGE_SHOWREADME ""
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "Create desktop shortcut"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION previewFinishDesktopShortcut
  !insertmacro MUI_PAGE_FINISH
!macroend
!macro customUnInit
  StrCpy $previewResolvedDirectory $INSTDIR
  !insertmacro previewValidateDirectory uninstall_init_guard "$LOCALAPPDATA\SchoolManagementDesktopPreview"
!macroend
!macro customUnInstall
  DetailPrint "Persistent school data and encrypted backups have been retained."
!macroend
