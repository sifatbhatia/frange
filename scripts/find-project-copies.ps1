<#
.SYNOPSIS
Finds every project checkout on the machine, so duplicates can be identified before a reinstall.

.DESCRIPTION
Walks the fixed drives looking for git repositories and Hermes homes. It does not move or delete
anything: it writes an inventory that a human (or the staging step) can act on.

Skips Windows, Program Files and dependency internals, because a "project" is a checkout, not the
thousands of git-less folders inside node_modules.

.EXAMPLE
  pwsh -File scripts/find-project-copies.ps1 -OutFile $env:TEMP\project-inventory.json
#>
param(
  [string]$OutFile = (Join-Path $env:TEMP 'project-inventory.json'),
  [int]$MaxDepth = 7
)

$ErrorActionPreference = 'SilentlyContinue'

$skipNames = @(
  'Windows', 'WinSxS', 'Program Files', 'Program Files (x86)', 'ProgramData',
  '$Recycle.Bin', 'System Volume Information', 'Recovery', 'PerfLogs',
  'node_modules', '.venv', 'venv', '__pycache__', '.git', 'site-packages',
  'Target', 'obj', 'bin', 'DerivedData', '.gradle', '.cargo', '.rustup',
  'AppData\Local\Temp', 'Packages', 'Microsoft', 'WindowsApps'
)

function Test-Skip([string]$name) {
  foreach ($skip in $skipNames) { if ($name -eq $skip) { return $true } }
  return $false
}

$found = New-Object System.Collections.Generic.List[object]

function Walk([string]$path, [int]$depth) {
  if ($depth -gt $MaxDepth) { return }
  $children = Get-ChildItem -LiteralPath $path -Directory -Force -ErrorAction SilentlyContinue
  foreach ($child in $children) {
    if (Test-Skip $child.Name) { continue }
    # A reparse point (junction/symlink) would make the walk loop or double-count.
    if ($child.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }

    $gitDir = Join-Path $child.FullName '.git'
    $isRepo = Test-Path -LiteralPath $gitDir
    $isHermesHome = (Test-Path -LiteralPath (Join-Path $child.FullName 'state.db')) -or
                    ((Test-Path -LiteralPath (Join-Path $child.FullName 'config.yaml')) -and
                     (Test-Path -LiteralPath (Join-Path $child.FullName 'SOUL.md')))

    if ($isRepo -or $isHermesHome) {
      $entry = [ordered]@{
        path       = $child.FullName
        kind       = if ($isRepo) { 'repo' } else { 'hermes-home' }
        lastWrite  = $child.LastWriteTime.ToString('o')
        branch     = $null
        remote     = $null
        head       = $null
        lastCommit = $null
        dirty      = $null
      }
      if ($isRepo) {
        $entry.branch = (git -C $child.FullName branch --show-current 2>$null)
        $entry.remote = (git -C $child.FullName remote get-url origin 2>$null)
        $entry.head = (git -C $child.FullName rev-parse --short HEAD 2>$null)
        $entry.lastCommit = (git -C $child.FullName log -1 --format=%cI 2>$null)
        $entry.dirty = (git -C $child.FullName status --porcelain 2>$null | Measure-Object).Count
      }
      $found.Add([pscustomobject]$entry)
      # A repo can contain nested repos, but its own tree is not worth walking for this purpose.
      if ($isRepo) { continue }
    }
    Walk -path $child.FullName -depth ($depth + 1)
  }
}

$drives = Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Free -ne $null -and $_.Root -match '^[A-Z]:\\$' }
foreach ($drive in $drives) {
  Write-Host "scanning $($drive.Root)"
  Walk -path $drive.Root -depth 1
}

$found | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $OutFile -Encoding UTF8
Write-Host ""
Write-Host "found $($found.Count) checkouts/homes"
Write-Host "inventory: $OutFile"