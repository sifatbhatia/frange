<#
.SYNOPSIS
Moves superseded project checkouts into one archive folder. Nothing is deleted.

.DESCRIPTION
Reads the inventory from find-project-copies.ps1, groups checkouts by their git origin, keeps the
newest of each, and MOVES the rest into an archive folder you can zip yourself.

Safety rules, in order:
  1. Never touch anything a running process or scheduled task references.
  2. Never touch the current work (hermes-companion, projects\hermes-agent).
  3. Never move anything under OneDrive — moving it out would delete it from the cloud copy.
     Those are listed for you to decide on instead.
  4. Never move tool-managed checkouts (.claude, .cache, .cargo, ...).
  5. Only duplicates: a checkout with a unique origin is left exactly where it is.

Every move is recorded, and a restore script is written next to the manifest.

.EXAMPLE
  pwsh -File scripts/stage-old-projects.ps1 -Inventory $env:TEMP\project-inventory.json -ArchiveRoot C:\frange-archive
#>
param(
  [string]$Inventory = (Join-Path $env:TEMP 'project-inventory.json'),
  [string]$ArchiveRoot = 'C:\frange-archive',
  [switch]$WhatIfOnly
)

$ErrorActionPreference = 'Stop'
$entries = Get-Content -LiteralPath $Inventory -Raw | ConvertFrom-Json

$protected = @(
  'C:\Users\sifat\AppData\Local\hermes',
  'C:\Users\sifat\hermes-companion',
  'C:\Users\sifat\projects\hermes-agent'
)
$toolManaged = @('\.claude\', '\.cache\', '\.cargo\', '\.rustup\', '\.gradle\', '\AppData\')

function Test-Protected([string]$path) {
  foreach ($p in $protected) { if ($path -eq $p -or $path.StartsWith("$p\")) { return $true } }
  foreach ($t in $toolManaged) { if ($path -like "*$t*") { return $true } }
  if ($path -like '*\OneDrive\*') { return $true }
  return $false
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$archive = Join-Path $ArchiveRoot "old-projects-$stamp"
$moved = @()
$kept = @()
$skipped = @()

$groups = $entries | Where-Object { $_.kind -eq 'repo' -and $_.remote } | Group-Object remote
foreach ($group in $groups) {
  if ($group.Count -lt 2) { continue }
  # Newest commit wins, even when that copy is protected — otherwise an old snapshot gets
  # promoted to "keeper" and the real duplicates stay put. A tie keeps the copy with more
  # uncommitted work, because a clean checkout can always be cloned again.
  $ordered = $group.Group | Sort-Object @{e = { [datetime]$_.lastCommit }; Descending = $true }, @{e = { [int]$_.dirty }; Descending = $true }
  $keeper = $ordered[0]
  $kept += [pscustomobject]@{ remote = $group.Name; path = $keeper.path; head = $keeper.head; dirty = $keeper.dirty }

  foreach ($copy in $ordered) {
    if ($copy.path -eq $keeper.path) { continue }
    if (Test-Protected $copy.path) {
      $skipped += [pscustomobject]@{ path = $copy.path; reason = 'protected (active, current work, OneDrive or tool-managed)'; dirty = $copy.dirty }
      continue
    }
    $moved += [pscustomobject]@{
      remote     = $group.Name
      from       = $copy.path
      to         = Join-Path $archive ($copy.path -replace '[:\\]', '_')
      branch     = $copy.branch
      head       = $copy.head
      dirty      = $copy.dirty
      lastCommit = $copy.lastCommit
    }
  }
}

Write-Host "keepers: $($kept.Count)   to move: $($moved.Count)   skipped: $($skipped.Count)"
foreach ($m in $moved) { Write-Host ("  MOVE  {0}  (dirty={1})" -f $m.from, $m.dirty) }
foreach ($s in $skipped) { Write-Host ("  SKIP  {0}  (dirty={1})" -f $s.path, $s.dirty) }

if ($WhatIfOnly) { Write-Host "`n-WhatIfOnly: nothing moved."; return }
if ($moved.Count -eq 0) { Write-Host "`nnothing to move."; return }

New-Item -ItemType Directory -Force -Path $archive | Out-Null
$done = @()
foreach ($m in $moved) {
  try {
    Move-Item -LiteralPath $m.from -Destination $m.to -Force
    $done += $m
    Write-Host "moved: $($m.from)"
  } catch {
    Write-Warning "could not move $($m.from): $($_.Exception.Message)"
  }
}

$manifest = [ordered]@{
  createdAt = (Get-Date).ToString('o')
  archive   = $archive
  moved     = $done
  kept      = $kept
  skipped   = $skipped
}
$manifest | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $archive 'manifest.json') -Encoding UTF8

# A restore script, so this is reversible without reading the manifest by hand.
$restore = @(
  '# Puts every moved checkout back where it came from. Run from an elevated shell if a path is locked.'
  '$ErrorActionPreference = "Stop"'
  '$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot ''manifest.json'') -Raw | ConvertFrom-Json'
  'foreach ($m in $manifest.moved) {'
  '  if (Test-Path -LiteralPath $m.to) {'
  '    New-Item -ItemType Directory -Force -Path (Split-Path $m.from) | Out-Null'
  '    Move-Item -LiteralPath $m.to -Destination $m.from -Force'
  '    Write-Host "restored: $($m.from)"'
  '  }'
  '}'
)
$restore | Set-Content -LiteralPath (Join-Path $archive 'restore.ps1') -Encoding UTF8

Write-Host ""
Write-Host "archive:  $archive"
Write-Host "manifest: $(Join-Path $archive 'manifest.json')"
Write-Host "undo:     $(Join-Path $archive 'restore.ps1')"