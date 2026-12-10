#Requires -Version 5.1
[CmdletBinding()]
param([string]$Root = '.')
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$version = '0.2.3-alpha.3'
$role = 'io.github.mrdrifthub.deepseek-plugins.ssh'
function Invoke-Docker([string[]]$Arguments, [switch]$WithSource) {
    if ($WithSource) { $source | & docker @Arguments } else { & docker @Arguments }
    if ($LASTEXITCODE -ne 0) { throw ('Docker failed: ' + ($Arguments | Select-Object -First 2) -join ' ') }
}
function Set-NewKeyAcl([string]$Path) {
    if ($env:OS -ne 'Windows_NT' -or !(Test-Path -LiteralPath $Path -PathType Leaf)) { return }
    $owner = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
    $system = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-18')
    $acl = New-Object System.Security.AccessControl.FileSecurity
    $acl.SetOwner($owner)
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($sid in @($owner, $system)) {
        $grant = New-Object System.Security.AccessControl.FileSystemAccessRule($sid,'FullControl','Allow')
        $acl.AddAccessRule($grant)
    }
    Set-Acl -LiteralPath $Path -AclObject $acl
}
function Protect-NewDirectory([string]$Path) {
    if ($env:OS -ne 'Windows_NT') { return }
    $owner = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
    $system = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-18')
    $acl = New-Object System.Security.AccessControl.DirectorySecurity
    $acl.SetOwner($owner)
    $acl.SetAccessRuleProtection($true,$false)
    foreach ($sid in @($owner,$system)) {
        $grant = New-Object System.Security.AccessControl.FileSystemAccessRule($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
        $acl.AddAccessRule($grant)
    }
    Set-Acl -LiteralPath $Path -AclObject $acl
}
$rootPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Root)
if ($rootPath -eq [IO.Path]::GetPathRoot($rootPath) -or $rootPath -match '[,\r\n]') {
    throw 'Select a deployment directory (not the filesystem root), without commas or newlines.'
}
$null = [IO.Directory]::CreateDirectory($rootPath)
$sshDir = Join-Path $rootPath 'ssh'
if ((Test-Path -LiteralPath $sshDir) -and ((Get-Item -Force -LiteralPath $sshDir).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'SSH directory cannot be a link.' }
$source = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'prepare-ssh.sh')).Replace("`r`n","`n")
if (!$source.Contains("VERSION='$version'")) { throw 'Download the matching prepare-ssh.sh next to this PowerShell script.' }
$daemon = [regex]::Match($source, "(?ms)^daemon_command\(\) \{ cat <<'DSH_SSH_DAEMON'`n(.*?)`nDSH_SSH_DAEMON`n\}").Groups[1].Value
if (!$daemon) { throw 'Missing Linux daemon commands in prepare-ssh.sh.' }
$lock = Join-Path $rootPath '.dsh-ssh.lock'
$null = New-Item -ItemType Directory -Path $lock -ErrorAction Stop
try {
    $client = "deepseek-harness:$version"
    $available = @(Invoke-Docker @('image','ls','--filter',"reference=$client",'--format','{{.Repository}}:{{.Tag}}'))
    if ($available -notcontains $client) {
        $available = @(Invoke-Docker @('image','ls','--filter','reference=deepseek-harness:*','--format','{{.Repository}}:{{.Tag}}'))
        if ($available.Count -ne 1) { throw 'Run this version install script first; exactly one local DSH client image is required.' }
        $client = $available[0]
    }
    $nodeVersion = (Invoke-Docker @('run','--rm','--pull=never','--network','none','--entrypoint','node',$client,'-p','process.versions.node') | Out-String).Trim()
    $id = (Invoke-Docker @('ps','-a','--no-trunc','--filter','name=^/debian$','--format','{{.ID}}') | Out-String).Trim()
    $mode = 'existing'
    $marker = Join-Path $sshDir '.dsh-ssh-container'
    if ((Test-Path -LiteralPath $marker) -and ((Get-Item -Force -LiteralPath $marker).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Refusing SSH ownership marker symlink.' }
    if (!$id) {
        if (Test-Path -LiteralPath $marker) { throw 'The previous execution host is missing. Restore it or explicitly migrate.' }
        $volumes = @(Invoke-Docker @('volume','ls','--format','{{.Name}}'))
        foreach ($v in @('debian-etc','debian-home','debian-root','dsh-execution-accounts','dsh-execution-workspaces','dsh-execution-administrator','dsh-execution-ssh','dsh-execution-policy','dsh-prepared-accounts','dsh-prepared-administrator','dsh-prepared-homes','dsh-prepared-runtime')) {
            if ($volumes -contains $v) { throw "Existing SSH volume $v needs explicit recovery." }
        }
        if (!(Test-Path -LiteralPath $sshDir)) {
            $null = [IO.Directory]::CreateDirectory($sshDir)
            Protect-NewDirectory $sshDir
        }
        $base = 'debian:bookworm-slim'
        $images = @(Invoke-Docker @('image','ls','--filter',"reference=$base",'--format','{{.Repository}}:{{.Tag}}'))
        if ($images -notcontains $base) { Invoke-Docker @('pull',$base) | Out-Host }
        $cmd = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($daemon))
        $id = (Invoke-Docker @('create','--pull=never','--name','debian','--hostname','debian','--network','bridge','--restart','unless-stopped',
            '--label',"$role=managed",'--mount','type=volume,source=dsh-prepared-accounts,target=/etc',
            '--mount','type=volume,source=dsh-prepared-administrator,target=/root','--mount','type=volume,source=dsh-prepared-homes,target=/home',
            '--mount','type=volume,source=dsh-prepared-runtime,target=/opt/dsh',
            '--mount','type=volume,source=dsh-rag-public,target=/home/.rag,readonly,volume-nocopy',
            '--mount','type=volume,source=dsh-rag-opaque,target=/root/.rag,readonly,volume-nocopy',
            '--mount','type=volume,source=dsh-rag-home-guard,target=/run/dsh-rag-guard,readonly,volume-nocopy',
            $base,'sh','-ec',"echo $cmd|base64 -d >/run/dsh-start;exec sh /run/dsh-start") | Out-String).Trim()
        [IO.File]::WriteAllText($marker,$id,$OutputEncoding)
        $mode = 'fresh'
    }
    $details = @(Invoke-Docker @('inspect',$id) | Out-String | ConvertFrom-Json)[0]
    if ($details.Config.Image -notin @('debian','debian:latest','debian:ssh','debian:bookworm','debian:bookworm-slim')) { throw 'The debian container belongs to another application.' }
    foreach ($p in @('/etc','/home','/root')) {
        if (!($details.Mounts | Where-Object { $_.Type -eq 'volume' -and $_.Destination -eq $p })) { throw "Existing execution host lacks Linux named volume $p." }
    }
    if ($details.Mounts | Where-Object { $_.Type -ne 'volume' -and $_.Destination -match '^/(etc|home|root)(/|$)' }) { throw 'Unsafe host mount below a protected directory.' }
    $managed = $details.Config.Labels -and $details.Config.Labels.$role -eq 'managed'
    if ($managed -and (Test-Path -LiteralPath $marker -PathType Leaf) -and [IO.File]::ReadAllText($marker).Trim() -eq $id) { $mode = 'fresh' }
    if (!$details.State.Running) {
        if (!$managed) { throw 'Existing unlabelled debian is stopped. Verify ownership before starting it.' }
        Invoke-Docker @('start',$id) | Out-Host
    }
    if (!$managed) {
        $source | & docker exec -i $id sh -s -- --ready
        if ($LASTEXITCODE -ne 0) { throw 'The existing debian container is not a running DSH SSH host.' }
    }
    $ready = $false
    for ($round = 0; $round -le 150; $round++) {
        # Supply the shared readiness probe through Linux stdin.
        $source | & docker exec -i $id sh -s -- --ready | Out-Null
        if ($LASTEXITCODE -eq 0) { $ready = $true; break }
        Start-Sleep -Seconds 2
    }
    if (!$ready) { throw 'SSH did not become ready within five minutes. See docker logs debian.' }
    $details = @(Invoke-Docker @('inspect',$id) | Out-String | ConvertFrom-Json)[0]
    $ip = $details.NetworkSettings.Networks.bridge.IPAddress
    if (!$ip) { throw 'The execution host must share the default Docker bridge with DSH.' }
    if (!(Test-Path -LiteralPath $sshDir -PathType Container)) { throw 'Restore the original ssh/ directory to this deployment.' }
    if ($mode -eq 'fresh') {
        $source | & docker exec -i $id sh -s -- --already-enrolled
        if ($LASTEXITCODE -eq 0) { $mode = 'existing' }
    }
    $missing = @('id_ed25519','id_ecdsa') | Where-Object { !(Test-Path -LiteralPath (Join-Path $sshDir $_)) }
    $clientArgs = @('run','--rm','-i','--pull=never','--network','bridge','--user','0','--entrypoint','sh','--mount',
        "type=bind,source=$sshDir,target=/client",$client,'-s','--')
    try { $keys = @(Invoke-Docker -Arguments ($clientArgs + @('--keys',$mode)) -WithSource) }
    finally { foreach ($file in $missing) { Set-NewKeyAcl (Join-Path $sshDir $file) } }
    if ($keys.Count -ne 2) { throw 'Unable to read both public keys.' }
    $hostKey = (Invoke-Docker -Arguments @('exec','-i',$id,'sh','-s','--','--enroll',$keys[0],$keys[1],$mode) -WithSource | Out-String).Trim()
    Invoke-Docker -Arguments ($clientArgs + @('--client',$ip,$hostKey)) -WithSource
    Invoke-Docker -Arguments @('exec','-i',$id,'sh','-s','--','--runtime',$nodeVersion) -WithSource
    if (!(Test-Path -LiteralPath (Join-Path $rootPath '.env') -PathType Leaf)) {
        [Console]::Error.WriteLine("Before start, copy $(Join-Path $PSScriptRoot '.env.example') to $(Join-Path $rootPath '.env'), fill it in, and use the SSH settings above.")
    }
} finally {
    [IO.Directory]::Delete($lock)
}
