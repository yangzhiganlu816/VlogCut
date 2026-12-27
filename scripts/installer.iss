#ifndef MyAppVersion
  #define MyAppVersion "3.1.0-beta.2"
#endif
#ifndef SourceDir
  #define SourceDir "..\release\portable"
#endif
#ifndef OutputDir
  #define OutputDir "..\release\installer"
#endif
#ifndef OutputBaseFilename
  #define OutputBaseFilename "VlogCut-3.1.0-beta.2-Windows-x64-Setup"
#endif

[Setup]
AppId={{8E6A5B2C-4F1D-4C9A-9A3E-7B2C1D8E5F40}}
AppName=VlogCut
AppVersion={#MyAppVersion}
AppVerName=VlogCut {#MyAppVersion}
AppPublisher=VlogCut Open Source
AppPublisherURL=https://github.com/yangzhiganlu816/VlogCut
AppSupportURL=https://github.com/yangzhiganlu816/VlogCut/issues
AppUpdatesURL=https://github.com/yangzhiganlu816/VlogCut/releases
DefaultDirName={localappdata}\Programs\VlogCut
DisableDirPage=no
UsePreviousAppDir=yes
DefaultGroupName=VlogCut
DisableProgramGroupPage=yes
DisableWelcomePage=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=yes
RestartApplications=no
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
SetupIconFile=..\apps\desktop-win\vlogcut.ico
UninstallDisplayIcon={app}\VlogCut.exe
UninstallDisplayName=VlogCut {#MyAppVersion}
LicenseFile=..\LICENSE
OutputDir={#OutputDir}
OutputBaseFilename={#OutputBaseFilename}
ChangesEnvironment=no

[Languages]
Name: "chinesesimplified"; MessagesFile: "compiler:Default.isl"

[Messages]
SetupWindowTitle=安装 — %1
WelcomeLabel1=欢迎使用 [name] 安装向导
WelcomeLabel2=即将在您的计算机上安装 [name/ver]。%n%n• 默认安装到当前用户目录，无需管理员权限（可自由更改到 D 盘 / E 盘）。%n• 首次启动将按提示下载并校验 FFmpeg 8.1.1（约 109 MB），也支持导入离线 ZIP。%n• 覆盖升级或卸载时，会自动保留您的 projects 工程目录，不会丢失作品。%n%n建议先关闭正在运行的 VlogCut，再继续安装。
WizardLicense=许可协议
LicenseLabel=在继续安装前，请先阅读以下 MIT 开源许可协议：
LicenseLabel3=您必须接受以下许可协议条款才能继续安装。
LicenseAccepted=我同意此协议(&A)
LicenseNotAccepted=我不同意此协议(&D)
WizardSelectDir=选择安装位置
SelectDirDesc=您希望将 [name] 安装到哪里？
SelectDirLabel3=安装程序将把 [name] 安装到以下可写文件夹（如需节省 C 盘空间，推荐选 D 盘或 E 盘）。
SelectDirBrowseLabel=要继续，请单击“下一步”。如需选择其他文件夹，请单击“浏览”。
WizardSelectTasks=选择附加任务
SelectTasksDesc=您希望执行哪些附加任务？
SelectTasksLabel2=请选择在安装 [name] 时要执行的附加任务，然后单击“下一步”。
WizardReady=准备安装
ReadyLabel1=安装程序已准备好开始将 [name] 安装到您的计算机上。
ReadyLabel2a=单击“安装”继续，或单击“上一步”检查或更改设置。
ReadyMemoDir=目标文件夹：
ReadyMemoTasks=附加任务：
WizardInstalling=正在安装
InstallingLabel=正在将 [name] 安装到您的计算机，请稍候…
StatusExtractFiles=正在解压文件…
StatusCreateIcons=正在创建快捷方式…
StatusSaveInfo=正在保存安装信息…
StatusUninstalling=正在卸载 %1…
FinishedHeadingLabel=[name] 安装完成
FinishedLabelNoIcons=安装程序已在您的计算机上完成 [name] 的安装。%n%n首次启动时可按提示下载 FFmpeg 8.1.1 或选择离线 ZIP。
FinishedLabel=安装程序已在您的计算机上完成 [name] 的安装。您可以通过桌面或开始菜单快捷方式启动。%n%n首次启动时可按提示下载 FFmpeg 8.1.1 或选择离线 ZIP。
ButtonBack=< 上一步(&B)
ButtonNext=下一步(&N) >
ButtonInstall=安装(&I)
ButtonFinish=完成(&F)
ButtonCancel=取消
ButtonBrowse=浏览(&R)...
ButtonYes=是(&Y)
ButtonNo=否(&N)
ButtonOK=确定
ConfirmUninstall=确定要完全卸载 %1 及其程序文件吗？%n%n提示：您的 projects 视频工程目录将被安全保留，不会被删除。
UninstallStatusLabel=正在从您的计算机卸载 %1，请稍候…
UninstalledAll=%1 已成功卸载。%n%n您的 projects 工程目录已保留（如有）。
UninstalledMost=%1 卸载完成。%n%n部分文件未删除（包括为您保留的 projects 工程目录），如需彻底清理可手动删除。
DiskSpaceMBLabel=至少需要 [mb] MB 可用磁盘空间。
DiskSpaceGBLabel=至少需要 [gb] GB 可用磁盘空间。
BrowseDialogTitle=选择文件夹
BrowseDialogLabel=在下面的列表中选择一个文件夹，然后单击“确定”。
ExitSetupTitle=退出安装程序
ExitSetupMessage=安装尚未完成。如果现在退出，程序将不会被安装。%n%n您确定要退出吗？
AboutSetupMenuItem=关于安装程序(&A)...
ClickNext=单击“下一步”继续，或单击“取消”退出安装程序。
ClickFinish=单击“完成”退出安装程序。

[CustomMessages]
DesktopIcon=创建桌面快捷方式(&D)
LaunchApp=安装完成后立即启动 VlogCut
AdditionalIcons=附加快捷方式：

[Tasks]
Name: "desktopicon"; Description: "{cm:DesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Dirs]
Name: "{app}\projects"; Flags: uninsneveruninstall

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Excludes: "projects\*"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\VlogCut\VlogCut"; Filename: "{app}\VlogCut.exe"; WorkingDir: "{app}"
Name: "{autoprograms}\VlogCut\使用说明"; Filename: "{app}\使用说明.txt"
Name: "{autoprograms}\VlogCut\卸载 VlogCut"; Filename: "{uninstallexe}"
Name: "{autodesktop}\VlogCut"; Filename: "{app}\VlogCut.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[UninstallDelete]
Type: files; Name: "{app}\bin\ffmpeg.exe"
Type: files; Name: "{app}\bin\ffprobe.exe"
Type: files; Name: "{app}\bin\ffmpeg-*.partial"
Type: files; Name: "{app}\bin\*.old-*"

[Run]
Filename: "{app}\VlogCut.exe"; Description: "{cm:LaunchApp}"; Flags: nowait postinstall skipifsilent
