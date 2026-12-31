param([switch]$PrepareHyperframesFfmpeg,[switch]$InstallFfmpegSkill,[Parameter(ValueFromRemainingArguments=$true)][string[]]$LaunchArgs)

$ErrorActionPreference = 'Stop'

function Test-StudioNode {
    param([string]$NodePath)
    if (-not $NodePath -or -not (Test-Path -LiteralPath $NodePath -PathType Leaf)) { return $false }
    $npmCli = Join-Path (Split-Path -Parent $NodePath) 'node_modules\npm\bin\npm-cli.js'
    if (-not (Test-Path -LiteralPath $npmCli -PathType Leaf)) { return $false }
    try {
        $versionText = (& $NodePath --version 2>$null | Out-String).Trim()
        return ($LASTEXITCODE -eq 0 -and $versionText -match '^v(\d+)\.\d+\.\d+$' -and [int]$Matches[1] -ge 22)
    } catch { return $false }
}

function Assert-StudioArchive {
    param([string]$Archive, [string]$ExpectedHash, [string]$Failure = 'NODE_DOWNLOAD_CHECKSUM_FAILED')
    $stream = [IO.File]::OpenRead($Archive)
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $actual = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant() }
    finally { $stream.Dispose(); $sha.Dispose() }
    if ($ExpectedHash -notmatch '^[a-f0-9]{64}$' -or $actual -ne $ExpectedHash) {
        throw ($Failure + ': archive was not installed.')
    }
}

function Expand-StudioArchive {
    param([string]$Archive, [string]$Destination, [string]$ExpectedHash, [string]$Failure = 'NODE_DOWNLOAD_CHECKSUM_FAILED')
    Assert-StudioArchive $Archive $ExpectedHash $Failure
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $fullDestination = [IO.Path]::GetFullPath($Destination)
    if ($fullDestination.StartsWith('\\')) { $fullDestination = '\\?\UNC\' + $fullDestination.Substring(2) }
    else { $fullDestination = '\\?\' + $fullDestination }
    $zip = [IO.Compression.ZipFile]::OpenRead($Archive)
    try {
        foreach ($entry in $zip.Entries) {
            # Extended Windows paths require backslashes, including ZIP member names.
            $relative = $entry.FullName.Replace('/','\')
            if ([IO.Path]::IsPathRooted($relative) -or $relative -match '(^|\\)\.\.?(\\|$)' -or $relative.Contains(':')) { throw 'NODE_ARCHIVE_PATH_INVALID' }
            $target = $fullDestination.TrimEnd('\') + '\' + $relative
            if ($relative.EndsWith('\')) { [IO.Directory]::CreateDirectory($target) | Out-Null; continue }
            [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
            $inputStream = $entry.Open()
            try {
                $outputStream = [IO.File]::Open($target,[IO.FileMode]::CreateNew)
                try { $inputStream.CopyTo($outputStream) } finally { $outputStream.Dispose() }
            } finally { $inputStream.Dispose() }
        }
    } finally { $zip.Dispose() }
}

function Get-StudioNode {
    param([string]$CacheRoot = (Join-Path $env:LOCALAPPDATA 'GeminiNarrationStudio\runtime'))
    $architecture = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    if ($architecture -ne 'AMD64') { throw 'WINDOWS_X64_REQUIRED: this distribution supports Windows x64.' }
    $installed = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue
    if ($installed -and (Test-StudioNode $installed.Source)) { return $installed.Source }
    # Official Windows ZIP, pinned and checked before extraction; no admin or system PATH changes.
    $folder = 'node-v22.23.3-win-x64'
    $expectedHash = '2b0ff57b049cda1bbcea2240eec20467018713c1efe1f7360c2681859b90ed71'
    $destination = Join-Path $CacheRoot $folder
    $nodePath = Join-Path $destination 'node.exe'
    if (Test-StudioNode $nodePath) { return $nodePath }
    if (Test-Path -LiteralPath $destination) { throw 'NODE_CACHE_INCOMPLETE: restore this runtime folder or install Node.js 22+ with npm.' }
    New-Item -ItemType Directory -Path $CacheRoot -Force | Out-Null
    $scratch = Join-Path $CacheRoot ('.setup-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $scratch | Out-Null
    try {
        Write-Host 'First start: downloading Node.js from nodejs.org. Please wait...'
        $ProgressPreference = 'SilentlyContinue'
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        $archive = Join-Path $scratch 'node.zip'
        Invoke-WebRequest -UseBasicParsing -TimeoutSec 300 -Uri ('https://nodejs.org/dist/v22.23.3/' + $folder + '.zip') -OutFile $archive
        Expand-StudioArchive $archive $scratch $expectedHash
        $extracted = Join-Path $scratch $folder
        if (-not (Test-StudioNode (Join-Path $extracted 'node.exe'))) { throw 'NODE_INSTALL_VERIFICATION_FAILED' }
        $cacheFull = [IO.Path]::GetFullPath($CacheRoot).TrimEnd('\') + '\'
        if (-not [IO.Path]::GetFullPath($extracted).StartsWith($cacheFull,[StringComparison]::OrdinalIgnoreCase) -or
            -not [IO.Path]::GetFullPath($destination).StartsWith($cacheFull,[StringComparison]::OrdinalIgnoreCase)) { throw 'NODE_CACHE_PATH_INVALID' }
        Move-Item -LiteralPath $extracted -Destination $destination
        return $nodePath
    } finally {
        $cacheFull = [IO.Path]::GetFullPath($CacheRoot).TrimEnd('\') + '\'
        $scratchFull = [IO.Path]::GetFullPath($scratch)
        if ($scratchFull.StartsWith($cacheFull,[StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $scratchFull) -match '^\.setup-[a-f0-9]{32}$') {
            Remove-Item -LiteralPath $scratchFull -Recurse -Force
        }
    }
}

function Test-HyperFramesFFmpeg {
    param([string]$Directory)
    foreach ($command in @('ffmpeg', 'ffprobe')) {
        $exe = Join-Path $Directory "bin\$command.exe"
        if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { return $false }
        $versionLine = @(& $exe -version 2>$null)[0]
        if ($LASTEXITCODE -ne 0 -or $versionLine -notmatch "^$command version 8\.1\.2-essentials_build-") { return $false }
    }
    return $true
}

function Initialize-HyperFramesFFmpeg {
    $cacheRoot = Join-Path $env:LOCALAPPDATA 'GeminiNarrationStudio\runtime\hyperframes'
    $folder = 'ffmpeg-8.1.2-essentials_build'
    $destination = Join-Path $cacheRoot $folder
    if (Test-HyperFramesFFmpeg $destination) { Write-Host 'NARRATION_HYPERFRAMES_FFMPEG_REUSED 8.1.2'; return }
    if (Test-Path -LiteralPath $destination) { throw 'HYPERFRAMES_FFMPEG_CACHE_INCOMPLETE' }
    New-Item -ItemType Directory -Path $cacheRoot -Force | Out-Null
    $stage = Join-Path $cacheRoot ('.ffmpeg-setup-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $stage | Out-Null
    try {
        Write-Host 'First HyperFrames setup: downloading the pinned Windows FFmpeg build...'
        $ProgressPreference = 'SilentlyContinue'
        $archive = Join-Path $stage ($folder + '.zip')
        $url = 'https://github.com/GyanD/codexffmpeg/releases/download/8.1.2/' + $folder + '.zip'
        Invoke-WebRequest -UseBasicParsing -TimeoutSec 300 -Uri $url -OutFile $archive
        Expand-StudioArchive $archive $stage 'db580001caa24ac104c8cb856cd113a87b0a443f7bdf47d8c12b1d740584a2ec' 'HYPERFRAMES_FFMPEG_CHECKSUM_FAILED'
        $extracted = Join-Path $stage $folder
        if (-not (Test-HyperFramesFFmpeg $extracted)) { throw 'HYPERFRAMES_FFMPEG_VERIFICATION_FAILED' }
        try { [IO.Directory]::Move($extracted, $destination) }
        catch { if (-not (Test-HyperFramesFFmpeg $destination)) { throw } }
        Write-Host 'NARRATION_HYPERFRAMES_FFMPEG_READY 8.1.2'
    } finally {
        $cacheFull = [IO.Path]::GetFullPath($cacheRoot).TrimEnd('\') + '\'
        $stageFull = [IO.Path]::GetFullPath($stage)
        if ($stageFull.StartsWith($cacheFull,[StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $stageFull) -match '^\.ffmpeg-setup-[a-f0-9]{32}$') {
            Remove-Item -LiteralPath $stageFull -Recurse -Force
        }
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    try {
        if ($PrepareHyperframesFfmpeg) {
            Initialize-HyperFramesFFmpeg
            exit 0
        }
        if ($InstallFfmpegSkill) {
            $studioNode = Get-StudioNode
            $env:PATH = (Split-Path -Parent $studioNode) + ';' + $env:PATH
            $skillScript = Join-Path (Split-Path -Parent $PSScriptRoot) 'runtime\ffmpeg-skill.mjs'
            if (-not (Test-Path -LiteralPath $skillScript -PathType Leaf)) { throw 'FFMPEG_SKILL_UNAVAILABLE' }
            & $studioNode $skillScript 'install'
            exit $LASTEXITCODE
        }
        $studioNode = Get-StudioNode
        $env:PATH = (Split-Path -Parent $studioNode) + ';' + $env:PATH
        & $studioNode (Join-Path (Split-Path -Parent $PSScriptRoot) 'launch.mjs') @LaunchArgs
        exit $LASTEXITCODE
    } catch {
        Write-Host ('STUDIO_START_FAILED: ' + $_.Exception.Message) -ForegroundColor Red
        Write-Host 'Check your network and folder permissions, then run the batch again. Manual Node.js setup: https://nodejs.org/en/download/'
        exit 1
    }
}
