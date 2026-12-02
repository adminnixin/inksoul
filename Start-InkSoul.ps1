$ErrorActionPreference = 'Stop'
$taskApp = Join-Path $PSScriptRoot 'app'
Push-Location -LiteralPath $taskApp
try {
    $taskNode = Get-Command node -ErrorAction Stop
    $taskNpm = Get-Command npm.cmd -ErrorAction Stop
    $taskVersion = & $taskNode.Source -p 'Number(process.versions.node.split(".")[0])'
    if ([int]$taskVersion -lt 24) { throw 'Node.js 24 or newer is required.' }
    if (-not (Test-Path -LiteralPath 'node_modules\esbuild\package.json')) {
        & $taskNpm.Source ci
        if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
    }
    & $taskNpm.Source run build
    if ($LASTEXITCODE -ne 0) { throw 'Build failed. The preview was not started.' }
    & $taskNpm.Source run dev
    if ($LASTEXITCODE -ne 0) { throw 'Preview server stopped with an error.' }
} finally {
    Pop-Location
}
