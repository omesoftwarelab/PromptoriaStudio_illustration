import hashlib
import json
import re
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ROOT_FILES = {'muse.default.json', '.gitignore', 'app.py', 'start.bat', 'start-rikai.bat', 'start_guard.ps1', 'requirements.txt', 'setup_ffmpeg.py', 'setup_dependencies.py', 'README.md', 'LICENSE', 'ANIMATION_LICENSE_NOTES.md', 'update.bat', 'updater.ps1'}
REQUIRED_DOCS = {'docs/MUSE_API.md', 'docs/MUSE_MANGA_PROMPT.md', 'docs/MUSE_MAGAZINE_PROMPT.md', 'docs/MOBILE_VIEWER.md'}
EXCLUDED_DIRS = {'.github', 'installer'}
EXCLUDED_FILES = {'muse.json', '.gitignore', 'build_release.py', 'version.json', 'update_manifest.json'}

def build(tag, output, paths):
    if not re.fullmatch(r'v\d+\.\d+\.\d+', tag):
        raise ValueError('Expected vX.Y.Z')
    output.mkdir(parents=True, exist_ok=True)
    archive = output / 'PromptoriaStudio_illustration.zip'
    files = []
    with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as z:
        for name in sorted(paths):
            p = Path(name)
            if name in EXCLUDED_FILES or p.parts[0] in EXCLUDED_DIRS:
                continue
            if not re.fullmatch(r'(?:[A-Za-z0-9_.-]+/)*[A-Za-z0-9_.-]+', name) or any(x in {'.','..','usr-data','runtime','cache','__pycache__','venv','.venv','config.json'} or x.startswith('.env') for x in p.parts) or re.search(r'\.(log|db|sqlite3|pyc)(-|$)',name):
                raise ValueError(f'Protected or invalid path: {name}')
            source = ROOT / p
            if source.is_symlink() or not source.is_file():
                raise ValueError(name)
            data = source.read_bytes()
            files.append({'path': name, 'sha256': hashlib.sha256(data).hexdigest()})
            z.writestr(name, data)
        missing = ((ROOT_FILES | REQUIRED_DOCS) - EXCLUDED_FILES) - {f['path'] for f in files}
        if missing:
            raise ValueError('Missing required files: ' + ', '.join(sorted(missing)))
        z.writestr('version.json', json.dumps({'version': tag[1:]}, indent=2))
        z.writestr('update_manifest.json', json.dumps({'version': tag[1:], 'files': files}, indent=2))
    archive.with_suffix('.zip.sha256').write_text(hashlib.sha256(archive.read_bytes()).hexdigest()+'\n', encoding='ascii')

if __name__ == '__main__':
    paths = subprocess.check_output(['git','ls-files','-z'], cwd=ROOT).decode().split('\0')
    build(sys.argv[1], Path(sys.argv[2]), [p for p in paths if p])
