"""Build an installer from the existing release ZIP, without modifying app code."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import tempfile
import zipfile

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
        subprocess.run([os.sys.executable, str(ROOT/'build_release.py'), a.version, str(stage)], cwd=ROOT, check=True)
        payload = stage/'payload'
        payload.mkdir()
        with zipfile.ZipFile(stage/'PromptoriaStudio_illustration.zip') as z:
            manifest = json.loads(z.read('update_manifest.json'))
            names = {f['path']: f['sha256'] for f in manifest['files']}
            assert set(z.namelist()) == set(names) | {'version.json','update_manifest.json'}
            for name in z.namelist():
                if not re.fullmatch(r'(?:[A-Za-z0-9_.-]+/)*[A-Za-z0-9_.-]+', name) or any(x in ('.','..') for x in name.split('/')):
                    raise ValueError(name)
                data = z.read(name)
                if name in names and hashlib.sha256(data).hexdigest() != names[name]:
                    raise ValueError(name)
                dest = payload / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(data)
        if not (payload/'static/icons/icon.ico').is_file():
            raise ValueError('Track static/icons files with git add first')
        # Keep generated files outside the checkout; exact payload, no wildcard copying.
        scriptdir = stage/'installer'
        scriptdir.mkdir()
        shutil.copy2(ROOT/'installer/PromptoriaStudio.iss', scriptdir)
        shutil.copy2(ROOT/'installer/uninstall_cleanup.ps1', scriptdir)
        (stage/'static/icons').mkdir(parents=True)
        shutil.copy2(payload/'static/icons/icon.ico', stage/'static/icons/icon.ico')
        lines = []
        for name in sorted(z.namelist()):
            path = PurePosixPath(name)
            dest = str(path.parent).replace('/', '\\')
            dest = '{app}' + ('\\'+dest if dest != '.' else '')
            source = '..\\payload\\' + name.replace('/', '\\')
            lines.append(f'Source: "{source}"; DestDir: "{dest}"; Flags: ignoreversion')
        (scriptdir/'payload.iss').write_text('\n'.join(lines)+'\n', encoding='utf-8-sig')
        out = ROOT/'dist'
        out.mkdir(exist_ok=True)
        subprocess.run([str(a.iscc), '/DAppVersion='+a.version[1:], '/O'+str(out), str(scriptdir/'PromptoriaStudio.iss')], check=True)

if __name__ == '__main__':
    main()
