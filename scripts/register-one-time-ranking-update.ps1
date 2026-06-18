param(
  [string]$Date = (Get-Date -Format 'yyyy-MM-dd'),
  [string]$Time = '16:00'
)

$ErrorActionPreference = 'Stop'

$toolDir = Split-Path -Parent $PSScriptRoot
$runner = Join-Path $PSScriptRoot 'run-scheduled-ranking-update.ps1'
$taskName = "DMP Ranking Update $Date"
$taskTime = [DateTime]::ParseExact("$Date $Time", 'yyyy-MM-dd HH:mm', $null)

if ($taskTime -le (Get-Date)) {
  throw "Scheduled time is already in the past: $($taskTime.ToString('yyyy-MM-dd HH:mm'))"
}

$action = New-ScheduledTaskAction `
  -Execute 'powershell.exe' `
  -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$runner`" -Date $Date" `
  -WorkingDirectory $toolDir

$trigger = New-ScheduledTaskTrigger -Once -At $taskTime
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable

Register-ScheduledTask `
  -TaskName $taskName `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Description "Run DMP ranking update for $Date" `
  -Force | Out-Null

Write-Host "Registered task: $taskName"
Write-Host "Run at: $($taskTime.ToString('yyyy-MM-dd HH:mm'))"
Write-Host "Runner: $runner"
