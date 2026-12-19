# Registers a Windows scheduled task that runs the live copy of Budget+ whenever this PC
# starts, before anyone signs in, and restarts it if it crashes.
#
# Run once, from an administrator PowerShell window, in the repo folder:
#   powershell -ExecutionPolicy Bypass -File deploy\windows\install-task.ps1
# Running it again replaces the task (for example after Node is upgraded to a new folder).

#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'

$taskName = 'Budget+ live server'
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path
$backend = Join-Path $repo 'backend'
$logs = Join-Path $repo 'logs'
$node = (Get-Command node -ErrorAction Stop).Source

if (-not (Test-Path (Join-Path $backend '.env.production'))) {
  throw 'backend\.env.production is missing. Copy backend\.env.production.example and fill it in first.'
}
if (-not (Test-Path (Join-Path $backend 'dist\server.js'))) {
  throw 'The app is not built yet. Run "npm run release" first.'
}
New-Item -ItemType Directory -Force $logs | Out-Null

# cmd.exe appends Node's output to logs\server.log, since a scheduled task has no console.
# /s plus the outer pair of quotes keeps cmd from stripping the quotes around the paths
# (node.exe lives under "Program Files"), which would make the command fail to start.
$command = "`"$node`" --env-file=.env.production dist\server.js >> `"$logs\server.log`" 2>&1"
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/s /c `"$command`"" -WorkingDirectory $backend
$trigger = New-ScheduledTaskTrigger -AtStartup
# S4U: runs as you whether or not you are signed in, without storing your Windows password.
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger `
  -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $taskName

Write-Host "Registered and started '$taskName'. Output goes to $logs\server.log"
