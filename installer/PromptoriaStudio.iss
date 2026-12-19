#ifndef AppVersion
  #error AppVersion is required
#endif
[Setup]
AppId=PromptoriaStudio_illustration
AppName=Promptoria Studio illustration
AppVersion={#AppVersion}
AppVerName=Promptoria Studio illustration
UninstallDisplayName=Promptoria Studio illustration
AppPublisher=Ome Software Lab
DefaultDirName={localappdata}\Programs\PromptoriaStudio_illustration
DefaultGroupName=Promptoria Studio illustration
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupIconFile=..\static\icons\icon.ico
UninstallDisplayIcon={app}\static\icons\icon.ico
OutputDir=..\dist
OutputBaseFilename=PromptoriaStudio_illustration_Setup_{#AppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=no
RestartApplications=no
[Languages]
Name: "japanese"; MessagesFile: "compiler:Languages\Japanese.isl"
[Tasks]
Name: "desktopicon"; Description: "デスクトップにショートカットを作成する"; Flags: unchecked
[Files]
Source: "install_release.ps1"; Flags: dontcopy
Source: "uninstall_cleanup.ps1"; DestDir: "{app}"; Flags: ignoreversion
[Icons]
Name: "{group}\Promptoria Studio illustration"; Filename: "{app}\start.bat"; WorkingDir: "{app}"; IconFilename: "{app}\static\icons\icon.ico"
Name: "{group}\アンインストール"; Filename: "{uninstallexe}"
Name: "{userdesktop}\Promptoria Studio illustration"; Filename: "{app}\start.bat"; WorkingDir: "{app}"; IconFilename: "{app}\static\icons\icon.ico"; Tasks: desktopicon
[Run]
Filename: "{app}\start.bat"; WorkingDir: "{app}"; Description: "Promptoria Studio illustration を起動する"; Flags: postinstall shellexec nowait skipifsilent unchecked
[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ""{app}\uninstall_cleanup.ps1"" -Root ""{app}"""; Flags: runhidden waituntilterminated; RunOnceId: "CleanupUpdatedFiles"
[UninstallDelete]
Type: filesandordirs; Name: "{app}\.venv"
Type: filesandordirs; Name: "{app}\runtime"
Type: filesandordirs; Name: "{app}\tools\ffmpeg"
Type: filesandordirs; Name: "{app}\cache"
Type: filesandordirs; Name: "{app}\__pycache__"
Type: filesandordirs; Name: "{app}\routes\__pycache__"
Type: filesandordirs; Name: "{app}\image_editor\__pycache__"
Type: filesandordirs; Name: "{app}\image_editor\core\__pycache__"
Type: filesandordirs; Name: "{app}\image_editor\services\__pycache__"
Type: dirifempty; Name: "{app}\image_editor\core"
Type: dirifempty; Name: "{app}\image_editor\services"
Type: dirifempty; Name: "{app}\image_editor"
Type: dirifempty; Name: "{app}\routes"
Type: dirifempty; Name: "{app}\tools"
[Code]
const
  GENERIC_READ = $80000000;
  OPEN_EXISTING = 3;
function CreateFileW(Name: string; Access, Share: LongWord; Security: Integer; Creation, Flags: LongWord; Template: Integer): Integer;
  external 'CreateFileW@kernel32.dll stdcall';
function CloseHandle(Handle: Integer): Boolean;
  external 'CloseHandle@kernel32.dll stdcall';
var
  LockHandle: Integer;
function AcquireLock(Dir: string): Boolean;
var P: string;
begin
  Result := True;
  P := AddBackslash(Dir) + 'usr-data\application.lock';
  if FileExists(P) then begin
    LockHandle := CreateFileW(P, GENERIC_READ, 0, 0, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, 0);
    Result := LockHandle <> -1;
  end;
end;
procedure ReleaseLock;
begin
  if LockHandle <> -1 then begin CloseHandle(LockHandle); LockHandle := -1; end;
end;
function InitializeSetup(): Boolean;
begin
  LockHandle := -1;
  Result := True;
end;
function PrepareToInstall(var NeedsRestart: Boolean): string;
var ExitCode: Integer;
begin
  Result := '';
  { Do not overwrite an existing installation or a ZIP checkout. }
  if FileExists(ExpandConstant('{app}\app.py')) or FileExists(ExpandConstant('{app}\version.json')) then
    Result := '既存のアプリがあります。更新には既存の更新機能を使用してください。'
  else if not AcquireLock(ExpandConstant('{app}')) then
    Result := 'アプリを終了してからインストールしてください。'
  else begin
    ExtractTemporaryFile('install_release.ps1');
    if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
      '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ' + AddQuotes(ExpandConstant('{tmp}\install_release.ps1')) + ' -Root ' + AddQuotes(ExpandConstant('{app}')),
      '', SW_HIDE, ewWaitUntilTerminated, ExitCode) then
      Result := 'インストール用ファイルを取得できませんでした。'
    else if ExitCode <> 0 then
      Result := 'ダウンロードまたは検証に失敗しました。';
  end;
end;
procedure DeinitializeSetup();
begin
  ReleaseLock;
end;
function InitializeUninstall(): Boolean;
begin
  LockHandle := -1;
  Result := AcquireLock(ExpandConstant('{app}'));
  if not Result then MsgBox('アプリを終了してからアンインストールしてください。', mbError, MB_OK);
end;
procedure DeinitializeUninstall();
begin
  ReleaseLock;
end;
