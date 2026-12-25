; Keep electron-builder's standard upgrade/uninstall transaction. Only customize
; the welcome text and reject an installer older than the installed release.
!ifndef BUILD_UNINSTALLER
  !include "WordFunc.nsh"

  Var SanctumPreviousVersion
  Var SanctumWelcomeTitle
  Var SanctumWelcomeText

  !macro customInit
    ReadRegStr $SanctumPreviousVersion SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
    ${If} $SanctumPreviousVersion == ""
      ReadRegStr $SanctumPreviousVersion HKCU "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
    ${EndIf}
    ${If} $SanctumPreviousVersion == ""
      ReadRegStr $SanctumPreviousVersion HKLM "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
    ${EndIf}

    StrCpy $SanctumWelcomeTitle "Install ${PRODUCT_NAME} ${VERSION}"
    StrCpy $SanctumWelcomeText "Setup will install ${PRODUCT_NAME} ${VERSION} on your computer.$\r$\n$\r$\nYour library, downloaded chapters, backgrounds, and settings are kept when you update.$\r$\n$\r$\nClick Next to continue."

    ${If} $SanctumPreviousVersion != ""
      ${VersionCompare} $SanctumPreviousVersion "${VERSION}" $R0
      ${If} $R0 == "1"
        ${IfNot} ${Silent}
          MessageBox MB_OK|MB_ICONINFORMATION "${PRODUCT_NAME} $SanctumPreviousVersion is already installed. This installer contains ${VERSION}. Use the same version or a newer installer."
        ${EndIf}
        SetErrorLevel 1638
        Quit
      ${ElseIf} $R0 == "0"
        StrCpy $SanctumWelcomeTitle "Reinstall ${PRODUCT_NAME} ${VERSION}"
        StrCpy $SanctumWelcomeText "${PRODUCT_NAME} ${VERSION} is already installed.$\r$\n$\r$\nSetup will replace the application files and keep your library, downloaded chapters, backgrounds, and settings.$\r$\n$\r$\nClick Next to reinstall."
      ${Else}
        StrCpy $SanctumWelcomeTitle "Update ${PRODUCT_NAME} to ${VERSION}"
        StrCpy $SanctumWelcomeText "${PRODUCT_NAME} $SanctumPreviousVersion was found on this computer.$\r$\n$\r$\nSetup will remove the previous application files and install ${VERSION} in their place.$\r$\n$\r$\nYour library, downloaded chapters, backgrounds, and settings will be kept. You do not need to uninstall first.$\r$\n$\r$\nClick Next to update."
      ${EndIf}
    ${EndIf}
  !macroend

  !macro customWelcomePage
    !define MUI_WELCOMEPAGE_TITLE "$SanctumWelcomeTitle"
    !define MUI_WELCOMEPAGE_TEXT "$SanctumWelcomeText"
    !insertmacro MUI_PAGE_WELCOME
  !macroend
!endif
