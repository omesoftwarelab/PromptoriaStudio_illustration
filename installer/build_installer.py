"""Build the online installer without embedding the application payload."""
import argparse
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent.parent

def main():
    p = argparse.ArgumentParser()
    p.add_argument('version', help='vX.Y.Z')
    p.add_argument('--iscc', type=Path, default=None)
    a = p.parse_args()
    if not re.fullmatch(r'v\d+\.\d+\.\d+', a.version):
        p.error('Expected vX.Y.Z')
    if a.iscc is None:
        roots = [Path(os.environ[key]) for key in ('ProgramW6432', 'ProgramFiles', 'ProgramFiles(x86)') if os.environ.get(key)]
        if os.environ.get('LOCALAPPDATA'):
            roots.insert(0, Path(os.environ['LOCALAPPDATA']) / 'Programs')
        candidates = [root / 'Inno Setup 7' / 'ISCC.exe' for root in roots]
        a.iscc = next((path for path in candidates if path.is_file()), None)
    if a.iscc is None or not a.iscc.is_file():
        p.error('ISCC.exe not found; specify --iscc')
    with tempfile.TemporaryDirectory(prefix='promptoria-installer-') as tmp:
        stage = Path(tmp)
        scriptdir = stage/'installer'
        scriptdir.mkdir()
        for name in ('PromptoriaStudio.iss', 'install_release.ps1', 'uninstall_cleanup.ps1'):
            shutil.copy2(ROOT/'installer'/name, scriptdir)
        (stage/'static/icons').mkdir(parents=True)
        shutil.copy2(ROOT/'static/icons/icon.ico', stage/'static/icons/icon.ico')
        out = ROOT/'dist'
        out.mkdir(exist_ok=True)
        subprocess.run([str(a.iscc), '/DAppVersion='+a.version[1:], '/O'+str(out), str(scriptdir/'PromptoriaStudio.iss')], check=True)

if __name__ == '__main__':
    main()
