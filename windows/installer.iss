#ifndef BuildNumber
#define BuildNumber "1"
#endif
#ifndef AppVersion
#define AppVersion "0.18.14"
#endif
[Setup]
AppId={{7D487C7E-2B7D-4F1A-AF1F-64A21437DE76}
AppName=Archives of Arcanum
AppVersion={#AppVersion}
DefaultDirName={autopf}\Archives of Arcanum
DefaultGroupName=Archives of Arcanum
OutputDir=output
OutputBaseFilename=Archives-of-Arcanum-Setup
Compression=lzma
SolidCompression=yes
PrivilegesRequired=lowest
CloseApplications=yes
RestartApplications=no
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\Archives-of-Arcanum.exe
[Files]
Source: "publish\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion
[Icons]
Name: "{autoprograms}\Archives of Arcanum"; Filename: "{app}\Archives-of-Arcanum.exe"
Name: "{autodesktop}\Archives of Arcanum"; Filename: "{app}\Archives-of-Arcanum.exe"; Tasks: desktopicon
[InstallDelete]
Type: files; Name: "{app}\Silverlight.exe"
Type: files; Name: "{app}\Silverlight.dll"
Type: files; Name: "{app}\Silverlight.pdb"
Type: files; Name: "{app}\Silverlight.deps.json"
Type: files; Name: "{app}\Silverlight.runtimeconfig.json"
Type: files; Name: "{autoprograms}\Silverlight.lnk"
Type: files; Name: "{autodesktop}\Silverlight.lnk"
[Tasks]
Name: desktopicon; Description: "Create desktop shortcut"; Flags: unchecked
[Run]
Filename: "{app}\Archives-of-Arcanum.exe"; Description: "Launch Archives of Arcanum"; Flags: nowait postinstall skipifsilent
