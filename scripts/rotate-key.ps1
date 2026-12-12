<#
.SYNOPSIS
  Replace the TaskDash access token. Signs out everything at once: the web app on every device,
  the Siri Shortcut, and every Claude connector (they must reconnect with the new token).

.PARAMETER Local
  Rotate the local dev token in .dev.vars instead of the deployed one (restart `wrangler dev` after).

.EXAMPLE
  .\scripts\rotate-key.ps1
#>
param([switch]$Local)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

# 6 groups of 5 from an unambiguous alphabet (~148 bits), easy to paste and still readable.
$chars = 'abcdefghjkmnpqrstuvwxyz23456789'.ToCharArray()
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$token = (1..6 | ForEach-Object {
  -join (1..5 | ForEach-Object {
    $b = [byte[]]::new(1)
    do { $rng.GetBytes($b) } while ($b[0] -ge 248)   # 248 = 8 * 31, avoids modulo bias
    $chars[$b[0] % 31]
  })
}) -join '-'

if ($Local) {
  $lines = @(if (Test-Path .dev.vars) { Get-Content .dev.vars | Where-Object { $_ -notmatch '^API_TOKEN=' } })
  Set-Content .dev.vars (@("API_TOKEN=$token") + $lines)
  Write-Host "Local token rotated in .dev.vars. Restart wrangler dev to pick it up."
  return
}

$out = $token | wrangler secret put API_TOKEN 2>&1
if ($LASTEXITCODE -ne 0) { $out; throw 'wrangler secret put failed; the old token is still active.' }

Write-Host ''
Write-Host 'New TaskDash access token (shown once; save it in your password manager now):' -ForegroundColor Yellow
Write-Host ''
Write-Host "    $token" -ForegroundColor Cyan
Write-Host ''
Write-Host 'The old token stopped working. Next:'
Write-Host '  1. Sign in again in the TaskDash app on your phone and laptop.'
Write-Host '  2. Shortcuts app: edit "Add task" and replace the token in the Authorization header.'
Write-Host '  3. claude.ai > Settings > Connectors > TaskDash: reconnect and paste the new token.'
