from flask import Blueprint, request, render_template, send_file, jsonify
from PIL import Image, ImageOps
import io, zipfile, threading
from .object_editor_processing import remove_background

background_bp = Blueprint('background', __name__, url_prefix='/background')
work_lock = threading.Lock()

def selection_mask(size):
    import numpy as np
    if 'selection' not in request.files: return None
    with Image.open(request.files['selection'].stream) as im:
        if im.size != size: raise ValueError('選択範囲のサイズが一致しません。')
        return np.array(im.convert('RGBA'))[:,:,3]>=128

def process(raw, options):
    with Image.open(io.BytesIO(raw)) as source:
        if source.width * source.height > 16000000:
            raise ValueError('最大1600万画素です。')
        image = ImageOps.exif_transpose(source).convert('RGBA')
    blur = int(options.get('blur', 0)); shrink = int(options.get('shrink', 0))
    if not 0 <= blur <= 5 or not 0 <= shrink <= 5:
        raise ValueError('輪郭設定は0～5pxです。')
    with work_lock:
        allowed = selection_mask(image.size)
        if allowed is None:
            result = remove_background(image, blur, shrink, options.get('white') == '1')
        else:
            import cv2 as cv
            import numpy as np
            rgba = np.array(image)
            mask = np.where(allowed & (rgba[:,:,3]>0), cv.GC_PR_FGD, cv.GC_BGD).astype(np.uint8)
            if not np.any(mask%2) or not np.any(mask%2==0): raise ValueError('前景と背景の両方を指定してください。')
            cv.grabCut(cv.cvtColor(rgba[:,:,:3],cv.COLOR_RGB2BGR),mask,None,np.zeros((1,65),np.float64),np.zeros((1,65),np.float64),3,cv.GC_INIT_WITH_MASK)
            rgba[:,:,3] = np.minimum(rgba[:,:,3], (mask%2*255).astype(np.uint8))
            result = remove_background(Image.fromarray(rgba), blur, shrink, options.get('white') == '1')
            alpha = np.array(result.getchannel('A')); alpha[~allowed]=0
            result.putalpha(Image.fromarray(alpha))
    out = io.BytesIO(); result.save(out, 'PNG'); out.seek(0)
    return out

@background_bp.get('/')
def index():
    return render_template('background.html')

@background_bp.post('/api/remove')
def remove():
    try:
        raw = request.files['image'].read(64*1024*1024+1)
        if len(raw)>64*1024*1024: raise ValueError('画像が大きすぎます。')
        return send_file(process(raw, request.form), mimetype='image/png')
    except Exception as e:
        return jsonify(error=str(e)), 400

@background_bp.post('/api/export')
def export():
    import json, tempfile
    from pathlib import Path
    out = None
    try:
        sizes = json.loads(request.form['sizes'])
        files = request.files.getlist('images')
        if not 1<=len(files)<=100 or not 1<=len(sizes)<=12: raise ValueError('画像またはサイズの件数が上限を超えています。')
        parsed = []
        for size in sizes:
            if size == 'original': parsed.append((size,None)); continue
            w,h = map(int,size.split('x'))
            if not 1<=w<=4096 or not 1<=h<=4096: raise ValueError('出力サイズは1～4096pxです。')
            parsed.append((f'{w}x{h}',(w,h)))
        margin = int(request.form.get('margin',0))
        if not 0<=margin<=1000: raise ValueError('余白が不正です。')
        out = tempfile.TemporaryFile()
        used = set()
        with zipfile.ZipFile(out,'w',zipfile.ZIP_STORED) as z:
            for f in files:
                with Image.open(f.stream) as src:
                    if src.width*src.height>16000000: raise ValueError('画像が大きすぎます。')
                    im=src.convert('RGBA')
                stem=Path((f.filename or 'image').replace('\\','/')).stem or 'image'
                stem=''.join(c if c.isalnum() or c in '-_ ' else '_' for c in stem)[:120] or 'image'
                name=stem+'.png'; n=2
                while name.casefold() in used: name=f'{stem}_{n}.png'; n+=1
                used.add(name.casefold())
                for folder, size in dict(parsed).items():
                    result=im
                    if size:
                        w,h=size
                        if min(w,h)<=2*margin: raise ValueError('余白が出力サイズに対して大きすぎます。')
                        box=im.getchannel('A').getbbox()
                        crop=im.crop(box) if box and request.form.get('trim')=='1' else im
                        result=Image.new('RGBA',size)
                        crop=ImageOps.contain(crop,(w-2*margin,h-2*margin),Image.Resampling.LANCZOS)
                        result.paste(crop,((w-crop.width)//2,(h-crop.height)//2))
                    b=io.BytesIO(); result.save(b,'PNG'); z.writestr(folder+'/'+name,b.getvalue())
        out.seek(0)
        return send_file(out,mimetype='application/zip',as_attachment=True,download_name='transparent_images.zip')
    except Exception as e:
        if out: out.close()
        return jsonify(error=str(e)),400

@background_bp.post('/api/refine')
def refine():
    import cv2 as cv
    import numpy as np
    import json
    try:
        def read(name):
            with Image.open(request.files[name].stream) as src:
                if src.width*src.height > 16000000:
                    raise ValueError('画像が大きすぎます。')
                return np.array(ImageOps.exif_transpose(src).convert('RGBA'))
        rgba = read('image'); base = read('base')
        if rgba.shape != base.shape: raise ValueError('画像サイズが一致しません。')
        marks = read('marks')
        if marks.shape != rgba.shape: raise ValueError('指定サイズが一致しません。')
        mask = np.where(base[:,:,3]>=128, cv.GC_PR_FGD, cv.GC_PR_BGD).astype(np.uint8)
        active = marks[:,:,3]>0
        mask[active & (marks[:,:,1]>marks[:,:,0])] = cv.GC_FGD
        mask[active & (marks[:,:,0]>marks[:,:,1])] = cv.GC_BGD
        mask[rgba[:,:,3]==0] = cv.GC_BGD
        allowed = selection_mask((rgba.shape[1],rgba.shape[0]))
        if allowed is not None: mask[~allowed]=cv.GC_BGD
        if not np.any(mask%2) or not np.any(mask%2==0): raise ValueError('前景と背景の両方を指定してください。')
        with work_lock:
            cv.grabCut(cv.cvtColor(rgba[:,:,:3],cv.COLOR_RGB2BGR),mask,None,np.zeros((1,65),np.float64),np.zeros((1,65),np.float64),3,cv.GC_INIT_WITH_MASK)
        alpha=(mask%2*255).astype(np.uint8)
        blur=int(request.form.get('blur',0)); shrink=int(request.form.get('shrink',0))
        if not 0<=blur<=5 or not 0<=shrink<=5: raise ValueError('輪郭設定が不正です。')
        if shrink: alpha=cv.erode(alpha,cv.getStructuringElement(cv.MORPH_ELLIPSE,(2*shrink+1,2*shrink+1)))
        if blur: alpha=cv.GaussianBlur(alpha,(2*blur+1,2*blur+1),0)
        alpha=np.minimum(alpha,rgba[:,:,3]);
        if allowed is not None: alpha[~allowed]=0
        rgba[:,:,3]=alpha
        if request.form.get('white')=='1':
            edge=(alpha>0)&(cv.erode(alpha,np.ones((3,3),np.uint8))<255)
            a=np.maximum(alpha[edge].astype(np.float32)/255,.01)[:,None]
            rgba[:,:,:3][edge]=np.clip((rgba[:,:,:3][edge].astype(np.float32)-255*(1-a))/a,0,255).astype(np.uint8)
        out=io.BytesIO(); Image.fromarray(rgba).save(out,'PNG'); out.seek(0)
        return send_file(out,mimetype='image/png')
    except Exception as e: return jsonify(error=str(e)),400

# Project assets are uploaded separately; a manifest is published only after all
# uploads succeed. Existing projects remain readable until the atomic commit.
import json, os, re, uuid, shutil
from pathlib import Path
from flask import current_app
from send2trash import send2trash
project_lock = threading.RLock()

def project_root():
    p = Path(current_app.root_path) / 'usr-data' / 'background' / 'projects'
    p.mkdir(parents=True, exist_ok=True)
    return p

def project_path(pid):
    if not re.fullmatch(r'[0-9a-f]{32}', pid): raise ValueError('不正なIDです。')
    return project_root() / pid

def asset_name(name):
    if not re.fullmatch(r'[0-9a-f]{32}', name): raise ValueError('不正な画像IDです。')
    return name

def manifest(p):
    return json.loads((p / 'project.json').read_text(encoding='utf-8'))

def project_error(e):
    return jsonify(error=str(e)), 404 if isinstance(e, FileNotFoundError) else 400

@background_bp.get('/api/projects')
def project_list():
    with project_lock:
        items=[]
        for p in project_root().iterdir():
            if p.is_dir() and re.fullmatch(r'[0-9a-f]{32}',p.name) and (p/'project.json').is_file():
                d=manifest(p); items.append(dict(id=p.name,title=d['title']))
        return jsonify(sorted(items,key=lambda x:x['title'].casefold()))

@background_bp.post('/api/projects/stage')
def project_stage():
    with project_lock:
        p=project_root()/('.stage-'+uuid.uuid4().hex); p.mkdir(); (p/'assets').mkdir()
        return jsonify(id=p.name[7:])

def stage_path(sid):
    return project_root()/('.stage-'+asset_name(sid))

@background_bp.put('/api/projects/stage/<sid>/<name>')
def project_upload(sid,name):
    try:
        with project_lock:
            p=stage_path(sid)/'assets'/asset_name(name)
            raw=request.stream.read(64*1024*1024+1)
            if len(raw)>64*1024*1024: raise ValueError('画像が大きすぎます。')
            with Image.open(io.BytesIO(raw)) as im:
                if im.width*im.height>16000000: raise ValueError('最大1600万画素です。')
                im.verify()
            p.write_bytes(raw)
        return jsonify(ok=True)
    except Exception as e: return project_error(e)

@background_bp.delete('/api/projects/stage/<sid>')
def project_abort(sid):
    try:
        with project_lock: shutil.rmtree(stage_path(sid))
        return jsonify(ok=True)
    except Exception as e: return project_error(e)

@background_bp.post('/api/projects/stage/<sid>/commit')
def project_commit(sid):
    try:
        with project_lock:
            s=stage_path(sid); d=request.get_json(); title=d['title'].strip()
            if not title or len(title)>100 or len(d['rows'])>100: raise ValueError('名前または画像件数が不正です。')
            pid=d.get('id') or uuid.uuid4().hex; p=project_path(pid)
            if d.get('id') and not (p/'project.json').is_file(): raise FileNotFoundError('プロジェクトがありません。')
            refs=set()
            for r in d['rows']:
                refs.add(asset_name(r['original']))
                if r.get('result'): refs.add(asset_name(r['result']))
                if r.get('edit'):
                    for k in ('current','applied'): refs.add(asset_name(r['edit'][k]['base']))
            for a in refs:
                if not (s/'assets'/a).is_file() and not (p/'assets'/a).is_file(): raise ValueError('画像データが不足しています。')
            p.mkdir(exist_ok=True); (p/'assets').mkdir(exist_ok=True)
            for a in refs:
                src=s/'assets'/a
                if src.exists():
                    if (p/'assets'/a).exists(): raise ValueError('画像IDが重複しています。')
                    os.replace(src,p/'assets'/a)
            d.update(id=pid,title=title,version=1)
            tmp=p/('manifest-'+uuid.uuid4().hex+'.tmp'); tmp.write_text(json.dumps(d,ensure_ascii=False),encoding='utf-8'); os.replace(tmp,p/'project.json')
            shutil.rmtree(s,ignore_errors=True)
            for a in (p/'assets').iterdir():
                if a.name not in refs:
                    try: a.unlink()
                    except OSError: pass
            return jsonify(id=pid,title=title)
    except Exception as e: return project_error(e)

@background_bp.get('/api/projects/<pid>')
def project_open(pid):
    try:
        with project_lock: return jsonify(manifest(project_path(pid)))
    except Exception as e: return project_error(e)

@background_bp.get('/api/projects/<pid>/assets/<name>')
def project_asset(pid,name):
    try: return send_file(project_path(pid)/'assets'/asset_name(name),mimetype='application/octet-stream',max_age=0)
    except Exception as e: return project_error(e)

@background_bp.delete('/api/projects/<pid>')
def project_trash(pid):
    try:
        with project_lock:
            p=project_path(pid); manifest(p); send2trash(str(p))
        return jsonify(ok=True)
    except Exception as e: return project_error(e)
