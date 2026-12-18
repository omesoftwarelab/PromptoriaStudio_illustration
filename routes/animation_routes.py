from flask import Blueprint, render_template, request, jsonify, send_from_directory, current_app
from pathlib import Path
from send2trash import send2trash
from uuid import uuid4
from concurrent.futures import ThreadPoolExecutor
import subprocess, threading, shutil, math
from .animation_effects import Effects, validate_effects, effect_map

animation_bp = Blueprint('animation', __name__, url_prefix='/animation')
pool = ThreadPoolExecutor(max_workers=1)
jobs = {}
lock = threading.Lock()
MOTIONS = {'swing', 'handheld', 'none', 'dolly', 'bounce', 'fast_in', 'ken_burns', 'pan_up', 'pan_dr', 'zoom_bounce', 'pan_right', 'impact', 'slide_out', 'breathe', 'pulse', 'zoom_in', 'float', 'fast_out', 'pan_dl', 'pan_ur', 'pan_ul', 'orbit', 'zoom_out', 'spin_zoom', 'pan_left', 'slide_in', 'shake', 'sway', 'pan_down', 'rotation'}
TRANSITIONS = {'none','fade','slideleft','slideright','wipeleft','wiperight','circleopen','dissolve','pixelize'}

def root():
    p = Path(current_app.config.get('ANIMATION_DIR', Path(current_app.root_path)/'usr-data'/'animation')).resolve(); p.mkdir(parents=True,exist_ok=True); return p

def asset(p, name):
    if not isinstance(name,str) or Path(name).name != name or not (p/'assets'/name).is_file(): raise ValueError('素材が見つかりません')
    return p/'assets'/name

@animation_bp.get('/')
def index(): return render_template('animation.html')

@animation_bp.post('/effect-map')
def preview_effect_map():
    from flask import Response
    try:
        d=request.get_json(); w,h=map(int,d['size'])
        if not 2<=w<=32768 or not 2<=h<=32768: raise ValueError('画像サイズが不正です。')
        m=effect_map((w,h),validate_effects(d['effects']))
        return Response(m.tobytes(),mimetype='application/octet-stream',headers={'X-Map-Width':str(m.shape[1]),'X-Map-Height':str(m.shape[0])})
    except (ValueError,TypeError,KeyError,OverflowError) as e: return jsonify(error=str(e)),400

@animation_bp.post('/upload')
def upload():
    p=root()/'assets'; p.mkdir(exist_ok=True); result=[]
    for f in request.files.getlist('files'):
        ext=Path(f.filename or '').suffix.lower()
        if ext not in {'.png','.jpg','.jpeg','.webp','.bmp','.mp3','.wav','.m4a','.ogg','.flac'}: continue
        name=uuid4().hex+ext; f.save(p/name); result.append({'id':name,'name':f.filename,'audio':ext in {'.mp3','.wav','.m4a','.ogg','.flac'}})
    return jsonify(result)

@animation_bp.get('/assets/<name>')
def assets(name): return send_from_directory(root()/'assets',name)

@animation_bp.get('/video/<job>')
def video(job): return send_from_directory(root()/job,'output.mp4',conditional=True)

@animation_bp.get('/download/<job>')
def download(job):
    return send_from_directory(root()/job,'output.mp4',as_attachment=True,download_name=(request.args.get('filename', '').replace('\\', '/').rsplit('/', 1)[-1].replace('\r', '').replace('\n', '').replace('\x00', '')[:240] or 'animation.mp4'),conditional=True)

@animation_bp.get('/jobs/<job>')
def status(job):
    with lock: return jsonify(jobs.get(job,{'state':'missing'}))

def update(job, **kw):
    with lock: jobs[job].update(kw)

def frame_schedule(clips, fps, cycles, seed):
    counts=[]; ends=[]; total=0
    for _ in range(cycles):
        for c in clips:
            duration=c['duration']
            if c.get('randomDuration',False):
                seed=(seed*1664525+1013904223)&0xffffffff
                duration*=1+(seed/4294967296*2-1)*c.get('randomRange',30)/100
            n=max(1,math.floor(duration*fps+0.5)); counts.append(n); total+=n; ends.append(total)
    return counts,ends

def run(job,p,data,ffmpeg):
    from PIL import Image, ImageOps, ImageFilter
    from functools import lru_cache
    from bisect import bisect_right
    folder=p/job
    try:
        folder.mkdir(); update(job,state='running')
        w,h=data['size']; fps=data['fps']; clips=data['clips']
        counts,ends=frame_schedule(clips,fps,data['cycles'],data['timingSeed'])
        frames=ends[-1]; total=frames/fps
        @lru_cache(maxsize=8)
        def picture(i):
            c=clips[i]
            with Image.open(asset(p,c['id'])) as src: im=ImageOps.exif_transpose(src).convert('RGB')
            if c['fit']=='fill': return ImageOps.fit(im,(w,h),Image.Resampling.LANCZOS)
            bg=ImageOps.fit(im,(w,h)).filter(ImageFilter.GaussianBlur(18)) if c['fit']=='blur' else Image.new('RGB',(w,h))
            fg=ImageOps.contain(im,(w,h),Image.Resampling.LANCZOS); bg.paste(fg,((w-fg.width)//2,(h-fg.height)//2)); return bg
        config=data['effects']; effects=Effects((w,h),config,picture(0)) if config['replace'] or config['drift'] else None
        def weights(t):
            t=max(0,min(frames-1,t)); k=bisect_right(ends,t); i=k%len(clips); n=counts[k]; local=t-(ends[k-1] if k else 0)
            # Blend only near the end of each clip, never shorten its duration.
            span=min(n,max(1,round(fps*.12*data['blend']/100)))
            alpha=(local-(n-span)+1)/(span+1)*data['blend']/100 if data['interpolate'] and local>=n-span and t<frames-1 and k<len(counts)-1 else 0
            return {i:1.0} if not alpha or len(clips)==1 else {i:1-alpha,(i+1)%len(clips):alpha}
        enc=['-c:v','h264_nvenc','-preset','p1'] if data['encoder']=='nvenc' else ['-c:v','libx264','-preset','ultrafast','-crf','20']
        args=['-f','rawvideo','-pixel_format','rgb24','-video_size',f'{w}x{h}','-framerate',str(fps),'-i','pipe:0']; extra=['-an']
        if data.get('audio'):
            fi,fo=(min(total,data[k]) for k in ('fade_in','fade_out'))
            if fi+fo>total: fi,fo=fi*total/(fi+fo),fo*total/(fi+fo)
            af=[f'atrim=start={data["audio_start"]}', 'asetpts=PTS-STARTPTS',f'volume={data["volume"]}']
            if fi: af.append(f'afade=t=in:st=0:d={fi}')
            if fo: af.append(f'afade=t=out:st={total-fo}:d={fo}')
            args+=['-stream_loop','-1','-i',str(asset(p,data['audio']))]; extra=['-map','1:a:0','-af',','.join(af),'-c:a','aac']
        with open(folder/'ffmpeg.log','w+b') as log:
            proc=subprocess.Popen([ffmpeg,'-hide_banner','-loglevel','error','-y',*args,'-map','0:v:0',*extra,*enc,'-pix_fmt','yuv420p','-tag:v','avc1','-movflags','+faststart','-t',str(total),str(folder/'output.mp4')],stdin=subprocess.PIPE,stderr=log)
            try:
                last=None; raw=None
                for t in range(frames):
                    mix={}; b=data['blurStrength']/100*.5 if data['blur'] else 0
                    for offset,factor in ((0,1-b),(-1,b/2),(1,b/2)):
                        if factor:
                            for i,v in weights(t+offset).items(): mix[i]=mix.get(i,0)+v*factor
                    key=tuple(sorted(mix.items()))
                    if key!=last:
                        im=None; mass=0
                        for i,v in key:
                            if v<=0: continue
                            mass+=v; im=picture(i) if im is None else Image.blend(im,picture(i),v/mass)
                        raw=im.tobytes(); last=key
                    if effects: raw=effects.frame(im,t/fps).tobytes()
                    proc.stdin.write(raw)
                    if t%max(1,fps)==0: update(job,progress=int(99*t/frames))
                proc.stdin.close()
                if proc.wait(): raise RuntimeError('FFmpeg出力失敗')
            except Exception:
                proc.kill(); proc.wait(); log.seek(0); detail=log.read().decode('utf-8',errors='replace');
                if detail: raise RuntimeError(detail[-4000:])
                raise
        update(job,state='done',progress=100)
    except Exception as e: update(job,state='error',error=str(e))

@animation_bp.post('/render')
def render():
    try:
        p=root(); d=request.get_json(); d['effects']=validate_effects(d.get('effects',{})); clips=d['clips']; assert isinstance(clips,list) and len(clips)>=1
        sizes={'16:9':(1920,1080),'9:16':(1080,1920),'1:1':(1080,1080),'4:3':(1440,1080),'3:4':(1080,1440),'16:9_hd':(1280,720),'9:16_hd':(720,1280),'3:2':(1620,1080),'4:5':(1080,1350),'2:3':(1080,1620)}
        ratio=d['ratio']
        if ratio in sizes: w,h=sizes[ratio]
        else:
            import re
            if not isinstance(ratio,str) or not re.fullmatch(r'[0-9]{1,5}x[0-9]{1,5}',ratio): raise ValueError('出力サイズが不正です。')
            w,h=map(int,ratio.split('x'))
            if min(w,h)<2 or w%2 or h%2: raise ValueError('出力サイズは正の偶数にしてください。')
            # Restrict custom output sizes to actual project image dimensions.
            from PIL import Image, ImageOps
            candidates=set()
            for c in clips:
                with Image.open(asset(p,c['id'])) as im:
                    x,y=ImageOps.exif_transpose(im).size
                    candidates.add((x+x%2,y+y%2))
            for a in d.get('assets',[]):
                with Image.open(asset(p,a['id'])) as im:
                    x,y=ImageOps.exif_transpose(im).size
                    candidates.add((x+x%2,y+y%2))
            if (w,h) not in candidates: raise ValueError('素材に対応しない出力サイズです。')
        # Preserve exact aspect ratio and even dimensions for yuv420p.
        g=math.gcd(w,h); rw,rh=w//g,h//g
        scale=max(2,2*round(g/6))
        d['size']=(rw*scale,rh*scale) if d.get('preview') else (w,h)
        assert d['encoder'] in {'cpu','nvenc'}; d['volume']=float(d.get('volume',0.8)); assert 0<=d['volume']<=2
        d['audio_start']=float(d.get('audio_start',0)); assert math.isfinite(d['audio_start']) and 0<=d['audio_start']<=86400
        for k in ('fade_in','fade_out'):
            d[k]=float(d.get(k,0)); assert 0<=d[k]<=60
        d['fps']=int(d.get('fps',30)); assert d['fps'] in (24,30,60)
        d['cycles']=int(d.get('cycles',1)); assert 1<=d['cycles']<=1000
        for k in ('blend','blurStrength'):
            d[k]=float(d.get(k,0)); assert 0<=d[k]<=100
        for k in ('interpolate','blur'): d[k]=bool(d.get(k,False))
        d['timingSeed']=int(d.get('timingSeed',0)); assert 0<=d['timingSeed']<=0xffffffff
        for c in clips:
            c['randomDuration']=bool(c.get('randomDuration',False)); c['randomRange']=float(c.get('randomRange',30)); assert 0<=c['randomRange']<=90
            asset(p,c['id']); c['duration']=float(c['duration']); assert 0<c['duration']<=60 and c['fit'] in {'fit','fill','blur'}
        if d.get('audio'): asset(p,d['audio'])
        ffmpeg=current_app.config.get('SLIDESHOW_FFMPEG','ffmpeg'); job=uuid4().hex
        with lock: jobs[job]={'state':'queued','progress':0}
        pool.submit(run,job,p,d,ffmpeg); return jsonify(job=job)
    except Exception as e: return jsonify(error=str(e) or '設定値が不正です。トランジションは隣接クリップの半分以下にしてください。'),400

# Project persistence
import json, re, os

def project_dir():
    p = root() / 'projects'
    p.mkdir(exist_ok=True)
    return p

def project_path(name):
    if not isinstance(name, str) or not 1 <= len(name) <= 100 or name != name.strip() or name.endswith('.') or re.search(r'[<>:"/\\|?*\x00-\x1f]', name) or name in ('.','..') or re.fullmatch(r'(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?',name,re.I):
        raise ValueError('使用できないプロジェクト名です。')
    return project_dir() / (name + '.animproj')

@animation_bp.get('/projects')
def list_projects():
    return jsonify(projects=sorted(p.stem for p in project_dir().glob('*.animproj') if p.is_file()))

@animation_bp.post('/projects/save')
def save_project():
    try:
        d=request.get_json(); p=project_path(d['name']); state=d['state']
        if not isinstance(state,dict) or not isinstance(state.get('clips'),list) or not isinstance(state.get('assets'),list): raise ValueError('プロジェクト形式が不正です。')
        for a in state['assets']+state['clips']+([state['audio']] if state.get('audio') else []): asset(root(),a['id'])
        with lock:
            if p.exists() and not d.get('overwrite'): return jsonify(error='同名のプロジェクトがあります。'),409
            tmp=p.with_name(uuid4().hex+'.tmp')
            try:
                tmp.write_text(json.dumps(state,ensure_ascii=False,indent=2),encoding='utf-8'); os.replace(tmp,p)
            finally: tmp.unlink(missing_ok=True)
        return jsonify(ok=True)
    except (ValueError,KeyError,TypeError,OSError) as e: return jsonify(error=str(e)),400

@animation_bp.post('/projects/open')
def open_project():
    try:
        p=project_path(request.get_json()['name']); state=json.loads(p.read_text(encoding='utf-8'))
        for a in state['assets']+state['clips']+([state['audio']] if state.get('audio') else []): asset(root(),a['id'])
        return jsonify(state=state)
    except (ValueError,KeyError,TypeError,OSError) as e: return jsonify(error=str(e)),400

@animation_bp.post('/projects/delete')
def delete_project():
    try:
        with lock: send2trash(str(project_path(request.get_json()['name'])))
        return jsonify(ok=True)
    except (ValueError,KeyError,TypeError,OSError) as e: return jsonify(error=str(e)),400
