param(
  [string]$PublicDataDir,
  [string]$SourceStatsDir,
  [string]$WeeklySource
)

$ErrorActionPreference = 'Stop'

$toolDir = Split-Path -Parent $PSScriptRoot
$repoDir = Split-Path -Parent $toolDir

if (-not $PublicDataDir) {
  $PublicDataDir = Join-Path $repoDir 'dmp-ranking-public-main\data'
}
if (-not $SourceStatsDir) {
  $SourceStatsDir = Join-Path $toolDir 'data\stats'
}
if (-not $WeeklySource) {
  $WeeklySource = Join-Path $PublicDataDir 'weekly-stats-by-week.json'
}

$tempDir = Join-Path $toolDir 'data\public-split-output'

Write-Host "Public data dir: $PublicDataDir"
Write-Host "Source stats dir: $SourceStatsDir"
Write-Host "Weekly source: $WeeklySource"
Write-Host "Temp output dir: $tempDir"

function Copy-Tree {
  param(
    [string]$Source,
    [string]$Destination
  )

  Write-Host "Copy tree: $Source -> $Destination"
  New-Item -ItemType Directory -Force -Path $Destination | Out-Null
  robocopy $Source $Destination /E /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -gt 7) {
    throw "robocopy failed with exit code ${LASTEXITCODE}: $Source -> $Destination"
  }
  $global:LASTEXITCODE = 0
}

Push-Location $toolDir
try {
  node scripts\split-public-data.js `
    --public-data-dir $tempDir `
    --source-stats-dir $SourceStatsDir `
    --weekly-source $WeeklySource

  Copy-Tree -Source (Join-Path $tempDir 'stats-split') -Destination (Join-Path $PublicDataDir 'stats-split')
  Copy-Tree -Source (Join-Path $tempDir 'weekly-stats') -Destination (Join-Path $PublicDataDir 'weekly-stats')

  $verifyFile = Join-Path $PublicDataDir 'stats-split\2024-1st\segments\all__all.json'
  if (Test-Path $verifyFile) {
    $verify = Get-Content $verifyFile -Raw | ConvertFrom-Json
    $top = $verify.rankings.top100[0]
    Write-Host "Verify 2024-1st top: $($top.name) totalPoints=$($top.totalPoints) rawPoints=$($top.rawPoints) invalidPoints=$($top.invalidPoints)"
  }
} finally {
  Pop-Location
}
