import io
import threading
from pathlib import Path

import numpy as np
from flask import Blueprint, current_app, jsonify, request, send_file
from PIL import Image, ImageOps

cleaner_bp = Blueprint('cleaner', __name__, url_prefix='/cleaner')
MODELS = ('big-lama.pt', 'anime-manga-big-lama.pt')
LOCK = threading.Lock()
_cached = None


def models_dir():
    path = Path(current_app.root_path) / 'usr-data' / 'models'
    path.mkdir(parents=True, exist_ok=True)
    return path


@cleaner_bp.get('/api/models')
def models():
    root = models_dir()
    return jsonify(models=[name for name in MODELS if (root / name).is_file()])


def read_image(key, mode):
    raw = request.files[key].read(64 * 1024 * 1024 + 1)
    if len(raw) > 64 * 1024 * 1024:
        raise ValueError('画像が大きすぎます。')
    with Image.open(io.BytesIO(raw)) as im:
        if im.width * im.height > 16000000:
            raise ValueError('最大1600万画素です。')
        return ImageOps.exif_transpose(im).convert(mode)


def inpaint(image, mask, path):
    global _cached
    try:
        import torch
    except ImportError as exc:
        raise ValueError('PyTorchが未導入です。アプリのPython環境にインストールしてください。') from exc
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    key = (str(path), path.stat().st_mtime_ns, device)
    with LOCK, torch.inference_mode():
        if _cached is None or _cached[0] != key:
            _cached = None
            _cached = (key, torch.jit.load(str(path), map_location=device).eval())
        model = _cached[1]
        rgb = np.asarray(image.convert('RGB'))
        m = np.asarray(mask) > 0
        h, w = m.shape
        pad = ((0, (-h) % 8), (0, (-w) % 8))
        a = np.pad(rgb, (*pad, (0, 0)), mode='edge')
        b = np.pad(m, pad, mode='edge')
        x = torch.from_numpy(a.copy()).permute(2, 0, 1).unsqueeze(0).to(device=device, dtype=torch.float32) / 255
        y = torch.from_numpy(b.copy()).unsqueeze(0).unsqueeze(0).to(device=device, dtype=torch.float32)
        out = model(x, y)[0].permute(1, 2, 0).detach().cpu().numpy()[:h, :w]
        out = np.rint(np.clip(out, 0, 1) * 255).astype(np.uint8)
        rgba = np.array(image)
        rgba[m, :3] = out[m]
        rgba[m, 3] = 255
        return Image.fromarray(rgba)


@cleaner_bp.post('/api/inpaint')
def run():
    try:
        name = request.form.get('model')
        if name not in MODELS:
            raise ValueError('対応モデルを選択してください。')
        path = models_dir() / name
        if not path.is_file():
            raise ValueError('モデルが見つかりません。')
        image = read_image('image', 'RGBA')
        mask = read_image('mask', 'L')
        if image.size != mask.size or not mask.getbbox():
            raise ValueError('マスクのサイズまたは除去範囲が不正です。')
        result = inpaint(image, mask, path)
        out = io.BytesIO()
        result.save(out, 'PNG')
        out.seek(0)
        return send_file(out, mimetype='image/png')
    except Exception as exc:
        return jsonify(error=str(exc)), 400
