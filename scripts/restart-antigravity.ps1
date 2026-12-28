<#
.SYNOPSIS
  Restart the Antigravity desktop app so it reloads its gateway config.

.DESCRIPTION
  Windows helper. Antigravity reads its gateway only at startup. This script:
    1. stops the visible Antigravity Electron processes;
    2. stops Antigravity language_server processes named by daemon/hub_*.json;
    3. launches Antigravity.exe with ELECTRON_RUN_AS_NODE removed from its environment.

  If an org-managed admin_settings.json or AGY_LLM_GATEWAY_* variables override the
  user config, restarting will not make this user config win. See the README.

.PARAMETER ExePath
  Optional full path to Antigravity.exe.
#>
param(
  [string]$ExePath = "$env:LOCALAPPDATA\Programs\Antigravity\Antigravity.exe"
)

$ErrorActionPreference = 'Continue'

if (-not (Test-Path -LiteralPath $ExePath)) {
  Write-Error "Antigravity.exe was not found at $ExePath. Pass -ExePath if it is installed elsewhere."
  exit 1
}

Write-Host 'Stopping Antigravity Electron processes...'
Get-Process -Name Antigravity -ErrorAction SilentlyContinue | ForEach-Object {
  Write-Host "  stop Antigravity pid=$($_.Id)"
  Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
}

# Stop only language servers that Antigravity itself registered in daemon/hub_*.json,
# and only after verifying the process name, so unrelated language_server.exe
# processes are not touched.
$hubFiles = Get-ChildItem "$env:USERPROFILE\.gemini\antigravity\daemon\hub_*.json" -ErrorAction SilentlyContinue
$oldPorts = @()
$hubPids = @()
foreach ($file in $hubFiles) {
  try {
    $hub = Get-Content -Raw $file.FullName | ConvertFrom-Json
    $oldPorts += [int]$hub.httpPort
    $hubPids += [int]$hub.pid
  } catch {}
}
foreach ($pidValue in ($hubPids | Select-Object -Unique)) {
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$pidValue" -ErrorAction SilentlyContinue
  if ($proc -and $proc.Name -eq 'language_server.exe') {
    Write-Host "  stop language_server pid=$pidValue"
    Stop-Process -Id $pidValue -Force -ErrorAction SilentlyContinue
  }
}

Start-Sleep -Seconds 3

$occupied = netstat -ano | Select-String -Pattern 'LISTENING' | Where-Object {
  $line = $_.Line
  $hit = $false
  foreach ($port in $oldPorts) {
    if ($line -match ":$port\s") { $hit = $true }
  }
  $hit
}
if ($occupied) {
  Write-Host 'Old Antigravity hub ports are still listening; not launching a second instance:'
  $occupied | ForEach-Object { $_.Line.Trim() }
  exit 2
}

# Some agent shells set ELECTRON_RUN_AS_NODE=1. Electron apps then start in Node
# mode and can crash immediately, so remove it for this launch only.
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

Write-Host 'Launching Antigravity...'
try {
  $proc = Start-Process -FilePath $ExePath -WorkingDirectory (Split-Path -Parent $ExePath) -PassThru -ErrorAction Stop
  Write-Host "  launched pid=$($proc.Id)"
} catch {
  Write-Error "Failed to launch Antigravity: $($_.Exception.Message)"
  exit 1
}

Start-Sleep -Seconds 14

Write-Host '--- Antigravity processes ---'
Get-Process | Where-Object { $_.ProcessName -match 'Antigravity|language_server' } |
  Select-Object Id, ProcessName, StartTime, MainWindowTitle | Format-Table -AutoSize

Write-Host '--- latest ModelConfig log lines ---'
Select-String -Path "$env:APPDATA\Antigravity\logs\language_server.log" -Pattern 'ModelConfig|placeholder' -ErrorAction SilentlyContinue |
  Select-Object -Last 6 | ForEach-Object {
    $line = $_.Line
    if ($line.Length -gt 240) { $line = $line.Substring(0, 240) + '...' }
    "L$($_.LineNumber): $line"
  }
