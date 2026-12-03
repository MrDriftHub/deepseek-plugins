[CmdletBinding()]
param(
    [ValidateSet('build', 'dev', 'check', 'test', 'test-host', 'install', 'pack')]
    [string]$Action = 'build',

    [ValidatePattern('^[a-z0-9][a-z0-9_-]*$')]
    [string]$Plugin
)

$ErrorActionPreference = 'Stop'
$workspaceRoot = Split-Path -Parent $PSScriptRoot
$packageManager = (Get-Command pnpm -CommandType Application | Select-Object -First 1).Source
$localNode = Join-Path $workspaceRoot '.tools/node/24.21.0/bin/node.exe'
$nodeCommand = if (Test-Path -LiteralPath $localNode) { $localNode } else { 'node' }

$commandRoot = $PSScriptRoot
$filterArguments = @()
$versionScript = Join-Path $PSScriptRoot 'scripts/check-versions.mjs'
if ($Plugin) {
    if ($Action -eq 'install') { throw 'Dependencies are installed for the whole workspace; omit -Plugin.' }
    $pluginRoot = Join-Path $PSScriptRoot 'packages'
    $pluginManifest = Join-Path $pluginRoot "$Plugin/package.json"
    if (-not (Test-Path -LiteralPath $pluginManifest)) { throw "Unknown plugin directory: $Plugin" }
    $pluginName = (Get-Content -LiteralPath $pluginManifest -Raw | ConvertFrom-Json).name
    if (-not $pluginName) { throw "Plugin package has no name: $Plugin" }
    $filterArguments = @('--filter', $pluginName)
}

$scriptName = if ($Action -eq 'test-host') { 'test:host' } else { $Action }
$arguments = if ($Action -eq 'install') {
    @('install', '--frozen-lockfile', '--store-dir', (Join-Path $workspaceRoot '.tools/pnpm-store'))
} else {
    $filterArguments + @('run', $scriptName)
}

$environment = @{
    XDG_CACHE_HOME = Join-Path $workspaceRoot '.tools/cache'
    npm_config_cache = Join-Path $workspaceRoot '.tools/npm-cache'
    PNPM_CONFIG_STORE_DIR = Join-Path $workspaceRoot '.tools/pnpm-store'
}
if (Test-Path -LiteralPath $localNode) {
    $environment.PATH = "$(Split-Path -Parent $localNode);$env:PATH"
}
$previousEnvironment = @{}
foreach ($name in $environment.Keys) {
    $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
    [Environment]::SetEnvironmentVariable($name, $environment[$name], 'Process')
}
Push-Location -LiteralPath $commandRoot
try {
    if ($Action -ne 'install') {
        & $nodeCommand $versionScript
        if ($LASTEXITCODE -ne 0) { throw 'Plugin version validation failed.' }
    }
    & $packageManager @arguments
    if ($LASTEXITCODE -ne 0) { throw "Plugins $Action failed (exit code $LASTEXITCODE)." }
} finally {
    Pop-Location
    foreach ($name in $previousEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process')
    }
}
