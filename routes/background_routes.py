from flask import Blueprint, request, render_template, send_file, jsonify
from PIL import Image, ImageOps
import io, zipfile, threading
from .object_editor_processing import remove_background

background_bp = Blueprint('background', __name__, url_prefix='/background')
work_lock = threading.Lock()

def process(raw, options):
    with Image.open(io.BytesIO(raw)) as source:
        if source.width * source.height > 16000000:
            raise ValueError('最大1600万画素です。')
        image = ImageOps.exif_transpose(source).convert('RGBA')
    blur = int(options.get('blur', 0)); shrink = int(options.get('shrink', 0))
    if not 0 <= blur <= 5 or not 0 <= shrink <= 5:
        raise ValueError('輪郭設定は0～5pxです。')
    with work_lock:
        result = remove_background(image, blur, shrink, options.get('white') == '1')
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
