<#
.SYNOPSIS
Unified Interfrange + Hermes live contract verification against :8787 (hermes-edge -> Python :8788).
#>
param(
    [string]$BaseUrl = "http://127.0.0.1:8787"
)

$ErrorActionPreference = "Stop"
$cfgPath = Join-Path $env:USERPROFILE ".hermes-companion\bridge.json"
if (-not (Test-Path $cfgPath)) { throw "Missing $cfgPath" }
$token = (Get-Content $cfgPath -Raw | ConvertFrom-Json).token
$hdr = @{ Authorization = "Bearer $token" }

$failures = @()
function Check($name, [scriptblock]$fn) {
    try {
        $sw = [Diagnostics.Stopwatch]::StartNew()
        $msg = & $fn
        $sw.Stop()
        Write-Host ("[PASS] {0,-32} ({1,4}ms) {2}" -f $name, $sw.ElapsedMilliseconds, $msg)
    } catch {
        $script:failures += "$name : $($_.Exception.Message)"
        Write-Host ("[FAIL] {0,-32} {1}" -f $name, $_.Exception.Message)
    }
}

Check "GET /health" {
    $h = Invoke-RestMethod "$BaseUrl/health" -TimeoutSec 5
    if (-not $h.ok) { throw "ok=false" }
    "edge=$($h.edge) gateway=$($h.gateway) service=$($h.service)"
}

Check "GET /api/edge/stats" {
    $s = Invoke-RestMethod "$BaseUrl/api/edge/stats" -Headers $hdr -TimeoutSec 5
    "v$($s.version) hitRate=$($s.swrCache.hitRatePct)% upstreamOk=$($s.upstreamOk)"
}

Check "GET /api/frange/events (SSE)" {
    $out = (curl.exe -sN --max-time 2 -H "Authorization: Bearer $token" "$BaseUrl/api/frange/events" 2>$null | Out-String)
    if ($out -notmatch "event: ready") { throw "missing event: ready" }
    "ready received"
}

foreach ($ep in @("/api/bots", "/api/bots/presence", "/api/rooms", "/api/sessions", "/api/providers", "/api/automation", "/api/browser/live", "/api/pairing")) {
    Check "GET $ep" {
        $r = Invoke-WebRequest -UseBasicParsing -Uri "$BaseUrl$ep" -Headers $hdr -TimeoutSec 15
        if ($r.StatusCode -ne 200) { throw "status $($r.StatusCode)" }
        "200 $($r.Content.Length)B cache=$($r.Headers['x-hermes-edge-cache']) $($r.Headers['server-timing'])"
    }
}

Check "POST /api/uploads (>2.5MB)" {
    # Proves Axum's 2MB default body limit is disabled
    $raw = New-Object byte[] (2600 * 1024)
    (New-Object Random).NextBytes($raw)
    $b64 = [Convert]::ToBase64String($raw)
    $body = @{ name = "contract-large.bin"; mimeType = "application/octet-stream"; base64 = $b64 } | ConvertTo-Json -Compress
    $res = Invoke-RestMethod -Uri "$BaseUrl/api/uploads" -Method Post -Headers $hdr -ContentType "application/json" -Body $body -TimeoutSec 20
    if (-not $res.id -or $res.size -ne $raw.Length) { throw "unexpected upload response" }
    "id=$($res.id) size=$($res.size)"
}

Check "POST /api/rpc kanban.boards" {
    $res = Invoke-RestMethod -Uri "$BaseUrl/api/rpc" -Method Post -Headers $hdr -ContentType "application/json" -Body '{"method":"kanban.boards","params":{}}' -TimeoutSec 10
    if ($null -eq $res.result) { throw "missing result" }
    "boards=$(@($res.result.boards).Count)"
}

Check "POST /api/rpc cron.manage list" {
    $res = Invoke-RestMethod -Uri "$BaseUrl/api/rpc" -Method Post -Headers $hdr -ContentType "application/json" -Body '{"method":"cron.manage","params":{"action":"list"}}' -TimeoutSec 10
    if ($null -eq $res.result) { throw "missing result" }
    "jobs=$(@($res.result.jobs).Count)"
}

if ($failures.Count -gt 0) {
    Write-Host "`nContract verification FAILED ($($failures.Count) failures):"
    $failures | ForEach-Object { Write-Host "  - $_" }
    exit 1
}
Write-Host "`nAll contract checks PASSED."
