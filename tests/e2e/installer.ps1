# Installs, starts, reinstalls and removes Cubix with a test profile. Usage: installer.ps1 -Setup <exe> -Work <empty folder>
param([string]$Setup, [string]$Work)
$ErrorActionPreference = 'Stop'
$script:bad = 0
function Assert-That($ok, $name) { if ($ok) { "OK     $name" } else { "FEHLER $name"; $script:bad++ } }
if (Test-Path "$env:APPDATA\Cubix") { throw 'A real Cubix profile exists. This test would delete it.' }
$inst = "$Work\Cubix"; $prof = "$Work\profile"; $data = "$Work\data"
$lnk = "$([Environment]::GetFolderPath('Programs'))\Cubix.lnk"
$env:CUBIX_USER_DATA = $prof; $env:CUBIX_HIDDEN = '1'
function New-Data {
  foreach ($d in "$data\models\whisper-turbo", "$data\engines\ffmpeg", "$data\models\private", $prof) { New-Item -ItemType Directory -Force $d | Out-Null }
  'x' | Out-File "$data\models\whisper-turbo\a.bin"; 'x' | Out-File "$data\engines\ffmpeg\b.exe"; 'x' | Out-File "$data\models\private\keep.txt"
  [IO.File]::WriteAllText("$prof\location.json", (@{ dataDir = $data } | ConvertTo-Json -Compress))
}
function Install-App { $p = Start-Process $Setup -ArgumentList '/S', "/D=$inst" -PassThru; $p.WaitForExit(120000) | Out-Null; $p.ExitCode }
function Get-Entry { Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'Cubix*' } }
function Remove-App([string[]]$more) {
  Start-Process "$inst\Uninstall Cubix.exe" -ArgumentList (@('/S') + $more)
  for ($i = 0; $i -lt 90 -and ((Test-Path "$inst\Cubix.exe") -or (Get-Entry)); $i++) { Start-Sleep -Milliseconds 500 }
  Start-Sleep 1
}
New-Data
$t = Get-Date
Assert-That ((Install-App) -eq 0) "silent install ($([int]((Get-Date) - $t).TotalSeconds) s)"
Assert-That (Test-Path "$inst\Cubix.exe") 'program files'
Assert-That ((Get-Entry).DisplayVersion) "entry in Windows apps: $((Get-Entry).DisplayName)"
Assert-That (Test-Path $lnk) 'start menu'
$p = Start-Process "$inst\Cubix.exe" -PassThru; Start-Sleep 7
Assert-That (-not $p.HasExited) 'installed app starts'
Assert-That (Test-Path "$prof\cubix.db") 'database created'
if (-not $p.HasExited) { Stop-Process -Id $p.Id -Confirm:$false; Start-Sleep 2 }
Assert-That ((Install-App) -eq 0 -and (Test-Path "$prof\cubix.db") -and (Test-Path "$data\models\whisper-turbo\a.bin")) 'installing over it keeps data and models'
Remove-App @()
Assert-That (-not (Test-Path "$inst\Cubix.exe") -and -not (Get-Entry) -and -not (Test-Path $lnk)) 'removal: program, entry and shortcut are gone'
Assert-That ((Test-Path "$data\models\whisper-turbo\a.bin") -and (Test-Path "$prof\cubix.db")) 'removal keeps models and data by default'
Install-App | Out-Null
New-Item -ItemType Directory -Force "$env:APPDATA\Cubix" | Out-Null; 'test' | Out-File "$env:APPDATA\Cubix\test.txt"
Remove-App @('/DELETEMODELS', '/DELETEDATA')
Assert-That (-not (Test-Path "$data\models\whisper-turbo") -and -not (Test-Path "$data\engines\ffmpeg")) 'option: models are deleted'
Assert-That (Test-Path "$data\models\private\keep.txt") 'option: files of others stay'
Assert-That (-not (Test-Path "$env:APPDATA\Cubix")) 'option: profile is deleted'
Assert-That (-not (Test-Path $inst)) 'program folder is gone'
exit $script:bad
