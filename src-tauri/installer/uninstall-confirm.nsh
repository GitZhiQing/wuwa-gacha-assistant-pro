; Adds the "Delete app data" checkbox to the standard MUI uninstall
; confirmation page (same layout as Tauri's template).
;
; Declared in installer.nsi before MUI_UNPAGE_CONFIRM:
;   !define MUI_PAGE_CUSTOMFUNCTION_SHOW un.ConfirmShow
;   !define MUI_PAGE_CUSTOMFUNCTION_LEAVE un.ConfirmLeave
;   !define MUI_PAGE_CUSTOMFUNCTION_PRE un.SkipIfPassive
;   !insertmacro MUI_UNPAGE_CONFIRM

!define /ifndef WS_EX_LAYOUTRTL 0x00400000

Var DeleteAppDataCheckbox
Var DeleteAppDataCheckboxState
Var ConfirmPageDialog
Var ConfirmPageDpi
Var CheckboxExStyle
Var CheckboxX
Var CheckboxY
Var CheckboxWidth
Var CheckboxHeight
Var ConfirmPageFont

Function un.ConfirmShow
  FindWindow $ConfirmPageDialog "#32770" "" $HWNDPARENT
  System::Call "user32::GetDpiForWindow(p $ConfirmPageDialog) i .s"
  Pop $ConfirmPageDpi

  ${If} $(^RTL) = 1
    StrCpy $CheckboxExStyle "${__NSD_CheckBox_EXSTYLE} | ${WS_EX_LAYOUTRTL}"
    ${ScaleToDpi} 50 $ConfirmPageDpi $CheckboxX
  ${Else}
    StrCpy $CheckboxExStyle "${__NSD_CheckBox_EXSTYLE}"
    StrCpy $CheckboxX 0
  ${EndIf}
  ${ScaleToDpi} 100 $ConfirmPageDpi $CheckboxY
  ${ScaleToDpi} 400 $ConfirmPageDpi $CheckboxWidth
  ${ScaleToDpi} 25 $ConfirmPageDpi $CheckboxHeight

  System::Call 'user32::CreateWindowExW(i $CheckboxExStyle, w "${__NSD_CheckBox_CLASS}", w "$(deleteAppData)", i ${__NSD_CheckBox_STYLE}, i $CheckboxX, i $CheckboxY, i $CheckboxWidth, i $CheckboxHeight, p $ConfirmPageDialog, p0, p0, p0) p .s'
  Pop $DeleteAppDataCheckbox

  SendMessage $HWNDPARENT ${WM_GETFONT} 0 0 $ConfirmPageFont
  SendMessage $DeleteAppDataCheckbox ${WM_SETFONT} $ConfirmPageFont 1
  ${If} $DeleteAppDataCheckboxState = 1 ; Pre-checked by /DELETEAPPDATA
    SendMessage $DeleteAppDataCheckbox ${BM_SETCHECK} ${BST_CHECKED} 0
  ${EndIf}
FunctionEnd

Function un.ConfirmLeave
  SendMessage $DeleteAppDataCheckbox ${BM_GETCHECK} 0 0 $DeleteAppDataCheckboxState
  ${If} $DeleteAppDataCheckboxState = 1
    MessageBox MB_ICONEXCLAMATION|MB_YESNO "$(confirmDeleteData)" /SD IDNO IDYES confirmDeleteData
    Abort
    confirmDeleteData:
  ${EndIf}
FunctionEnd
