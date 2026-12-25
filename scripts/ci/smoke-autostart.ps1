# Smoke test for dsh-autostart scripts on an ephemeral CI runner.
# Covers: enable with valid -ExePath writes quoted registry value; disable removes it;
# enable with a missing -ExePath exits 1 and leaves the registry untouched.
# ASCII-only messages on purpose (works in both Windows PowerShell 5.1 and PowerShell 7).
$ErrorActionPreference = 'Stop'

# CI-only guard: this test temporarily writes/removes the HKCU Run value "DeepSeek Harness".
# Running it on a real machine would overwrite or delete the real autostart entry, so refuse
# unless GitHub Actions (or another CI) sets CI=true.
if ($env:CI -ne 'true') {
  Write-Host 'SKIP: registry smoke test only runs in CI (CI=true); refusing to touch HKCU Run on a real machine'
  exit 0
}

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$scripts = Join-Path $root 'dsh-autostart\scripts'
$enable = Join-Path $scripts 'enable-autostart.ps1'
$disable = Join-Path $scripts 'disable-autostart.ps1'
if (-not (Test-Path -LiteralPath $enable)) {
  Write-Host 'SKIP: dsh-autostart scripts not found'
  exit 0
}

$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$valueName = 'DeepSeek Harness'
$shell = (Get-Process -Id $PID).Path
$dummyDir = $null

# A fresh GitHub runner profile may not have the per-user Run key yet, while a normal desktop
# profile created by Windows setup does. Create it so the test exercises the scripts' normal path
# (the kernel32/reg.exe side of the plugin creates the key on demand; the standalone .ps1 currently
# assumes it exists -- tracked as a known edge case to fix in a follow-up release).
if (-not (Test-Path -Path $runKey)) {
  New-Item -Path $runKey -Force | Out-Null
}

function Get-RunValue {
  $item = Get-ItemProperty -Path $runKey -Name $valueName -ErrorAction SilentlyContinue
  if ($null -eq $item) { return $null }
  return $item.$valueName
}

function Invoke-Script([string]$file, [string[]]$extra = @()) {
  $output = & $shell -NoProfile -ExecutionPolicy Bypass -File $file @extra 2>&1 | Out-String
  return @{ Code = $LASTEXITCODE; Output = $output }
}

try {
  # 1) enable with an existing stub executable -> registry value points at it (quoted)
  $dummyDir = Join-Path $env:TEMP ('dsh-autostart-ci-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $dummyDir | Out-Null
  $dummy = Join-Path $dummyDir 'DeepSeek Harness.exe'
  Set-Content -LiteralPath $dummy -Value 'stub' -Encoding ASCII

  $r = Invoke-Script $enable @('-ExePath', $dummy)
  if ($r.Code -ne 0) { throw "enable with valid -ExePath exited $($r.Code): $($r.Output)" }
  $expected = '"' + (Resolve-Path -LiteralPath $dummy).Path + '"'
  $actual = Get-RunValue
  if ($actual -ne $expected) { throw "registry value mismatch: got [$actual], expected [$expected]" }

  # 2) disable -> value removed
  $r = Invoke-Script $disable
  if ($r.Code -ne 0) { throw "disable exited $($r.Code): $($r.Output)" }
  if ($null -ne (Get-RunValue)) { throw 'disable did not remove the registry value' }

  # 3) enable with a missing -ExePath -> exit 1, registry untouched
  $r = Invoke-Script $enable @('-ExePath', (Join-Path $dummyDir 'missing.exe'))
  if ($r.Code -ne 1) { throw "enable with missing -ExePath exited $($r.Code), expected 1" }
  if ($null -ne (Get-RunValue)) { throw 'registry value appeared after failed enable' }

  Write-Host 'PASS: autostart scripts smoke test'
} finally {
  # Leave the runner clean even if an assertion failed midway.
  if ($null -ne (Get-ItemProperty -Path $runKey -Name $valueName -ErrorAction SilentlyContinue)) {
    Remove-ItemProperty -Path $runKey -Name $valueName -ErrorAction SilentlyContinue
  }
  if ($dummyDir -and (Test-Path -LiteralPath $dummyDir)) {
    Remove-Item -LiteralPath $dummyDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}

# Step 3 (missing -ExePath) is expected to exit 1, which leaves $LASTEXITCODE = 1 in this process.
# Return 0 explicitly for a passing run; an unhandled throw above still fails the step.
exit 0