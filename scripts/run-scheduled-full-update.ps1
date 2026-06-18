param(
  [string]$Date = (Get-Date -Format 'yyyy-MM-dd'),
  [string]$StartDate = '2026-04-01',
  [string]$Period = '2026-1st'
)

$ErrorActionPreference = 'Stop'

$toolDir = Split-Path -Parent $PSScriptRoot
$repoDir = Split-Path -Parent $toolDir
$publicDir = Join-Path $repoDir 'dmp-ranking-public-main'
$publicDataDir = Join-Path $publicDir 'data'
$logDir = Join-Path $toolDir 'logs'
$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$logFile = Join-Path $logDir "full-update-$Date-$timestamp.log"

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

function Copy-Logged {
  param(
    [string]$Source,
    [string]$Destination
  )

  Write-Step "COPY: $Source -> $Destination"
  Copy-Item -Force -Recurse -Path $Source -Destination $Destination
}

function Copy-TreeLogged {
  param(
    [string]$Source,
    [string]$Destination
  )

  Write-Step "COPY TREE: $Source -> $Destination"
  New-Item -ItemType Directory -Force -Path $Destination | Out-Null
  robocopy $Source $Destination /E /NFL /NDL /NJH /NJS /NP | Tee-Object -FilePath $logFile -Append
  if ($LASTEXITCODE -gt 7) {
    throw "robocopy failed with exit code ${LASTEXITCODE}: $Source -> $Destination"
  }
  $global:LASTEXITCODE = 0
}

Write-Step "Scheduled full update started. Date=$Date StartDate=$StartDate Period=$Period"
Write-Step "Tool dir: $toolDir"
Write-Step "Public dir: $publicDir"

Push-Location $toolDir
try {
  Write-Step 'Step 1/5: ranking analysis'
  Invoke-Logged -FilePath 'node' -Arguments @('scrape-ranking-top1000.js', $Date)
  Invoke-Logged -FilePath 'node' -Arguments @('update-rankings.js', $Date)
  Copy-Logged -Source (Join-Path $toolDir 'data\rankings.json') -Destination (Join-Path $publicDataDir 'rankings.json')
  Copy-Logged -Source (Join-Path $toolDir 'data\latest.json') -Destination (Join-Path $publicDataDir 'latest.json')

  Write-Step 'Step 2/5: weekly analysis'
  Invoke-Logged -FilePath 'node' -Arguments @('scripts\scrape-period-results-by-week.js', '--start-date', $StartDate, '--end-date', $Date)
  Invoke-Logged -FilePath 'node' -Arguments @('scripts\build-weekly-stats-from-period-results.js', 'data\weekly-logs\by-week')
  Copy-Logged -Source (Join-Path $toolDir 'data\weekly-stats-by-week.json') -Destination (Join-Path $publicDataDir 'weekly-stats-by-week.json')
  Copy-Logged -Source (Join-Path $toolDir 'data\weekly-stats.json') -Destination (Join-Path $publicDataDir 'weekly-stats.json')
  Copy-Logged -Source (Join-Path $toolDir 'data\current-week-stats.json') -Destination (Join-Path $publicDataDir 'current-week-stats.json')

  Write-Step 'Step 3/5: stats'
  Invoke-Logged -FilePath 'node' -Arguments @('scripts\build-period-stats-from-weekly-stats.js', $Period)
  Copy-Logged -Source (Join-Path $toolDir "data\stats\$Period.json") -Destination (Join-Path $publicDataDir "stats\$Period.json")

  Write-Step 'Step 4/5: player analysis indexes'
  $targetFile = Join-Path $toolDir "data\player-update-targets-$Date.json"
  Invoke-Logged -FilePath 'node' -Arguments @('scripts\build-player-update-targets.js', "--date=$Date", "--output=$targetFile")
  Invoke-Logged -FilePath 'node' -Arguments @('scrape-all-players.js', '--chunked', "--ids-file=$targetFile", '--rescrape-existing', "--chunks-dir=$(Join-Path $publicDataDir 'player-chunks')")
  Invoke-Logged -FilePath 'node' -Arguments @('scripts\build-player-tournament-classification-index.js')
  Invoke-Logged -FilePath 'node' -Arguments @('scripts\build-player-period-rank-index.js')
  Copy-Logged -Source (Join-Path $toolDir 'data\player-tournament-classification-index.json') -Destination (Join-Path $publicDataDir 'player-tournament-classification-index.json')
  Copy-Logged -Source (Join-Path $toolDir 'data\player-period-rank-index.json') -Destination (Join-Path $publicDataDir 'player-period-rank-index.json')

  Write-Step 'Step 5/5: split public data for GitHub Pages'
  $splitTempDir = Join-Path $toolDir 'data\public-split-output'
  Invoke-Logged -FilePath 'node' -Arguments @(
    'scripts\split-public-data.js',
    '--public-data-dir',
    $splitTempDir,
    '--source-stats-dir',
    (Join-Path $toolDir 'data\stats'),
    '--weekly-source',
    (Join-Path $publicDataDir 'weekly-stats-by-week.json')
  )
  Copy-TreeLogged -Source (Join-Path $splitTempDir 'stats-split') -Destination (Join-Path $publicDataDir 'stats-split')
  Copy-TreeLogged -Source (Join-Path $splitTempDir 'weekly-stats') -Destination (Join-Path $publicDataDir 'weekly-stats')

  Write-Step 'Scheduled full update completed.'
} catch {
  Write-Step "ERROR: $($_.Exception.Message)"
  throw
} finally {
  Pop-Location
}
