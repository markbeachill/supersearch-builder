[Setup]
AppId={{5BF02F7D-B183-41F9-8266-2961BDAE5F92}
AppName=Super Search Builder
AppVersion=2.0.0
AppPublisher=Super Search Builder
AppPublisherURL=https://github.com/markbeachill/supersearch-builder
DefaultDirName={localappdata}\Programs\Super Search Builder
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes
DisableDirPage=no
OutputDir=..\build
OutputBaseFilename=SuperSearchBuilder-Setup-2.0.0
UninstallDisplayIcon={app}\SuperSearchBuilder.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
MinVersion=10.0
[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked
[Files]
Source: "..\build\portable\SuperSearchBuilder.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\build\portable\*.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\build\portable\WebView2-LICENSE.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "README.md"; DestDir: "{app}"; Flags: ignoreversion
[Icons]
Name: "{autoprograms}\Super Search Builder"; Filename: "{app}\SuperSearchBuilder.exe"
Name: "{autodesktop}\Super Search Builder"; Filename: "{app}\SuperSearchBuilder.exe"; Tasks: desktopicon
[Run]
Filename: "{app}\SuperSearchBuilder.exe"; Description: "Open Super Search Builder"; Flags: nowait postinstall skipifsilent
