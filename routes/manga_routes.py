import json
import uuid
import copy
import base64
import io
import threading
import datetime
import requests
from pathlib import Path
from flask import Blueprint, current_app, render_template, request, jsonify, url_for
from werkzeug.exceptions import HTTPException
from routes.prompt_list_routes import LOCK, auth, require_permissions, body, fail, no_cache, write, read, ident

from routes import prompt_list_routes as forge
from routes.muse_limits import MANGA_IMAGE_REQUEST_LIMIT, MANGA_EXPORT_REQUEST_LIMIT

bp = Blueprint('manga', __name__)
BASE = '/api/muse/manga'

@bp.errorhandler(HTTPException)
def error(e):
    return jsonify(error=e.description), e.code

def layouts():
    return json.loads((Path(current_app.static_folder)/'manga/data/layouts.json').read_text(encoding='utf-8'))

def path():
    p = Path(current_app.root_path)/'usr-data'/'manga'
    p.mkdir(parents=True, exist_ok=True)
    return p/'state.json'

def make_state(layout, revision):
    return dict(plan={}, revision=revision, layout=layout['id'], panels=[dict(id=uuid.uuid4().hex, rect=r, positive='', negative='', settings=copy.deepcopy(forge.DEFAULT), plan={}) for r in layout['panels']])

def state():
    p = path()
    s = read(p)
    if s is None:
        s = make_state(layouts()[0], 0)
        write(p,s)
    s.setdefault('plan', {})
    for panel in s['panels']:
        panel.setdefault('plan', {})
        panel.setdefault('layers', [])
        panel.setdefault('settings', copy.deepcopy(forge.DEFAULT))
    return s

def check(d,s):
    if type(d.get('revision')) is not int or d['revision'] != s['revision']:
        fail('編集状態が更新されています。再取得してください。',409)

@bp.get('/manga/')
def page():
    return render_template('manga.html')

@bp.get(BASE+'/guide')
def manga_guide():
    with LOCK:
        auth('read')
    guide_path = Path(current_app.root_path) / 'docs' / 'MUSE_MANGA_PROMPT.md'
    if not guide_path.is_file():
        fail('Manga guide not found', 404)
    response = send_file(guide_path, mimetype='text/markdown; charset=utf-8', conditional=False)
    response.headers['Cache-Control'] = 'no-store'
    return response

@bp.get(BASE+'/templates')
def templates():
    with LOCK:
        auth('read')
        return no_cache(dict(templates=layouts()))

@bp.get(BASE+'/state')
def get_state():
    with LOCK:
        auth('read')
        return no_cache(state())

@bp.put(BASE+'/layout')
def set_layout():
    with LOCK:
        muse=auth('edit'); d=body(); s=state(); check(d,s)
        layout=next((x for x in layouts() if x['id']==d.get('layout')),None)
        if layout is None: fail('Unknown layout')
        if s['layout']==layout['id']: return no_cache(s)
        if d.get('replace') is not True: fail('コマ割り変更には replace=true が必要です。')
        require_permissions(muse, 'delete')
        old_panels=s['panels']
        new=make_state(layout,s['revision']+1); new['plan']=s['plan']; new.update({k:s[k] for k in ('project_id','project_title','saved_revision') if k in s}); s=new; write(path(),s)
        for p in old_panels:
            if p.get('image'): (image_dir()/(ident(p['image']['id'])+'.png')).unlink(missing_ok=True)
        return no_cache(s)

@bp.route(BASE+'/panels/<pid>',methods=['GET','PATCH'])
def panel(pid):
    with LOCK:
        muse=auth('read' if request.method=='GET' else ()); s=state()
        p=next((x for x in s['panels'] if x['id']==ident(pid)),None)
        if p is None: fail('Panel not found',404)
        if request.method=='GET': return no_cache(dict(panel=p,revision=s['revision']))
        d=body(); check(d,s)
        if set(d)-{'revision','positive','negative','settings','plan'}: fail('Unknown field')
        if set(d) & {'positive','negative','plan'}: require_permissions(muse, 'edit')
        if 'settings' in d: require_permissions(muse, 'settings')
        for k in ('positive','negative'):
            if k in d:
                if not isinstance(d[k],str) or len(d[k])>10000: fail('Invalid prompt')
                p[k]=d[k]
        if 'plan' in d:
            p['plan']=merge_plan(p['plan'],d['plan'],PANEL_PLAN)
        if 'settings' in d:
            if not isinstance(d['settings'],dict) or set(d['settings'])-set(forge.DEFAULT): fail('Invalid settings')
            p['settings']=forge.settings({**p['settings'],**d['settings']})
            if len(p['settings']['seeds']) != 1: fail('One seed per panel')
        s['revision']+=1; write(path(),s)
        return no_cache(s)

# Images are stored separately from the JSON state; URLs are versioned by image ID.
from PIL import Image, ImageOps, UnidentifiedImageError
from flask import send_file


def image_dir():
    p = path().parent / 'images'
    p.mkdir(exist_ok=True)
    return p


def find_panel(s, pid):
    p = next((p for p in s['panels'] if p['id'] == ident(pid)), None)
    if p is None: fail('Panel not found', 404)
    return p


@bp.route(BASE+'/panels/<pid>/image', methods=['GET','POST','DELETE'])
def panel_image(pid):
    with LOCK:
        muse=auth({'GET':'images','POST':'edit','DELETE':'delete'}[request.method])
        s = state(); p = find_panel(s, pid)
        old = p.get('image')
        if request.method == 'GET':
            if not old: fail('Image not found',404)
            f = image_dir() / (ident(old['id'])+'.png')
            if not f.is_file(): fail('Image not found',404)
            return send_file(f, mimetype='image/png', max_age=0)
        if request.method == 'DELETE':
            check(body(), s)
            p.pop('image',None); p.pop('transform',None)
        else:
            if old: require_permissions(muse, 'delete')
            if request.content_length is None or request.content_length > MANGA_IMAGE_REQUEST_LIMIT: fail('Image upload size limit',413)
            try: revision = int(request.form.get('revision',''))
            except ValueError: fail('Invalid revision')
            check({'revision':revision},s)
            upload = request.files.get('image')
            if not upload: fail('Image required')
            try:
                with Image.open(upload.stream) as source:
                    if source.width * source.height > 32_000_000: fail('Image pixel limit',413)
                    with ImageOps.exif_transpose(source) as oriented:
                        im = oriented.convert('RGBA')
            except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
                fail('Invalid image')
            image_id = uuid.uuid4().hex
            f = image_dir() / (image_id+'.png')
            try:
                im.save(f,format='PNG')
                p['image'] = dict(id=image_id,width=im.width,height=im.height)
                p['transform'] = dict(scale=1,x=0,y=0)
                s['revision']+=1; write(path(),s)
            except Exception:
                f.unlink(missing_ok=True); raise
            finally:
                im.close()
            if old: (image_dir()/(ident(old['id'])+'.png')).unlink(missing_ok=True)
            return no_cache(s)
        s['revision']+=1; write(path(),s)
        if old: (image_dir()/(ident(old['id'])+'.png')).unlink(missing_ok=True)
        return no_cache(s)


@bp.patch(BASE+'/panels/<pid>/transform')
def transform(pid):
    with LOCK:
        auth('edit'); d=body(); s=state(); check(d,s); p=find_panel(s,pid)
        if not p.get('image'): fail('Image not found',404)
        if set(d)-{'revision','scale','x','y'}: fail('Unknown field')
        t=dict(p.get('transform',dict(scale=1,x=0,y=0)))
        for k,lo,hi in [('scale',0.1,10),('x',-10,10),('y',-10,10)]:
            if k in d:
                v=d[k]
                if type(v) not in (int,float) or not lo<=v<=hi: fail('Invalid transform')
                t[k]=v
        p['transform']=t; s['revision']+=1; write(path(),s)
        return no_cache(s)


# Reuse the existing Muse catalog and generation limits.
@bp.get(BASE+'/sizes')
def sizes():
    with LOCK:
        auth('read')
        return no_cache(dict(size_presets=[dict(ratio=r,width=w,height=h) for r,w,h in forge.SIZE_PRESETS]))

@bp.get(BASE+'/capabilities')
def capabilities():
    return forge.capabilities()

ACTIVE_JOB = None


def job_path(jid):
    return path().parent / ('job-'+ident(jid)+'.json')


def generate_image(app, snapshot):
    cfg=app.config['APP_CONFIG']; base=cfg['forge_server_url'].rstrip('/')
    with requests.get(base+'/sdapi/v1/progress',params={'skip_current_image':'true'},timeout=5) as r:
        r.raise_for_status(); progress=r.json().get('state',{})
        if progress.get('job') or progress.get('job_count'): raise RuntimeError('Forge Neo busy')
    s=snapshot['settings']
    payload={k:s[k] for k in ('width','height','steps','cfg_scale','sampler_name','scheduler')}
    payload.update(prompt=', '.join([f"<lora:{x['name']}:{x['weight']}>" for x in s['loras']]+[snapshot['positive']]),negative_prompt=snapshot['negative'],seed=s['seeds'][0],batch_size=1,n_iter=1,save_images=True)
    if s['checkpoint']:
        payload.update(override_settings={'sd_model_checkpoint':s['checkpoint']},override_settings_restore_afterwards=True)
    with requests.post(base+'/sdapi/v1/txt2img',json=payload,timeout=(5,int(cfg['forge_request_timeout_seconds'])),stream=True) as r:
        r.raise_for_status(); buf=bytearray()
        for chunk in r.iter_content(65536):
            buf.extend(chunk)
            if len(buf)>32*1024**2: raise RuntimeError('Forge response too large')
    raw=base64.b64decode(json.loads(buf)['images'][0].split(',')[-1],validate=True)
    del buf
    with io.BytesIO(raw) as stream, Image.open(stream) as source:
        if source.size != (s['width'],s['height']): raise RuntimeError('Unexpected generated image size')
        im=source.convert('RGBA')
    del raw
    with im:
        with LOCK:
            latest=state(); p=find_panel(latest,snapshot['id'])
            if p != snapshot: raise RuntimeError('コマが生成中に変更されたため、画像を反映しませんでした。')
            old=p.get('image'); iid=uuid.uuid4().hex; f=image_dir()/(iid+'.png')
            try:
                im.save(f,format='PNG'); p['image']=dict(id=iid,width=im.width,height=im.height)
                p['transform']=dict(scale=1,x=0,y=0); latest['revision']+=1; write(path(),latest)
            except Exception:
                f.unlink(missing_ok=True); raise
            if old: (image_dir()/(ident(old['id'])+'.png')).unlink(missing_ok=True)
            return iid


def generation_worker(app, job, snapshot, lock):
    global ACTIVE_JOB
    with app.app_context():
        try:
            iid=generate_image(app,snapshot)
            job.update(status='completed',image_id=iid)
        except Exception as e:
            job.update(status='failed',error=str(e)[:500])
        finally:
            with LOCK:
                try: write(job_path(job['job_id']),job)
                finally: ACTIVE_JOB=None; lock.release()


@bp.post(BASE+'/panels/<pid>/generate')
def generate_panel(pid):
    global ACTIVE_JOB
    with LOCK:
        muse=auth('generate'); d=body(); rid=ident(d.get('request_id')); s=state()
        ledger=forge.root()/'requests.json'; day=datetime.date.today().isoformat()
        history=read(ledger,{'day':day,'ids':{},'count':0})
        if history['day']!=day: history={'day':day,'ids':{},'count':0}
        if rid in history['ids']:
            old=read(job_path(history['ids'][rid]))
            if old and old.get('panel_id')==pid: return no_cache(old)
            fail('Request ID already used',409)
        check(d,s); p=find_panel(s,pid)
        if not p['positive'].strip(): fail('ポジティブプロンプトが空です。')
        validated=forge.settings(p['settings'])
        if len(validated['seeds'])!=1: fail('One seed per panel')
        if len(history['ids'])>=1000 or (muse and history['count']>=500): fail('Daily limit',429)
        if muse:
            try: forge.disk()
            except RuntimeError as e: fail(str(e),507)
        lock=current_app.config['FORGE_GENERATION_LOCK']
        if not lock.acquire(False): fail('Forge Neo busy',409)
        job=dict(job_id=uuid.uuid4().hex,panel_id=pid,status='running')
        try:
            write(job_path(job['job_id']),job); history['ids'][rid]=job['job_id']; history['count']+=int(muse); write(ledger,history)
            ACTIVE_JOB=job['job_id']; threading.Thread(target=generation_worker,args=(current_app._get_current_object(),job,copy.deepcopy(p),lock),daemon=True).start()
        except Exception:
            ACTIVE_JOB=None; lock.release(); raise
        return jsonify(job),202


@bp.get(BASE+'/jobs/<jid>')
def generation_status(jid):
    with LOCK:
        auth('read'); job=read(job_path(jid))
        if not job: fail('Job not found',404)
        if job['status']=='running' and ACTIVE_JOB!=jid:
            job.update(status='failed',error='Application restarted'); write(job_path(jid),job)
        return no_cache(job)


PAGE_PLAN = {'theme','title','story','characters','style'}
PANEL_PLAN = {'scene','role','composition','dialogue','narration','balloon_notes'}


def merge_plan(old, patch, fields):
    if not isinstance(patch,dict) or set(patch)-fields: fail('Invalid plan fields')
    out=dict(old)
    for k,v in patch.items():
        if not isinstance(v,str) or len(v)>10000: fail('Invalid plan text')
        out[k]=v
    return out


@bp.route(BASE+'/plan',methods=['GET','PATCH'])
def manga_plan():
    with LOCK:
        auth('read' if request.method=='GET' else 'edit'); s=state()
        if request.method=='GET': return no_cache(dict(plan=s['plan'],revision=s['revision']))
        d=body(); check(d,s)
        if set(d)!={'revision','plan'}: fail('Invalid plan request')
        s['plan']=merge_plan(s['plan'],d['plan'],PAGE_PLAN)
        s['revision']+=1; write(path(),s); return no_cache(s)


def batch_worker(app, job, snapshots, lock):
    global ACTIVE_JOB
    with app.app_context():
        try:
            for snapshot in snapshots:
                with LOCK:
                    if find_panel(state(),snapshot['id'])!=snapshot: raise RuntimeError('コマが変更されたため連続生成を停止しました。')
                    job['current_panel_id']=snapshot['id']; write(job_path(job['job_id']),job)
                iid=generate_image(app,snapshot)
                with LOCK:
                    job['results'].append(dict(panel_id=snapshot['id'],image_id=iid))
                    job['completed']=len(job['results']); write(job_path(job['job_id']),job)
            job['status']='completed'
        except Exception as e:
            job.update(status='failed',error=str(e)[:500])
        finally:
            with LOCK:
                try: write(job_path(job['job_id']),job)
                finally: ACTIVE_JOB=None; lock.release()


@bp.post(BASE+'/generate')
def generate_batch():
    global ACTIVE_JOB
    with LOCK:
        muse=auth('generate'); d=body(); rid=ident(d.get('request_id')); s=state()
        if set(d)-{'revision','request_id','panel_ids'}: fail('Unknown field')
        ids=d.get('panel_ids',[p['id'] for p in s['panels']])
        if not isinstance(ids,list) or not ids: fail('Panel IDs required')
        ids=[ident(i) for i in ids]
        if len(set(ids))!=len(ids): fail('Duplicate panel IDs')
        ledger=forge.root()/'requests.json'; day=datetime.date.today().isoformat()
        history=read(ledger,{'day':day,'ids':{},'count':0})
        if history['day']!=day: history={'day':day,'ids':{},'count':0}
        if rid in history['ids']:
            old=read(job_path(history['ids'][rid]))
            if old and old.get('panel_ids')==ids: return no_cache(old)
            fail('Request ID already used',409)
        check(d,s); snapshots=[]
        for pid in ids:
            p=find_panel(s,pid)
            if not p['positive'].strip(): fail('ポジティブプロンプトが空です。')
            if len(forge.settings(p['settings'])['seeds'])!=1: fail('One seed per panel')
            snapshots.append(copy.deepcopy(p))
        if len(history['ids'])>=1000 or (muse and history['count']+len(ids)>500): fail('Daily limit',429)
        if muse:
            try: forge.disk()
            except RuntimeError as e: fail(str(e),507)
        lock=current_app.config['FORGE_GENERATION_LOCK']
        if not lock.acquire(False): fail('Forge Neo busy',409)
        job=dict(job_id=uuid.uuid4().hex,panel_ids=ids,status='running',total=len(ids),completed=0,results=[])
        try:
            write(job_path(job['job_id']),job); history['ids'][rid]=job['job_id']; history['count']+=len(ids) if muse else 0; write(ledger,history)
            ACTIVE_JOB=job['job_id']; threading.Thread(target=batch_worker,args=(current_app._get_current_object(),job,snapshots,lock),daemon=True).start()
        except Exception:
            ACTIVE_JOB=None; lock.release(); raise
        return jsonify(job),202


# Layer coordinates are fractions of the panel; font/stroke sizes are fractions of its shorter side.
from routes.editor_routes import get_fonts_dir, FONT_EXTENSIONS
import re


def manga_fonts():
    return [dict(name=p.stem, url=url_for('image_editor.custom_font', filename=p.name))
            for p in sorted(get_fonts_dir().glob('*')) if p.is_file() and p.suffix.lower() in FONT_EXTENSIONS]


@bp.get(BASE+'/fonts')
def fonts():
    auth('read')
    return no_cache(dict(fonts=manga_fonts()))


def validate_layer(d):
    if not isinstance(d, dict): fail('Invalid layer')
    kind=d.get('type')
    if kind not in ('text','balloon'): fail('Invalid layer type')
    common=dict(x=.5,y=.5,strokeColor='#222222',strokeWidth=.005)
    defaults=dict(text='',fontFamily='sans-serif',fontSize=.065,writingMode='horizontal',color='#222222') if kind=='text' else dict(balloonType='ellipse',width=.55,height=.35,fillColor='#ffffff',hasTail=True,tailX=.15,tailY=.25)
    allowed={**common,**defaults}
    if set(d)-set(allowed)-{'id','type'}: fail('Unknown layer field')
    out={**allowed,**d,'id':ident(d['id']) if 'id' in d else uuid.uuid4().hex}
    for k,lo,hi in [('x',0,1),('y',0,1),('strokeWidth',0,.05),('fontSize',.01,.25),('width',.05,1),('height',.05,1),('tailX',-1,1),('tailY',-1,1)]:
        if k in out and (type(out[k]) not in (int,float) or not lo<=out[k]<=hi): fail('Invalid '+k)
    for k in ('color','strokeColor','fillColor'):
        if k in out and (not isinstance(out[k],str) or not re.fullmatch(r'#[0-9a-fA-F]{6}',out[k])): fail('Invalid color')
    if kind=='text':
        if not isinstance(out['text'],str) or len(out['text'])>200 or any(len(line)>60 for line in out['text'].splitlines()) or len(out['text'].splitlines())>12: fail('Text too long')
        if out['writingMode'] not in ('horizontal','vertical'): fail('Invalid writing mode')
        if out['fontFamily'] not in ['sans-serif','serif','monospace']+[f['name'] for f in manga_fonts()]: fail('Unknown font')
    else:
        if out['balloonType'] not in ('ellipse','roundRect','rect','cloud','thought','burst') or type(out['hasTail']) is not bool: fail('Invalid balloon')
    return out


@bp.route(BASE+'/panels/<pid>/layers',methods=['GET','POST','PUT'])
def layers(pid):
    with LOCK:
        muse=auth('read' if request.method=='GET' else 'edit'); s=state(); p=find_panel(s,pid)
        if request.method=='GET': return no_cache(dict(layers=p['layers'],revision=s['revision']))
        d=body(); check(d,s)
        if request.method=='POST':
            if set(d)!={'revision','layer'}: fail('Invalid layer request')
            new=validate_layer(d['layer']); result=p['layers']+[new]
        else:
            if set(d)!={'revision','layers'} or not isinstance(d['layers'],list): fail('Invalid layers request')
            result=[validate_layer(x) for x in d['layers']]
        if {x['id'] for x in p['layers']} - {x['id'] for x in result}: require_permissions(muse, 'delete')
        if len(result)>32 or len({x['id'] for x in result})!=len(result): fail('Layer limit or duplicate ID')
        p['layers']=result; s['revision']+=1; write(path(),s); return no_cache(s)


@bp.route(BASE+'/panels/<pid>/layers/<lid>',methods=['PATCH','DELETE'])
def layer(pid,lid):
    with LOCK:
        auth('delete' if request.method=='DELETE' else 'edit'); d=body(); s=state(); check(d,s); p=find_panel(s,pid)
        old=next((x for x in p['layers'] if x['id']==ident(lid)),None)
        if old is None: fail('Layer not found',404)
        if request.method=='DELETE':
            if set(d)!={'revision'}: fail('Invalid delete request')
            p['layers'].remove(old)
        else:
            if set(d)!={'revision','layer'} or not isinstance(d['layer'],dict) or set(d['layer']) & {'id','type'}: fail('Invalid patch')
            p['layers'][p['layers'].index(old)]=validate_layer({**old,**d['layer']})
        s['revision']+=1; write(path(),s); return no_cache(s)

# Projects contain independent copies of the images, not references to the working state.
import shutil
import tempfile
import zipfile
from send2trash import send2trash


def project_dir():
    folder=path().parent/'projects'; folder.mkdir(exist_ok=True); return folder


def project_file(pid):
    return project_dir()/(ident(pid)+'.mangaproj')


def project_title(value):
    if not isinstance(value,str) or not value.strip() or len(value)>100: fail('Invalid project name')
    return value.strip()


def project_info(f):
    with zipfile.ZipFile(f) as z:
        return json.loads(z.read('project.json'))


@bp.get(BASE+'/projects')
def manga_projects():
    with LOCK:
        auth('read'); items=[]
        for f in project_dir().glob('*.mangaproj'):
            d=project_info(f); items.append(dict(id=f.stem,title=d['title'],updated_at=f.stat().st_mtime))
        return no_cache(dict(projects=sorted(items,key=lambda x:x['updated_at'],reverse=True)))


@bp.post(BASE+'/projects')
def save_manga_project():
    with LOCK:
        muse=auth(()); d=body(); s=state(); check(d,s)
        if ACTIVE_JOB: fail('画像生成中です',409)
        title=project_title(d.get('title')); pid=d.get('id') or uuid.uuid4().hex; f=project_file(pid)
        require_permissions(muse, 'overwrite' if f.exists() else 'create')
        if f.exists() and d.get('overwrite') is not True: fail('Overwrite confirmation required',409)
        if any(other!=f and project_info(other)['title']==title for other in project_dir().glob('*.mangaproj')): fail('同名のプロジェクトがあります',409)
        s['project_id']=pid; s['project_title']=title; s['revision']+=1; s['saved_revision']=s['revision']
        with tempfile.NamedTemporaryFile(dir=project_dir(),delete=False) as tmp: temp=Path(tmp.name)
        try:
            with zipfile.ZipFile(temp,'w',compression=zipfile.ZIP_STORED) as z:
                z.writestr('project.json',json.dumps(dict(title=title,state=s),ensure_ascii=False))
                for p in s['panels']:
                    if p.get('image'):
                        name=ident(p['image']['id'])+'.png'; z.write(image_dir()/name,'images/'+name)
            temp.replace(f); write(path(),s)
        finally: temp.unlink(missing_ok=True)
        return no_cache(s)


@bp.post(BASE+'/projects/<pid>/open')
def open_manga_project(pid):
    with LOCK:
        muse=auth(('read','edit')); d=body(); old=state(); check(d,old)
        if ACTIVE_JOB: fail('画像生成中です',409)
        if d.get('replace') is not True: fail('Replace confirmation required')
        f=project_file(pid)
        if not f.is_file(): fail('Project not found',404)
        if old.get('project_id') or any(p.get('image') or p.get('layers') or p.get('positive') or p.get('negative') or p.get('plan') for p in old['panels']) or old.get('plan'): require_permissions(muse, 'delete')
        created=[]
        try:
            with zipfile.ZipFile(f) as z:
                record=json.loads(z.read('project.json')); s=record['state']
                for p in s['panels']:
                    if p.get('image'):
                        name=ident(p['image']['id'])+'.png'; iid=uuid.uuid4().hex; dest=image_dir()/(iid+'.png'); created.append(dest)
                        with z.open('images/'+name) as src, dest.open('wb') as dst: shutil.copyfileobj(src,dst)
                        p['image']['id']=iid
            s.update(project_id=pid,project_title=record['title'],revision=old['revision']+1,saved_revision=old['revision']+1); write(path(),s)
        except Exception:
            for dest in created: dest.unlink(missing_ok=True)
            raise
        for p in old['panels']:
            if p.get('image'): (image_dir()/(ident(p['image']['id'])+'.png')).unlink(missing_ok=True)
        return no_cache(s)


@bp.delete(BASE+'/projects/<pid>')
def trash_manga_project(pid):
    with LOCK:
        auth('project_delete'); d=body(); s=state(); check(d,s)
        if ACTIVE_JOB: fail('画像生成中です',409)
        f=project_file(pid)
        if not f.is_file(): fail('Project not found',404)
        send2trash(str(f))
        if s.get('project_id')==pid:
            for k in ('project_id','project_title','saved_revision'): s.pop(k,None)
            s['revision']+=1; write(path(),s)
        return no_cache(s)


@bp.post(BASE+'/projects/new')
def new_manga_project():
    with LOCK:
        muse=auth('create'); d=body(); old=state(); check(d,old)
        if ACTIVE_JOB: fail('画像生成中です',409)
        if d.get('replace') is not True: fail('Replace confirmation required')
        if old.get('project_id') or any(p.get('image') or p.get('layers') or p.get('positive') or p.get('negative') or p.get('plan') for p in old['panels']) or old.get('plan'): require_permissions(muse, 'delete')
        s=make_state(layouts()[0],old['revision']+1); write(path(),s)
        for p in old['panels']:
            if p.get('image'): (image_dir()/(ident(p['image']['id'])+'.png')).unlink(missing_ok=True)
        return no_cache(state())

# Export requests are rendered by the open manga page using the same browser renderer.
@bp.post(BASE+'/exports')
def request_export():
    with LOCK:
        auth('images'); d=body(); s=state(); check(d,s)
        if ACTIVE_JOB: fail('画像生成中です',409)
        width=d.get('width'); height=d.get('height')
        if type(width) is not int or type(height) is not int or min(width,height)<100 or width*height>32000000 or abs(width/height-210/297)>.005: fail('Invalid export size')
        eid=uuid.uuid4().hex; record=dict(id=eid,revision=s['revision'],width=width,height=height,status='pending')
        write(path().parent/('export-'+eid+'.json'),record); return no_cache(record)

@bp.get(BASE+'/exports/pending')
def pending_exports():
    with LOCK:
        auth('read'); s=state(); items=[]
        for f in path().parent.glob('export-*.json'):
            d=read(f)
            if d['status']=='pending':
                if d['revision']!=s['revision']: d.update(status='failed',error='Revision changed'); write(f,d)
                else: items.append(d)
        return no_cache(dict(exports=items))

@bp.route(BASE+'/exports/<eid>',methods=['GET','POST'])
def export_result(eid):
    with LOCK:
        auth('read' if request.method=='GET' else 'images'); eid=ident(eid); f=path().parent/('export-'+eid+'.json'); d=read(f)
        if not d: fail('Export not found',404)
        if request.method=='GET': return no_cache(d)
        if d['status']!='pending' or d['revision']!=state()['revision']: fail('Export no longer pending',409)
        if not request.content_length or request.content_length>MANGA_EXPORT_REQUEST_LIMIT: fail('Export size limit',413)
        upload=request.files.get('image')
        if not upload: fail('Image required')
        with Image.open(upload.stream) as im:
            if im.format!='PNG' or im.size!=(d['width'],d['height']): fail('Invalid PNG')
            im.verify()
        upload.stream.seek(0); upload.save(path().parent/('export-'+eid+'.png')); d['status']='completed'; write(f,d); return no_cache(d)

@bp.get(BASE+'/exports/<eid>/image')
def download_export(eid):
    with LOCK:
        auth('images'); f=path().parent/('export-'+ident(eid)+'.png')
        if not f.is_file(): fail('Export not found',404)
        return send_file(f,mimetype='image/png',as_attachment=True,download_name='manga.png')
