from flask import Blueprint, render_template, request, jsonify, send_from_directory, current_app
from pathlib import Path
from send2trash import send2trash
from uuid import uuid4
from concurrent.futures import ThreadPoolExecutor
import subprocess, threading, shutil, math

slideshow_bp = Blueprint('slideshow', __name__, url_prefix='/slideshow')
pool = ThreadPoolExecutor(max_workers=1)
jobs = {}
lock = threading.Lock()
MOTIONS = {'swing', 'handheld', 'none', 'dolly', 'bounce', 'fast_in', 'ken_burns', 'pan_up', 'pan_dr', 'zoom_bounce', 'pan_right', 'impact', 'slide_out', 'breathe', 'pulse', 'zoom_in', 'float', 'fast_out', 'pan_dl', 'pan_ur', 'pan_ul', 'orbit', 'zoom_out', 'spin_zoom', 'pan_left', 'slide_in', 'shake', 'sway', 'pan_down', 'rotation'}
TRANSITIONS = {'none','fade','slideleft','slideright','wipeleft','wiperight','circleopen','dissolve','pixelize'}

def root():
    p = Path(current_app.config.get('SLIDESHOW_DIR', Path(current_app.root_path)/'usr-data'/'slideshow')).resolve(); p.mkdir(parents=True,exist_ok=True); return p

def asset(p, name):
    if not isinstance(name,str) or Path(name).name != name or not (p/'assets'/name).is_file(): raise ValueError('素材が見つかりません')
    return p/'assets'/name

@slideshow_bp.get('/')
def index(): return render_template('slideshow.html')

def video_info(path, ffmpeg):
    # Use the configured FFmpeg, without requiring a separate FFprobe install.
    proc = subprocess.run([ffmpeg, '-hide_banner', '-i', str(path)], capture_output=True, text=True, encoding='utf-8', errors='replace')
    match = re.search(r'Duration: (\d+):(\d+):(\d+(?:\.\d+)?)', proc.stderr)
    if not match or not re.search(r'Stream .*Video:', proc.stderr):
        raise ValueError('MP4の動画情報を取得できません。')
    h, m, sec = map(float, match.groups())
    duration = h*3600+m*60+sec
    if duration <= 0: raise ValueError('動画の長さが不正です。')
    return duration

@slideshow_bp.post('/upload')
def upload():
    p=root()/'assets'; p.mkdir(exist_ok=True); result=[]
    for f in request.files.getlist('files'):
        ext=Path(f.filename or '').suffix.lower()
        if ext not in {'.png','.jpg','.jpeg','.webp','.bmp','.mp4','.mp3','.wav','.m4a','.ogg','.flac'}: continue
        name=uuid4().hex+ext; f.save(p/name)
        item={'id':name,'name':f.filename,'audio':ext in {'.mp3','.wav','.m4a','.ogg','.flac'}}
        if ext=='.mp4':
            ffmpeg=current_app.config.get('SLIDESHOW_FFMPEG','ffmpeg')
            thumb=p/(name+'.jpg')
            try:
                item.update(video=True, video_duration=video_info(p/name,ffmpeg))
                subprocess.run([ffmpeg,'-hide_banner','-loglevel','error','-y','-i',str(p/name),'-map','0:v:0','-frames:v','1','-vf','scale=320:-2',str(thumb)],check=True,capture_output=True)
            except Exception as e:
                (p/name).unlink(missing_ok=True); thumb.unlink(missing_ok=True)
                return jsonify(error=f'MP4読み込み失敗: {e}'),400
        result.append(item)
    return jsonify(result)

@slideshow_bp.get('/assets/<name>')
def assets(name): return send_from_directory(root()/'assets',name)

@slideshow_bp.get('/video/<job>')
def video(job): return send_from_directory(root()/job,'output.mp4',conditional=True)

@slideshow_bp.get('/download/<job>')
def download(job):
    return send_from_directory(root()/job,'output.mp4',as_attachment=True,download_name=(request.args.get('filename', '').replace('\\', '/').rsplit('/', 1)[-1].replace('\r', '').replace('\n', '').replace('\x00', '')[:240] or 'slideshow.mp4'),conditional=True)

@slideshow_bp.get('/jobs/<job>')
def status(job):
    with lock: return jsonify(jobs.get(job,{'state':'missing'}))

def update(job, **kw):
    with lock: jobs[job].update(kw)

def motion_progress(c, frame, n):
    if 'motion_duration' in c:
        raw=f'({frame}/({30*float(c["motion_duration"])}))'
    else:
        speed=float(c.get('speed',50))/50
        raw=f'({frame}*{speed}/{max(n-1,1)})'
    p=f'mod({raw},1)' if c.get('repeat',False) else f'min(1,{raw})'
    ease=c.get('ease','linear')
    return {'in':f'({p})^2','out':f'1-(1-({p}))^2','in_out':f'(1-cos(PI*({p})))/2'}.get(ease,p)


def motion_filter(c,n):
    m=c['motion']; a=float(c.get('strength',30))/100; p=motion_progress(c,'on',n); r=motion_progress(c,'n',n)
    wave=f'sin(2*PI*({p}))'; cos=f'cos(2*PI*({p}))'; z='1'; fx='0.5'; fy='0.5'; angle=None
    amp=2*a/3
    if m=='zoom_in': z=f'1+{amp}*({p})'
    elif m=='zoom_out': z=f'1+{amp}*(1-({p}))'
    elif m.startswith('pan_') or m=='ken_burns':
        z=f'1+{amp}' if m!='ken_burns' else f'1+{amp}*(0.5+({p}))'
        if m in {'pan_left','pan_ul','pan_dl'}: fx=f'1-({p})'
        if m in {'pan_right','pan_ur','pan_dr','ken_burns'}: fx=p
        if m in {'pan_up','pan_ul','pan_ur'}: fy=f'1-({p})'
        if m in {'pan_down','pan_dl','pan_dr','ken_burns'}: fy=p
    elif m in {'float','sway','orbit','shake','bounce','handheld','impact'}:
        z=f'1+{amp}'
        if m in {'float','orbit'}: fy=f'0.5+0.5*({wave})'
        if m=='sway': fx=f'0.5+0.5*({wave})'
        if m=='orbit': fx=f'0.5+0.5*({cos})'
        if m=='bounce': fy=f'1-abs({wave})'
        if m in {'shake','handheld','impact'}:
            decay=f'(1-({p}))' if m=='impact' else '1'
            fx=f'0.5+0.45*sin(PI*{18 if m=="shake" else 11}*({p}))*{decay}'
            fy=f'0.5+0.45*sin(PI*15*({p}))*{decay}'
        if m=='handheld': angle=f'{a*0.06}*sin(PI*7*({r}))'
    elif m in {'pulse','breathe'}: z=f'1+{amp*(0.25 if m=="breathe" else 1)}*(1-({cos}))/2'
    elif m in {'fast_in','fast_out','dolly','zoom_bounce','spin_zoom'}:
        q=(p if 'motion_duration' in c else f'min(1,4*({p}))') if m.startswith('fast') else f'(1-cos(PI*({p})))/2' if m=='dolly' else p
        if m=='fast_out': q=f'1-({q})'
        if m=='zoom_bounce': q=f'({p})+0.45*sin(PI*({p}))'
        z=f'1+{amp}*({q})'
        if m=='spin_zoom': angle=f'{a*0.35}*({r})'
    elif m=='swing': angle=f'{a*0.35}*sin(2*PI*({r}))'
    elif m=='rotation': angle=f'{a*2*math.pi}*({r})' if a else None
    return z,f'(iw-iw/zoom)*({fx})',f'(ih-ih/zoom)*({fy})',angle


def run(job,p,data,ffmpeg):
    folder=p/job; folder.mkdir(); update(job,state='running')
    try:
        w,h=data['size']; fps=30; clips=data['clips']; encoder=data['encoder']; durations=[round(float(c['duration'])*fps)/fps for c in clips]
        def call(args):
            proc=subprocess.run([ffmpeg,'-hide_banner','-loglevel','error','-y',*args],capture_output=True,text=True,encoding='utf-8',errors='replace');
            if proc.returncode: raise RuntimeError(proc.stderr[-4000:])
        enc=['-c:v','h264_nvenc','-preset','p1'] if encoder=='nvenc' else ['-c:v','libx264','-preset','ultrafast','-crf','20']
        for i,c in enumerate(clips):
            n=round(durations[i]*fps)
            z,x,y,angle = motion_filter(c,n)
            W,H=w*2,h*2
            fit=c['fit']; base=f'scale={W}:{H}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2,setsar=1' if fit=='fit' else f'scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},setsar=1'
            if fit=='blur': base=f'split[bg][fg];[bg]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},gblur=sigma=35[b];[fg]scale={W}:{H}:force_original_aspect_ratio=decrease:force_divisible_by=2[f];[b][f]overlay=(W-w)/2:(H-h)/2,setsar=1'
            is_video=Path(c['id']).suffix.lower()=='.mp4'
            if is_video:
                start,end=c['video_start'],c['video_end']
                prefix=f'trim=start={start}:end={end},setpts=PTS-STARTPTS,fps={fps},tpad=stop_mode=clone:stop_duration={durations[i]},trim=end_frame={n},setpts=PTS-STARTPTS'
                base=prefix+','+base
            vf=f'{base},zoompan=z=\'{z}\':x=\'{x}\':y=\'{y}\':d={1 if is_video else n}:s={w}x{h}:fps={fps},format=yuv420p,setsar=1'
            if angle:
                factor = math.hypot(w,h)/min(w,h) if c['motion']=='rotation' else 1+0.35*max(w/h,h/w)*float(c.get('strength',30))/100
                rw,rh=math.ceil(w*factor/2)*2,math.ceil(h*factor/2)*2
                vf += f",scale={rw}:{rh},rotate=angle='{angle}':fillcolor=black,crop={w}:{h},setsar=1"
            if c['motion'] in {'slide_in','slide_out'}:
                q = motion_progress(c, 'n', n)
                shift = f"(1-({q}))" if c['motion']=='slide_in' else q
                direction = -1 if c['motion']=='slide_in' else 1
                vf += f",pad={w*3}:{h}:{w}:0,crop={w}:{h}:x='{w}+({direction})*{w}*({shift})*{float(c.get('strength',30))/100}':y=0"
            call(['-filter_complex_threads','1','-i',str(asset(p,c['id'])),'-filter_complex',f'[0:v]{vf}[v]','-map','[v]','-frames:v',str(n),*enc,str(folder/f'{i}.mp4')]); update(job,progress=round(75*(i+1)/len(clips)))
        args=[]; filters=[]; total=durations[0]; prev='v0'
        for i in range(len(clips)):
            args+=['-i',str(folder/f'{i}.mp4')]; filters.append(f'[{i}:v]fps=30,settb=1/30,setpts=PTS-STARTPTS,format=yuv420p,setsar=1[v{i}]')
        for i in range(1,len(clips)):
            c=clips[i-1]; tr=c['transition']; d=round(float(c['transition_duration'])*fps)/fps if tr!='none' else 0; out=f'm{i}'
            if d: filters.append(f'[{prev}][v{i}]xfade=transition={tr}:duration={d}:offset={total-d}[{out}]')
            else: filters.append(f'[{prev}][v{i}]concat=n=2:v=1:a=0,settb=1/30[{out}]')
            total+=durations[i]-d; prev=out
        audio=data.get('audio'); extra=['-an']
        if audio:
            fi,fo=(min(total,float(data.get(k,0))) for k in ('fade_in','fade_out'))
            if fi+fo>total: fi,fo=fi*total/(fi+fo),fo*total/(fi+fo)
            af=[f'atrim=start={data.get("audio_start",0):.9f}','asetpts=PTS-STARTPTS',f'volume={data["volume"]}']
            if fi: af.append(f'afade=t=in:st=0:d={fi:.9f}')
            if fo: af.append(f'afade=t=out:st={max(0,total-fo):.9f}:d={fo:.9f}')
            args+=['-stream_loop','-1','-i',str(asset(p,audio))]; extra=['-map',f'{len(clips)}:a:0','-af',','.join(af),'-c:a','aac','-t',str(total)]
        call([*args,'-filter_complex_threads','1','-filter_complex',';'.join(filters),'-map',f'[{prev}]',*extra,*enc,'-pix_fmt','yuv420p','-profile:v','high','-tag:v','avc1','-movflags','+faststart',str(folder/'output.mp4')]); update(job,state='done',progress=100)
    except Exception as e: update(job,state='error',error=str(e))
    finally:
        for f in folder.glob('*.mp4'):
            if f.name!='output.mp4': f.unlink(missing_ok=True)

@slideshow_bp.post('/render')
def render():
    try:
        p=root(); d=request.get_json(); clips=d['clips']; assert 1<=len(clips)<=60
        sizes={'16:9':(1920,1080),'9:16':(1080,1920),'1:1':(1080,1080),'4:3':(1440,1080),'3:4':(1080,1440),'16:9_hd':(1280,720),'9:16_hd':(720,1280),'3:2':(1620,1080),'4:5':(1080,1350),'2:3':(1080,1620)}
        w,h=sizes[d['ratio']]
        # Preserve exact aspect ratio and even dimensions for yuv420p.
        g=math.gcd(w,h); rw,rh=w//g,h//g
        scale=max(2,2*round(g/6))
        d['size']=(rw*scale,rh*scale) if d.get('preview') else (w,h)
        assert d['encoder'] in {'cpu','nvenc'}; d['volume']=float(d.get('volume',0.8)); assert 0<=d['volume']<=2
        d['audio_start']=float(d.get('audio_start',0)); assert math.isfinite(d['audio_start']) and 0<=d['audio_start']<=86400
        for k in ('fade_in','fade_out'):
            d[k]=float(d.get(k,0)); assert 0<=d[k]<=60
        for i,c in enumerate(clips):
            path=asset(p,c['id']);
            if path.suffix.lower()=='.mp4':
                length=video_info(path,current_app.config.get('SLIDESHOW_FFMPEG','ffmpeg'))
                start=float(c.get('video_start',0)); end=float(c.get('video_end',length))
                if not 0<=start<end<=length+0.001 or end-start<min(length,1/30): raise ValueError('動画の開始・終了時間が不正です。')
                c.update(video_start=start,video_end=min(end,length))
            assert c['motion'] in MOTIONS and c['transition'] in TRANSITIONS and c['fit'] in {'fit','fill','blur'}; assert 1<=float(c['duration'])<=60; assert 0.1<=float(c['transition_duration'])<=3
            assert 0<=float(c.get('strength',30))<=100
            if 'motion_duration' in c: assert 0.1<=float(c['motion_duration'])<=3000
            else: assert 1<=float(c.get('speed',50))<=100
            assert c.get('ease','linear') in {'linear','in','out','in_out'} and isinstance(c.get('repeat',False),bool)
            if i<len(clips)-1 and c['transition']!='none': assert float(c['transition_duration'])<=min(float(c['duration']),float(clips[i+1]['duration']))/2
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
    return project_dir() / (name + '.slideproj')

@slideshow_bp.get('/projects')
def list_projects():
    return jsonify(projects=sorted(p.stem for p in project_dir().glob('*.slideproj') if p.is_file()))

@slideshow_bp.post('/projects/save')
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

@slideshow_bp.post('/projects/open')
def open_project():
    try:
        p=project_path(request.get_json()['name']); state=json.loads(p.read_text(encoding='utf-8'))
        for a in state['assets']+state['clips']+([state['audio']] if state.get('audio') else []): asset(root(),a['id'])
        return jsonify(state=state)
    except (ValueError,KeyError,TypeError,OSError) as e: return jsonify(error=str(e)),400

@slideshow_bp.post('/projects/delete')
def delete_project():
    try:
        with lock: send2trash(str(project_path(request.get_json()['name'])))
        return jsonify(ok=True)
    except (ValueError,KeyError,TypeError,OSError) as e: return jsonify(error=str(e)),400
