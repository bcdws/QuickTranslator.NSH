; Made by `nsh package --target windows`; compile with Inno Setup 6 (ISCC.exe).
[Setup]
AppId=com.dc.quicktranslator
AppName=quick-translator
AppVersion=2.0.0
AppVerName=quick-translator 2.0.0
DefaultDirName={autopf}\quick-translator
DefaultGroupName=quick-translator
DisableProgramGroupPage=yes
DisableDirPage=auto
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
OutputBaseFilename=quick-translator-setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=force
UninstallDisplayIcon={app}\quick-translator.exe
UninstallDisplayName=quick-translator

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[InstallDelete]
Type: filesandordirs; Name: "{app}\nsh"

[Files]
Source: "quick-translator\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\quick-translator"; Filename: "{app}\quick-translator.exe"; AppUserModelID: "com.dc.quicktranslator"
Name: "{autodesktop}\quick-translator"; Filename: "{app}\quick-translator.exe"; AppUserModelID: "com.dc.quicktranslator"; Tasks: desktopicon

[Run]
Filename: "{app}\quick-translator.exe"; Description: "{cm:LaunchProgram,quick-translator}"; Flags: nowait postinstall skipifsilent

[Code]
function NshExpandEnvironmentStrings(Source: String; Target: String; Size: DWORD): DWORD;
  external 'ExpandEnvironmentStringsW@kernel32.dll stdcall';

function NshExpand(const Value: String): String;
var
  Buffer: String;
  Size: DWORD;
begin
  Result := Value;
  Size := NshExpandEnvironmentStrings(Value, #0, 0);
  if Size = 0 then
    Exit;
  SetLength(Buffer, Size);
  if NshExpandEnvironmentStrings(Value, Buffer, Size) > 0 then
    Result := Copy(Buffer, 1, Size - 1);
end;

function NshProgram(Command: String): String;
var
  Quote: Integer;
begin
  StringChangeEx(Command, #9, ' ', True);
  Result := TrimLeft(Command);
  if Copy(Result, 1, 1) = '"' then
  begin
    Delete(Result, 1, 1);
    Quote := Pos('"', Result);
    if Quote > 0 then
      Result := Copy(Result, 1, Quote - 1);
  end
  else if Pos(' ', Result) > 0 then
    Result := Copy(Result, 1, Pos(' ', Result) - 1);
  StringChangeEx(Result, '/', '\', True);
  if CompareText(Copy(Result, 1, 8), '\\?\UNC\') = 0 then
    Result := '\' + Copy(Result, 8, Length(Result))
  else if Copy(Result, 1, 4) = '\\?\' then
    Delete(Result, 1, 4);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Command, Exe: String;
begin
  if CurUninstallStep <> usUninstall then
    Exit;
  if not RegQueryStringValue(HKEY_CURRENT_USER, 'Software\Microsoft\Windows\CurrentVersion\Run', 'com.dc.quicktranslator', Command) then
    Exit;
  Exe := ExpandConstant('{app}') + '\quick-translator.exe';
  if (CompareText(NshProgram(Command), Exe) = 0)
    or (CompareText(NshProgram(NshExpand(Command)), Exe) = 0) then
    RegDeleteValue(HKEY_CURRENT_USER, 'Software\Microsoft\Windows\CurrentVersion\Run', 'com.dc.quicktranslator');
end;
