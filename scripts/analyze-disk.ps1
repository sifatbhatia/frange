<#
.SYNOPSIS
Read-only, single-pass analysis of a drive: where the space is, and what kind of space it is.

.DESCRIPTION
Walks the drive once and reports:
  - bytes per top-level directory (and per folder inside the user profile)
  - disposable caches measured separately (node_modules, .venv, build output, package caches)
  - every file over a size threshold (disk images, archives, media, databases)
  - reparse points, which are listed but never followed (OneDrive placeholders, junctions)

It writes JSON plus a readable summary. It never moves, deletes or modifies anything.

Cache categories are a SUBSET of the totals, not extra: a node_modules folder is counted both in
its parent directory's total and in the cache bucket, so you can see how much of an area is
rebuildable.

.EXAMPLE
  pwsh -File scripts/analyze-disk.ps1 -Drive C -OutFile $env:TEMP\disk-analysis.json
#>
param(
  [string]$Drive = 'C',
  [string]$OutFile = (Join-Path $env:TEMP 'disk-analysis.json'),
  [int]$BigFileMB = 500
)

$ErrorActionPreference = 'SilentlyContinue'
$root = "${Drive}:\"
$bigThreshold = $BigFileMB * 1MB

# Directory names whose entire subtree is rebuildable. Measured, then not descended into again.
$cacheNames = @{
  'node_modules'   = 'node_modules'
  '.venv'          = 'python-venv'
  'venv'           = 'python-venv'
  '__pycache__'    = 'pycache'
  '.gradle'        = 'gradle'
  '.cargo'         = 'cargo'
  '.rustup'        = 'rustup'
  'DerivedData'    = 'xcode-deriveddata'
  '.next'          = 'next-build'
  '.turbo'         = 'turbo-cache'
  'site-packages'  = 'python-site-packages'
  '.pytest_cache'  = 'pytest-cache'
  '.mypy_cache'    = 'mypy-cache'
  '.ruff_cache'    = 'ruff-cache'
  'Cache'          = 'app-cache'
  'Code Cache'     = 'app-cache'
  'GPUCache'       = 'app-cache'
  'Crashpad'       = 'crash-dumps'
}

$script:topLevel = @{}
$script:profileDirs = @{}
$script:caches = @{}
$script:bigFiles = New-Object System.Collections.Generic.List[object]
$script:reparse = New-Object System.Collections.Generic.List[object]
$script:fileCount = 0
$script:errors = 0

$profileRoot = Join-Path $root 'Users\sifat'

function Measure-Subtree([string]$path) {
  # Used for cache folders: one flat enumeration, no per-directory bookkeeping.
  $sum = 0
  Get-ChildItem -LiteralPath $path -Recurse -File -Force -ErrorAction SilentlyContinue | ForEach-Object {
    $sum += $_.Length
    if ($_.Length -ge $bigThreshold) {
      $script:bigFiles.Add([pscustomobject]@{ path = $_.FullName; mb = [math]::Round($_.Length / 1MB, 1) })
    }
  }
  return $sum
}

function Walk([string]$path, [string]$bucket, [string]$profileBucket) {
  $items = Get-ChildItem -LiteralPath $path -Force -ErrorAction SilentlyContinue
  if (-not $items) { $script:errors++; return }
  foreach ($item in $items) {
    if ($item.PSIsContainer) {
      if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        $script:reparse.Add([pscustomobject]@{ path = $item.FullName; bucket = $bucket })
        continue
      }
      if ($cacheNames.ContainsKey($item.Name)) {
        $category = $cacheNames[$item.Name]
        $size = Measure-Subtree $item.FullName
        if (-not $script:caches.ContainsKey($category)) { $script:caches[$category] = 0 }
        $script:caches[$category] += $size
        $script:topLevel[$bucket] += $size
        if ($profileBucket) { $script:profileDirs[$profileBucket] += $size }
        continue
      }
      Walk -path $item.FullName -bucket $bucket -profileBucket $profileBucket
    } else {
      $script:fileCount++
      $script:topLevel[$bucket] += $item.Length
      if ($profileBucket) { $script:profileDirs[$profileBucket] += $item.Length }
      if ($item.Length -ge $bigThreshold) {
        $script:bigFiles.Add([pscustomobject]@{ path = $item.FullName; mb = [math]::Round($item.Length / 1MB, 1) })
      }
    }
  }
}

Write-Host "analyzing $root (read-only)"
$started = Get-Date

foreach ($top in (Get-ChildItem -LiteralPath $root -Force -ErrorAction SilentlyContinue)) {
  if ($top.PSIsContainer) {
    if ($top.Attributes -band [IO.FileAttributes]::ReparsePoint) {
      $script:reparse.Add([pscustomobject]@{ path = $top.FullName; bucket = $top.Name })
      continue
    }
    $name = $top.Name
    $script:topLevel[$name] = 0
    Write-Host "  $name ..."
    if ($top.FullName -eq (Join-Path $root 'Users')) {
      # The profile is where the interesting detail is; give each of its folders its own bucket.
      foreach ($userDir in (Get-ChildItem -LiteralPath $top.FullName -Force -ErrorAction SilentlyContinue)) {
        if (-not $userDir.PSIsContainer) { continue }
        if ($userDir.FullName -eq $profileRoot) {
          foreach ($p in (Get-ChildItem -LiteralPath $profileRoot -Force -ErrorAction SilentlyContinue)) {
            if ($p.PSIsContainer) {
              if ($p.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
              $key = "profile\$($p.Name)"
              $script:profileDirs[$key] = 0
              Walk -path $p.FullName -bucket 'Users' -profileBucket $key
            } else {
              $script:topLevel['Users'] += $p.Length
            }
          }
        } else {
          Walk -path $userDir.FullName -bucket 'Users' -profileBucket $null
        }
      }
    } else {
      Walk -path $top.FullName -bucket $name -profileBucket $null
    }
  } else {
    $script:topLevel['(root files)'] += $top.Length
    if ($top.Length -ge $bigThreshold) {
      $script:bigFiles.Add([pscustomobject]@{ path = $top.FullName; mb = [math]::Round($top.Length / 1MB, 1) })
    }
  }
}

$elapsed = (Get-Date) - $started
$result = [ordered]@{
  scannedAt   = (Get-Date).ToString('o')
  drive       = $root
  elapsedSec  = [math]::Round($elapsed.TotalSeconds, 1)
  filesSeen   = $script:fileCount
  readErrors  = $script:errors
  topLevelGB  = $script:topLevel.GetEnumerator() | Sort-Object Value -Descending | ForEach-Object {
    [pscustomobject]@{ name = $_.Key; gb = [math]::Round($_.Value / 1GB, 2) }
  }
  profileGB   = $script:profileDirs.GetEnumerator() | Sort-Object Value -Descending | ForEach-Object {
    [pscustomobject]@{ name = $_.Key; gb = [math]::Round($_.Value / 1GB, 2) }
  }
  cachesGB    = $script:caches.GetEnumerator() | Sort-Object Value -Descending | ForEach-Object {
    [pscustomobject]@{ category = $_.Key; gb = [math]::Round($_.Value / 1GB, 2) }
  }
  bigFiles    = $script:bigFiles | Sort-Object mb -Descending | Select-Object -First 120
  reparsePoints = $script:reparse | Select-Object -First 60
}
$result | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $OutFile -Encoding UTF8

Write-Host ""
Write-Host "=== TOP LEVEL (GB) ==="
$result.topLevelGB | ForEach-Object { "{0,10:N2}  {1}" -f $_.gb, $_.name }
Write-Host ""
Write-Host "=== PROFILE (GB) ==="
$result.profileGB | Select-Object -First 25 | ForEach-Object { "{0,10:N2}  {1}" -f $_.gb, $_.name }
Write-Host ""
Write-Host "=== REBUILDABLE CACHES (GB) ==="
$result.cachesGB | ForEach-Object { "{0,10:N2}  {1}" -f $_.gb, $_.category }
Write-Host ""
Write-Host "=== BIG FILES (top 30) ==="
$result.bigFiles | Select-Object -First 30 | ForEach-Object { "{0,10:N1} MB  {1}" -f $_.mb, $_.path }
Write-Host ""
Write-Host ("files seen: {0}   read errors: {1}   elapsed: {2}s" -f $script:fileCount, $script:errors, $result.elapsedSec)
Write-Host "analysis: $OutFile"