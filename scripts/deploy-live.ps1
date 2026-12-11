<#
.SYNOPSIS
One-command live deploy for Hermes (Python :8788) + hermes-edge (Rust :8787) + contract verification.
#>
param(
    [switch]$SkipEdgeBuild,
    [switch]$SkipGatewayRestart,
    [switch]$SkipVerify
)

$ErrorActionPreference = "Continue"
$forkDir = "C:\Users\sifat\projects\hermes-agent"
$liveDir = "C:\Users\sifat\AppData\Local\hermes\hermes-agent"
$edgeCrate = "C:\Users\sifat\hermes-companion\apps\edge"
$edgeBin = "C:\Users\sifat\AppData\Local\hermes\bin\hermes-edge.exe"

Write-Host "=== 1. Syncing live Hermes checkout ==="
$beforeSha = (git -C $liveDir rev-parse HEAD).Trim()
git -C $liveDir pull --ff-only $forkDir frange-live 2>&1 | Out-Host
if ($LASTEXITCODE -ne 0) { throw "git pull failed into $liveDir" }
$afterSha = (git -C $liveDir rev-parse HEAD).Trim()
$pyChanged = $beforeSha -ne $afterSha
Write-Host "Live Hermes SHA: $beforeSha -> $afterSha (changed=$pyChanged)"

if (-not $SkipEdgeBuild) {
    Write-Host "`n=== 2. Building & hot-swapping hermes-edge ==="
    Push-Location $edgeCrate
    cargo build --release
    $rc = $LASTEXITCODE
    Pop-Location
    if ($rc -ne 0) { throw "cargo build --release failed" }

    Get-Process -Name "hermes-edge" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 300
    New-Item -ItemType Directory -Force -Path (Split-Path $edgeBin) | Out-Null
    Copy-Item -Force (Join-Path $edgeCrate "target\release\hermes-edge.exe") $edgeBin
    Start-ScheduledTask -TaskName "Hermes_Edge"
    Start-Sleep -Milliseconds 700
    Write-Host "Hermes_Edge restarted on :8787"
}

if (-not $SkipGatewayRestart) {
    Write-Host "`n=== 3. Restarting Hermes_Gateway (:8788 behind hermes-edge) ==="
    $targets = Get-CimInstance Win32_Process | Where-Object {
        $_.ProcessId -ne $PID -and $_.Name -like "*python*" -and $_.CommandLine -like "*hermes_cli.main gateway run*"
    }
    $targets | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    $deadline = (Get-Date).AddSeconds(20)
    while ((Get-ScheduledTask -TaskName "Hermes_Gateway").State -eq "Running" -and (Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 300
    }
    Start-ScheduledTask -TaskName "Hermes_Gateway"
    # Edge's health tracker probes upstream every 2s — wait for it to first go DOWN
    # (proves the old process really stopped) before waiting for it to come back UP,
    # otherwise a stale "gateway: true" probe passes instantly and verification runs mid-boot.
    $downDeadline = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $downDeadline) {
        try {
            $h = Invoke-RestMethod "http://127.0.0.1:8787/health" -TimeoutSec 2
            if ($h.gateway -eq $false) { break }
        } catch { break }
        Start-Sleep -Milliseconds 500
    }
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $up = $false
    while ($sw.Elapsed.TotalSeconds -lt 140) {
        try {
            $h = Invoke-RestMethod "http://127.0.0.1:8787/health" -TimeoutSec 2
            if ($h.gateway -eq $true) { $up = $true; break }
        } catch { }
        Start-Sleep -Seconds 1
    }
    if (-not $up) { throw "Hermes_Gateway did not become healthy behind hermes-edge within 140s" }
    Write-Host "Hermes_Gateway healthy behind hermes-edge after $([int]$sw.Elapsed.TotalSeconds)s"
    Start-Sleep -Seconds 3
}

if (-not $SkipVerify) {
    Write-Host "`n=== 4. Running unified contract verification ==="
    & (Join-Path $PSScriptRoot "verify-contract.ps1")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
