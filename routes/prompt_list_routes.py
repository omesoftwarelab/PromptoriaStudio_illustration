import base64
import copy
import datetime
import hmac
import io
import json
import logging
from logging.handlers import RotatingFileHandler
import os
from pathlib import Path
import re
import secrets
import shutil
import threading
import time
import uuid
from collections import deque

from send2trash import send2trash
from routes.muse_limits import RATE_MAX_REQUESTS, RATE_WINDOW_SECONDS, DAILY_MUSE_IMAGES, MIN_FREE_BYTES, OUTPUT_MAX_BYTES, OUTPUT_RESERVE_BYTES, CONTROL_TEST_TIMEOUT, PROMPT_LIST_REQUEST_LIMIT, FORGE_OUTPUT_FOLDER

import requests
from flask import Blueprint, current_app, jsonify, render_template, request, send_from_directory, send_file, abort
from PIL import Image
from werkzeug.exceptions import HTTPException


class InsufficientStorage(HTTPException):
    code = 507
    description = "Insufficient Storage"

bp = Blueprint('prompt_list', __name__)
LOCK = threading.RLock()
ACTIVE = None
RATE = deque(maxlen=RATE_MAX_REQUESTS)
PERMISSIONS = ['read','edit','delete','settings','generate','create','overwrite','images','project_delete']
SIZE_PRESETS = [("1:1",1024,1024),("4:3",1152,896),("16:9",1024,576),("11:6",1408,768),("3:4",896,1152),("9:16",576,1024),("6:11",768,1408)]
SIZE_PAIRS = {(w,h) for _,w,h in SIZE_PRESETS}
DEFAULT = dict(width=1024,height=1024,steps=25,cfg_scale=4,sampler_name='Euler',scheduler='Normal',checkpoint='',seeds=[123456],loras=[])
GIB = 1024**3
SIZE_MIN, SIZE_MAX, SIZE_STEP, PIXELS_MAX = 64, 1536, 8, 1572864
STEPS_MIN, STEPS_MAX = 1, 60
CFG_MIN, CFG_MAX = 1, 15
NAME_MAX = 200
SEED_COUNT, SEED_MAX = 10, 4294967295
LORA_COUNT, LORA_MIN, LORA_MAX = 10, -2, 2


def root():
    p = Path(current_app.root_path)/'usr-data'/'prompt-list'
    p.mkdir(parents=True, exist_ok=True)
    return p


def write(path, data):
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(data,ensure_ascii=False),encoding='utf-8')
    os.replace(tmp,path)


def read(path, default=None):
    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else default


def control():
    p=root()/'control.json'
    if not p.exists():
        write(p,dict(enabled=False,token=secrets.token_urlsafe(32),permissions=['read','edit','settings','generate','create','images']))
    return read(p)


def local():
    return not request.environ.get('prompt_list.muse_only') and request.remote_addr in ('127.0.0.1','::1') and request.host.split(':')[0] in ('127.0.0.1','localhost') and not any(request.headers.get(x) for x in ('X-Forwarded-For','Forwarded','X-Forwarded-Host')) and request.headers.get('Sec-Fetch-Site','same-origin') in ('same-origin','none')


def fail(msg, code=400):
    if code == 507:
        raise InsufficientStorage(description=msg)
    abort(code,description=msg)


@bp.errorhandler(400)
@bp.errorhandler(401)
@bp.errorhandler(403)
@bp.errorhandler(404)
@bp.errorhandler(409)
@bp.errorhandler(413)
@bp.errorhandler(429)
@bp.errorhandler(502)
@bp.errorhandler(InsufficientStorage)
def error(e):
    return jsonify(error=e.description),e.code


def audit(message):
    logger=logging.getLogger('prompt_list.audit')
    if not logger.handlers:
        handler=RotatingFileHandler(root()/'audit.log',maxBytes=1024*1024,backupCount=3,encoding='utf-8')
        handler.setFormatter(logging.Formatter('%(asctime)s %(message)s'))
        logger.addHandler(handler); logger.setLevel(logging.INFO); logger.propagate=False
    logger.info(message)


def auth(permission):
    if local() and not request.headers.get('Authorization'):
        return False
    c=control()
    if not c['enabled'] or not hmac.compare_digest(request.headers.get('Authorization','').encode(),('Bearer '+c['token']).encode()):
        fail('Muse API disabled or invalid token',401)
    now=time.monotonic()
    while RATE and now-RATE[0]>=RATE_WINDOW_SECONDS: RATE.popleft()
    if len(RATE)>=RATE_MAX_REQUESTS: fail('Rate limit',429)
    RATE.append(now)
    require_permissions(True, *([permission] if isinstance(permission, str) else permission))
    audit(request.method+' '+request.path[:160])
    return True


def require_permissions(muse, *permissions):
    if muse:
        missing = set(permissions) - set(control()['permissions'])
        if missing: fail('Permission denied: ' + ', '.join(sorted(missing)), 403)

def body():
    if request.content_length is None or request.content_length>PROMPT_LIST_REQUEST_LIMIT: fail('Request size limit',413)
    d=request.get_json(silent=True)
    if not isinstance(d,dict): fail('JSON object required')
    return d


def ident(s):
    if not isinstance(s,str) or not re.fullmatch('[a-f0-9]{32}',s): fail('Invalid ID')
    return s


def project(pid):
    p=root()/('p-'+ident(pid)+'.json')
    d=read(p)
    if d is None: fail('Project not found',404)
    d['images']=list({(x['prompt_id'],x['seed']):x for x in d['images']}.values())
    return p,d


def string(v,n):
    if not isinstance(v,str) or len(v)>n: fail('Invalid text')
    return v


def integer(v,a,b):
    if type(v) is not int or not a<=v<=b: fail('Invalid integer')
    return v


def number(v,a,b):
    if type(v) not in (int,float) or not a<=v<=b: fail('Invalid number')
    return v


def prompts(items):
    if not isinstance(items,list) or len(items)>100: fail('Maximum 100 prompts')
    out=[]
    for x in items:
        if not isinstance(x,dict): fail('Invalid prompt')
        out.append(dict(id=ident(x['id']) if 'id' in x else uuid.uuid4().hex,positive=string(x.get('positive',''),10000),negative=string(x.get('negative',''),10000)))
    if len({x['id'] for x in out})!=len(out): fail('Duplicate IDs')
    return out


def settings(d, legacy_size=None):
    if not isinstance(d,dict): fail('Invalid settings')
    s={**DEFAULT,**d}; out={}
    for k in ('width','height'): out[k]=integer(s[k],SIZE_MIN,SIZE_MAX)
    if out['width']%SIZE_STEP or out['height']%SIZE_STEP or out['width']*out['height']>PIXELS_MAX: fail('Image size limit')
    pair = (out['width'], out['height'])
    if pair not in SIZE_PAIRS and pair != legacy_size: fail('画像サイズはプリセットから選択してください。')
    out['steps']=integer(s['steps'],STEPS_MIN,STEPS_MAX); out['cfg_scale']=number(s['cfg_scale'],CFG_MIN,CFG_MAX)
    for k in ('sampler_name','scheduler','checkpoint'): out[k]=string(s[k],NAME_MAX)
    if not isinstance(s['seeds'],list) or not 1<=len(s['seeds'])<=SEED_COUNT: fail('1–10 seeds required')
    out['seeds']=[integer(x,0,SEED_MAX) for x in s['seeds']]
    if isinstance(s['loras'],str):
        raw=string(s['loras'],10000).strip()
        tags=re.split(r'[,\r\n]+',raw) if raw else []
        parsed=[]
        for tag in tags:
            tag=tag.strip()
            if not tag: continue
            match=re.fullmatch(r'<lora:([^<>:\r\n,]+):([+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+))>',tag)
            if not match: fail('Invalid LoRA tag: use <lora:name:weight>')
            parsed.append(dict(name=match[1].strip(),weight=float(match[2])))
        s['loras']=parsed
    if not isinstance(s['loras'],list) or len(s['loras'])>LORA_COUNT: fail('Maximum 10 LoRAs')
    out['loras']=[]
    for x in s['loras']:
        if not isinstance(x,dict): fail('Invalid LoRA')
        name=string(x.get('name'),NAME_MAX)
        if not name or any(c in name for c in '<>:\r\n'): fail('Invalid LoRA name')
        out['loras'].append(dict(name=name,weight=number(x.get('weight'),LORA_MIN,LORA_MAX)))
    return out


@bp.get('/prompt-list/')
def page():
    return render_template('prompt_list.html')


@bp.route('/api/prompt-list/control',methods=['GET','PUT'])
def controls():
    if not local() or (request.headers.get("Origin") and request.headers["Origin"] != request.host_url.rstrip("/")): fail("ローカル管理画面からのみ操作できます。",403)
    with LOCK:
        c=control()
        if request.method=='PUT':
            d=body(); c['enabled']=d.get('enabled') is True
            perms=d.get('permissions',[])
            if not isinstance(perms,list) or any(x not in PERMISSIONS for x in perms): fail('Invalid permissions')
            c['permissions']=perms
            if d.get('rotate') is True: c['token']=secrets.token_urlsafe(32)
            write(root()/'control.json',c)
            if not c['enabled'] and ACTIVE and ACTIVE['muse']: ACTIVE['cancel']=True
        return jsonify({**c, "url": current_app.config.get("EXTERNAL_API_URL")})


@bp.post('/api/prompt-list/control/test')
def control_test():
    if not local() or (request.headers.get('Origin') and request.headers['Origin'] != request.host_url.rstrip('/')):
        fail('ローカル管理画面からのみ操作できます。',403)
    with LOCK:
        c=control()
    url=current_app.config.get('EXTERNAL_API_URL')
    if not url: fail('外部操作APIサーバーが起動していません。')
    if not c['enabled']: fail('APIが無効です。設定を保存してください。')
    if 'read' not in c['permissions']: fail('接続テストには読み取り権限が必要です。')
    try:
        with requests.Session() as session:
            session.trust_env=False
            response=session.get(url+'/api/muse/projects',headers={'Authorization':'Bearer '+c['token']},timeout=CONTROL_TEST_TIMEOUT,allow_redirects=False)
    except requests.RequestException:
        fail('APIサーバーに接続できません。')
    if response.status_code != 200: fail(f'接続テスト失敗: HTTP {response.status_code}')
    return jsonify(success=True)


CATALOGS = {
    'samplers': ('samplers', ('name', 'label')),
    'schedulers': ('schedulers', ('name', 'label')),
    'loras': ('loras', ('name',)),
    'models': ('sd-models', ('title', 'model_name')),
}


def forge_catalog(kind):
    endpoint, keys = CATALOGS[kind]
    base = current_app.config['APP_CONFIG']['forge_server_url'].rstrip('/')
    with requests.get(base + '/sdapi/v1/' + endpoint, timeout=(3, 8), allow_redirects=False) as response:
        if response.status_code != 200:
            raise ValueError('Forge catalog unavailable')
        rows = response.json()
    if not isinstance(rows, list):
        raise ValueError('Invalid Forge catalog')
    names = []
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError('Invalid Forge catalog entry')
        name = next((row[k] for k in keys if isinstance(row.get(k), str) and row[k]), None)
        if name is None:
            raise ValueError('Invalid Forge catalog name')
        if len(name) <= 200 and (kind != 'loras' or not any(c in name for c in '<>:\r\n')):
            names.append(name)
    return list(dict.fromkeys(names))


def no_cache(data):
    response = jsonify(data)
    response.headers['Cache-Control'] = 'no-store'
    return response


@bp.get('/api/muse/samplers')
@bp.get('/api/muse/schedulers')
@bp.get('/api/muse/loras')
@bp.get('/api/muse/models')
def muse_catalog():
    with LOCK:
        auth('read')
    kind = request.path.rsplit('/', 1)[-1]
    try:
        return no_cache({'choices': forge_catalog(kind)})
    except (requests.RequestException, ValueError):
        fail('Forge Neo catalog unavailable: ' + kind, 502)


@bp.get('/api/muse/capabilities')
def capabilities():
    with LOCK:
        auth('read')
    catalogs = {}
    errors = {}
    for kind in CATALOGS:
        try:
            catalogs[kind] = forge_catalog(kind)
        except (requests.RequestException, ValueError):
            catalogs[kind] = None
            errors[kind] = 'Forge Neo catalog unavailable'
    fields = {
        'width': dict(type='integer', min=SIZE_MIN, max=SIZE_MAX, multiple_of=64),
        'height': dict(type='integer', min=SIZE_MIN, max=SIZE_MAX, multiple_of=64),
        'steps': dict(type='integer', min=STEPS_MIN, max=STEPS_MAX),
        'cfg_scale': dict(type='number', min=CFG_MIN, max=CFG_MAX),
        'sampler_name': dict(type='string', max_length=NAME_MAX, choices=catalogs['samplers']),
        'scheduler': dict(type='string', max_length=NAME_MAX, choices=catalogs['schedulers']),
        'checkpoint': dict(type='string', max_length=NAME_MAX, choices=None if catalogs['models'] is None else [''] + catalogs['models'], empty_means='current Forge model'),
        'seeds': dict(type='array', min_items=1, max_items=SEED_COUNT, items=dict(type='integer', min=0, max=SEED_MAX)),
        'loras': dict(type='array', max_items=LORA_COUNT, items=dict(type='object', name=dict(type='string', max_length=NAME_MAX, choices=catalogs['loras']), weight=dict(type='number', min=LORA_MIN, max=LORA_MAX)), alternate_format='<lora:name:weight>'),
    }
    for key, field in fields.items():
        field['default'] = DEFAULT[key]
    return no_cache(dict(settings=fields, size_presets=[dict(ratio=r,width=w,height=h) for r,w,h in SIZE_PRESETS], catalog_errors=errors, catalogs_complete=not errors,
        limits=dict(max_pixels=PIXELS_MAX, max_prompts=100, max_images_per_job=200, max_daily_muse_images=DAILY_MUSE_IMAGES, max_concurrent_jobs=1, max_prompt_length=10000)))


@bp.get('/api/muse/guide')
def guide():
    with LOCK:
        auth('read')
    path = Path(current_app.root_path) / 'docs' / 'MUSE_API.md'
    if not path.is_file():
        fail('API guide not found', 404)
    response = send_file(path, mimetype='text/markdown; charset=utf-8', conditional=False)
    response.headers['Cache-Control'] = 'no-store'
    return response


@bp.route('/api/muse/projects',methods=['GET','POST'])
def projects():
    with LOCK:
        muse=auth('read' if request.method=='GET' else 'create')
        paths=list(root().glob('p-*.json'))
        if request.method=='GET': return jsonify([{'id':p.stem[2:],'title':read(p)['title']} for p in paths])
        if len(paths)>=100: fail('Maximum 100 projects',409)
        d=body(); pid=uuid.uuid4().hex
        if muse and ('settings' in d and 'settings' not in control()['permissions'] or 'prompts' in d and 'edit' not in control()['permissions']): fail('Permission denied',403)
        p=dict(id=pid,title=string(d.get('title','無題'),100),revision=0,prompts=prompts(d.get('prompts',[])),settings=settings(d.get('settings',{})),images=[])
        write(root()/('p-'+pid+'.json'),p); return jsonify(p),201


@bp.route('/api/muse/projects/<pid>',methods=['GET','PATCH'])
def edit(pid):
    with LOCK:
        muse=auth('read' if request.method=='GET' else 'overwrite'); path,p=project(pid)
        if request.method=='GET': return jsonify(p)
        d=body()
        if d.get('revision')!=p['revision']: fail('Revision conflict',409)
        if 'prompts' in d:
            new=prompts(d['prompts']); old={x['id']:x for x in p['prompts']}; ids={x['id'] for x in new}
            if set(old)-ids: require_permissions(muse, 'delete')
            if any(old.get(x['id']) != x for x in new) or [x['id'] for x in new if x['id'] in old] != [x['id'] for x in p['prompts'] if x['id'] in ids]: require_permissions(muse, 'edit')
            p['prompts']=new
        if 'append' in d:
            require_permissions(muse, 'edit')
            if not isinstance(d['append'],list) or len(d['append'])>50: fail('Maximum 50 appended prompts')
            p['prompts']=prompts(p['prompts']+prompts(d['append']))
        if 'settings' in d:
            if muse and 'settings' not in control()['permissions']: fail('Settings permission required',403)
            p['settings']=settings(d['settings'], legacy_size=(p['settings']['width'],p['settings']['height']))
        if 'title' in d:
            require_permissions(muse, 'edit')
            p['title']=string(d['title'],100)
        p['revision']+=1; write(path,p); return jsonify(p)


@bp.delete('/api/prompt-list/projects/<pid>')
@bp.delete('/api/muse/projects/<pid>')
def trash_project(pid):
    with LOCK:
        if request.path.startswith('/api/muse/'):
            auth('project_delete')
        elif not local() or request.headers.get('Authorization'):
            fail('Local administration only',403)
        path, _ = project(pid)
        if ACTIVE and ACTIVE['project_id'] == pid:
            fail('生成中のプロジェクトはごみ箱に移動できません。',409)
        try:
            send2trash(str(path))
        except Exception as exc:
            fail('ごみ箱への移動に失敗しました: '+str(exc))
        return jsonify(ok=True)


def muse_output_folder():
    bat = current_app.config['APP_CONFIG'].get('forge_start_bat')
    if not bat or not Path(bat).is_file() or Path(bat).suffix.lower() != '.bat':
        raise RuntimeError('Register the Forge Neo startup BAT in settings first')
    folder = (Path(bat).resolve().parent / FORGE_OUTPUT_FOLDER).resolve()
    if not folder.is_dir():
        raise RuntimeError(f'Forge Neo {FORGE_OUTPUT_FOLDER} folder not found next to the registered startup BAT')
    return folder


def disk(muse=False):
    if muse:
        folder = muse_output_folder()
    else:
        configured = current_app.config['APP_CONFIG'].get('viewer_output_dir')
        if not configured or not Path(configured).is_dir():
            raise RuntimeError('Configure the Forge Neo output folder in the image viewer first')
        folder = Path(configured).resolve()
    if min(shutil.disk_usage(folder).free, shutil.disk_usage(root()).free) < (MIN_FREE_BYTES if muse else 10*GIB):
        raise RuntimeError('Storage limit')
    if sum(size for _, size in output_snapshot(folder).values()) > (OUTPUT_MAX_BYTES-OUTPUT_RESERVE_BYTES if muse else 20*GIB-32*1024**2):
        raise RuntimeError('Forge output storage limit')
    return folder


def output_snapshot(folder):
    result = {}
    for path in folder.rglob('*'):
        if path.suffix.lower() not in ('.png', '.jpg', '.jpeg', '.webp'):
            continue
        try:
            if path.is_file() and path.resolve().is_relative_to(folder):
                st = path.stat()
                result[path] = (st.st_mtime_ns, st.st_size)
        except OSError:
            continue
    return result


def find_output(folder, before, raw):
    with Image.open(io.BytesIO(raw)) as im:
        if im.width*im.height > 1572864:
            raise RuntimeError('Unexpected image size')
        expected = im.convert('RGB')
    matches = []
    for path, stamp in output_snapshot(folder).items():
        if before.get(path) == stamp:
            continue
        try:
            with Image.open(path) as im:
                if im.size == expected.size and im.convert('RGB').tobytes() == expected.tobytes():
                    matches.append(path)
        except (OSError, ValueError):
            continue
    if len(matches) != 1:
        raise RuntimeError('Cannot uniquely identify saved Forge Neo image; check output folder and lossless PNG settings')
    return matches[0].relative_to(folder).as_posix()


def replace_image(images, item):
    return [x for x in images if (x['prompt_id'], x['seed']) != (item['prompt_id'], item['seed'])] + [item]


def worker(app, job, p, tasks, forge_lock):
    global ACTIVE
    with app.app_context():
        job['started_at']=time.time()
        jp=root()/'job.json'; cfg=app.config['APP_CONFIG']; base=cfg['forge_server_url'].rstrip('/')
        try:
            for index, row, seed in tasks:
                with LOCK:
                    if job['cancel']: break
                    job['current']=dict(prompt_index=index,seed=seed); write(jp,job)
                folder=disk(job['muse']); s=p['settings']; payload={k:s[k] for k in ('width','height','steps','cfg_scale','sampler_name','scheduler')}
                payload.update(prompt=', '.join([f"<lora:{x['name']}:{x['weight']}>" for x in s['loras']]+[row['positive']]),negative_prompt=row['negative'],seed=seed,batch_size=1,n_iter=1,save_images=True)
                if s['checkpoint']: payload['override_settings']={'sd_model_checkpoint':s['checkpoint']}; payload['override_settings_restore_afterwards']=True
                with requests.get(base+'/sdapi/v1/progress',params={'skip_current_image':'true'},timeout=5) as resp:
                    resp.raise_for_status(); state=resp.json().get('state',{})
                    if state.get('job') or state.get('job_count'): raise RuntimeError('Forge Neo busy')
                before=output_snapshot(folder)
                with requests.post(base+'/sdapi/v1/txt2img',json=payload,timeout=(5,int(cfg['forge_request_timeout_seconds'])),stream=True) as resp:
                    resp.raise_for_status(); buf=bytearray()
                    for chunk in resp.iter_content(65536):
                        buf.extend(chunk)
                        if len(buf)>32*1024**2: raise RuntimeError('Forge response too large')
                result=json.loads(buf); raw=base64.b64decode(result['images'][0].split(',')[-1],validate=True)
                iid=uuid.uuid4().hex
                rel=find_output(folder,before,raw)
                with LOCK:
                    if p['id'] is not None:
                        path,latest=project(p['id'])
                        latest['images']=replace_image(latest['images'],dict(id=iid,prompt_id=row['id'],seed=seed,path=rel,output_root=str(folder),muse=job['muse']))
                        write(path,latest)
                    else:
                        job['single_image']=dict(id=iid,path=rel,output_root=str(folder),muse=job['muse'])
                    job['completed']+=1; job['last_completed']=dict(prompt_index=index,seed=seed,image_id=iid)
                    write(jp,job)
            job['status']='cancelled' if job['cancel'] else 'completed'
        except Exception as e:
            job['status']='failed'; job['error']=str(e)[:500]
        finally:
            with LOCK:
                job['elapsed_seconds']=max(0,time.time()-job['started_at'])
                write(jp,job); write(root()/('j-'+job['job_id']+'.json'),job)
                for old in sorted(root().glob('j-*.json'),key=lambda x:x.stat().st_mtime,reverse=True)[100:]: old.unlink()
                ACTIVE=None; forge_lock.release()


@bp.post('/api/muse/projects/<pid>/generate')
def generate(pid):
    global ACTIVE
    with LOCK:
        muse=auth('generate'); _,p=project(pid); d=body(); rid=ident(d.get('request_id'))
        ledger=root()/'requests.json'; day=datetime.date.today().isoformat(); history=read(ledger,{'day':day,'ids':{},'count':0})
        if history['day']!=day: history={'day':day,'ids':{},'count':0}
        if rid in history['ids']: return jsonify(job_id=history['ids'][rid],duplicate=True)
        if ACTIVE: fail('Generation running',409)
        if 'snapshot' in d:
            if muse: fail('Snapshot is available only to the local UI',403)
            snapshot=d['snapshot']
            if not isinstance(snapshot,dict): fail('Invalid snapshot')
            p=copy.deepcopy(p)
            p['prompts']=prompts(snapshot.get('prompts'))
            p['settings']=settings(snapshot.get('settings'))
        if (p['settings']['width'],p['settings']['height']) not in SIZE_PAIRS: fail('画像サイズはプリセットから選択してください。')
        start=integer(d.get('start'),1,len(p['prompts'])); end=integer(d.get('end'),start,len(p['prompts']))
        tasks=[(i+1,p['prompts'][i],seed) for i in range(start-1,end) for seed in p['settings']['seeds']]
        if len(tasks)>200 or any(not row['positive'].strip() for _,row,_ in tasks): fail('Maximum 200 images; nonempty prompts required')
        target_ids={row['id'] for _,row,_ in tasks}
        if len({(x['prompt_id'],x['seed']) for x in p['images'] if x['prompt_id'] not in target_ids} | {(row['id'],seed) for _,row,seed in tasks})>2000: fail('Project image limit',409)
        if len(history['ids'])>=1000 or (muse and history['count']+len(tasks)>DAILY_MUSE_IMAGES): fail('Daily limit',429)
        try: disk(muse)
        except RuntimeError as e: fail(str(e),507)
        lock=current_app.config['FORGE_GENERATION_LOCK']
        if not lock.acquire(False): fail('Forge Neo busy',409)
        job=dict(job_id=uuid.uuid4().hex,project_id=pid,status='running',total=len(tasks),completed=0,cancel=False,muse=muse)
        try:
            path,latest=project(pid)
            latest['images']=[x for x in latest['images'] if x['prompt_id'] not in target_ids]
            write(path,latest)
            history['ids'][rid]=job['job_id']; history['count']+=len(tasks) if muse else 0; write(ledger,history); write(root()/'job.json',job); ACTIVE=job
            threading.Thread(target=worker,args=(current_app._get_current_object(),job,copy.deepcopy(p),tasks,lock),daemon=True).start()
        except Exception:
            ACTIVE=None; lock.release(); raise
        return jsonify(job),202


@bp.post('/api/muse/generate')
def generate_single():
    global ACTIVE
    with LOCK:
        muse=auth('generate'); d=body(); rid=ident(d.get('request_id'))
        if set(d)-{'request_id','positive','negative','settings'}: fail('Unknown field')
        ledger=root()/'requests.json'; day=datetime.date.today().isoformat(); history=read(ledger,{'day':day,'ids':{},'count':0})
        if history['day']!=day: history={'day':day,'ids':{},'count':0}
        if rid in history['ids']: return jsonify(job_id=history['ids'][rid],duplicate=True)
        if ACTIVE: fail('Generation running',409)
        row=prompts([{'positive':d.get('positive',''),'negative':d.get('negative','')}])[0]
        if not row['positive'].strip(): fail('Nonempty prompt required')
        s=settings(d.get('settings',{}))
        if len(s['seeds'])!=1: fail('Exactly one seed required')
        if len(history['ids'])>=1000 or (muse and history['count']+1>DAILY_MUSE_IMAGES): fail('Daily limit',429)
        try: disk(muse)
        except RuntimeError as e: fail(str(e),507)
        lock=current_app.config['FORGE_GENERATION_LOCK']
        if not lock.acquire(False): fail('Forge Neo busy',409)
        job=dict(job_id=uuid.uuid4().hex,project_id=None,status='running',total=1,completed=0,cancel=False,muse=muse)
        try:
            history['ids'][rid]=job['job_id']; history['count']+=int(muse); write(ledger,history); write(root()/'job.json',job); ACTIVE=job
            threading.Thread(target=worker,args=(current_app._get_current_object(),job,{'id':None,'settings':s},[(1,row,s['seeds'][0])],lock),daemon=True).start()
        except Exception:
            ACTIVE=None; lock.release(); raise
        return jsonify(job),202


def forge_status_snapshot():
    base = current_app.config['APP_CONFIG']['forge_server_url'].rstrip('/')
    try:
        with requests.get(base+'/sdapi/v1/progress', params={'skip_current_image':'true'}, timeout=3) as response:
            response.raise_for_status()
            data = response.json()
        state = data.get('state', {})
        return dict(online=True, busy=bool(state.get('job') or state.get('job_count')), progress=data.get('progress'), eta_seconds=data.get('eta_relative'), step=state.get('sampling_step'), total_steps=state.get('sampling_steps'))
    except (requests.RequestException, ValueError, AttributeError):
        return dict(online=False, busy=None, progress=None, eta_seconds=None, step=None, total_steps=None)


@bp.get('/api/muse/status')
def muse_status():
    from routes import lora_training
    with LOCK:
        auth('read')
        job = copy.deepcopy(ACTIVE or read(root()/'job.json'))
        if job and not ACTIVE and job['status']=='running':
            job['status']='failed'
        generation = None
        if job:
            generation = {k:job.get(k) for k in ('job_id','project_id','status','total','completed','current','last_completed')}
            generation['remaining'] = max(0, job['total']-job['completed'])
            generation['elapsed_seconds'] = (max(0, time.time()-job['started_at']) if job['status']=='running' else job.get('elapsed_seconds')) if 'started_at' in job else None
        projects = []
        for path in sorted(root().glob('p-*.json')):
            p = read(path)
            expected = {(row['id'], seed) for row in p['prompts'] for seed in p['settings']['seeds']}
            completed = len(expected & {(im['prompt_id'], im['seed']) for im in p['images']})
            projects.append(dict(id=p['id'], title=p['title'], prompts=len(p['prompts']), total=len(expected), completed=completed, remaining=len(expected)-completed, progress=completed/len(expected) if expected else None))
    forge = forge_status_snapshot()
    forge['checkpoint'] = None
    if forge['online']:
        try:
            with requests.get(current_app.config['APP_CONFIG']['forge_server_url'].rstrip('/')+'/sdapi/v1/options', timeout=3) as response:
                response.raise_for_status()
                forge['checkpoint'] = response.json().get('sd_model_checkpoint')
        except (requests.RequestException, ValueError, AttributeError):
            pass
    training_job = lora_training.snapshot()
    series = lora_training.points(training_job)
    state = training_job['state']
    if series and state in ('queued','preparing','running'):
        state = 'running'
    elapsed = int(time.monotonic()-training_job['started']) if training_job['state'] in lora_training.ACTIVE and 'started' in training_job else training_job.get('elapsed',0)
    step = series[-1][0] if series else 0
    total = training_job.get('total',0)
    training = dict(state=state, name=training_job.get('name'), step=step, total=total, loss=series[-1][1] if series else None, elapsed_seconds=elapsed, progress=min(1,step/total) if total and series else None, eta_seconds=max(0,elapsed*(total-step)/step) if state=='running' and step and total else None, epoch=None)
    base = current_app.config['APP_CONFIG']['llama_server_url'].rstrip('/')
    try:
        with requests.get(base+'/health', timeout=3) as response:
            rikai = dict(online=response.ok)
    except requests.RequestException:
        rikai = dict(online=False)
    return no_cache(dict(generation=generation, projects=projects, forge=forge, training=training, gpu=lora_training.gpu_status(), rikai=rikai))


@bp.get('/api/muse/jobs/<jid>')
def status(jid):
    with LOCK:
        auth('read'); j=read(root()/'job.json')
        if jid!='latest' and (not j or j['job_id']!=jid): j=read(root()/('j-'+ident(jid)+'.json'))
        if not j: fail('Job not found',404)
        if not ACTIVE and j['status']=='running': j['status']='failed'; j['error']='Application restarted'; write(root()/'job.json',j)
        return jsonify(j)


@bp.post('/api/muse/jobs/<jid>/cancel')
def cancel(jid):
    with LOCK:
        auth('generate')
        if not ACTIVE or ACTIVE['job_id']!=jid: fail('Job not running',409)
        ACTIVE['cancel']=True
        return jsonify(success=True)


@bp.get('/api/muse/images/<name>')
def image(name):
    with LOCK: auth('images')
    if not re.fullmatch('[a-f0-9]{32}\\.(png|jpg)',name): fail('Invalid image',404)
    iid=name.split('.')[0]
    with LOCK:
        def image_items():
            for project_path in root().glob('p-*.json'):
                yield from read(project_path)['images']
            for job_path in [root()/'job.json', *root().glob('j-*.json')]:
                job=read(job_path)
                if job and job.get('project_id') is None and job.get('single_image'):
                    yield job['single_image']
        for item in image_items():
            if item['id'] != iid or 'path' not in item:
                continue
            folders=[]
            if item.get('muse') is not False:
                try: folders.append(muse_output_folder())
                except RuntimeError: pass
            if item.get('muse') is not True:
                configured=current_app.config['APP_CONFIG'].get('viewer_output_dir')
                if configured: folders.append(Path(configured).resolve())
            folder=next((f for f in folders if str(f)==item.get('output_root')),None)
            if folder is None: fail('Output folder changed or not configured',404)
            path=(folder/item['path']).resolve()
            if not path.is_relative_to(folder) or not path.is_file(): fail('Image not found',404)
            if name.endswith('.jpg'):
                with Image.open(path) as im:
                    im.thumbnail((240,240)); buf=io.BytesIO(); im.convert('RGB').save(buf,'JPEG',quality=80); buf.seek(0)
                return send_file(buf,mimetype='image/jpeg')
            return send_file(path,conditional=True)
    return send_from_directory(root()/'images',name)
