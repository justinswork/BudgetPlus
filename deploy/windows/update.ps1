# Puts the code in this folder live: builds the app, applies any new database migrations to
# the live database, then restarts the live server so it picks up the new build.
#
# Run from the repo folder, in a PowerShell window opened with "Run as administrator" (Windows
# may refuse to restart the server from a normal window; the script stops and says so if it does):
#   powershell -ExecutionPolicy Bypass -File deploy\windows\update.ps1
#
# It deploys exactly what is in this folder, including uncommitted changes, so check out the
# code you want live first.

$ErrorActionPreference = 'Stop'

$taskName = 'Budget+ live server'
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path
Set-Location $repo

npm install
if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
npm run release
if ($LASTEXITCODE -ne 0) { throw 'Build or migration failed; the live server was left running the old version.' }

# Read the live port from .env.production, to find the running server.
$portLine = Get-Content 'backend\.env.production' | Where-Object { $_ -match '^\s*PORT\s*=' } | Select-Object -First 1
$port = if ($portLine) { [int]($portLine -split '=', 2)[1].Trim() } else { 4000 }

Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
# Stopping the task ends cmd.exe; make sure the Node process it started has gone too.
Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 1
# Windows may refuse to stop the server from a normal PowerShell window. Then the old version would
# keep answering the health check below, so stop here rather than report a restart that didn't happen.
if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) {
  throw "The old server is still running on port $port and could not be stopped. The new build and migrations are in place: run this script again from a PowerShell window opened with 'Run as administrator'."
}
Start-ScheduledTask -TaskName $taskName

# Wait for the health check to answer.
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 1
  try {
    $health = Invoke-RestMethod "http://localhost:$port/api/health" -TimeoutSec 2
    Write-Host "Live server is up on port $port (database: $($health.database))."
    exit 0
  } catch { }
}
throw "The live server did not answer on port $port. See logs\server.log."
