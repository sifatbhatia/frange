<#
.SYNOPSIS
Decides, per checkout, whether git can back it up or whether it must be copied.

.DESCRIPTION
Reads the inventory from find-project-copies.ps1 and classifies every repo:

  SAFE-TO-DROP      remote + nothing uncommitted + nothing unpushed  -> re-clonable, back up nothing
  PUSH-NOW          remote + clean, but commits that exist nowhere else -> git push backs it up
  COMMIT-THEN-PUSH  remote + uncommitted or untracked work            -> commit first, then push
  NO-REMOTE         no origin at all                                  -> must be copied byte-for-byte

Nothing is pushed or committed by this script. It reports, so a human decides.

.EXAMPLE
  pwsh -File scripts/git-backup-audit.ps1 -OutFile $env:TEMP\git-backup-audit.json
#>
param(
  [string]$Inventory = (Join-Path $env:TEMP 'project-inventory.json'),
  [string]$OutFile = (Join-Path $env:TEMP 'git-backup-audit.json')
)

$ErrorActionPreference = 'SilentlyContinue'
$entries = Get-Content -LiteralPath $Inventory -Raw | ConvertFrom-Json
$rows = New-Object System.Collections.Generic.List[object]

foreach ($e in $entries) {
  if ($e.kind -ne 'repo') { continue }
  $path = $e.path
  if (-not (Test-Path -LiteralPath $path)) { continue }   # staged into the archive since the scan

  $remote = git -C $path remote get-url origin 2>$null
  $status = @(git -C $path status --porcelain 2>$null)
  $modified = @($status | Where-Object { $_ -notmatch '^\?\?' }).Count
  $untracked = @($status | Where-Object { $_ -match '^\?\?' }).Count

  # Commits reachable from local branches that no remote has. This is the work a push would save.
  $unpushed = 0
  if ($remote) {
    $count = git -C $path rev-list --count --branches --not --remotes 2>$null
    if ($LASTEXITCODE -eq 0 -and $count) { $unpushed = [int]$count }
  }

  $verdict =
    if (-not $remote) { 'NO-REMOTE' }
    elseif ($modified -gt 0 -or $untracked -gt 0) { 'COMMIT-THEN-PUSH' }
    elseif ($unpushed -gt 0) { 'PUSH-NOW' }
    else { 'SAFE-TO-DROP' }

  # Only measure what would actually have to be copied; sizing 143 trees is slow and pointless.
  $sizeMB = $null
  if ($verdict -eq 'NO-REMOTE') {
    $bytes = (Get-ChildItem -LiteralPath $path -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object -Sum Length).Sum
    $sizeMB = [math]::Round($bytes / 1MB, 1)
  }

  $rows.Add([pscustomobject]@{
    verdict   = $verdict
    path      = $path
    branch    = (git -C $path branch --show-current 2>$null)
    remote    = $remote
    modified  = $modified
    untracked = $untracked
    unpushed  = $unpushed
    sizeMB    = $sizeMB
  })
}

$rows | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $OutFile -Encoding UTF8

foreach ($verdict in @('NO-REMOTE', 'COMMIT-THEN-PUSH', 'PUSH-NOW', 'SAFE-TO-DROP')) {
  $set = @($rows | Where-Object { $_.verdict -eq $verdict })
  Write-Host ""
  Write-Host "=== $verdict  ($($set.Count)) ==="
  if ($verdict -eq 'SAFE-TO-DROP') {
    Write-Host "  (all re-clonable from their remotes; nothing to copy)"
    continue
  }
  $set | Sort-Object { if ($_.sizeMB) { $_.sizeMB } else { 0 } } -Descending | ForEach-Object {
    $extra = if ($verdict -eq 'NO-REMOTE') { "{0} MB" -f $_.sizeMB } else { "modified=$($_.modified) untracked=$($_.untracked) unpushed=$($_.unpushed)" }
    Write-Host ("  {0}  [{1}]  {2}" -f $_.path, $_.branch, $extra)
  }
}

Write-Host ""
Write-Host "audit: $OutFile"