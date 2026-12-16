"""Read-only stable release checks; no installation or shutdown."""
import json
import re
import threading
import time
from pathlib import Path
from urllib.request import Request, urlopen

REPO = 'omesoftwarelab/PromptoriaStudio_illustration'
INTERVAL = 86400
LOCK = threading.Lock()


def version(value):
    if not isinstance(value, str) or not re.fullmatch(r'\d+\.\d+\.\d+', value):
        raise ValueError('Invalid version')
    return tuple(map(int, value.split('.')))


def read(path):
    try:
        data = json.loads(path.read_text(encoding='utf-8-sig'))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def check(root, force=False):
    root = Path(root)
    current = read(root / 'version.json').get('version')
    try:
        version(current)
    except ValueError:
        current = None
    path = root / 'usr-data' / 'update-check.json'
    with LOCK:
        cached = read(path)
        now = time.time()
        checked = cached.get('checked_at')
        if force or not isinstance(checked, (int, float)) or not 0 <= now - checked < INTERVAL:
            try:
                req = Request(f'https://api.github.com/repos/{REPO}/releases/latest', headers={'User-Agent': 'PromptoriaStudio-Updater', 'Accept': 'application/vnd.github+json'})
                with urlopen(req, timeout=5) as response:
                    release = json.loads(response.read(2_000_000))
                tag = release['tag_name']
                if release.get('draft') or release.get('prerelease') or not re.fullmatch(r'v\d+\.\d+\.\d+', tag):
                    raise ValueError('Invalid stable release')
                cached = {'checked_at': time.time(), 'latest': tag[1:], 'error': False}
            except Exception:
                cached = {'checked_at': time.time(), 'latest': None, 'error': True}
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
                temp = path.with_suffix('.tmp')
                temp.write_text(json.dumps(cached), encoding='utf-8')
                temp.replace(path)
            except OSError:
                pass
        latest = cached.get('latest')
        try:
            version(latest)
        except ValueError:
            latest = None
        status = 'error' if cached.get('error') or latest is None else 'unknown' if current is None else 'available' if version(latest) > version(current) else 'current'
        return dict(current=current, latest=latest, status=status, checked_at=cached.get('checked_at'), release_url=f'https://github.com/{REPO}/releases/tag/v{latest}' if latest else None)
