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

$lock = $null
$rc = 1
try {
    $data = Join-Path $PSScriptRoot 'usr-data'
    $null = New-Item -ItemType Directory -Force -Path $data
    $lock = [IO.File]::Open((Join-Path $data 'application.lock'),'OpenOrCreate','ReadWrite','None')
    if (Test-Path -LiteralPath (Join-Path $data 'update_backups/pending.json')) { throw 'Incomplete update. Run update.bat first.' }
    Initialize-Python
    & (Join-Path $PSScriptRoot 'start.bat') --guarded
    $rc = $LASTEXITCODE
} catch { Write-Host $_ -ForegroundColor Red; Read-Host 'Press Enter' | Out-Null }
finally { if ($lock) { $lock.Dispose() } }
exit $rc
