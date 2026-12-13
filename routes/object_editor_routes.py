from flask import Blueprint, render_template, request, jsonify, send_file
from pathlib import Path
from send2trash import send2trash
import cv2 as cv
import numpy as np
import base64, io, json, uuid, threading, time
from .object_editor_processing import segment, decode

object_editor_bp = Blueprint('object_editor', __name__, url_prefix='/object-editor')
images = {}
lock = threading.RLock()

@object_editor_bp.get('/')
def index():
    return render_template('object_editor.html')

@object_editor_bp.post('/api/image')
def upload():
    try:
        raw = request.files['image'].read(64*1024*1024+1)
        if len(raw)>64*1024*1024: raise ValueError('画像が大きすぎます')
        im = cv.imdecode(np.frombuffer(raw,np.uint8),cv.IMREAD_COLOR)
        if im is None or im.shape[0]*im.shape[1]>16000000: raise ValueError('画像を読み込めません（最大1600万画素）')
        key=uuid.uuid4().hex
        with lock:
            now=time.monotonic()
            for k in list(images):
                if now-images[k][1]>3600: del images[k]
            while len(images)>=32: del images[next(iter(images))]
            images[key]=(im,now)
        return jsonify(id=key)
    except Exception as e: return jsonify(error=str(e)),400

@object_editor_bp.post('/api/segment')
def run():
    try:
        d=request.get_json()
        with lock:
            item=images.get(d['id'])
            if item is None: return jsonify(error='画像登録期限切れ'),410
            images[d['id']]=(item[0],time.monotonic())
        mask=segment(item[0],d['rect'],d['strokes'],d.get('lasso'))
        ok,buf=cv.imencode('.png',mask)
        return send_file(io.BytesIO(buf.tobytes()),mimetype='image/png')
    except Exception as e: return jsonify(error=str(e)),400

# Independent object-editor project storage.
from flask import current_app
from datetime import datetime
import re
import os
import tempfile


def project_folder():
    folder = Path(current_app.root_path) / 'usr-data' / 'object_editor' / 'projects'
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def project_path(name):
    if (not isinstance(name, str) or not name or len(name)>100 or name != name.strip()
            or name.endswith('.') or name in ('.', '..')
            or re.search(r'[<>:"/\\|?*\x00-\x1f]', name)
            or re.fullmatch(r'(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\..*)?', name, re.I)):
        raise ValueError('使用できないプロジェクト名です。')
    path = project_folder() / (name + '.objproj')
    if path.is_symlink():
        raise ValueError('使用できない保存先です。')
    return path


@object_editor_bp.get('/api/projects')
def list_projects():
    with lock:
        items = []
        for p in project_folder().glob('*.objproj'):
            if p.is_symlink() or not p.is_file(): continue
            st = p.stat()
            items.append(dict(name=p.stem, updated_at=datetime.fromtimestamp(st.st_mtime).astimezone().isoformat(), size_bytes=st.st_size))
        return jsonify(projects=sorted(items, key=lambda x:x['updated_at'], reverse=True))


@object_editor_bp.post('/api/projects')
def save_project():
    tmp = None
    try:
        body = request.get_json()
        path = project_path(body.get('name'))
        project = body.get('project')
        if not isinstance(project, dict) or project.get('version') != 1 or not isinstance(project.get('items'), list) or not project['items']:
            raise ValueError('プロジェクト形式が不正です。')
        with lock:
            if path.exists() and body.get('overwrite') is not True:
                return jsonify(error='同名のプロジェクトがあります。'), 409
            with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False) as f:
                tmp = f.name
                json.dump(project, f, ensure_ascii=False, separators=(',', ':'))
            os.replace(tmp, path)
        return jsonify(ok=True, name=path.stem)
    except (ValueError, OSError, TypeError, AttributeError) as e:
        return jsonify(error=str(e)), 400
    finally:
        if tmp and os.path.exists(tmp): os.unlink(tmp)


@object_editor_bp.get('/api/projects/<name>')
def open_project(name):
    try:
        path = project_path(name)
        with lock:
            if not path.is_file(): return jsonify(error='プロジェクトが見つかりません。'), 404
            return jsonify(project=json.loads(path.read_text(encoding='utf-8')))
    except (ValueError, OSError) as e:
        return jsonify(error=str(e)), 400


@object_editor_bp.delete('/api/projects/<name>')
def delete_project(name):
    try:
        path = project_path(name)
        with lock:
            if not path.is_file(): return jsonify(error='プロジェクトが見つかりません。'), 404
            send2trash(str(path))
        return jsonify(ok=True)
    except (ValueError, OSError) as e:
        return jsonify(error=str(e)), 400


@object_editor_bp.post('/api/metadata')
def uploaded_metadata():
    from .viewer_routes import metadata_response
    raw = request.files['image'].read(64*1024*1024+1)
    if len(raw)>64*1024*1024:
        return jsonify(error='画像が大きすぎます'),400
    return metadata_response(io.BytesIO(raw))

@object_editor_bp.post('/api/dilate-mask')
def dilate_mask():
    try:
        radius = int(request.form['radius'])
        raw = request.files['mask'].read(64*1024*1024+1)
        if not 0<=radius<=64 or len(raw)>64*1024*1024: raise ValueError('マスク設定が不正です')
        im = cv.imdecode(np.frombuffer(raw,np.uint8),cv.IMREAD_UNCHANGED)
        if im is None or im.ndim!=3 or im.shape[2]!=4 or im.shape[0]*im.shape[1]>16000000: raise ValueError('マスクが不正です')
        mask = (im[:,:,3]>0).astype(np.uint8)*255
        if radius: mask=cv.dilate(mask,cv.getStructuringElement(cv.MORPH_ELLIPSE,(2*radius+1,2*radius+1)))
        rgba=np.zeros((*mask.shape,4),np.uint8);rgba[:,:,2]=255;rgba[:,:,3]=mask
        ok,buf=cv.imencode('.png',rgba)
        if not ok: raise ValueError('マスク変換失敗')
        return send_file(io.BytesIO(buf.tobytes()),mimetype='image/png')
    except (ValueError,KeyError,cv.error) as e: return jsonify(error=str(e)),400
