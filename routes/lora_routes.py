import io
import json
import re
import shutil
import tempfile
import threading
import zipfile
from pathlib import Path
from send2trash import send2trash

from flask import Blueprint, current_app, jsonify, render_template, request, send_file
from PIL import Image, ImageOps

lora_bp = Blueprint('lora', __name__, url_prefix='/lora')
LOCK = threading.RLock()


def root():
    p = Path(current_app.root_path) / 'usr-data' / 'lora'
    p.mkdir(parents=True, exist_ok=True)
    return p


def title_of(value):
    if not isinstance(value, str) or not value or len(value) > 100 or value != value.strip() or value.endswith('.') or value in ('.', '..') or re.search(r'[<>:"/\\|?*\x00-\x1f]', value) or re.fullmatch(r'(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?', value, re.I):
        raise ValueError('使用できないタイトルです。')
    return value


def read_image(upload):
    with Image.open(upload) as im:
        im.load()
        return ImageOps.exif_transpose(im).convert('RGBA')


# TrainTrain対応の基準解像度
OUTPUT_SIZES = (512, 768, 1024)

# 対応するアスペクト比
OUTPUT_RATIOS = (
    (1, 1),
    (1, 2),
    (2, 1),
    (3, 4),
    (4, 3),
)

ALLOWED_OUTPUTS = {
    (
        size * rw // max(rw, rh),
        size * rh // max(rw, rh),
    )
    for size in OUTPUT_SIZES
    for rw, rh in OUTPUT_RATIOS
}


def create_training_image(im, rect, output=None):
    x, y, w, h = (
        int(rect[k])
        for k in ('x', 'y', 'w', 'h')
    )

    if (
        min(x, y) < 0
        or min(w, h) < 1
        or x + w > im.width
        or y + h > im.height
    ):
        raise ValueError(
            'トリミング範囲が不正です。'
        )

    cropped = im.crop(
        (x, y, x + w, y + h)
    )

    # 旧形式のプロジェクトとの互換性
    if output is None:
        return cropped

    ow, oh = (
        int(output[k])
        for k in ('w', 'h')
    )

    if (ow, oh) not in ALLOWED_OUTPUTS:
        raise ValueError(
            '対応していない出力解像度です。'
        )

    # アスペクト比の変形を禁止
    if w * oh != h * ow:
        raise ValueError(
            'トリミング範囲と出力画像の比率が一致しません。'
        )

    if cropped.size == (ow, oh):
        return cropped

    return cropped.resize(
        (ow, oh),
        resample=Image.Resampling.LANCZOS
    )


@lora_bp.get('/')
def index():
    return render_template('lora_editor.html')


@lora_bp.post('/api/metadata')
def metadata():
    try:
        with Image.open(request.files['image']) as im:
            raw = im.info.get('parameters', '')
            positive = re.split(r'\n(?:Negative prompt:|Steps:)', raw, maxsplit=1)[0].strip() if isinstance(raw, str) else ''
        return jsonify(positive=positive)
    except Exception as e:
        return jsonify(error=str(e)), 400


@lora_bp.post('/api/crop')
def crop_image():
    try:
        im = read_image(
            request.files['image']
        )

        rect = json.loads(
            request.form['rect']
        )

        output = json.loads(
            request.form['output']
        )

        result = create_training_image(
            im,
            rect,
            output
        )

        buf = io.BytesIO()

        result.save(
            buf,
            format='PNG'
        )

        buf.seek(0)

        return send_file(
            buf,
            mimetype='image/png'
        )

    except Exception as e:
        return jsonify(error=str(e)), 400


@lora_bp.get('/api/projects')
def projects():
    return jsonify(projects=sorted(p.stem for p in root().glob('*.loraproj') if p.is_file()))


@lora_bp.get('/api/open')
def open_project():
    try:
        name = title_of(request.args.get('title'))
        with LOCK:
            with zipfile.ZipFile(root() / (name + '.loraproj')) as z:
                data = json.loads(z.read('project.json'))
                if data.get('version') != 1:
                    raise ValueError('未対応のプロジェクト形式です。')
                import base64
                for item in data['references'] + data['sources']:
                    item['url'] = 'data:image/png;base64,' + base64.b64encode(z.read(item['file'])).decode('ascii')
        return jsonify(data)
    except Exception as e:
        return jsonify(error=str(e)), 400


@lora_bp.post('/api/save')
def save():
    try:
        data = json.loads(request.form['project'])
        name = title_of(data['title'])
        data.pop('common', None)
        data['version'] = 1
        base = root()
        with LOCK, tempfile.TemporaryDirectory(dir=base) as tmp:
            stage = Path(tmp)
            dataset = stage / 'dataset'
            dataset.mkdir()
            archive = stage / 'project.zip'
            sources = {}
            with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as z:
                for group in ('references', 'sources'):
                    for i, item in enumerate(data[group]):
                        key = f'{group}_{i}'
                        im = read_image(request.files[key])
                        if group == 'sources':
                            sources[item['id']] = im
                        buf = io.BytesIO(); im.save(buf, format='PNG')
                        item['file'] = key + '.png'
                        item.pop('url', None)
                        z.writestr(item['file'], buf.getvalue())

                for i, item in enumerate(data['items'], 1):
                    im = sources[item['sourceId']]

                    stem = f'{i:03d}'

                    result = create_training_image(
                        im,
                        item['rect'],
                        item.get('output')
                    )

                    result.save(
                        dataset / (stem + '.png')
                    )
                    
                    caption = ', '.join(s.strip().strip(',').strip() for s in (data['trigger'], item['caption']) if s.strip().strip(',').strip())
                    (dataset / (stem+'.txt')).write_text(caption, encoding='utf-8')
                
                z.writestr('project.json', json.dumps(data, ensure_ascii=False))

            dest = base / name
            proj = base / (name + '.loraproj')
            if dest.is_symlink() or proj.is_symlink() or (dest.exists() and not dest.is_dir()):
                raise ValueError('保存先が不正です。')
            if dest.exists() and not proj.is_file():
                raise ValueError('同名の管理対象外フォルダがあります。')
            if dest.exists() and any(not p.is_file() or p.is_symlink() or not re.fullmatch(r'\d{3,}\.(png|txt)', p.name) for p in dest.iterdir()):
                raise ValueError('保存先に管理対象外のファイルがあります。')
            old_dir, old_proj = stage/'old_dataset', stage/'old_project'
            moved_dir = moved_proj = new_dir = new_proj = False
            try:
                if dest.exists():
                    dest.rename(old_dir); moved_dir = True
                if proj.exists():
                    proj.rename(old_proj); moved_proj = True
                dataset.rename(dest); new_dir = True
                archive.rename(proj); new_proj = True
            except Exception:
                if new_dir: shutil.rmtree(dest)
                if new_proj: proj.unlink()
                if moved_dir: old_dir.rename(dest)
                if moved_proj: old_proj.rename(proj)
                raise
        return jsonify(ok=True)
    except Exception as e:
        return jsonify(error=str(e)), 400


@lora_bp.post('/api/delete')
def delete_project():
    try:
        name = title_of((request.get_json(silent=True) or {}).get('title'))
        with LOCK:
            base = root()
            proj = base / (name + '.loraproj')
            folder = base / name
            if proj.is_symlink() or not proj.is_file():
                raise ValueError('プロジェクトが見つかりません。')
            if folder.is_symlink() or (folder.exists() and not folder.is_dir()):
                raise ValueError('学習データの保存先が不正です。')
            if folder.exists() and any(not p.is_file() or p.is_symlink() or not re.fullmatch(r'\d{3,}\.(png|txt)', p.name) for p in folder.iterdir()):
                raise ValueError('学習データフォルダに管理対象外のファイルがあります。')
            if folder.exists():
                send2trash(str(folder))
            try:
                send2trash(str(proj))
            except Exception as e:
                raise ValueError('プロジェクトをごみ箱に移動できませんでした。学習データは既に移動されている場合があります。: ' + str(e)) from e
        return jsonify(ok=True)
    except Exception as e:
        return jsonify(error=str(e)), 400


@lora_bp.get('/api/download')
def download():
    try:
        name = title_of(request.args.get('title'))
        buf = io.BytesIO()
        with LOCK:
            folder = root()/name
            if not (root()/(name+'.loraproj')).is_file() or not folder.is_dir() or folder.is_symlink():
                raise ValueError('保存済みデータがありません。')
            with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
                for p in sorted(folder.iterdir()):
                    if p.is_file() and not p.is_symlink() and re.fullmatch(r'\d{3,}\.(png|txt)', p.name):
                        z.write(p, f'{name}/{p.name}')
        buf.seek(0)
        return send_file(buf, mimetype='application/zip', as_attachment=True, download_name=name+'.zip')
    except Exception as e:
        return jsonify(error=str(e)), 400
