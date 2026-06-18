param(
  [string]$Date = (Get-Date -Format 'yyyy-MM-dd')
)

$ErrorActionPreference = 'Stop'

$toolDir = Split-Path -Parent $PSScriptRoot
$publicDataDir = Join-Path (Split-Path -Parent $toolDir) 'dmp-ranking-public-main\data'
$logDir = Join-Path $toolDir 'logs'
$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$logFile = Join-Path $logDir "ranking-update-$Date-$timestamp.log"

New-Item -ItemType Directory -Force -Path $logDir | Out-Null

function Write-Step {
  param([string]$Message)
  $line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $Message"
  Write-Host $line
  Add-Content -Path $logFile -Value $line -Encoding UTF8
}

function Invoke-Logged {
  param(
    [string]$FilePath,
    [string[]]$Arguments
  )

  Write-Step "RUN: $FilePath $($Arguments -join ' ')"
  & $FilePath @Arguments 2>&1 | Tee-Object -FilePath $logFile -Append
  if ($LASTEXITCODE -ne 0) {
    throw "Command failed with exit code ${LASTEXITCODE}: $FilePath $($Arguments -join ' ')"
  }
}

Write-Step "Scheduled ranking update started. Date=$Date"
Write-Step "Tool dir: $toolDir"
Write-Step "Public data dir: $publicDataDir"

Push-Location $toolDir
try {
  Invoke-Logged -FilePath 'node' -Arguments @('scrape-ranking-top1000.js', $Date)
  Invoke-Logged -FilePath 'node' -Arguments @('update-rankings.js', $Date)

  Copy-Item -Force -Path (Join-Path $toolDir 'data\rankings.json') -Destination (Join-Path $publicDataDir 'rankings.json')
  Copy-Item -Force -Path (Join-Path $toolDir 'data\latest.json') -Destination (Join-Path $publicDataDir 'latest.json')

  Write-Step 'Copied rankings.json and latest.json to public data.'
  Write-Step 'Scheduled ranking update completed.'
} catch {
  Write-Step "ERROR: $($_.Exception.Message)"
  throw
} finally {
  Pop-Location
}
