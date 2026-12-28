# 在桌面创建“Antigravity 中文”快捷方式，不写入安装目录。
$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$vbs = Join-Path $scriptDir 'launch-zh.vbs'
if (-not (Test-Path -LiteralPath $vbs)) {
  throw "未找到启动脚本: $vbs"
}

$exe = Join-Path $env:LOCALAPPDATA 'Programs\antigravity\Antigravity.exe'
$desktop = [Environment]::GetFolderPath('Desktop')
$lnk = Join-Path $desktop 'Antigravity 中文.lnk'

$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut($lnk)
$sc.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
$sc.Arguments = '"' + $vbs + '"'
$sc.WorkingDirectory = $scriptDir
if (Test-Path -LiteralPath $exe) {
  $sc.IconLocation = "$exe,0"
}
$sc.Description = '以简体中文界面启动 Antigravity'
$sc.WindowStyle = 7
$sc.Save()
Write-Host "已创建桌面快捷方式: $lnk"
Write-Host '使用前请先从托盘完全退出 Antigravity；然后双击“Antigravity 中文”。'
