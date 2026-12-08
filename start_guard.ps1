$ErrorActionPreference = 'Stop'
$lock = $null
$rc = 1
try {
    $data = Join-Path $PSScriptRoot 'usr-data'
    $null = New-Item -ItemType Directory -Force -Path $data
    $lock = [IO.File]::Open((Join-Path $data 'application.lock'),'OpenOrCreate','ReadWrite','None')
    if (Test-Path -LiteralPath (Join-Path $data 'update_backups/pending.json')) { throw 'Incomplete update. Run update.bat first.' }
    & (Join-Path $PSScriptRoot 'start.bat') --guarded
    $rc = $LASTEXITCODE
} catch { Write-Host $_ -ForegroundColor Red; Read-Host 'Press Enter' | Out-Null }
finally { if ($lock) { $lock.Dispose() } }
exit $rc
