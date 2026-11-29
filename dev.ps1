[CmdletBinding()]
param(
    [Parameter(Mandatory, Position = 0)]
    [ValidateSet('desktop')]
    [string]$Project,

    [ValidateSet('dev', 'start', 'install', 'build', 'check')]
    [string]$Action = 'dev',

    [string[]]$AppArguments = @()
)

$ErrorActionPreference = 'Stop'
$projectRoot = Join-Path $PSScriptRoot 'harness'
$stateRoot = Join-Path $projectRoot '.cache/desktop'
$manifest = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json
$pnpmVersion = $manifest.packageManager -replace '^pnpm@', ''
$pnpmEntry = Join-Path $PSScriptRoot ".tools/corepack/v1/pnpm/$pnpmVersion/bin/pnpm.cjs"
$localNode = Join-Path $PSScriptRoot '.tools/node/24.21.0/bin/node.exe'
$nodeCommand = if (Test-Path -LiteralPath $localNode) { $localNode } else { 'node' }
$environment = @{
    COREPACK_HOME = Join-Path $PSScriptRoot '.tools/corepack'
    npm_config_cache = Join-Path $PSScriptRoot '.tools/npm-cache'
    PNPM_CONFIG_STORE_DIR = Join-Path $PSScriptRoot '.tools/pnpm-store'
    XDG_CACHE_HOME = Join-Path $PSScriptRoot '.tools/cache'
    ELECTRON_CACHE = Join-Path $PSScriptRoot '.tools/electron-cache'
    electron_config_cache = Join-Path $PSScriptRoot '.tools/electron-cache'
    DSH_HOME = Join-Path $stateRoot 'dsh-home'
    DSH_AGENTS_HOME = Join-Path $stateRoot 'agents'
    DSH_DESKTOP_USER_DATA_DIR = Join-Path $stateRoot 'electron-user-data'
    TEMP = Join-Path $stateRoot 'tmp'
    TMP = Join-Path $stateRoot 'tmp'
}
if (Test-Path -LiteralPath $localNode) {
    $environment.PATH = "$(Split-Path -Parent $localNode);$env:PATH"
}
if (-not $env:DSH_GATE_CONCURRENCY) {
    $environment.DSH_GATE_CONCURRENCY = '1'
}
if ($AppArguments.Count -gt 0) {
    throw 'The official Desktop launcher does not accept application arguments.'
}

$pnpmArguments = switch ($Action) {
    'install' { @('install', '--frozen-lockfile', '--store-dir', (Join-Path $PSScriptRoot '.tools/pnpm-store')) }
    'build' { @('run', 'build') }
    'check' { @('run', 'build:check') }
    'dev' { @('run', 'dev:desktop') }
    'start' { @('run', 'start:desktop') }
}

$previousEnvironment = @{}
[void][System.IO.Directory]::CreateDirectory($environment.TEMP)
foreach ($name in $environment.Keys) {
    $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
    [Environment]::SetEnvironmentVariable($name, $environment[$name], 'Process')
}
try {
    Push-Location -LiteralPath $projectRoot
    try {
        Write-Host "DSH $Project | $Action | pnpm $pnpmVersion"
        if (Test-Path -LiteralPath $pnpmEntry) {
            & $nodeCommand $pnpmEntry @pnpmArguments
        } else {
            & corepack pnpm @pnpmArguments
        }
        if ($LASTEXITCODE -ne 0) {
            throw "DSH $Project $Action failed (exit code $LASTEXITCODE)."
        }
    } finally {
        Pop-Location
    }
} finally {
    foreach ($name in $previousEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process')
    }
}
