# Installs Airchain silently, starts it as a new user would, and checks that it opens.
# For a throwaway Windows machine only (GitHub Actions): it uses the real install and data folders.
#   pwsh scripts/test-install.ps1 -Installer release/Airchain-Setup.exe [-HideVcRuntime]
param([Parameter(Mandatory)][string]$Installer, [switch]$HideVcRuntime)
$ErrorActionPreference = "Stop"
if (-not $env:GITHUB_ACTIONS) { throw "This script is only for a throwaway test machine." }

# Some computers still have a database from an early private version. Airchain must open anyway and leave it alone.
$oldDb = "$env:APPDATA\the-bridge\bridge.sqlite"
python "$PSScriptRoot/make-old-database.py" $oldDb
if (-not (Test-Path $oldDb)) { Write-Host "::error::The old test database was not created"; exit 1 }
$oldHash = (Get-FileHash $oldDb).Hash

if ($HideVcRuntime) {
  # A new Windows computer doesn't have the Visual C++ runtime. Build machines do, which hides missing files.
  Get-ChildItem "$env:windir\System32" -File | Where-Object Name -match '^(vcruntime|msvcp|concrt|vcomp)140' | ForEach-Object {
    takeown /f $_.FullName | Out-Null
    icacls $_.FullName /grant "*S-1-5-32-544:F" | Out-Null
    Rename-Item $_.FullName "$($_.Name).hidden"
    Write-Host "hid $($_.Name)"
  }
}

$setup = Start-Process (Resolve-Path $Installer) -ArgumentList "/S" -PassThru -Wait
Write-Host "installer exit code: $($setup.ExitCode)"
$exe = Get-ChildItem "$env:LOCALAPPDATA\Programs", $env:ProgramFiles -Recurse -Filter Airchain.exe -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $exe) { Write-Host "::error::Airchain.exe was not installed"; exit 1 }
Write-Host "installed at: $($exe.FullName)"
Get-Process Airchain -ErrorAction SilentlyContinue | Stop-Process -Force

$app = Start-Process $exe.FullName -PassThru
Start-Sleep 25
$log = "$env:APPDATA\airchain-radio\logs\main.log"
$text = if (Test-Path $log) { Get-Content $log -Raw } else { "(no log file)" }
$running = -not $app.HasExited
Get-Process Airchain -ErrorAction SilentlyContinue | Stop-Process -Force
Write-Host $text

$problems = ($text -split "\r?\n" | Where-Object { $_ -match '\[(warn|error)\]' -or $_ -match 'Failed|stub|no log' }) -join "%0A"
$opened = $text -match 'Connected to SQLite' -and $text -notmatch 'Failed to open database|stub database'
$oldKept = (Get-FileHash $oldDb).Hash -eq $oldHash -and (Get-ChildItem (Split-Path $oldDb)).Count -eq 1
Write-Host "::notice title=Install test (runtime hidden: $HideVcRuntime)::running=$running database=$opened oldDataUntouched=$oldKept%0A$problems"
if (-not ($running -and $opened -and $oldKept)) { Write-Host "::error::Airchain did not open"; exit 1 }
