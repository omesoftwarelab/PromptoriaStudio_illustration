"""Muse API settings, loaded once at application startup."""

import json
import math
import os
import tempfile
from pathlib import Path

MIB = 1024 * 1024


def _read(path):
    try:
        value = json.loads(path.read_text(encoding='utf-8-sig'))
        return value if isinstance(value, dict) else None
    except (OSError, ValueError):
        return None


def _write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(dir=path.parent, prefix=path.name + '.')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            json.dump(value, f, indent=2)
            f.write('\n')
            f.flush()
            os.fsync(f.fileno())
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


# Safety ceilings, independent of editable defaults.
_MAXIMUMS = {
    'PROMPT_LIST_REQUEST_LIMIT': 128*MIB, 'MANGA_IMAGE_REQUEST_LIMIT': 512*MIB,
    'MANGA_EXPORT_REQUEST_LIMIT': 1024*MIB, 'LORA_CROP_REQUEST_LIMIT': 128*MIB,
    'LORA_SAVE_REQUEST_LIMIT': 512*MIB, 'RATE_WINDOW_SECONDS': 86400,
    'RATE_MAX_REQUESTS': 10000, 'DAILY_MUSE_IMAGES': 10000,
    'MIN_FREE_BYTES': 1024*1024*MIB, 'OUTPUT_MAX_BYTES': 1024*1024*MIB,
    'OUTPUT_RESERVE_BYTES': 1024*MIB, 'CONTROL_TEST_TIMEOUT': 300,
    'LORA_FIELD_MAX': 1000000, 'LORA_REFERENCE_MAX': 100,
    'LORA_SOURCE_MAX': 256, 'LORA_ITEM_MAX': 10000, 'LORA_ID_MAX': 1024,
    'LORA_CAPTION_MAX': 100000, 'LORA_IMAGE_NAME_MAX': 255,
    'LORA_SOURCE_PIXELS_MAX': 64000000, 'EXPORT_MIN_SIDE': 4096,
    'EXPORT_MAX_PIXELS': 64000000, 'MUSE_SERVER_THREADS': 16,
    'MUSE_CONNECTION_LIMIT': 256, 'MUSE_CHANNEL_TIMEOUT': 3600,
}


def _valid(key, value, default):
    if key == 'forge_output_folder':
        return type(value) is str and value in ('output', 'outputs')
    if type(default) is int:
        return type(value) is int and 0 < value <= _MAXIMUMS[key]
    return type(value) in (int, float) and 0 < value <= 1 and math.isfinite(value)


def _load_settings(root):
    # Embedded defaults are a last resort if the distributed JSON is damaged.
    fallback = {'PROMPT_LIST_REQUEST_LIMIT': 2097152, 'MANGA_IMAGE_REQUEST_LIMIT': 134217728, 'MANGA_EXPORT_REQUEST_LIMIT': 536870912, 'LORA_CROP_REQUEST_LIMIT': 33554432, 'LORA_SAVE_REQUEST_LIMIT': 134217728, 'RATE_WINDOW_SECONDS': 60, 'RATE_MAX_REQUESTS': 30, 'DAILY_MUSE_IMAGES': 500, 'MIN_FREE_BYTES': 10737418240, 'OUTPUT_MAX_BYTES': 21474836480, 'OUTPUT_RESERVE_BYTES': 33554432, 'CONTROL_TEST_TIMEOUT': 5, 'LORA_FIELD_MAX': 30000, 'LORA_REFERENCE_MAX': 5, 'LORA_SOURCE_MAX': 32, 'LORA_ITEM_MAX': 200, 'LORA_ID_MAX': 128, 'LORA_CAPTION_MAX': 10000, 'LORA_IMAGE_NAME_MAX': 255, 'LORA_SOURCE_PIXELS_MAX': 32000000, 'EXPORT_MIN_SIDE': 100, 'EXPORT_MAX_PIXELS': 32000000, 'EXPORT_RATIO_TOLERANCE': 0.005, 'MUSE_SERVER_THREADS': 2, 'MUSE_CONNECTION_LIMIT': 32, 'MUSE_CHANNEL_TIMEOUT': 30, 'forge_output_folder': 'output'}
    supplied = _read(root / 'muse.default.json') or {}
    defaults = {k: supplied[k] if k in supplied and _valid(k, supplied[k], v) else v
                for k, v in fallback.items()}
    path = root / 'usr-data' / 'muse.json'
    backup = path.with_suffix('.json.bak')
    current = _read(path)
    previous = _read(backup) or {}
    snapshot = path.with_suffix('.json.last-good')
    last_good = _read(snapshot) or {}
    def complete(value):
        return all(_valid(k, value.get(k), v) for k, v in defaults.items())
    recovery = last_good if complete(last_good) else previous
    legacy = _read(root / 'muse.json') if not path.exists() and not backup.exists() else None
    source = current if current is not None else (legacy if legacy is not None else recovery)
    result = dict(source)
    for key, default in defaults.items():
        value = source.get(key)
        if not _valid(key, value, default):
            value = recovery.get(key)
        result[key] = value if _valid(key, value, default) else default
    # Upgrade only the two unchanged legacy capacity defaults; preserve custom values.
    if legacy is not None:
        for key, old in {'MANGA_IMAGE_REQUEST_LIMIT': 32*MIB, 'MANGA_EXPORT_REQUEST_LIMIT': 64*MIB}.items():
            if legacy.get(key) == old:
                result[key] = defaults[key]
    try:
        if path.exists() and current != result:
            # Preserve the original bytes, including malformed JSON, before repair.
            import shutil
            with tempfile.NamedTemporaryFile(dir=path.parent, prefix='muse.json.recovery-', delete=False) as f:
                with path.open('rb') as original:
                    shutil.copyfileobj(original, f)
        if current != result:
            _write(path, result)
        # Rotate only when a different, fully valid configuration is accepted.
        # Keep the preceding accepted settings across unchanged restarts.
        if not complete(previous):
            _write(backup, last_good if complete(last_good) else result)
        elif complete(last_good) and last_good != result and current is not None and complete(current):
            _write(backup, last_good)
        if last_good != result:
            _write(snapshot, result)
    except OSError as exc:
        import warnings
        warnings.warn(f'Muse settings could not be persisted: {exc}', RuntimeWarning)
    return result


_settings = _load_settings(Path(__file__).resolve().parent.parent)

PROMPT_LIST_REQUEST_LIMIT = _settings['PROMPT_LIST_REQUEST_LIMIT']
MANGA_IMAGE_REQUEST_LIMIT = _settings['MANGA_IMAGE_REQUEST_LIMIT']
MANGA_EXPORT_REQUEST_LIMIT = _settings['MANGA_EXPORT_REQUEST_LIMIT']
LORA_CROP_REQUEST_LIMIT = _settings['LORA_CROP_REQUEST_LIMIT']
LORA_SAVE_REQUEST_LIMIT = _settings['LORA_SAVE_REQUEST_LIMIT']
RATE_WINDOW_SECONDS = _settings['RATE_WINDOW_SECONDS']
RATE_MAX_REQUESTS = _settings['RATE_MAX_REQUESTS']
DAILY_MUSE_IMAGES = _settings['DAILY_MUSE_IMAGES']
MIN_FREE_BYTES = _settings['MIN_FREE_BYTES']
OUTPUT_MAX_BYTES = _settings['OUTPUT_MAX_BYTES']
OUTPUT_RESERVE_BYTES = _settings['OUTPUT_RESERVE_BYTES']
CONTROL_TEST_TIMEOUT = _settings['CONTROL_TEST_TIMEOUT']
LORA_FIELD_MAX = _settings['LORA_FIELD_MAX']
LORA_REFERENCE_MAX = _settings['LORA_REFERENCE_MAX']
LORA_SOURCE_MAX = _settings['LORA_SOURCE_MAX']
LORA_ITEM_MAX = _settings['LORA_ITEM_MAX']
LORA_ID_MAX = _settings['LORA_ID_MAX']
LORA_CAPTION_MAX = _settings['LORA_CAPTION_MAX']
LORA_IMAGE_NAME_MAX = _settings['LORA_IMAGE_NAME_MAX']
LORA_SOURCE_PIXELS_MAX = _settings['LORA_SOURCE_PIXELS_MAX']
EXPORT_MIN_SIDE = _settings['EXPORT_MIN_SIDE']
EXPORT_MAX_PIXELS = _settings['EXPORT_MAX_PIXELS']
EXPORT_RATIO_TOLERANCE = _settings['EXPORT_RATIO_TOLERANCE']
MUSE_SERVER_THREADS = _settings['MUSE_SERVER_THREADS']
MUSE_CONNECTION_LIMIT = _settings['MUSE_CONNECTION_LIMIT']
MUSE_CHANNEL_TIMEOUT = _settings['MUSE_CHANNEL_TIMEOUT']
FORGE_OUTPUT_FOLDER = _settings['forge_output_folder']

MUSE_REQUEST_LIMIT = max(
    PROMPT_LIST_REQUEST_LIMIT,
    MANGA_IMAGE_REQUEST_LIMIT,
    MANGA_EXPORT_REQUEST_LIMIT,
    LORA_CROP_REQUEST_LIMIT,
    LORA_SAVE_REQUEST_LIMIT,
)
