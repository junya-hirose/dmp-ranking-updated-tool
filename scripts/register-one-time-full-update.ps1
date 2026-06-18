param(
  [string]$Date = (Get-Date -Format 'yyyy-MM-dd'),
  [string]$Time = '16:00',
  [string]$StartDate = '2026-04-01',
  [string]$Period = '2026-1st'
)

$ErrorActionPreference = 'Stop'

$toolDir = Split-Path -Parent $PSScriptRoot
$runner = Join-Path $PSScriptRoot 'run-scheduled-full-update.ps1'
$taskName = "DMP Full Update $Date"
$taskTime = [DateTime]::ParseExact("$Date $Time", 'yyyy-MM-dd HH:mm', $null)

if ($taskTime -le (Get-Date)) {
  throw "Scheduled time is already in the past: $($taskTime.ToString('yyyy-MM-dd HH:mm'))"
}

$action = New-ScheduledTaskAction `
  -Execute 'powershell.exe' `
  -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$runner`" -Date $Date -StartDate $StartDate -Period $Period" `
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
  -Description "Run DMP full update for $Date" `
  -Force | Out-Null

Write-Host "Registered task: $taskName"
Write-Host "Run at: $($taskTime.ToString('yyyy-MM-dd HH:mm'))"
Write-Host "Runner: $runner"
Write-Host "StartDate: $StartDate"
Write-Host "Period: $Period"
