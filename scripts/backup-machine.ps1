<#
.SYNOPSIS
Backs up the irreplaceable parts of this machine before a reinstall.

.DESCRIPTION
Copies state, secrets and configuration — NOT code, toolchains or caches, all of which are
rebuildable from git and installers. Writes a manifest so the restore can be verified rather
than hoped for.

Run it with the bridge and gateway stopped (-StopServices) so state.db is not mid-write.

.EXAMPLE
  pwsh -File scripts/backup-machine.ps1 -Destination E:\frange-backup -StopServices
#>
param(
  [Parameter(Mandatory = $true)][string]$Destination,
  [switch]$StopServices
)

$ErrorActionPreference = 'Stop'
$hermes = Join-Path $env:LOCALAPPDATA 'hermes'
$companion = Join-Path $HOME '.hermes-companion'
$legacyHome = Join-Path $HOME '.hermes'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$root = Join-Path $Destination "frange-$stamp"
New-Item -ItemType Directory -Force -Path $root | Out-Null

function Copy-Tree {
  param([string]$From, [string]$To, [string[]]$ExcludeDirs = @())
  if (-not (Test-Path $From)) { Write-Host "skip (missing): $From"; return }
  New-Item -ItemType Directory -Force -Path $To | Out-Null
  $args = @($From, $To, '/E', '/COPY:DAT', '/R:1', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NP')
  if ($ExcludeDirs.Count) { $args += '/XD'; $args += $ExcludeDirs }
  robocopy @args | Out-Null
  # robocopy uses bit flags: 0-7 are success, >=8 is a real failure.
  if ($LASTEXITCODE -ge 8) { throw "robocopy failed for $From (exit $LASTEXITCODE)" }
  Write-Host "copied: $From"
}

$services = @('Hermes_Gateway', 'Hermes_Edge')
if ($StopServices) {
  foreach ($name in $services) {
    $task = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
    if ($task -and $task.State -eq 'Running') {
      Write-Host "stopping $name"
      Stop-ScheduledTask -TaskName $name
    }
  }
  # The gateway runs as a detached python process; the task stopping is not proof it exited.
  Get-CimInstance Win32_Process |
    Where-Object { $_.Name -like '*python*' -and $_.CommandLine -like '*hermes_cli.main gateway*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 3
}

# 1. The conversation history. WAL and SHM travel with the database or the last turns are lost.
Copy-Tree -From $hermes -To (Join-Path $root 'hermes') -ExcludeDirs @(
  'hermes-agent', 'tools', 'logs', 'node', 'cache', 'bootstrap-cache', '.cache',
  'browser-profiles', 'browser', 'chrome-debug', 'sandboxes', 'terminal-sessions',
  'audio_cache', 'image_cache', 'attachments', 'pastes', 'composer-pastes', 'scratch'
)

# 2. Bot profiles: identity, memories, skills, cron, per-bot state. Browser profiles are caches.
Copy-Tree -From (Join-Path $hermes 'profiles') -To (Join-Path $root 'hermes\profiles') -ExcludeDirs @(
  'browser-profile', 'browser-profiles', 'cache', '.cache', 'node_modules', 'home'
)

# 3. The bridge's own state: thread registry, media registry, cached tool output, agent workspace.
Copy-Tree -From $companion -To (Join-Path $root 'hermes-companion') -ExcludeDirs @('logs', 'media-cache')

# 4. The second, older home. It still holds a .env and account files, so it is not safe to drop.
Copy-Tree -From $legacyHome -To (Join-Path $root 'legacy-hermes-home')

# 5. A manifest: what the machine looked like, so the restore can be checked against it.
$manifest = [ordered]@{
  createdAt = (Get-Date).ToString('o')
  machine   = $env:COMPUTERNAME
  hermesHome = $hermes
  repos = @(
    Get-ChildItem 'C:\Users\sifat\projects' -Directory -ErrorAction SilentlyContinue | ForEach-Object {
      $git = Join-Path $_.FullName '.git'
      if (Test-Path $git) {
        [ordered]@{
          path    = $_.FullName
          branch  = (git -C $_.FullName branch --show-current)
          remote  = (git -C $_.FullName remote get-url origin 2>$null)
          head    = (git -C $_.FullName rev-parse HEAD)
          dirty   = (git -C $_.FullName status --porcelain | Measure-Object).Count
        }
      }
    }
  )
  companionRepo = [ordered]@{
    path   = 'C:\Users\sifat\hermes-companion'
    branch = (git -C 'C:\Users\sifat\hermes-companion' branch --show-current)
    head   = (git -C 'C:\Users\sifat\hermes-companion' rev-parse HEAD)
    dirty  = (git -C 'C:\Users\sifat\hermes-companion' status --porcelain | Measure-Object).Count
  }
  scheduledTasks = @(
    Get-ScheduledTask -TaskName 'Hermes*' -ErrorAction SilentlyContinue | ForEach-Object {
      [ordered]@{
        name    = $_.TaskName
        state   = "$($_.State)"
        actions = @($_.Actions | ForEach-Object { "$($_.Execute) $($_.Arguments)" })
      }
    }
  )
  profiles = @(Get-ChildItem (Join-Path $hermes 'profiles') -Directory -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name)
}
$manifest | ConvertTo-Json -Depth 6 | Set-Content -Path (Join-Path $root 'manifest.json') -Encoding UTF8

if ($StopServices) {
  foreach ($name in $services) {
    if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { Start-ScheduledTask -TaskName $name }
  }
}

$size = (Get-ChildItem $root -Recurse -File -Force | Measure-Object -Sum Length).Sum
Write-Host ""
Write-Host "backup: $root"
Write-Host ("size:   {0:N1} GB" -f ($size / 1GB))
Write-Host "Next: copy this folder OFF the machine, then verify manifest.json before wiping anything."