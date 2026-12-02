$ErrorActionPreference = 'Stop'
$workspaceRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$candidates = @(
    $env:DSH_LEDGER_PYTHON,
    (Join-Path $workspaceRoot 'harness/apps/desktop/.desktop-build/targets/win-x64/runtime/primary-runtime/dependencies/python/python.exe'),
    (Join-Path $workspaceRoot 'webpage/apps/desktop/.desktop-build/targets/win-x64/runtime/primary-runtime/dependencies/python/python.exe')
)
$pythonCommand = Get-Command python -ErrorAction SilentlyContinue
if ($pythonCommand) { $candidates += $pythonCommand.Source }
$selectedPython = $null
foreach ($candidate in $candidates) {
    if ($candidate -and (Test-Path -LiteralPath $candidate)) {
        & $candidate -B -c 'import openpyxl' 2>$null
        if ($LASTEXITCODE -eq 0) { $selectedPython = $candidate; break }
    }
}
if (-not $selectedPython) {
    throw '找不到带 openpyxl 的 Python；请通过运行时工具定位，或设置 DSH_LEDGER_PYTHON 指向该解释器。'
}
& $selectedPython -B (Join-Path $PSScriptRoot 'ledger.py') @args
if ($LASTEXITCODE -ne 0) { throw "版本台账命令失败（退出码 $LASTEXITCODE）。" }
