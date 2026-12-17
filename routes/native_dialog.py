"""Native Windows dialogs, shared by local administration pages."""
import os
import subprocess
import threading
from pathlib import Path

_LOCK = threading.Lock()


def choose_path(initial='', *, file=False, title='フォルダを選択', file_filter='BAT files (*.bat)|*.bat'):
    if os.name != 'nt':
        raise RuntimeError('Windows環境専用です。')
    if not _LOCK.acquire(blocking=False):
        raise RuntimeError('選択ダイアログは既に開いています。')
    try:
        env = os.environ.copy()
        path = Path(initial) if initial else None
        directory = path.parent if file and path else path
        env.update(PROMPTORIA_DIALOG_DIR=str(directory) if directory and directory.is_dir() else '',
                   PROMPTORIA_DIALOG_FILTER=file_filter, PROMPTORIA_DIALOG_TITLE=title, PROMPTORIA_DIALOG_FILE='1' if file else '0')
        script = r'''
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.Opacity = 0
$owner.StartPosition = 'CenterScreen'
if ($env:PROMPTORIA_DIALOG_FILE -eq '1') {
    $dialog = New-Object System.Windows.Forms.OpenFileDialog
    $dialog.Title = $env:PROMPTORIA_DIALOG_TITLE
    $dialog.Filter = $env:PROMPTORIA_DIALOG_FILTER
    $dialog.CheckFileExists = $true
    if ($env:PROMPTORIA_DIALOG_DIR) { $dialog.InitialDirectory = $env:PROMPTORIA_DIALOG_DIR }
} else {
    $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
    $dialog.Description = $env:PROMPTORIA_DIALOG_TITLE
    $dialog.ShowNewFolderButton = $false
    if ($env:PROMPTORIA_DIALOG_DIR) { $dialog.SelectedPath = $env:PROMPTORIA_DIALOG_DIR }
}
try {
    $owner.Show()
    if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
        if ($env:PROMPTORIA_DIALOG_FILE -eq '1') { [Console]::Write($dialog.FileName) }
        else { [Console]::Write($dialog.SelectedPath) }
    }
} finally { $dialog.Dispose(); $owner.Dispose() }
'''
        result = subprocess.run(['powershell.exe','-NoProfile','-STA','-NonInteractive','-Command',script], env=env, capture_output=True, encoding='utf-8', errors='replace', creationflags=subprocess.CREATE_NO_WINDOW, check=True)
        return result.stdout.strip()
    finally:
        _LOCK.release()
