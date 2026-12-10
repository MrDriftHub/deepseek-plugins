#requires -Version 5.1
[CmdletBinding()]
param([Parameter(Position=0)][string]$MountRoot = (Get-Location).Path)

$ErrorActionPreference = 'Stop'
$Version = '0.2.3-alpha.3'
$Revision = '841f76d3c51966375ebed9b25512ebce4ac02079'
$Name = 'deepseek-harness'
$Image = $Name + ':' + $Version
$Root = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($MountRoot)
$EnvFile = Join-Path $Root '.env'
if (!(Test-Path -LiteralPath $EnvFile -PathType Leaf)) {
    throw "缺少 $EnvFile。请将 .env.example 复制为挂载目录中的 .env，填好配置后再次运行 start.ps1。"
}
if ($Root.Contains(',') -or $Root -eq [IO.Path]::GetPathRoot($Root)) { throw 'Select a dedicated mount directory without commas.' }

function Assert-PlainPath([string]$Path) {
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
    if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Symlinks and junctions are not allowed here: $Path" }
}
function Read-JsonFile([string]$Path) { Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json }
function Write-Text([string]$Path, [string]$Value) { [IO.File]::WriteAllText($Path, $Value, (New-Object Text.UTF8Encoding($false))) }
function New-Directory([string]$Path) { [void][IO.Directory]::CreateDirectory($Path) }
function Docker {
    $result = & $DockerExecutable @args
    if ($LASTEXITCODE -ne 0) { throw "Docker command failed: $($args[0]) $($args[1])" }
    $result
}
function Inspect-Docker([string]$Kind, [string]$Ref) {
    $json = (Docker $Kind inspect $Ref) -join [Environment]::NewLine
    return @($json | ConvertFrom-Json)[0]
}
function Host-Path([string]$Value) {
    $p = $Value.Replace('\','/').TrimEnd('/')
    if ($p -match '^/(?:run/desktop/mnt/host/|host_mnt/|mnt/)([a-zA-Z])/(.*)$') { $p = $Matches[1] + ':/' + $Matches[2] }
    return $p
}
function Check-Labels($Config, [string]$ExpectedVersion, [string]$ExpectedSHA) {
    $labels = $Config.Labels
    $source = $labels.'org.opencontainers.image.source' -replace '\.git$',''
    $tag = $labels.'org.opencontainers.image.version' -replace '^dsh-v',''
    $sha = $labels.'org.opencontainers.image.revision'
    if ($source -notin @('https://github.com/MrDriftHub/deepseek-harness','https://github.com/MrDriftHub/deepseek-plugins') -or
        $sha -notmatch '^[0-9a-f]{40}$' -or ($ExpectedSHA -and $sha -ne $ExpectedSHA) -or
        $tag -ne $ExpectedVersion -or $Config.User -ne 'node') { throw "Unexpected image source, version, revision or runtime user for $ExpectedVersion." }
}
function Read-TarJson([string]$Archive,[string]$Member) {
    $tar = @(Get-Command tar -CommandType Application -ErrorAction Stop)[0].Source
    $contents = & $tar -xOf $Archive $Member
    if ($LASTEXITCODE -ne 0) { throw "Cannot read $Member in $Archive" }
    ($contents -join [Environment]::NewLine) | ConvertFrom-Json
}
function Check-Archive([string]$Archive,[string]$Arch) {
    $manifest = @(Read-TarJson $Archive 'manifest.json')
    if ($manifest.Count -ne 1 -or @($manifest[0].RepoTags).Count -ne 1 -or $manifest[0].RepoTags[0] -ne $Image) {
        throw "The candidate archive must contain exactly $Image."
    }
    $configPath = $manifest[0].Config
    if ($configPath -notmatch '^(?:blobs/sha256/[0-9a-f]{64}|[0-9a-f]{64}\.json)$') { throw 'Invalid Docker archive configuration path.' }
    $config = Read-TarJson $Archive $configPath
    if ($config.os -ne 'linux' -or $config.architecture -ne $Arch) { throw "Candidate does not match linux/$Arch." }
    Check-Labels $config.config $Version $Revision
}
function First-File([string[]]$Paths) {
    foreach ($path in $Paths) { if (Test-Path -LiteralPath $path -PathType Leaf) { Assert-PlainPath $path; return $path } }
}
function GitHub-Request([string]$Route, [string]$ToFile) {
    if (!$script:GitHeaders) {
        $token = $env:DSH_GITHUB_TOKEN
        if (!$token) { $token = $env:GH_TOKEN }
        if (!$token -and (Get-Command gh -ErrorAction SilentlyContinue)) { $token = & gh auth token --hostname github.com }
        if (!$token) { throw 'Set DSH_GITHUB_TOKEN with read access to deepseek-plugins, or provide the version profile and 17 archives locally.' }
        $script:GitHeaders = @{ Authorization="Bearer $token"; 'User-Agent'='deepseek-harness-start' }
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    }
    $uri = "https://api.github.com/repos/MrDriftHub/deepseek-plugins/$Route"
    if ($ToFile) {
        $headers = $script:GitHeaders.Clone()
        $headers.Accept = 'application/vnd.github.raw+json'
        $partial = "$ToFile.download.$([guid]::NewGuid().ToString('N'))"
        try {
            for ($attempt = 1; $attempt -le 3; $attempt++) {
                try {
                    Invoke-WebRequest -UseBasicParsing -ErrorAction Stop -Uri $uri -Headers $headers -OutFile $partial
                    break
                } catch {
                    if ($attempt -eq 3) { throw }
                    [IO.File]::Delete($partial)
                    Write-Warning "下载 $([IO.Path]::GetFileName($ToFile)) 中断，正在重试。"
                    Start-Sleep -Seconds $attempt
                }
            }
            if ([IO.File]::Exists($ToFile)) { [IO.File]::Replace($partial, $ToFile, "$partial.previous") }
            else { [IO.File]::Move($partial, $ToFile) }
        } finally {
            [IO.File]::Delete($partial)
            [IO.File]::Delete("$partial.previous")
        }
    } else { Invoke-RestMethod -UseBasicParsing -ErrorAction Stop -Uri $uri -Headers $script:GitHeaders }
}
function Get-Commit {
    if (!$script:Commit) { $script:Commit = (GitHub-Request 'commits/main').sha }
    if ($script:Commit -notmatch '^[a-f0-9]{40}$') { throw 'Cannot identify the release commit.' }
    $script:Commit
}
function Stage-Release {
    $localManifest = $null
    foreach ($file in @((Join-Path $PSScriptRoot 'profile/package.json'),(Join-Path $Root 'docker/profile/package.json'),(Join-Path $Root 'profile/package.json'))) {
        if (!(Test-Path -LiteralPath $file -PathType Leaf)) { continue }
        Assert-PlainPath $file
        $entries = @((Read-JsonFile $file).dependencies.PSObject.Properties)
        if ($entries.Count -eq 17 -and !@($entries | Where-Object { $_.Value -notlike "file:./bundles/*-$Version-*.tgz" }).Count) { $localManifest = $file; break }
    }
    $target = Join-Path $Stage 'release.json'
    if ($localManifest) { Copy-Item -LiteralPath $localManifest -Destination $target }
    else { GitHub-Request "contents/$Version/docker/profile/package.json?ref=$(Get-Commit)" $target }
    $release = Read-JsonFile $target
    $deps = @($release.dependencies.PSObject.Properties)
    if ($deps.Count -ne 17) { throw 'This release requires a profile with 17 plugin archives.' }
    $releaseRoot = Split-Path -Parent $PSScriptRoot
    $sources = @((Join-Path $Root 'tgz'),(Join-Path $Root 'tgz/base'),(Join-Path $Root 'plugins'),(Join-Path $releaseRoot 'tgz'),(Join-Path $releaseRoot 'tgz/base'))
    $seen = @{}
    $tree = $null
    foreach ($dep in $deps) {
        if ($dep.Value -notmatch '^file:\./bundles/(dsh-plugin-[a-zA-Z0-9_.-]+\.tgz)$') { throw "Invalid plugin reference: $($dep.Name)" }
        $file = $Matches[1]
        if (!$file.StartsWith("$($dep.Name)-$Version-") -or $seen.ContainsKey($file)) { throw "Unexpected plugin version: $file" }
        $seen[$file] = $true
        $local = First-File @($sources | ForEach-Object { Join-Path $_ $file })
        $out = Join-Path $Stage $file
        if ($local) { Copy-Item -LiteralPath $local -Destination $out }
        else {
            if (!$tree) {
                $tree = GitHub-Request "git/trees/$(Get-Commit)?recursive=1"
                if ($tree.truncated) { throw 'GitHub returned an incomplete release tree.' }
            }
            $paths = @($tree.tree | Where-Object { $_.type -eq 'blob' -and $_.path -in @("$Version/tgz/$file", "$Version/tgz/base/$file") })
            if ($paths.Count -ne 1) { throw "Archive missing or ambiguous: $file" }
            GitHub-Request "contents/$($paths[0].path)?ref=$(Get-Commit)" $out
        }
        $package = Read-TarJson $out 'package/package.json'
        if ($package.name -ne $dep.Name -or !$file.EndsWith("-$($package.version).tgz")) { throw "Plugin archive does not match its release manifest: $file" }
    }
    return $release
}
function Set-Property($Object,[string]$Key,$Value) { $Object | Add-Member -NotePropertyName $Key -NotePropertyValue $Value -Force }
function Merge-Profile($Release) {
    if (!(Test-Path -LiteralPath $Manifest)) { return $Release }
    $existing = Read-JsonFile $Manifest
    if (!$existing.dependencies) { Set-Property $existing 'dependencies' ([PSCustomObject]@{}) }
    $aliases = @('dsh-plugin-prompt-enhancer','dsh-plugin-utils_prompt-enhancer')
    $selected = @($Release.dependencies.PSObject.Properties.Name | Where-Object { $_ -in $aliases })[0]
    foreach ($prop in @($existing.dependencies.PSObject.Properties)) {
        if ($prop.Name -in $aliases -or $prop.Name -in $Release.dependencies.PSObject.Properties.Name) {
            if ($prop.Value -match '^file:\./bundles/(dsh-plugin-[a-zA-Z0-9_.-]+\.tgz)$') { [void]$Retired.Add($Matches[1]) }
        }
        if ($prop.Name -in $aliases -and $prop.Name -ne $selected) { $existing.dependencies.PSObject.Properties.Remove($prop.Name) }
    }
    foreach ($prop in $Release.dependencies.PSObject.Properties) { Set-Property $existing.dependencies $prop.Name $prop.Value }
    if (!$existing.dsh) { Set-Property $existing 'dsh' ([PSCustomObject]@{}) }
    if (!$existing.dsh.profile) { Set-Property $existing.dsh 'profile' ([PSCustomObject]@{}) }
    $bundles = @($Release.dsh.profile.bundles)
    foreach ($bundle in $existing.dsh.profile.bundles) {
        if ($bundle -notin $bundles -and $bundle -notin $aliases -and $bundle -ne '@deepseek-ai/dsh-timeline') { $bundles += $bundle }
    }
    Set-Property $existing.dsh.profile 'bundles' $bundles
    Set-Property $existing 'name' $Release.name
    Set-Property $existing 'private' $true
    return $existing
}
function Backup([string]$Path) {
    Assert-PlainPath $Path
    if (Test-Path -LiteralPath $Path) {
        $isDir = (Get-Item -LiteralPath $Path -Force).PSIsContainer
        if ($isDir -ne ([IO.Path]::GetFileName($Path) -eq 'node_modules')) { throw "Unexpected file type at $Path" }
    }
    $save = Join-Path $Stage ('saved-' + $Backups.Count)
    if (Test-Path -LiteralPath $Path) { Move-Item -LiteralPath $Path -Destination $save }
    [void]$Backups.Add(@{ Path=$Path; Saved=$save })
}
function Create-Web([string]$Ref, [string]$Variables, [bool]$Legacy = $false) {
    $cmd = @('create') + $Common + @('--env-file',$Variables,'--restart','unless-stopped','--publish','127.0.0.1:3080:3080')
    if ($Legacy) { $cmd += @('--mount',"type=bind,source=$SshPath,target=/home/node/.ssh,readonly",$Ref) }
    else { $cmd += $SecureSSH + @($Ref,'sh','-ec',$Boot) }
    $web = (Docker @cmd | Out-String).Trim()
    if (Test-Path -LiteralPath (Join-Path $Root 'data/ui-rag-transport/docker-network') -PathType Leaf) {
        try { Docker network connect dsh-rag-storage $web | Out-Null }
        catch { Docker rm $web | Out-Null; throw }
    }
    $web
}
function Wait-Web([string]$Id) {
    for ($i = 0; $i -lt 60; $i++) {
        if (!(Inspect-Docker 'container' $Id).State.Running) { throw 'The Web container exited early. Run docker logs deepseek-harness for details.' }
        try {
            $request = [Net.WebRequest]::Create('http://127.0.0.1:3080/')
            $request.Timeout = 2000
            $request.Proxy = $null
            $response = $request.GetResponse()
            $response.Dispose()
            return
        } catch [Net.WebException] { Start-Sleep -Seconds 2 }
    }
    throw 'The Web service did not respond on 127.0.0.1:3080.'
}

$PluginPath = Join-Path $Root 'plugins'
$Profile = Join-Path $Root 'data/profiles/web'
$Manifest = Join-Path $Profile 'package.json'
$SshPath = Join-Path $Root 'ssh'
Assert-PlainPath $Root
foreach ($part in @('.env','ssh','ssh/known_hosts','plugins','data','data/profiles','data/profiles/web','data/profiles/web/package.json','data/profiles/web/bundles','data/profiles/web/node_modules','data/profiles/web/pnpm-lock.yaml')) {
    Assert-PlainPath (Join-Path $Root $part)
}
if (!(Test-Path -LiteralPath (Join-Path $SshPath 'known_hosts') -PathType Leaf)) { throw "Prepare the existing SSH keys and verified known_hosts in $SshPath." }
$config = @{}
foreach ($line in [IO.File]::ReadAllLines($EnvFile)) {
    if ($line -match '^\s*([A-Za-z_][A-Za-z_0-9]*)=(.*)$') { $config[$Matches[1]] = $Matches[2] }
}
foreach ($key in @('DSH_AUTH_BOOTSTRAP_USERNAME','DSH_AUTH_BOOTSTRAP_PASSWORD','DSH_AUTH_DEPLOYMENT_ADMIN_ID','DSH_EXECUTION_MEMBER_HOST','DSH_EXECUTION_ADMINISTRATOR_HOST','DSH_EXECUTION_HELPER','DSH_EXECUTION_HELPER_SHA256')) {
    if ([string]::IsNullOrWhiteSpace($config[$key])) { throw "Fill $key in $EnvFile." }
}
if ($config.DSH_EXECUTION_HELPER -notmatch '^/' -or $config.DSH_EXECUTION_HELPER_SHA256 -cnotmatch '^[a-f0-9]{64}$') { throw '请在 .env 填写远端 SSH helper 的绝对路径和 SHA-256。' }
if ($config.DSH_EXECUTION_PTC_BOOTSTRAP -or $config.DSH_EXECUTION_PTC_BOOTSTRAP_SHA256) {
    if ($config.DSH_EXECUTION_NODE -notmatch '^/' -or $config.DSH_EXECUTION_PTC_BOOTSTRAP -notmatch '^/' -or $config.DSH_EXECUTION_PTC_BOOTSTRAP_SHA256 -cnotmatch '^[a-f0-9]{64}$') {
        throw '请一起填写远端 Node、PTC 启动文件的绝对路径和 PTC 启动文件的 SHA-256。'
    }
}
if ($config.DSH_PERSISTENCE_BACKEND -notin @('postgres','mongodb') -or $config.DSH_FILES_BACKEND -notin @('postgres','mongodb','s3')) { throw 'Select the database and file backends in .env.' }
$required = @('DSH_PERSISTENCE_' + $config.DSH_PERSISTENCE_BACKEND.ToUpperInvariant() + '_URL')
if ($config.DSH_FILES_BACKEND -eq 's3') { $required += @('DSH_FILES_S3_BUCKET','DSH_FILES_S3_ACCESS_KEY_ID','DSH_FILES_S3_SECRET_ACCESS_KEY') }
else { $required += 'DSH_FILES_' + $config.DSH_FILES_BACKEND.ToUpperInvariant() + '_URL' }
foreach ($key in $required) { if ([string]::IsNullOrWhiteSpace($config[$key])) { throw "Fill $key in $EnvFile." } }

$Common = @('--pull=never','--name',$Name,'--init','--network','bridge','--cap-drop','ALL','--security-opt','no-new-privileges',
    '--mount',"type=bind,source=$(Join-Path $Root 'data'),target=/var/lib/dsh",
    '--mount',"type=bind,source=$PluginPath,target=/var/lib/dsh/profiles/web/bundles,readonly")
$SecureSSH = @('--mount',"type=bind,source=$SshPath,target=/run/dsh-ssh,readonly",
    '--tmpfs','/home/node/.ssh:rw,noexec,nosuid,nodev,uid=1000,gid=1000,mode=0700')
# NTFS bind mounts do not provide OpenSSH's POSIX key permissions. Recreate the private copy on each container start.
$Boot = 'umask 077; if find /run/dsh-ssh -type l | grep -q .; then echo SSH-symlink-rejected >&2; exit 1; fi; cp -R /run/dsh-ssh/. /home/node/.ssh/; find /home/node/.ssh -type d -exec chmod 700 {} +; find /home/node/.ssh -type f -exec chmod 600 {} +; exec dsh web --host $(hostname -i) --port 3080 --no-open'
$SingleNetworkBoot = $Boot
if (Test-Path -LiteralPath (Join-Path $Root 'data/ui-rag-transport/docker-network') -PathType Leaf) {
    $Boot = $Boot.Replace('$(hostname -i)', '"$(dsh-web-address)"')
}
$DockerExecutable = @(Get-Command docker -CommandType Application -ErrorAction Stop)[0].Source
$Candidate = Join-Path $PSScriptRoot ".dsh-images/$Name-$Version.tar"
Assert-PlainPath (Split-Path -Parent $Candidate)
Assert-PlainPath $Candidate
$HasCandidate = Test-Path -LiteralPath $Candidate -PathType Leaf
$Mutex = New-Object Threading.Mutex($false, 'deepseek-harness-local-start')
$Locked = $false
$Retired = New-Object 'System.Collections.Generic.HashSet[string]'
$Backups = New-Object Collections.ArrayList
$Old = $null
$Stage = $null
$NewId = $null
$Switching = $false
$RestoreImage = $false
$Loaded = $false
$LoadedId = $null
$CandidateLock = $null
$KeepBackup = $false
try {
    try { $Locked = $Mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $Locked = $true }
    if (!$Locked) { throw 'Another start operation is active.' }
    $refs = @(Docker image ls --filter "reference=$($Name):*" --format '{{.Repository}}:{{.Tag}}')
    if ($refs.Count -gt 1) { throw 'Multiple local deepseek-harness tags exist. Resolve ownership before starting.' }
    $oldRef = $null
    if ($refs.Count) { $oldRef = $refs[0] }
    $oldId = @(Docker container ls -aq --no-trunc --filter "name=^/$Name$")
    if ($oldId.Count) { $Old = Inspect-Docker 'container' $oldId[0] }
    $oldImage = $null
    if ($oldRef) {
        $oldImage = Inspect-Docker 'image' $oldRef
        if ($oldImage.Os -ne 'linux') { throw 'The existing image does not use Linux.' }
        Check-Labels $oldImage.Config ($oldRef.Split(':')[-1]) $(if ($oldRef -eq $Image) { $Revision })
        $users = @(Docker container ls -aq --no-trunc --filter "ancestor=$($oldImage.Id)")
        if ($oldImage.RepoTags.Count -ne 1 -or ($users -join ',') -ne ($oldId -join ',')) { throw 'The existing image is shared by other Docker resources.' }
    }
    $legacyMount = $false
    if ($Old) {
        $binds = @($Old.Mounts | Where-Object Type -eq 'bind')
        $legacyMount = '/home/node/.ssh' -in $binds.Destination
        $sshDest = if ($legacyMount) { '/home/node/.ssh' } else { '/run/dsh-ssh' }
        $other = @($Old.Mounts | Where-Object { $_.Type -ne 'bind' -and !(!$legacyMount -and $_.Type -eq 'tmpfs' -and $_.Destination -eq '/home/node/.ssh') })
        $tmpfs = @($Old.HostConfig.Tmpfs.PSObject.Properties | Where-Object { $_ })
        if ($other.Count -or ($legacyMount -and $tmpfs.Count) -or (!$legacyMount -and ($tmpfs.Count -ne 1 -or $tmpfs[0].Name -ne '/home/node/.ssh'))) { throw 'Unexpected SSH mount configuration.' }
        if (!$legacyMount) {
            $opts = @($tmpfs[0].Value -split ',')
            foreach ($opt in @('noexec','nosuid','nodev','uid=1000','gid=1000')) { if ($opt -notin $opts) { throw 'The existing SSH tmpfs is not private.' } }
            if ('mode=0700' -notin $opts -and 'mode=700' -notin $opts) { throw 'The existing SSH tmpfs has unexpected permissions.' }
        }
        if (!$oldImage -or $Old.Image -ne $oldImage.Id -or $Old.Config.Image -ne $oldRef -or $binds.Count -ne 3) { throw 'The existing deepseek-harness container is not a standard deployment.' }
        $expectedMounts = @{'/var/lib/dsh'=@((Join-Path $Root 'data'),$true);$sshDest=@($SshPath,$false);'/var/lib/dsh/profiles/web/bundles'=@($PluginPath,$false)}
        foreach ($mount in $binds) {
            $want = $expectedMounts[$mount.Destination]
            if (!$want -or $mount.Type -ne 'bind' -or (Host-Path $mount.Source) -ne (Host-Path $want[0]) -or $mount.RW -ne $want[1]) { throw 'The existing container belongs to another mount root.' }
        }
        $expectedCmd = if ($legacyMount) { $oldImage.Config.Cmd } elseif (
            ($Old.Config.Cmd -join [char]31) -eq (@('sh','-ec',$SingleNetworkBoot) -join [char]31)
        ) { @('sh','-ec',$SingleNetworkBoot) } else { @('sh','-ec',$Boot) }
        $ports = @($Old.HostConfig.PortBindings.'3080/tcp')
        if ($Old.HostConfig.NetworkMode -ne 'bridge' -or $ports.Count -ne 1 -or $ports[0].HostIp -ne '127.0.0.1' -or $ports[0].HostPort -ne '3080' -or
            @($Old.HostConfig.PortBindings.PSObject.Properties).Count -ne 1 -or !$Old.HostConfig.Init -or $Old.HostConfig.Privileged -or
            $Old.HostConfig.RestartPolicy.Name -ne 'unless-stopped' -or ($Old.HostConfig.CapDrop -join ',') -ne 'ALL' -or
            ($Old.Config.Cmd -join [char]31) -ne ($expectedCmd -join [char]31) -or ($Old.Config.Entrypoint -join [char]31) -ne ($oldImage.Config.Entrypoint -join [char]31)) {
            throw 'Refusing to replace a container with custom runtime settings.'
        }
        foreach ($key in @('ExtraHosts','CapAdd','GroupAdd','Dns','DnsSearch','DeviceRequests','Devices','VolumesFrom','Binds','Links','Ulimits','PublishAllPorts','ReadonlyRootfs','CpuShares','CpuQuota','NanoCpus','Memory','MemoryReservation')) {
            if ($Old.HostConfig.$key) { throw "Refusing to drop custom Docker setting $key." }
        }
        if (($Old.HostConfig.SecurityOpt -join ',') -ne 'no-new-privileges') { throw 'Existing security settings are not the standard deployment settings.' }
        foreach ($value in $Old.Config.Env) { if ($value -match '[\r\n]') { throw 'The old container has a multiline environment variable; rollback requires an env-file.' } }
    }
    if (!$HasCandidate -and $oldRef -ne $Image) { throw "缺少本地镜像 $Image，请先运行 $Version 的 install.ps1。" }
    if ($oldRef -and !$Old -and $oldRef -ne $Image) { throw "No container identifies the mount root of $oldRef; refusing to remove that image." }
    if ($HasCandidate) {
        $CandidateLock = [IO.File]::Open($Candidate,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
        Check-Archive $Candidate (Docker version --format '{{.Server.Arch}}')
    }
    $Stage = Join-Path $Root ('.dsh-start-' + [guid]::NewGuid().ToString('N'))
    New-Directory $Stage
    if ([Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT) {
        # The rollback file holds the previous runtime environment. Restrict the staging directory to this Windows user.
        $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
        $acl = New-Object Security.AccessControl.DirectorySecurity
        $acl.SetAccessRuleProtection($true,$false)
        $rule = New-Object Security.AccessControl.FileSystemAccessRule($sid,'FullControl','ContainerInherit, ObjectInherit','None','Allow')
        $acl.AddAccessRule($rule)
        Set-Acl -LiteralPath $Stage -AclObject $acl
    }
    $release = Stage-Release
    $originalHash = $(if (Test-Path -LiteralPath $Manifest) { (Get-FileHash -LiteralPath $Manifest -Algorithm SHA256).Hash })
    $merged = Merge-Profile $release
    $newManifest = Join-Path $Stage 'package.json'
    Write-Text $newManifest ($merged | ConvertTo-Json -Depth 100)
    $oldEnv = Join-Path $Stage 'previous.env'
    if ($Old) { [IO.File]::WriteAllLines($oldEnv, [string[]]$Old.Config.Env, (New-Object Text.UTF8Encoding($false))) }
    $oldTar = Join-Path $Stage 'previous.tar'
    if ($HasCandidate -and $oldRef) { Docker image save --output $oldTar $oldRef | Out-Host }
    foreach ($p in @($PluginPath,$Profile,(Join-Path $Profile 'bundles'))) { New-Directory $p }
    $observed = @(Docker container ls -aq --no-trunc --filter "name=^/$Name$")
    $observedTags = @(Docker image ls --filter "reference=$($Name):*" --format '{{.Repository}}:{{.Tag}}')
    if (($observed -join ',') -ne ($oldId -join ',') -or ($observedTags -join ',') -ne ($refs -join ',')) { throw 'The container or image changed during preparation. Run again.' }
    if ($oldRef -and (Inspect-Docker 'image' $oldRef).Id -ne $oldImage.Id) { throw 'The local image changed during preparation.' }
    $Switching = $true
    if ($Old) { Docker stop $Old.Id | Out-Host }
    $currentHash = $(if (Test-Path -LiteralPath $Manifest) { (Get-FileHash -LiteralPath $Manifest -Algorithm SHA256).Hash })
    if ($originalHash -ne $currentHash) { throw 'Profile changed during preparation. Run again.' }
    if ($Old) { Docker rm $Old.Id | Out-Host }
    if ($HasCandidate) {
        if ($oldRef) { $RestoreImage = $true; Docker image rm $oldRef | Out-Host }
        $Loaded = $true
        Docker image load --input $Candidate | Out-Host
        $loadedImage = Inspect-Docker 'image' $Image
        $LoadedId = $loadedImage.Id
        Check-Labels $loadedImage.Config $Version $Revision
    }
    foreach ($archive in Get-ChildItem -LiteralPath $Stage -Filter '*.tgz' -File) {
        $to = Join-Path $PluginPath $archive.Name
        Assert-PlainPath $to
        if ((Test-Path -LiteralPath $to -PathType Leaf) -and (Get-FileHash -LiteralPath $to).Hash -eq (Get-FileHash -LiteralPath $archive.FullName).Hash) { continue }
        Backup $to
        Copy-Item -LiteralPath $archive.FullName -Destination $to
    }
    foreach ($file in $Retired) {
        if (("file:./bundles/$file" -notin $merged.dependencies.PSObject.Properties.Value) -and (Test-Path -LiteralPath (Join-Path $PluginPath $file))) { Backup (Join-Path $PluginPath $file) }
    }
    foreach ($leaf in @('package.json','node_modules','pnpm-lock.yaml')) { Backup (Join-Path $Profile $leaf) }
    Copy-Item -LiteralPath $newManifest -Destination $Manifest
    $NewId = Docker create @Common @SecureSSH --env-file $EnvFile $Image dsh plugin --profile web install --no-frozen-lockfile --ignore-scripts
    Docker start -a $NewId | Out-Host
    if ((Inspect-Docker 'container' $NewId).State.ExitCode -ne 0) { throw 'Web plugin installation failed.' }
    Docker rm $NewId | Out-Host
    $NewId = $null
    $NewId = Create-Web $Image $EnvFile
    Docker start $NewId | Out-Host
    Wait-Web $NewId
    if ((Docker exec $NewId dsh --version) -ne $Version) { throw 'The running DSH version does not match the selected release.' }
    $Switching = $false
    if ($HasCandidate) { $CandidateLock.Dispose(); $CandidateLock = $null; Remove-Item -LiteralPath $Candidate -Force }
    Write-Host "已启动 $Image，地址为 http://127.0.0.1:3080/"
} catch {
    $failure = $_
    if ($Switching) {
        try {
            if ($NewId) { Docker rm -f $NewId | Out-Host }
            if ($Loaded -and @(Docker image ls --filter "reference=$Image" -q).Count) {
                if (!$LoadedId -or (Inspect-Docker 'image' $Image).Id -ne $LoadedId) { throw 'The image changed unexpectedly; retaining the backup for manual recovery.' }
                Docker image rm $Image | Out-Host
            }
            if ($RestoreImage -and !@(Docker image ls --filter "reference=$oldRef" -q).Count) { Docker image load --input $oldTar | Out-Host }
            foreach ($entry in $Backups) {
                if (Test-Path -LiteralPath $entry.Path) { Remove-Item -LiteralPath $entry.Path -Recurse -Force }
                if (Test-Path -LiteralPath $entry.Saved) { Move-Item -LiteralPath $entry.Saved -Destination $entry.Path }
            }
            if ($Old) {
                $current = @(Docker container ls -aq --no-trunc --filter "name=^/$Name$")
                if (!$current.Count) { $restored = Create-Web $oldRef $oldEnv $legacyMount }
                elseif ($current[0] -eq $Old.Id) { $restored = $Old.Id }
                else { throw 'Another container now owns the reserved name.' }
                if ($Old.State.Running) { Docker start $restored | Out-Host; Wait-Web $restored }
            }
        } catch { $KeepBackup = $true; Write-Warning "Recovery needs attention. Backup directory: $Stage. $($_.Exception.Message)" }
    }
    throw $failure
} finally {
    try { if ($Stage -and !$KeepBackup) { Remove-Item -LiteralPath $Stage -Recurse -Force } }
    finally { if ($CandidateLock) { $CandidateLock.Dispose() }; if ($Locked) { $Mutex.ReleaseMutex() }; $Mutex.Dispose() }
}
