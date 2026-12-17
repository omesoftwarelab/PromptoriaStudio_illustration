param([Parameter(Mandatory=$true)][string]$Root)
$ErrorActionPreference = 'Stop'
$Root = [IO.Path]::GetFullPath($Root).TrimEnd('\')
function SafePath($base, $p) {
    if ($p -notmatch '^(?:[A-Za-z0-9_.-]+/)*[A-Za-z0-9_.-]+$' -or $p -match '(^|/)\.{1,2}(/|$)' -or $p -match '(^|/)[^/]*\.$' -or $p -match '(^|/)(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|/|$)') { throw "Invalid path: $p" }
    if ($p -notmatch '^(?:(routes|image_editor|static|templates)/|(?:app\.py|start\.bat|start-rikai\.bat|docs/MUSE_API\.md|docs/MUSE_MANGA_PROMPT\.md|start_guard\.ps1|requirements\.txt|setup_ffmpeg\.py|setup_dependencies\.py|README\.md|LICENSE|\.gitignore|ANIMATION_LICENSE_NOTES\.md|update\.bat|updater\.ps1|version\.json|update_manifest\.json)$)' -or $p -match '(^|/)(\.env(\..*)?|config\.json|__pycache__|cache|usr-data|runtime|\.venv|venv)(/|$)|\.(log|db|sqlite3|pyc)(-|$)') { throw "Protected path: $p" }
    $cur = $base
    foreach ($part in $p.Split('/')) {
        $cur = Join-Path $cur $part
        if (Test-Path -LiteralPath $cur) { if ((Get-Item -LiteralPath $cur -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Reparse point: $cur" } }
    }
    return $cur
}

# Do not traverse junctions or symlinks. Keep user data and unlisted files.
if ((Get-Item -LiteralPath $Root -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { exit 1 }
$manifest = Join-Path $Root 'update_manifest.json'
if (!(Test-Path -LiteralPath $manifest -PathType Leaf)) { exit 0 }
if ((Get-Item -LiteralPath $manifest -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { exit 1 }
$m = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
$dirs = @{}
$failed = $false
foreach ($entry in $m.files) {
    try {
        $path = SafePath $Root $entry.path
        if (Test-Path -LiteralPath $path -PathType Leaf) {
            Remove-Item -LiteralPath $path -Force
        }
        $parent = Split-Path -Parent $path
        while ($parent -and $parent -ne $Root) {
            $dirs[$parent] = $true
            $parent = Split-Path -Parent $parent
        }
    } catch { $failed = $true; Write-Output $_ }
}
foreach ($dir in ($dirs.Keys | Sort-Object Length -Descending)) {
    try {
        if (Test-Path -LiteralPath $dir -PathType Container) {
            if ((Get-Item -LiteralPath $dir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
            # Directory.Delete without recursion fails safely if any user files remain.
            if (@(Get-ChildItem -LiteralPath $dir -Force).Count -eq 0) { [IO.Directory]::Delete($dir, $false) }
        }
    } catch { $failed = $true; Write-Output $_ }
}
if ($failed) { exit 1 }
exit 0
