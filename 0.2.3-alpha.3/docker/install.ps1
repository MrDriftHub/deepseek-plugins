#Requires -Version 5.1
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$version = '0.2.3-alpha.3'
$tag = "deepseek-harness:$version"
$dockerfile = Join-Path $PSScriptRoot 'Dockerfile'

function Invoke-Docker {
    & docker @args
    if ($LASTEXITCODE -ne 0) { throw "Docker 命令失败（退出码 $LASTEXITCODE）。" }
}

if (!(Test-Path -LiteralPath $dockerfile -PathType Leaf) -or
    !(Select-String -LiteralPath $dockerfile -Pattern "^ARG DSH_TAG=dsh-v$([regex]::Escape($version))$" -Quiet)) {
    throw '请将本版本的 Dockerfile 和 install.ps1 下载到同一目录。'
}
if ((Invoke-Docker info --format '{{.OSType}}') -ne 'linux') {
    throw '请启动 Docker Desktop 并切换到 Linux 容器。'
}
Invoke-Docker buildx version | Out-Null
$originalToken = $env:DSH_GITHUB_TOKEN
$work = $null
try {
    if (!$env:DSH_GITHUB_TOKEN) { $env:DSH_GITHUB_TOKEN = $env:GH_TOKEN }
    if (!$env:DSH_GITHUB_TOKEN -and (Get-Command gh -ErrorAction SilentlyContinue)) {
        $env:DSH_GITHUB_TOKEN = (& gh auth token --hostname github.com)
        if ($LASTEXITCODE -ne 0) { throw '请先运行 gh auth login。' }
    }
    if (!$env:DSH_GITHUB_TOKEN) { throw '请登录有权读取 deepseek-harness 的账号，或设置 DSH_GITHUB_TOKEN。' }

    $out = Join-Path $PSScriptRoot '.dsh-images'
    $work = Join-Path $out ('.build.' + [guid]::NewGuid().ToString('N'))
    $null = [IO.Directory]::CreateDirectory((Join-Path $work 'context'))
    $build = @('buildx','build','--file',$dockerfile,'--tag',$tag,'--secret','id=GIT_AUTH_TOKEN.github.com,env=DSH_GITHUB_TOKEN')
    if ($env:DSH_APT_MIRROR) { $build += @('--build-arg', "APT_MIRROR=$env:DSH_APT_MIRROR") }
    if ($env:DSH_NPM_REGISTRY) { $build += @('--build-arg', "NPM_REGISTRY=$env:DSH_NPM_REGISTRY") }
    $images = @(Invoke-Docker image ls -q --filter 'reference=deepseek-harness:*')
    $containers = @(Invoke-Docker container ls -aq --filter 'name=^/deepseek-harness$')
    $archive = Join-Path $out "deepseek-harness-$version.tar"
    Push-Location -LiteralPath $work
    try {
        if (!$images.Count -and !$containers.Count) {
            Invoke-Docker @build --load context
            if ([IO.File]::Exists($archive)) { [IO.File]::Delete($archive) }
            Write-Host "本地镜像已构建：$tag"
        } else {
            Invoke-Docker @build --output 'type=docker,dest=image.tar' context
            $newArchive = Join-Path $work 'image.tar'
            if ([IO.File]::Exists($archive)) { [IO.File]::Replace($newArchive, $archive, (Join-Path $work 'previous.tar')) }
            else { [IO.File]::Move($newArchive, $archive) }
            Write-Host "已构建 $tag。现有部署继续运行，start 将切换到 $archive"
        }
    } finally { Pop-Location }
} finally {
    $env:DSH_GITHUB_TOKEN = $originalToken
    if ($work -and (Test-Path -LiteralPath $work)) { Remove-Item -LiteralPath $work -Recurse -Force }
}
