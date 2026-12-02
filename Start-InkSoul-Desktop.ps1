param([switch]$Rebuild, [switch]$Offline)
$ErrorActionPreference = 'Stop'
$taskApp = Join-Path $PSScriptRoot 'app'
$taskExe = Join-Path $taskApp 'src-tauri\target\release\inksoul.exe'
$taskOfflineBefore = $env:CARGO_NET_OFFLINE
Push-Location -LiteralPath $taskApp
try {
    if ($Offline) { $env:CARGO_NET_OFFLINE = 'true' }
    if ($Rebuild -or -not (Test-Path -LiteralPath $taskExe)) {
        $taskNpm = Get-Command npm.cmd -ErrorAction Stop
        Get-Command cargo -ErrorAction Stop | Out-Null
        if (-not (Test-Path -LiteralPath 'node_modules\@tauri-apps\cli\tauri.js')) {
            & $taskNpm.Source ci
            if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
        }
        & $taskNpm.Source run desktop:build
        if ($LASTEXITCODE -ne 0) { throw 'Desktop build failed; the existing executable was not launched.' }
    }
    & $taskExe
} finally {
    $env:CARGO_NET_OFFLINE = $taskOfflineBefore
    Pop-Location
}
