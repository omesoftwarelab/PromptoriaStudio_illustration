param([Parameter(Mandatory=$true)][string]$Root)
$ErrorActionPreference = 'Stop'
$Root = [IO.Path]::GetFullPath($Root).TrimEnd('\')
function SafePath($base, $p) {
    if ($p -notmatch '^(?:[A-Za-z0-9_.-]+/)*[A-Za-z0-9_.-]+$' -or $p -match '(^|/)\.{1,2}(/|$)' -or $p -match '(^|/)[^/]*\.$' -or $p -match '(^|/)(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|/|$)') { throw "Invalid path: $p" }
    if ($p -in @('muse.json','uninstall_cleanup.ps1') -or $p -match '(^|/)(\.git|\.env(\..*)?|config\.json|__pycache__|cache|usr-data|runtime|\.venv|venv)(/|$)|\.(log|db|sqlite3|pyc)(-|$)') { throw "Protected path: $p" }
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
$work = $null
$created = New-Object 'System.Collections.Generic.List[string]'
$dirs = New-Object 'System.Collections.Generic.List[string]'
$rc = 1
try {
    if (Test-Path -LiteralPath $Root) {
        if ((Get-Item -LiteralPath $Root -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Invalid installation directory.' }
    }
    foreach ($name in @('app.py','version.json')) {
        if (Test-Path -LiteralPath (Join-Path $Root $name)) { throw 'Existing installation.' }
    }
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $release = Invoke-RestMethod -Uri 'https://api.github.com/repos/omesoftwarelab/PromptoriaStudio_illustration/releases/latest' -Headers @{'User-Agent'='PromptoriaStudio-Updater'}
    if ($release.draft -or $release.prerelease -or $release.tag_name -notmatch '^v(\d+\.\d+\.\d+)$') { throw 'Invalid stable release.' }
    $latest = [version]$Matches[1]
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
    $null = New-Item -ItemType Directory -Path $stage
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($zip)
    $seen = @{}
    try {
        foreach ($entry in $archive.Entries) {
            $name = $entry.FullName
            $dest = SafePath $stage $name
            if ($seen.ContainsKey($name)) { throw "Duplicate ZIP entry: $name" }
            $seen[$name] = $true
            $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest)
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest, $false)
        }
    } finally { $archive.Dispose() }
    $map = ReadManifest $stage
    $manifest = Get-Content -LiteralPath (Join-Path $stage 'update_manifest.json') -Raw | ConvertFrom-Json
    if ([version]$manifest.version -ne $latest -or [version](Get-Content -LiteralPath (Join-Path $stage 'version.json') -Raw | ConvertFrom-Json).version -ne $latest) { throw 'Version mismatch.' }
    $names = @($map.Keys) + @('version.json','update_manifest.json')
    if ($seen.Count -ne $names.Count) { throw 'Unexpected ZIP contents.' }
    foreach ($name in $names) {
        if (!$seen.ContainsKey($name)) { throw "Missing ZIP entry: $name" }
        $src = SafePath $stage $name
        if ($map.ContainsKey($name) -and (Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash -ne $map[$name]) { throw "File checksum mismatch: $name" }
        $dest = SafePath $Root $name
        if (Test-Path -LiteralPath $dest) { throw "Existing file: $dest" }
    }
    foreach ($name in @('muse.default.json','routes/muse_limits.py','static/icons/icon.ico')) {
        if (!$map.ContainsKey($name)) { throw "Missing required file: $name" }
    }
    foreach ($name in $names) {
        $dest = SafePath $Root $name
        $parent = Split-Path -Parent $dest
        $missing = @()
        while (!(Test-Path -LiteralPath $parent)) {
            $missing += $parent
            $parent = Split-Path -Parent $parent
        }
        for ($i = $missing.Count - 1; $i -ge 0; $i--) {
            $null = New-Item -ItemType Directory -Path $missing[$i]
            $dirs.Add($missing[$i])
        }
        $inputStream = [IO.File]::OpenRead((SafePath $stage $name))
        try {
            $outputStream = [IO.File]::Open($dest, [IO.FileMode]::CreateNew)
            $created.Add($dest)
            try { $inputStream.CopyTo($outputStream) } finally { $outputStream.Dispose() }
        } finally { $inputStream.Dispose() }
    }
    $rc = 0
} catch {
    Write-Error -ErrorAction Continue $_
    foreach ($file in $created) { Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue }
    foreach ($dir in ($dirs | Sort-Object Length -Descending)) {
        try { [IO.Directory]::Delete($dir, $false) } catch {}
    }
} finally {
    if ($work) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
}
exit $rc
