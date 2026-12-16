$ErrorActionPreference = 'Stop'
function Initialize-Python {
    $runtime = Join-Path $PSScriptRoot 'runtime'
    $homeDir = Join-Path $runtime 'python'
    $exe = Join-Path $homeDir 'python.exe'
    function Test-Python($path) {
        if (!(Test-Path -LiteralPath $path -PathType Leaf)) { return $false }
        & $path -I -c 'import sys, struct, venv, ensurepip, ssl; sys.exit(0 if sys.version_info[:3] == (3,13,17) and struct.calcsize(chr(80)) == 8 else 1)'
        return ($LASTEXITCODE -eq 0)
    }
    if (!(Test-Python $exe)) {
        if (Test-Path -LiteralPath $homeDir) { throw 'Invalid runtime/python. Rename that folder and run start.bat again.' }
        if (!(Get-Command tar.exe -ErrorAction SilentlyContinue)) { throw 'Windows tar.exe is required.' }
        $null = New-Item -ItemType Directory -Force -Path $runtime
        $stage = Join-Path $runtime ('setup-' + [guid]::NewGuid().ToString('N'))
        $null = New-Item -ItemType Directory -Path $stage
        try {
            Write-Host 'Downloading Python 3.13.17 (64-bit)...'
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            $release = Invoke-RestMethod -Uri 'https://api.github.com/repos/astral-sh/python-build-standalone/releases/tags/20261021' -Headers @{'User-Agent'='PromptoriaStudio-Setup'}
            if ($release.draft -or $release.prerelease) { throw 'Invalid Python release.' }
            $assets = @($release.assets | Where-Object { $_.name -match '^cpython-3\.13\.17\+20261021-x86_64-pc-windows-msvc(?:-shared)?-install_only\.tar\.gz$' })
            if ($assets.Count -ne 1) { throw 'Expected Python archive not found.' }
            $asset = $assets[0]
            if ($asset.digest -notmatch '^sha256:([a-fA-F0-9]{64})$') { throw 'Python archive checksum missing.' }
            $expected = $Matches[1]
            $archive = Join-Path $stage 'python.tar.gz'
            Invoke-WebRequest -UseBasicParsing -Uri $asset.browser_download_url -OutFile $archive
            if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expected) { throw 'Python archive checksum mismatch.' }
            & tar.exe -xzf $archive -C $stage
            if ($LASTEXITCODE -ne 0) { throw 'Python extraction failed.' }
            $candidate = Join-Path $stage 'python'
            if (!(Test-Python (Join-Path $candidate 'python.exe'))) { throw 'Python validation failed.' }
            Move-Item -LiteralPath $candidate -Destination $homeDir
        } finally { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
    }
    $venv = Join-Path $PSScriptRoot '.venv'
    $venvExe = Join-Path $venv 'Scripts/python.exe'
    $valid = $false
    if (Test-Path -LiteralPath $venvExe -PathType Leaf) {
        & $venvExe -I -c 'import sys, os; sys.exit(0 if sys.version_info[:3] == (3,13,17) and os.path.normcase(os.path.realpath(sys.base_prefix)) == os.path.normcase(os.path.realpath(sys.argv[1])) else 1)' $homeDir
        $valid = ($LASTEXITCODE -eq 0)
    }
    if (!$valid) {
        $backup = $null
        if (Test-Path -LiteralPath $venv) {
            $backup = Join-Path $runtime ('venv-backup-' + [guid]::NewGuid().ToString('N'))
            Move-Item -LiteralPath $venv -Destination $backup
        }
        try {
            & $exe -I -m venv $venv
            if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $venvExe)) { throw 'Virtual environment creation failed.' }
        } catch {
            if (Test-Path -LiteralPath $venv) { Remove-Item -LiteralPath $venv -Recurse -Force }
            if ($backup) { Move-Item -LiteralPath $backup -Destination $venv }
            throw
        }
    }
}


# Only reuse a server that proves it belongs to this installation's launch.
function Get-RunningUrl($statePath) {
    try {
        $state = Get-Content -LiteralPath $statePath -Raw -ErrorAction Stop | ConvertFrom-Json
        if ($state.token -notmatch '^[a-f0-9]{32}$' -or $state.port -lt 1 -or $state.port -gt 65535) { return $null }
        $url = 'http://127.0.0.1:' + [int]$state.port
        $req = [Net.HttpWebRequest]::Create($url + '/api/launcher-ready')
        $req.Proxy = $null
        $req.AllowAutoRedirect = $false
        $req.Timeout = 1000
        $req.ReadWriteTimeout = 1000
        $req.Headers['X-Launch-Token'] = [string]$state.token
        $response = $req.GetResponse()
        try {
            if ([int]$response.StatusCode -eq 200) { return $url }
        } finally { $response.Dispose() }
    } catch { return $null }
    return $null
}

$lock = $null
$rc = 1
$ownsLaunch = $false
try {
    $data = Join-Path $PSScriptRoot 'usr-data'
    $null = New-Item -ItemType Directory -Force -Path $data
    $statePath = Join-Path $data 'launcher-state.json'
    try {
        $lock = [IO.File]::Open((Join-Path $data 'application.lock'),'OpenOrCreate','ReadWrite','None')
    } catch [IO.IOException] {
        $code = $_.Exception.HResult -band 0xffff
        if ($code -notin @(32, 33)) { throw }
        $deadline = [DateTime]::UtcNow.AddSeconds(30)
        do {
            $url = Get-RunningUrl $statePath
            if ($url) { Start-Process $url; exit 0 }
            Start-Sleep -Milliseconds 500
        } while ([DateTime]::UtcNow -lt $deadline)
        throw 'Application is starting, updating, or not responding. Wait or close the original application window and retry.'
    }
    if (Test-Path -LiteralPath (Join-Path $data 'update_backups/pending.json')) { throw 'Incomplete update. Run update.bat first.' }
    # A surviving server may still exist if its launcher was terminated.
    $url = Get-RunningUrl $statePath
    if ($url) { Start-Process $url; exit 0 }
    if (Test-Path -LiteralPath $statePath) { Remove-Item -LiteralPath $statePath -Force }
    Remove-Item -LiteralPath (Join-Path $data 'update-request.json') -Force -ErrorAction SilentlyContinue
    $env:PROMPTORIA_LAUNCH_TOKEN = [guid]::NewGuid().ToString('N')
    $ownsLaunch = $true
    Initialize-Python
    & (Join-Path $PSScriptRoot 'start.bat') --guarded
    $rc = $LASTEXITCODE
} catch { Write-Host $_ -ForegroundColor Red }
finally {
    if ($ownsLaunch) {
        Remove-Item -LiteralPath $statePath -Force -ErrorAction SilentlyContinue
        Remove-Item Env:PROMPTORIA_LAUNCH_TOKEN -ErrorAction SilentlyContinue
    }
    if ($lock) { $lock.Dispose() }
}
# The application has exited and the launch lock is released.
if ($rc -eq 42 -and $ownsLaunch) {
    $requestPath = Join-Path $data 'update-request.json'
    try {
        $job = Get-Content -LiteralPath $requestPath -Raw | ConvertFrom-Json
        Remove-Item -LiteralPath $requestPath -Force
        if ($job.target -notmatch '^\d+\.\d+\.\d+$' -or $job.instance -notmatch '^[a-f0-9]{32}$') { throw 'Invalid update request.' }
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'updater.ps1') -Root $PSScriptRoot -Automatic -ExpectedVersion $job.target
        $updateRc = $LASTEXITCODE
        $resultPath = Join-Path $data 'update-result.json'
        [IO.File]::WriteAllText($resultPath, (@{instance=$job.instance;success=($updateRc -eq 0)} | ConvertTo-Json -Compress))
        if (Test-Path -LiteralPath (Join-Path $data 'update_backups/pending.json')) { throw 'Update recovery required. Run update.bat.' }
        $config = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'config.json') -Raw | ConvertFrom-Json
        if ([string]$config.port -eq [string]$job.port) { $env:PROMPTORIA_UPDATE_RESTART = '1' }
        # Start a fresh launcher rather than nesting launchers on every update.
        Start-Process -FilePath $env:ComSpec -ArgumentList '/d /c start.bat' -WorkingDirectory $PSScriptRoot
        exit 0
    } catch { Write-Host $_ -ForegroundColor Red; $rc = 1 }
}
# Keep the error visible without retaining the application lock.
if ($rc -ne 0) { Read-Host 'Press Enter' | Out-Null }
exit $rc
