; Custom maintenance page behavior based on Tauri's NSIS template:
;
; - No previous installation: skipped.
; - Older version installed: skip the maintenance page and upgrade in place
;   (preserve local data, shortcuts and desktop shortcut); same approach as
;   Deepseek Harness Desktop.
; - Same version installed: standard Tauri MUI maintenance page with
;   "重新安装（保留数据）" (default) and "卸载鸣潮抽卡助手".
; - Newer version installed: block downgrade with a native message box.
;
; Declared in installer.nsi as:
;   Page custom PageReinstall PageLeaveReinstall

Var ReinstallPageCheck
Var ReinstallMessage
Var ReinstallFirstOptionText
Var ReinstallSecondOptionText
Var ReinstallDialog
Var ReinstallLabel
Var ReinstallFirstOption
Var ReinstallSecondOption
Var ReinstallSelection
Var ExistingUninstallKeyValue
Var ExistingUninstallString
Var ExistingVersionLabel
Var UninstallCommand
Var UninstallExitCode

Var WixSearchResult
Var WixSearchIndex
Var WixSearchKey
Var WixDisplayName
Var WixPublisher
Var WixUninstallString
Var WixMsiexecOffset

; Kept for compatibility with the Tauri template's silent/downgrade checks in .onInit.
Function FindWixInstall
  StrCpy $WixSearchResult ""
  StrCpy $WixSearchIndex 0
  wix_loop:
    EnumRegKey $WixSearchKey HKLM "${WINDOWSUNINSTKEY}" $WixSearchIndex
    StrCmp $WixSearchKey "" wix_loop_done
    IntOp $WixSearchIndex $WixSearchIndex + 1
    ReadRegStr $WixDisplayName HKLM "${WINDOWSUNINSTKEY}\$WixSearchKey" "DisplayName"
    ReadRegStr $WixPublisher HKLM "${WINDOWSUNINSTKEY}\$WixSearchKey" "Publisher"
    StrCmp "$WixDisplayName$WixPublisher" "${PRODUCTNAME}${MANUFACTURER}" 0 wix_loop
    ReadRegStr $WixUninstallString HKLM "${WINDOWSUNINSTKEY}\$WixSearchKey" "UninstallString"
    ${StrCase} $WixUninstallString $WixUninstallString "L"
    ${StrLoc} $WixMsiexecOffset $WixUninstallString "msiexec" ">"
    StrCmp $WixMsiexecOffset 0 0 wix_loop_done
    StrCpy $WixSearchResult "${WINDOWSUNINSTKEY}\$WixSearchKey"
  wix_loop_done:
FunctionEnd

Function PageReinstall
  ${If} ${Silent}
  ${OrIf} $PassiveMode = 1
    Abort
  ${EndIf}

  Call FindWixInstall
  ${If} $WixSearchResult != ""
    StrCpy $WixUninstallKey "$WixSearchResult"
    Goto compare_version
  ${EndIf}

  ReadRegStr $ExistingUninstallKeyValue SHCTX "${UNINSTKEY}" ""
  ReadRegStr $ExistingUninstallString SHCTX "${UNINSTKEY}" "UninstallString"
  ${IfThen} "$ExistingUninstallKeyValue$ExistingUninstallString" == "" ${|} Abort ${|}

  compare_version:
  ${If} $WixUninstallKey != ""
    ReadRegStr $ExistingVersion HKLM "$WixUninstallKey" "DisplayVersion"
  ${Else}
    ReadRegStr $ExistingVersion SHCTX "${UNINSTKEY}" "DisplayVersion"
  ${EndIf}
  StrCpy $ExistingVersionLabel "$ExistingVersion"
  ${If} $ExistingVersionLabel == ""
    StrCpy $ExistingVersionLabel "$(unknown)"
  ${EndIf}

  nsis_tauri_utils::SemverCompare "${VERSION}" $ExistingVersion
  Pop $VersionCompareResult

  ; Tauri updater/update mode skips the maintenance page and upgrades in place.
  ${If} $UpdateMode = 1
    Abort
  ${EndIf}

  ; Older version installed: upgrade directly over the existing installation,
  ; keeping local data and existing shortcuts untouched.
  ${If} $VersionCompareResult = 1
    StrCpy $UpdateMode 1
    Abort
  ${EndIf}

  ; Downgrade: do not overwrite a newer version in place.
  ${If} $VersionCompareResult = -1
    MessageBox MB_ICONSTOP|MB_OK "$(downgradeBlocked)"
    Quit
  ${EndIf}

  ${If} $VersionCompareResult != 0
    Abort
  ${EndIf}

  ; Same version: standard Tauri/NSIS maintenance page layout.
  StrCpy $ReinstallMessage "$(alreadyInstalledLong)"
  StrCpy $ReinstallFirstOptionText "$(addOrReinstall)"
  StrCpy $ReinstallSecondOptionText "$(uninstallApp)"
  !insertmacro MUI_HEADER_TEXT "$(alreadyInstalled)" "$(chooseMaintenanceOption)"

  nsDialogs::Create 1018
  Pop $ReinstallDialog
  ${If} $ReinstallDialog == error
    Abort
  ${EndIf}
  ${IfThen} $(^RTL) = 1 ${|} nsDialogs::SetRTL $(^RTL) ${|}

  ${NSD_CreateLabel} 0 0 100% 36u $ReinstallMessage
  Pop $ReinstallLabel

  ${NSD_CreateRadioButton} 30u 52u -30u 8u $ReinstallFirstOptionText
  Pop $ReinstallFirstOption
  ${NSD_OnClick} $ReinstallFirstOption PageReinstallUpdateSelection

  ${NSD_CreateRadioButton} 30u 74u -30u 8u $ReinstallSecondOptionText
  Pop $ReinstallSecondOption
  ${NSD_OnClick} $ReinstallSecondOption PageReinstallUpdateSelection

  ${If} $ReinstallPageCheck <> 2
    SendMessage $ReinstallFirstOption ${BM_SETCHECK} ${BST_CHECKED} 0
  ${Else}
    SendMessage $ReinstallSecondOption ${BM_SETCHECK} ${BST_CHECKED} 0
  ${EndIf}
  ${NSD_SetFocus} $ReinstallFirstOption
  nsDialogs::Show
FunctionEnd

Function PageReinstallUpdateSelection
  ${NSD_GetState} $ReinstallFirstOption $ReinstallSelection
  ${If} $ReinstallSelection == ${BST_CHECKED}
    StrCpy $ReinstallPageCheck 1
  ${Else}
    StrCpy $ReinstallPageCheck 2
  ${EndIf}
FunctionEnd

Function PageLeaveReinstall
  ${If} $UpdateMode = 1
    Return
  ${EndIf}
  ${If} $VersionCompareResult != 0
    Return
  ${EndIf}

  ; Old WiX installation: uninstall it first, then continue with this install.
  ${If} $WixUninstallKey != ""
    HideWindow
    ClearErrors
    ReadRegStr $UninstallCommand HKLM "$WixUninstallKey" "UninstallString"
    ExecWait '$UninstallCommand' $UninstallExitCode
    BringToFront
    ${IfThen} ${Errors} ${|} StrCpy $UninstallExitCode 2 ${|}
    ${If} $UninstallExitCode = 1602
      Abort
    ${ElseIf} $UninstallExitCode <> 0
      MessageBox MB_ICONEXCLAMATION|MB_OK "$(unableToUninstall)"
      Abort
    ${EndIf}
    Return
  ${EndIf}

  ${NSD_GetState} $ReinstallFirstOption $ReinstallSelection
  ${If} $ReinstallSelection == ${BST_CHECKED}
    Return
  ${EndIf}

  ; User chose to uninstall the existing app: run its uninstaller, then exit.
  HideWindow
  ClearErrors
  Call GetPreviousInstallLocation
  ReadRegStr $UninstallCommand SHCTX "${UNINSTKEY}" "UninstallString"
  ${IfThen} $PassiveMode = 1 ${|} StrCpy $UninstallCommand "$UninstallCommand /P" ${|}
  StrCpy $UninstallCommand "$UninstallCommand _?=$PreviousInstallDir"
  ExecWait '$UninstallCommand' $UninstallExitCode
  BringToFront
  ${IfThen} ${Errors} ${|} StrCpy $UninstallExitCode 2 ${|}

  ${If} $UninstallExitCode = 1
    Abort
  ${ElseIf} $UninstallExitCode <> 0
    MessageBox MB_ICONEXCLAMATION|MB_OK "$(unableToUninstall)"
    Abort
  ${Else}
    ${If} $PreviousInstallDir != ""
      Delete "$PreviousInstallDir\uninstall.exe"
      RMDir "$PreviousInstallDir"
    ${EndIf}
    Quit
  ${EndIf}
FunctionEnd
