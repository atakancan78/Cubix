; Uninstall page: the user decides what happens to downloaded models and personal data.
; Silent uninstall keeps everything unless /DELETEMODELS or /DELETEDATA is given.
!ifdef BUILD_UNINSTALLER
Var delModels
Var delData
Var boxModels
Var boxData
Var txtTitle
Var txtIntro
Var txtModels
Var txtData
Var txtNote

!macro cubixTexts
  StrCpy $txtTitle "Remove downloaded files?"
  StrCpy $txtIntro "Cubix will be removed from this computer. Choose what else should be deleted:"
  StrCpy $txtModels "Downloaded AI models and engines (up to 50 GB)"
  StrCpy $txtData "Chats, projects, memory and settings"
  StrCpy $txtNote "Anything you leave unchecked stays on this computer and is used again when you reinstall Cubix. Images, videos and music in Documents\Cubix are always kept."
  ${Switch} $LANGUAGE
    ${Case} 1031
      StrCpy $txtTitle "Heruntergeladene Dateien entfernen?"
      StrCpy $txtIntro "Cubix wird von diesem Computer entfernt. Wähle, was zusätzlich gelöscht werden soll:"
      StrCpy $txtModels "Heruntergeladene KI-Modelle und Programme (bis zu 50 GB)"
      StrCpy $txtData "Chats, Projekte, Gedächtnis und Einstellungen"
      StrCpy $txtNote "Was du nicht ankreuzt, bleibt auf diesem Computer und wird bei einer erneuten Installation wieder verwendet. Bilder, Videos und Musik unter Dokumente\Cubix bleiben immer erhalten."
      ${Break}
    ${Case} 1034
    ${Case} 3082
      StrCpy $txtTitle "¿Eliminar los archivos descargados?"
      StrCpy $txtIntro "Cubix se eliminará de este equipo. Elige qué más se debe borrar:"
      StrCpy $txtModels "Modelos de IA y motores descargados (hasta 50 GB)"
      StrCpy $txtData "Chats, proyectos, memoria y configuración"
      StrCpy $txtNote "Lo que no marques permanece en este equipo y se vuelve a usar si reinstalas Cubix. Las imágenes, los vídeos y la música de Documentos\Cubix siempre se conservan."
      ${Break}
    ${Case} 1036
      StrCpy $txtTitle "Supprimer les fichiers téléchargés ?"
      StrCpy $txtIntro "Cubix va être supprimé de cet ordinateur. Choisissez ce qui doit aussi être effacé :"
      StrCpy $txtModels "Modèles d'IA et moteurs téléchargés (jusqu'à 50 Go)"
      StrCpy $txtData "Discussions, projets, mémoire et paramètres"
      StrCpy $txtNote "Ce que vous ne cochez pas reste sur cet ordinateur et sera réutilisé si vous réinstallez Cubix. Les images, vidéos et musiques de Documents\Cubix sont toujours conservées."
      ${Break}
    ${Case} 1040
      StrCpy $txtTitle "Rimuovere i file scaricati?"
      StrCpy $txtIntro "Cubix verrà rimosso da questo computer. Scegli cos'altro eliminare:"
      StrCpy $txtModels "Modelli di IA e motori scaricati (fino a 50 GB)"
      StrCpy $txtData "Chat, progetti, memoria e impostazioni"
      StrCpy $txtNote "Ciò che non selezioni resta su questo computer e viene riutilizzato se reinstalli Cubix. Immagini, video e musica in Documenti\Cubix vengono sempre conservati."
      ${Break}
    ${Case} 1046
      StrCpy $txtTitle "Remover os arquivos baixados?"
      StrCpy $txtIntro "O Cubix será removido deste computador. Escolha o que mais deve ser excluído:"
      StrCpy $txtModels "Modelos de IA e mecanismos baixados (até 50 GB)"
      StrCpy $txtData "Conversas, projetos, memória e configurações"
      StrCpy $txtNote "O que você não marcar permanece neste computador e é usado novamente se você reinstalar o Cubix. Imagens, vídeos e músicas em Documentos\Cubix são sempre mantidos."
      ${Break}
    ${Case} 2052
      StrCpy $txtTitle "是否删除已下载的文件？"
      StrCpy $txtIntro "即将从此电脑中移除 Cubix。请选择还要删除的内容："
      StrCpy $txtModels "已下载的 AI 模型和引擎（最多 50 GB）"
      StrCpy $txtData "聊天、项目、记忆和设置"
      StrCpy $txtNote "未勾选的内容会保留在此电脑上，重新安装 Cubix 时可继续使用。“文档\Cubix”中的图片、视频和音乐始终保留。"
      ${Break}
    ${Case} 1041
      StrCpy $txtTitle "ダウンロードしたファイルを削除しますか？"
      StrCpy $txtIntro "このコンピューターから Cubix を削除します。ほかに削除するものを選んでください："
      StrCpy $txtModels "ダウンロードした AI モデルとエンジン（最大 50 GB）"
      StrCpy $txtData "チャット、プロジェクト、メモリ、設定"
      StrCpy $txtNote "チェックしないものはこのコンピューターに残り、Cubix を再インストールすると再び使用されます。ドキュメント\Cubix の画像、動画、音楽は常に保持されます。"
      ${Break}
  ${EndSwitch}
!macroend

!macro customUnWelcomePage
  !include nsDialogs.nsh
  UninstPage custom un.dataPage un.dataPageLeave
  Function un.dataPage
    ${if} ${isUpdated}
      Abort
    ${endif}
    !insertmacro cubixTexts
    !insertmacro MUI_HEADER_TEXT "$txtTitle" "Cubix"
    nsDialogs::Create 1018
    Pop $0
    ${NSD_CreateLabel} 0 0 100% 24u "$txtIntro"
    Pop $0
    ${NSD_CreateCheckbox} 8u 30u 95% 12u "$txtModels"
    Pop $boxModels
    ${NSD_CreateCheckbox} 8u 47u 95% 12u "$txtData"
    Pop $boxData
    ${NSD_CreateLabel} 0 72u 100% 48u "$txtNote"
    Pop $0
    nsDialogs::Show
  FunctionEnd
  Function un.dataPageLeave
    ${NSD_GetState} $boxModels $delModels
    ${NSD_GetState} $boxData $delData
  FunctionEnd
!macroend

!macro customUnInit
  StrCpy $delModels 0
  StrCpy $delData 0
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/DELETEMODELS" $R1
  ${IfNot} ${Errors}
    StrCpy $delModels 1
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/DELETEDATA" $R1
  ${IfNot} ${Errors}
    StrCpy $delData 1
  ${EndIf}
  ClearErrors
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    ; Browser agent: browsers must no longer look for Cubix.
    DeleteRegKey HKCU "Software\Google\Chrome\NativeMessagingHosts\app.cubix.browser"
    DeleteRegKey HKCU "Software\Microsoft\Edge\NativeMessagingHosts\app.cubix.browser"
    DeleteRegKey HKCU "Software\Mozilla\NativeMessagingHosts\app.cubix.browser"
    nsExec::Exec 'taskkill /f /im cubix-browser-host.exe'
    Pop $0
    SetShellVarContext current
    RMDir /r "$APPDATA\Cubix\browser"
    ${If} $delModels == 1
      ; Cubix knows which files it downloaded. No folder of the user is ever deleted as a whole.
      nsExec::Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --remove-downloads'
      Pop $0
    ${EndIf}
    ${If} $delData == 1
      SetShellVarContext current
      RMDir /r "$APPDATA\Cubix"
      RMDir /r "$LOCALAPPDATA\cubix-updater"
    ${EndIf}
  ${endif}
!macroend
!endif
