"""Add metadata without decoding or changing tensor bytes."""
import json
import os
import re
import shutil
import struct
import tempfile
from pathlib import Path
from datetime import datetime, timezone


def enrich(path, additions):
    temp = None
    try:
        with path.open('rb') as src:
            original = os.fstat(src.fileno())
            size = struct.unpack('<Q', src.read(8))[0]
            if not 0 < size <= min(100_000_000, original.st_size - 8):
                raise ValueError('safetensorsヘッダーが不正です。')
            header = json.loads(src.read(size))
            metadata = header.setdefault('__metadata__', {})
            if not isinstance(metadata, dict):
                raise ValueError('メタデータが不正です。')
            for key, value in additions.items():
                if value is not None and str(value).strip():
                    metadata.setdefault(key, str(value))
            raw = json.dumps(header, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
            raw += b' ' * (-len(raw) % 8)
            if len(raw) > 100_000_000:
                raise ValueError('メタデータが大きすぎます。')
            with tempfile.NamedTemporaryFile(dir=path.parent, suffix='.tmp', delete=False) as dst:
                temp = Path(dst.name)
                dst.write(struct.pack('<Q', len(raw)))
                dst.write(raw)
                shutil.copyfileobj(src, dst, 1024 * 1024)
                dst.flush()
                os.fsync(dst.fileno())
        current = path.stat()
        if (current.st_size, current.st_mtime_ns, current.st_ino) != (original.st_size, original.st_mtime_ns, original.st_ino):
            raise ValueError('LoRAファイルが処理中に変更されました。')
        shutil.copymode(path, temp)
        os.replace(temp, path)
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def saved_file(message, name, forge_root, started):
    # Only the first result belongs to the submitted job, not native queued jobs.
    line = message.splitlines()[0] if message else ''
    match = re.fullmatch(r'(?:Stopped\. )?Successfully created to (.+\.safetensors)', line)
    if not match:
        return None
    path = Path(match.group(1))
    if not path.is_absolute():
        path = forge_root / path
    if not re.fullmatch(re.escape(name) + r'(?:_\d+steps)?(?:_\d+)?', path.stem, re.I):
        raise ValueError('出力ファイル名が学習要求と一致しません。')
    if path.is_symlink() or not path.is_file() or path.stat().st_mtime < started - 2:
        raise ValueError('今回の出力ファイルを確認できません。')
    return path


def additions(path, values, trigger, steps):
    return {
        'modelspec.title': path.stem,
        'modelspec.date': datetime.now(timezone.utc).isoformat(),
        'modelspec.trigger_phrase': trigger,
        'ss_output_name': path.stem,
        'ss_sd_model_name': values['model'],
        'ss_network_dim': values['network rank'],
        'ss_network_alpha': values['network alpha'],
        'ss_learning_rate': values['train learning rate'],
        'ss_optimizer': values['train optimizer'],
        'ss_lr_scheduler': values['train lr scheduler'],
        'ss_max_train_steps': values['train iterations'],
        'ss_steps': steps,
    }
