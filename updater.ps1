param([Parameter(Mandatory=$true)][string]$Root, [switch]$Worker, [switch]$Automatic, [string]$ExpectedVersion)
$ErrorActionPreference = 'Stop'
$Root = [IO.Path]::GetFullPath($Root).TrimEnd('\')
if (!$Worker) {
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString() + '.ps1')
    try {
        Copy-Item -LiteralPath $PSCommandPath -Destination $tmp
        $argsForWorker = @('-NoProfile','-ExecutionPolicy','Bypass','-File',$tmp,'-Root',$Root,'-Worker')
        if ($Automatic) { $argsForWorker += @('-Automatic','-ExpectedVersion',$ExpectedVersion) }
        & powershell.exe @argsForWorker
        $rc = $LASTEXITCODE
    } finally { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
    exit $rc
}
function SafePath($base, $p) {
    if ($p -notmatch '^(?:[A-Za-z0-9_.-]+/)*[A-Za-z0-9_.-]+$' -or $p -match '(^|/)\.{1,2}(/|$)' -or $p -match '(^|/)[^/]*\.$' -or $p -match '(^|/)(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|/|$)') { throw "Invalid path: $p" }
    if ($p -notmatch '^(?:(routes|image_editor|static|templates)/|(?:app\.py|start\.bat|start-rikai\.bat|docs/MOBILE_VIEWER\.md|docs/MUSE_API\.md|docs/MUSE_MANGA_PROMPT\.md|docs/MUSE_MAGAZINE_PROMPT\.md|start_guard\.ps1|requirements\.txt|setup_ffmpeg\.py|setup_dependencies\.py|README\.md|LICENSE|\.gitignore|ANIMATION_LICENSE_NOTES\.md|update\.bat|updater\.ps1|version\.json|update_manifest\.json)$)' -or $p -match '(^|/)(\.env(\..*)?|config\.json|__pycache__|cache|usr-data|runtime|\.venv|venv)(/|$)|\.(log|db|sqlite3|pyc)(-|$)') { throw "Protected path: $p" }
    $cur = $base
    foreach ($part in $p.Split('/')) {
        $cur = Join-Path $cur $part
        if (Test-Path -LiteralPath $cur) { if ((Get-Item -LiteralPath $cur -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Reparse point: $cur" } }
    }
    return $cur
}
function ReadManifest($base) {
    $m = Get-Content -LiteralPath (Join-Path $base 'update_manifest.json') -Raw | ConvertFrom-Json
    $map = @{}
    foreach ($f in $m.files) {
        $null = SafePath $base $f.path
        if ($f.path -in @('update_manifest.json','version.json') -or $map.ContainsKey($f.path) -or $f.sha256 -notmatch '^[0-9a-fA-F]{64}$') { throw 'Invalid manifest entry' }
        $map[$f.path] = $f.sha256
    }
    foreach ($required in @('app.py','start.bat','start_guard.ps1','update.bat','updater.ps1','requirements.txt')) { if (!$map.ContainsKey($required)) { throw "Missing $required" } }
    return $map
}
function WriteAtomic($path,$value) {
    $temp = "$path.tmp"
    [IO.File]::WriteAllText($temp, ($value | ConvertTo-Json -Depth 8), (New-Object Text.UTF8Encoding($false)))
    if ([IO.File]::Exists($path)) { [IO.File]::Replace($temp,$path,$null) } else { [IO.File]::Move($temp,$path) }
}
function Restore($backup) {
    $journal = Get-Content -LiteralPath (Join-Path $backup 'journal.json') -Raw | ConvertFrom-Json
    foreach ($entry in $journal.entries) {
        $dest = SafePath $Root $entry.path
        if ($entry.existed) {
            $src = SafePath (Join-Path $backup 'files') $entry.path
            if (!(Test-Path -LiteralPath $src -PathType Leaf)) { throw "Missing backup: $src" }
            $null = New-Item -ItemType Directory -Force -Path (Split-Path $dest)
            Copy-Item -LiteralPath $src -Destination $dest -Force
        } elseif (Test-Path -LiteralPath $dest -PathType Leaf) { Remove-Item -LiteralPath $dest -Force }
    }
}
$lock = $null; $work = $null; $backup = $null; $pending = $null; $rc = 1
try {
    if (!(Test-Path -LiteralPath (Join-Path $Root 'app.py') -PathType Leaf)) { throw 'Application folder not found.' }
    $data = Join-Path $Root 'usr-data'
    $null = New-Item -ItemType Directory -Force -Path $data
    if ((Get-Item -LiteralPath $data -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'usr-data is a reparse point.' }
    $lock = [IO.File]::Open((Join-Path $data 'application.lock'), 'OpenOrCreate','ReadWrite','None')
    # Legacy versions do not acquire the lock. Conservatively refuse while any Python process is running from this installation or has an app.py command line.
    $running = Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(pythonw?|py)\.exe$' -and ($_.ExecutablePath -like "$Root\*" -or (!$Automatic -and $_.CommandLine -match '(?i)\bapp\.py\b')) }
    if ($running) { throw 'Close the application and any app.py processes before updating.' }
    $backups = Join-Path $data 'update_backups'
    $null = New-Item -ItemType Directory -Force -Path $backups
    if ((Get-Item -LiteralPath $backups -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Backup directory is a reparse point.' }
    $pending = Join-Path $backups 'pending.json'
    if (Test-Path -LiteralPath $pending) {
        $name = (Get-Content -LiteralPath $pending -Raw | ConvertFrom-Json).backup
        if ($name -notmatch '^\d{8}_\d{6}_[0-9a-f]{32}$') { throw 'Invalid recovery journal' }
        Restore (Join-Path $backups $name)
        Remove-Item -LiteralPath $pending -Force
        Write-Host 'Interrupted update restored.'
    }
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $release = Invoke-RestMethod -Uri 'https://api.github.com/repos/omesoftwarelab/PromptoriaStudio_illustration/releases/latest' -Headers @{'User-Agent'='PromptoriaStudio-Updater'}
    if ($release.draft -or $release.prerelease -or $release.tag_name -notmatch '^v(\d+\.\d+\.\d+)$') { throw 'Invalid stable release.' }
    $latest = [version]$Matches[1]
    if ($Automatic -and ($ExpectedVersion -notmatch '^\d+\.\d+\.\d+$' -or $latest -ne [version]$ExpectedVersion)) { throw 'Release changed. Check again.' }
    $current = $null
    if (Test-Path -LiteralPath (Join-Path $Root 'version.json')) { $current = [version](Get-Content -LiteralPath (Join-Path $Root 'version.json') -Raw | ConvertFrom-Json).version }
    Write-Host "Current: $current / Latest: $latest"
    if ($null -ne $current -and $current -ge $latest) { Write-Host 'No update required.'; exit 0 }
    if (!$Automatic -and (Read-Host 'Update? [Y/N]') -notmatch '^[Yy]$') { exit 0 }
    $asset = @($release.assets | Where-Object name -eq 'PromptoriaStudio_illustration.zip')
    $checksum = @($release.assets | Where-Object name -eq 'PromptoriaStudio_illustration.zip.sha256')
    if ($asset.Count -ne 1 -or $checksum.Count -ne 1) { throw 'Release assets missing.' }
    $work = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
    $null = New-Item -ItemType Directory -Path $work
    $zip = Join-Path $work 'release.zip'; $sum = Join-Path $work 'release.sha256'
    Invoke-WebRequest -UseBasicParsing -Uri $asset[0].browser_download_url -OutFile $zip
    Invoke-WebRequest -UseBasicParsing -Uri $checksum[0].browser_download_url -OutFile $sum
    $expected = (Get-Content -LiteralPath $sum -Raw).Trim().Split(' ')[0]
    if ($expected -notmatch '^[a-fA-F0-9]{64}$' -or (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $expected) { throw 'ZIP checksum mismatch.' }
    $stage = Join-Path $work 'stage'
    Expand-Archive -LiteralPath $zip -DestinationPath $stage
    $new = ReadManifest $stage
    if ([version](Get-Content -LiteralPath (Join-Path $stage 'version.json') -Raw | ConvertFrom-Json).version -ne $latest) { throw 'Version mismatch.' }
    $old = @{}
    if (Test-Path -LiteralPath (Join-Path $Root 'update_manifest.json')) { $old = ReadManifest $Root }
    $changes = @()
    foreach ($p in $new.Keys) {
        $src = SafePath $stage $p; $dest = SafePath $Root $p
        if ((Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash -ne $new[$p]) { throw "Checksum mismatch: $p" }
        if (!(Test-Path -LiteralPath $dest -PathType Leaf) -or (Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash -ne $new[$p]) { $changes += $p }
    }
    foreach ($p in $old.Keys) { if (!$new.ContainsKey($p)) { $changes += $p } }
    $changes += @('update_manifest.json','version.json')
    $name = (Get-Date -Format 'yyyyMMdd_HHmmss') + '_' + [guid]::NewGuid().ToString('N')
    $backup = Join-Path $backups $name
    $null = New-Item -ItemType Directory -Path $backup
    $entries = @()
    foreach ($p in $changes) {
        $dest = SafePath $Root $p
        if (Test-Path -LiteralPath $dest -PathType Container) { throw "Directory collision: $p" }
        $exists = Test-Path -LiteralPath $dest -PathType Leaf
        if ($exists) {
            $copy = SafePath (Join-Path $backup 'files') $p
            $null = New-Item -ItemType Directory -Force -Path (Split-Path $copy)
            Copy-Item -LiteralPath $dest -Destination $copy
        }
        $entries += @{path=$p;existed=$exists}
    }
    WriteAtomic (Join-Path $backup 'journal.json') @{entries=$entries}
    WriteAtomic $pending @{backup=$name}
    foreach ($p in $changes) {
        $dest = SafePath $Root $p
        if ($new.ContainsKey($p) -or $p -in @('version.json','update_manifest.json')) {
            $null = New-Item -ItemType Directory -Force -Path (Split-Path $dest)
            Copy-Item -LiteralPath (SafePath $stage $p) -Destination $dest -Force
        } elseif (Test-Path -LiteralPath $dest -PathType Leaf) { Remove-Item -LiteralPath $dest -Force }
    }
    foreach ($p in $new.Keys) { if ((Get-FileHash -LiteralPath (SafePath $Root $p) -Algorithm SHA256).Hash -ne $new[$p]) { throw "Verification failed: $p" } }
    Remove-Item -LiteralPath $pending -Force
    $rc = 0
    New-Item -ItemType File -Path (Join-Path $backup 'success') | Out-Null
    Get-ChildItem -LiteralPath $backups -Directory | Where-Object { $_.Name -match '^\d{8}_\d{6}_[0-9a-f]{32}$' -and (Test-Path -LiteralPath (Join-Path $_.FullName 'success')) } | Sort-Object Name -Descending | Select-Object -Skip 3 | Remove-Item -Recurse -Force
    Write-Host 'Update completed. Run start.bat.'
} catch {
    Write-Host $_ -ForegroundColor Red
    if ($backup -and $pending -and (Test-Path -LiteralPath $pending)) {
        try { Restore $backup; Remove-Item -LiteralPath $pending -Force; Write-Host 'Rollback completed.' } catch { Write-Host "Rollback failed. Run update.bat again: $_" -ForegroundColor Red }
    }
} finally {
    if ($lock) { $lock.Dispose() }
    if ($work) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
}
exit $rc
