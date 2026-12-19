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
from routes.muse_limits import DAILY_MUSE_IMAGES, EXPORT_MIN_SIDE, EXPORT_MAX_PIXELS, EXPORT_RATIO_TOLERANCE, MANGA_IMAGE_REQUEST_LIMIT, MANGA_EXPORT_REQUEST_LIMIT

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
    page_id = uuid.uuid4().hex
    return dict(page_id=page_id, page_sequence=[page_id], inactive_pages=[], plan={}, page_images=[], page_layers=[], page_order=[], revision=revision, layout=layout['id'], panels=[dict(id=uuid.uuid4().hex, rect=r, positive='', negative='', settings=copy.deepcopy(forge.DEFAULT), plan={}) for r in layout['panels']])

def state():
    p = path()
    s = read(p)
    if s is None:
        s = make_state(layouts()[0], 0)
        write(p,s)
    legacy = 'page_id' not in s
    normalize_document(s)
    if legacy: write(p,s)
    return s


def normalize_document(s):
    # The active page remains at the top level for existing editor/API clients.
    s.setdefault('page_id', uuid.uuid4().hex)
    s.setdefault('inactive_pages', [])
    s.setdefault('page_sequence', [s['page_id']] + [p['page_id'] for p in s['inactive_pages']])
    for page in [s] + s['inactive_pages']:
        page.setdefault('plan', {})
        page.setdefault('page_images', [])
        normalize_page(page)
        for panel in page['panels']:
            panel.setdefault('plan', {})
            panel.setdefault('layers', [])
            panel.setdefault('settings', copy.deepcopy(forge.DEFAULT))
    return s


def document_items(s):
    for page in [s] + s.get('inactive_pages', []):
        yield from page['panels']
        yield from page.get('page_images', [])


def document_has_content(s):
    return bool(s.get('inactive_pages') or s.get('page_layers') or s.get('page_images') or s.get('project_id') or any(p.get('image') or p.get('layers') or p.get('positive') or p.get('negative') or p.get('plan') for p in s['panels']) or s.get('plan'))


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

@bp.get(BASE+'/magazine/guide')
def magazine_guide():
    with LOCK:
        auth('read')
    guide_path = Path(current_app.root_path) / 'docs' / 'MUSE_MAGAZINE_PROMPT.md'
    if not guide_path.is_file():
        fail('Magazine guide not found', 404)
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
        return no_cache(scoped_state())

# Browser page management; Muse page-targeted editing is a separate stage.
PAGE_FIELDS = ('page_id','layout','plan','panels','page_images','page_layers','page_order')

def page_snapshot(s):
    return {k:s[k] for k in PAGE_FIELDS}

def select_page(s, page_id):
    if page_id is None or page_id == s['page_id']:
        return s
    page_id = ident(page_id)
    target = next((p for p in s['inactive_pages'] if p['page_id'] == page_id), None)
    if target is None: fail('Page not found',404)
    active = page_snapshot(s)
    s['inactive_pages'] = [p for p in s['inactive_pages'] if p['page_id'] != page_id] + [active]
    s.update(target)
    return s


def scoped_state(page_id=None):
    s = state()
    return select_page(s, request.args.get('page_id') if page_id is None else page_id)


def write_scoped(s):
    # Preserve the browser's active page, even when editing an inactive page.
    active = state()['page_id']
    stored = select_page(copy.deepcopy(s), active)
    write(path(), stored)


@bp.post(BASE+'/editor-pages')
def editor_pages():
    with LOCK:
        if auth('edit'): fail('Browser only',403)
        return manage_pages(body(), False)

@bp.get(BASE+'/pages')
def muse_pages():
    with LOCK:
        auth('read')
        s=state()
        return no_cache(page_listing(s))

def page_listing(s):
    pages={p['page_id']:p for p in [page_snapshot(s)]+s['inactive_pages']}
    return dict(revision=s['revision'], page_id=s['page_id'], page_sequence=s['page_sequence'], pages=[dict(page_id=i, layout=pages[i]['layout']) for i in s['page_sequence']])

@bp.post(BASE+'/pages')
def muse_manage_pages():
    with LOCK:
        muse=auth('edit'); d=body(); op=d.get('operation')
        if op not in ('add','duplicate','delete','reorder'): fail('Invalid operation')
        if op=='delete': require_permissions(muse, 'delete')
        if op=='duplicate': require_permissions(muse, 'images')
        return manage_pages(d, True)

def manage_pages(d, preserve_active):
    s=state(); check(d,s)
    op=d.get('operation'); pid=d.get('page_id'); order=s['page_sequence']
    pages={p['page_id']:p for p in [page_snapshot(s)]+s['inactive_pages']}
    active=s['page_id']; original_active=active; created=[]; removed=[]
    try:
        if op=='add':
            new=page_snapshot(make_state(layouts()[0],s['revision']))
            active=new['page_id']; pages[active]=new; order.append(active)
        elif op=='duplicate':
            if pid not in pages: fail('Page not found',404)
            new=copy.deepcopy(pages[pid]); active=uuid.uuid4().hex; new['page_id']=active
            for item in new['panels']+new['page_images']:
                if item.get('image'):
                    old=image_dir()/(ident(item['image']['id'])+'.png'); iid=uuid.uuid4().hex
                    dest=image_dir()/(iid+'.png'); created.append(dest); shutil.copyfile(old,dest); item['image']['id']=iid
            pages[active]=new; order.insert(order.index(pid)+1,active)
        elif op=='select':
            if pid not in pages: fail('Page not found',404)
            if pid==active: return no_cache(s)
            active=pid
        elif op=='delete':
            if pid not in pages or len(order)==1: fail('最後のページは削除できません')
            if d.get('confirm') is not True: fail('Confirmation required')
            idx=order.index(pid); order.remove(pid); old=pages.pop(pid)
            removed=[image_dir()/(ident(i['image']['id'])+'.png') for i in old['panels']+old['page_images'] if i.get('image')]
            if active==pid: active=order[min(idx,len(order)-1)]
        elif op=='reorder':
            new=d.get('order')
            if not isinstance(new,list) or any(not isinstance(i,str) for i in new) or len(new)!=len(order) or set(new)!=set(order): fail('Invalid order')
            order=new
        else: fail('Invalid operation')
        if preserve_active and original_active in pages: active=original_active
        clean=s.get('saved_revision')==s['revision']
        s.update(pages[active]); s['page_sequence']=order
        s['inactive_pages']=[pages[i] for i in order if i!=active]
        s['revision']+=1
        if op=='select' and clean: s['saved_revision']=s['revision']
        write(path(),s)
    except Exception:
        for f in created: f.unlink(missing_ok=True)
        raise
    for f in removed: f.unlink(missing_ok=True)
    return no_cache(page_listing(s) if preserve_active else s)

@bp.get(BASE+'/editor-pages/image/<iid>')
def editor_page_image(iid):
    with LOCK:
        if auth('images'): fail('Browser only',403)
        iid=ident(iid)
        if not any(p.get('image',{}).get('id')==iid for p in document_items(state())): fail('Image not found',404)
        return send_file(image_dir()/(iid+'.png'),mimetype='image/png',max_age=0)

@bp.put(BASE+'/layout')
def set_layout():
    with LOCK:
        muse=auth('edit'); d=body(); s=scoped_state(); check(d,s)
        layout=next((x for x in layouts() if x['id']==d.get('layout')),None)
        if layout is None: fail('Unknown layout')
        if s['layout']==layout['id']: return no_cache(s)
        if d.get('replace') is not True: fail('コマ割り変更には replace=true が必要です。')
        require_permissions(muse, 'delete')
        old_panels=s['panels']
        new=make_state(layout,s['revision']+1); new['plan']=s['plan']; new['page_images']=s['page_images']; new['page_layers']=s['page_layers']; new['page_order']=s['page_order']; new.update({k:s[k] for k in ('project_id','project_title','saved_revision','page_id','page_sequence','inactive_pages') if k in s}); s=new; write_scoped(s)
        for p in old_panels:
            if p.get('image'): (image_dir()/(ident(p['image']['id'])+'.png')).unlink(missing_ok=True)
        return no_cache(s)

@bp.route(BASE+'/panels/<pid>',methods=['GET','PATCH'])
def panel(pid):
    with LOCK:
        muse=auth('read' if request.method=='GET' else ()); s=scoped_state()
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
        s['revision']+=1; write_scoped(s)
        return no_cache(s)

# Images are stored separately from the JSON state; URLs are versioned by image ID.
from PIL import Image, ImageOps, ImageDraw, ImageChops, UnidentifiedImageError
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
        s = scoped_state(); p = find_panel(s, pid)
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
                s['revision']+=1; write_scoped(s)
            except Exception:
                f.unlink(missing_ok=True); raise
            finally:
                im.close()
            if old: (image_dir()/(ident(old['id'])+'.png')).unlink(missing_ok=True)
            return no_cache(s)
        s['revision']+=1; write_scoped(s)
        if old: (image_dir()/(ident(old['id'])+'.png')).unlink(missing_ok=True)
        return no_cache(s)


@bp.patch(BASE+'/panels/<pid>/transform')
def transform(pid):
    with LOCK:
        auth('edit'); d=body(); s=scoped_state(); check(d,s); p=find_panel(s,pid)
        if not p.get('image'): fail('Image not found',404)
        if set(d)-{'revision','scale','x','y','visible'}: fail('Unknown field')
        t=dict(p.get('transform',dict(scale=1,x=0,y=0)))
        for k,lo,hi in [('scale',0.1,10),('x',-10,10),('y',-10,10)]:
            if k in d:
                v=d[k]
                if type(v) not in (int,float) or not lo<=v<=hi: fail('Invalid transform')
                t[k]=v
        if 'visible' in d:
            if type(d['visible']) is not bool: fail('Invalid visible')
            p['image']['visible']=d['visible']
        p['transform']=t; s['revision']+=1; write_scoped(s)
        return no_cache(s)


@bp.post(BASE+'/page-images')
def add_page_image():
    with LOCK:
        auth('edit'); s=scoped_state()
        if request.content_length is None or request.content_length > MANGA_IMAGE_REQUEST_LIMIT: fail('Image upload size limit',413)
        try: revision=int(request.form.get('revision',''))
        except ValueError: fail('Invalid revision')
        check({'revision':revision},s)
        upload=request.files.get('image')
        if not upload: fail('Image required')
        try:
            with Image.open(upload.stream) as source:
                if source.width * source.height > 32_000_000: fail('Image pixel limit',413)
                with ImageOps.exif_transpose(source) as oriented:
                    im=oriented.convert('RGBA')
        except (UnidentifiedImageError,OSError,ValueError,Image.DecompressionBombError): fail('Invalid image')
        iid=uuid.uuid4().hex; f=image_dir()/(iid+'.png')
        try:
            im.save(f,format='PNG')
            s['page_images'].append(dict(id=uuid.uuid4().hex,image=dict(id=iid,width=im.width,height=im.height),x=.5,y=.5,scale=.5,rotation=0))
            s['page_order'].append(s['page_images'][-1]['id'])
            s['revision']+=1; write_scoped(s)
        except Exception:
            f.unlink(missing_ok=True); raise
        finally: im.close()
        return no_cache(s)


@bp.post(BASE+'/background-remove')
def extract_page_image():
    from .background_routes import process
    with LOCK:
        auth(['images', 'edit']); d=body(); s=scoped_state(); check(d,s)
        if set(d)-{'revision','source','id'}: fail('Unknown field')
        if d.get('source')=='panel':
            source=find_panel(s,d.get('id'))
        elif d.get('source')=='page-image':
            source=next((v for v in s['page_images'] if v['id']==ident(d.get('id'))),None)
        else: fail('Invalid source')
        if not source or not source.get('image'): fail('Image not found',404)
        f=image_dir()/(ident(source['image']['id'])+'.png')
        if not f.is_file(): fail('Image not found',404)
        raw=f.read_bytes(); target_page_id=s['page_id']
    try:
        result=process(raw, {'blur':0,'shrink':0,'white':'0'})
    except Exception as e:
        fail(str(e))
    with LOCK:
        s=scoped_state(target_page_id); check(d,s)
        iid=uuid.uuid4().hex; f=image_dir()/(iid+'.png')
        try:
            with Image.open(result) as im:
                im.save(f,format='PNG')
                s['page_images'].append(dict(id=uuid.uuid4().hex,image=dict(id=iid,width=im.width,height=im.height),x=.5,y=.5,scale=.5,rotation=0))
            s['page_order'].append(s['page_images'][-1]['id'])
            s['revision']+=1; write_scoped(s)
        except Exception:
            f.unlink(missing_ok=True); raise
        finally: result.close()
        return no_cache(s)


def crop_image(source, shape, box):
    if shape not in ('rectangle', 'ellipse', 'circle'):
        fail('Invalid crop shape')
    if not isinstance(box, list) or len(box) != 4 or any(type(v) is not int for v in box):
        fail('Invalid crop box')
    x,y,w,h=box
    if x<0 or y<0 or w<1 or h<1 or x+w>source.width or y+h>source.height or (shape=='circle' and w!=h):
        fail('Invalid crop bounds')
    im=source.crop((x,y,x+w,y+h)).convert('RGBA')
    if shape!='rectangle':
        mask=Image.new('L', (w,h))
        ImageDraw.Draw(mask).ellipse((0,0,w-1,h-1),fill=255)
        im.putalpha(ImageChops.multiply(im.getchannel('A'),mask))
    return im


@bp.post(BASE+'/crop')
def crop_page_image():
    with LOCK:
        auth(['images','edit']); d=body(); s=scoped_state(); check(d,s)
        if set(d)-{'revision','source','id','shape','box'}: fail('Unknown field')
        if d.get('source')=='panel':
            source=find_panel(s,d.get('id'))
        elif d.get('source')=='page-image':
            source=next((v for v in s['page_images'] if v['id']==ident(d.get('id'))),None)
        else: fail('Invalid source')
        if not source or not source.get('image'): fail('Image not found',404)
        src=image_dir()/(ident(source['image']['id'])+'.png')
        if not src.is_file(): fail('Image not found',404)
        with Image.open(src) as original:
            im=crop_image(original,d.get('shape'),d.get('box'))
        iid=uuid.uuid4().hex; f=image_dir()/(iid+'.png')
        try:
            im.save(f,format='PNG')
            s['page_images'].append(dict(id=uuid.uuid4().hex,image=dict(id=iid,width=im.width,height=im.height),x=.5,y=.5,scale=.5,rotation=0))
            s['page_order'].append(s['page_images'][-1]['id'])
            s['revision']+=1; write_scoped(s)
        except Exception:
            f.unlink(missing_ok=True); raise
        finally: im.close()
        return no_cache(s)


@bp.route(BASE+'/page-images/<pid>',methods=['GET','PATCH','DELETE'])
def page_image(pid):
    with LOCK:
        auth({'GET':'images','PATCH':'edit','DELETE':'delete'}[request.method]); s=scoped_state()
        items=s['page_images']; p=next((v for v in items if v['id']==ident(pid)),None)
        if p is None: fail('Image not found',404)
        f=image_dir()/(ident(p['image']['id'])+'.png')
        if request.method=='GET': return send_file(f,mimetype='image/png',max_age=0)
        d=body(); check(d,s)
        if request.method=='DELETE':
            if set(d)!={'revision'}: fail('Unknown field')
            items.remove(p)
            s['page_order'].remove(p['id'])
        else:
            if set(d)-{'revision','x','y','scale','rotation','order','visible'}: fail('Unknown field')
            for k,lo,hi in [('x',-10,10),('y',-10,10),('scale',.01,10),('rotation',-360,360)]:
                if k in d:
                    v=d[k]
                    if type(v) not in (int,float) or not lo<=v<=hi: fail('Invalid transform')
                    p[k]=v
            if 'visible' in d:
                if type(d['visible']) is not bool: fail('Invalid visible')
                p['visible']=d['visible']
            if 'order' in d:
                i=d['order']
                if type(i) is not int or not 0<=i<len(items): fail('Invalid order')
                items.remove(p); items.insert(i,p)
                ids=iter(v['id'] for v in items); image_ids={v['id'] for v in items}
                s['page_order']=[next(ids) if k in image_ids else k for k in s['page_order']]
        s['revision']+=1; write_scoped(s)
        if request.method=='DELETE': f.unlink(missing_ok=True)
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


def generate_image(app, snapshot, page_id):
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
            latest=state(); target=select_page(latest,page_id); p=find_panel(target,snapshot['id'])
            if p != snapshot: raise RuntimeError('コマが生成中に変更されたため、画像を反映しませんでした。')
            old=p.get('image'); iid=uuid.uuid4().hex; f=image_dir()/(iid+'.png')
            try:
                im.save(f,format='PNG'); p['image']=dict(id=iid,width=im.width,height=im.height)
                p['transform']=dict(scale=1,x=0,y=0); latest['revision']+=1; write_scoped(latest)
            except Exception:
                f.unlink(missing_ok=True); raise
            if old: (image_dir()/(ident(old['id'])+'.png')).unlink(missing_ok=True)
            return iid


def generation_worker(app, job, snapshot, lock):
    global ACTIVE_JOB
    with app.app_context():
        try:
            iid=generate_image(app,snapshot,job['page_id'])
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
        muse=auth('generate'); d=body(); rid=ident(d.get('request_id')); s=scoped_state()
        ledger=forge.root()/'requests.json'; day=datetime.date.today().isoformat()
        history=read(ledger,{'day':day,'ids':{},'count':0})
        if history['day']!=day: history={'day':day,'ids':{},'count':0}
        if rid in history['ids']:
            old=read(job_path(history['ids'][rid]))
            if old and old.get('panel_id')==pid and old.get('page_id',s['page_id'])==s['page_id']: return no_cache(old)
            fail('Request ID already used',409)
        check(d,s); p=find_panel(s,pid)
        if not p['positive'].strip(): fail('ポジティブプロンプトが空です。')
        validated=forge.settings(p['settings'])
        if len(validated['seeds'])!=1: fail('One seed per panel')
        if len(history['ids'])>=1000 or (muse and history['count']>=DAILY_MUSE_IMAGES): fail('Daily limit',429)
        if muse:
            try: forge.disk(muse=True)
            except RuntimeError as e: fail(str(e),507)
        lock=current_app.config['FORGE_GENERATION_LOCK']
        if not lock.acquire(False): fail('Forge Neo busy',409)
        job=dict(page_id=s['page_id'],job_id=uuid.uuid4().hex,panel_id=pid,status='running')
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
        auth('read' if request.method=='GET' else 'edit'); s=scoped_state()
        if request.method=='GET': return no_cache(dict(plan=s['plan'],revision=s['revision']))
        d=body(); check(d,s)
        if set(d)!={'revision','plan'}: fail('Invalid plan request')
        s['plan']=merge_plan(s['plan'],d['plan'],PAGE_PLAN)
        s['revision']+=1; write_scoped(s); return no_cache(s)


def batch_worker(app, job, snapshots, lock):
    global ACTIVE_JOB
    with app.app_context():
        try:
            for snapshot in snapshots:
                with LOCK:
                    if find_panel(select_page(state(),job['page_id']),snapshot['id'])!=snapshot: raise RuntimeError('コマが変更されたため連続生成を停止しました。')
                    job['current_panel_id']=snapshot['id']; write(job_path(job['job_id']),job)
                iid=generate_image(app,snapshot,job['page_id'])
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
        muse=auth('generate'); d=body(); rid=ident(d.get('request_id')); s=scoped_state()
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
            if old and old.get('panel_ids')==ids and old.get('page_id',s['page_id'])==s['page_id']: return no_cache(old)
            fail('Request ID already used',409)
        check(d,s); snapshots=[]
        for pid in ids:
            p=find_panel(s,pid)
            if not p['positive'].strip(): fail('ポジティブプロンプトが空です。')
            if len(forge.settings(p['settings'])['seeds'])!=1: fail('One seed per panel')
            snapshots.append(copy.deepcopy(p))
        if len(history['ids'])>=1000 or (muse and history['count']+len(ids)>DAILY_MUSE_IMAGES): fail('Daily limit',429)
        if muse:
            try: forge.disk(muse=True)
            except RuntimeError as e: fail(str(e),507)
        lock=current_app.config['FORGE_GENERATION_LOCK']
        if not lock.acquire(False): fail('Forge Neo busy',409)
        job=dict(page_id=s['page_id'],job_id=uuid.uuid4().hex,panel_ids=ids,status='running',total=len(ids),completed=0,results=[])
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
    common=dict(visible=True,x=.5,y=.5,strokeColor='#222222',strokeWidth=.005)
    defaults=dict(text='',fontFamily='sans-serif',fontSize=.065,writingMode='horizontal',color='#222222') if kind=='text' else dict(balloonType='ellipse',width=.55,height=.35,fillColor='#ffffff',hasTail=True,tailX=.15,tailY=.25)
    allowed={**common,**defaults}
    if set(d)-set(allowed)-{'id','type'}: fail('Unknown layer field')
    out={**allowed,**d,'id':ident(d['id']) if 'id' in d else uuid.uuid4().hex}
    if type(out['visible']) is not bool: fail('Invalid visible')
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
        muse=auth('read' if request.method=='GET' else 'edit'); s=scoped_state(); p=find_panel(s,pid)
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
        p['layers']=result; s['revision']+=1; write_scoped(s); return no_cache(s)


@bp.route(BASE+'/panels/<pid>/layers/<lid>',methods=['PATCH','DELETE'])
def layer(pid,lid):
    with LOCK:
        auth('delete' if request.method=='DELETE' else 'edit'); d=body(); s=scoped_state(); check(d,s); p=find_panel(s,pid)
        old=next((x for x in p['layers'] if x['id']==ident(lid)),None)
        if old is None: fail('Layer not found',404)
        if request.method=='DELETE':
            if set(d)!={'revision'}: fail('Invalid delete request')
            p['layers'].remove(old)
        else:
            if set(d)!={'revision','layer'} or not isinstance(d['layer'],dict) or set(d['layer']) & {'id','type'}: fail('Invalid patch')
            p['layers'][p['layers'].index(old)]=validate_layer({**old,**d['layer']})
        s['revision']+=1; write_scoped(s); return no_cache(s)

def normalize_page(s):
    s.setdefault('page_layers', [])
    ids = [v['id'] for v in s['page_images'] + s['page_layers']]
    order = list(dict.fromkeys(k for k in s.get('page_order', []) if k in ids))
    s['page_order'] = order + [k for k in ids if k not in order]


@bp.route(BASE+'/page-layers', methods=['GET','POST'])
def page_layers():
    with LOCK:
        auth('read' if request.method == 'GET' else 'edit'); s=scoped_state()
        if request.method == 'GET': return no_cache(dict(layers=s['page_layers'], revision=s['revision']))
        d=body(); check(d,s)
        if set(d) != {'revision','layer'} or len(s['page_layers']) >= 32: fail('Invalid layer request or layer limit')
        l=validate_layer(d['layer'])
        if l['id'] in s['page_order']: fail('Duplicate ID')
        s['page_layers'].append(l); s['page_order'].append(l['id'])
        s['revision']+=1; write_scoped(s); return no_cache(s)


@bp.route(BASE+'/page-layers/<lid>', methods=['PATCH','DELETE'])
def page_layer(lid):
    with LOCK:
        auth('delete' if request.method == 'DELETE' else 'edit'); s=scoped_state(); d=body(); check(d,s)
        old=next((l for l in s['page_layers'] if l['id']==ident(lid)),None)
        if old is None: fail('Layer not found',404)
        if request.method == 'DELETE':
            if set(d) != {'revision'}: fail('Invalid delete request')
            s['page_layers'].remove(old); s['page_order'].remove(lid)
        else:
            if set(d) != {'revision','layer'} or not isinstance(d['layer'],dict) or set(d['layer']) & {'id','type'}: fail('Invalid patch')
            s['page_layers'][s['page_layers'].index(old)]=validate_layer({**old,**d['layer']})
        s['revision']+=1; write_scoped(s); return no_cache(s)


@bp.put(BASE+'/page-order')
def page_order():
    with LOCK:
        auth('edit'); s=scoped_state(); d=body(); check(d,s)
        order=d.get('order')
        if set(d) != {'revision','order'} or not isinstance(order,list) or any(not isinstance(k,str) for k in order) or len(order)!=len(s['page_order']) or set(order)!=set(s['page_order']): fail('Invalid order')
        s['page_order']=order
        rank={k:i for i,k in enumerate(order)}
        s['page_images'].sort(key=lambda v:rank[v['id']]); s['page_layers'].sort(key=lambda v:rank[v['id']])
        s['revision']+=1; write_scoped(s); return no_cache(s)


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
                for p in document_items(s):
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
        if document_has_content(old): require_permissions(muse, 'delete')
        created=[]
        try:
            with zipfile.ZipFile(f) as z:
                record=json.loads(z.read('project.json')); s=normalize_document(record['state'])
                for p in document_items(s):
                    if p.get('image'):
                        name=ident(p['image']['id'])+'.png'; iid=uuid.uuid4().hex; dest=image_dir()/(iid+'.png'); created.append(dest)
                        with z.open('images/'+name) as src, dest.open('wb') as dst: shutil.copyfileobj(src,dst)
                        p['image']['id']=iid
            s.update(project_id=pid,project_title=record['title'],revision=old['revision']+1,saved_revision=old['revision']+1); write(path(),s)
        except Exception:
            for dest in created: dest.unlink(missing_ok=True)
            raise
        for p in document_items(old):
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
        if document_has_content(old): require_permissions(muse, 'delete')
        s=make_state(layouts()[0],old['revision']+1); write(path(),s)
        for p in document_items(old):
            if p.get('image'): (image_dir()/(ident(p['image']['id'])+'.png')).unlink(missing_ok=True)
        return no_cache(state())

# Export requests are rendered by the open manga page using the same browser renderer.
@bp.post(BASE+'/exports')
def request_export():
    with LOCK:
        auth('images'); d=body(); s=state(); check(d,s)
        if ACTIVE_JOB: fail('画像生成中です',409)
        width=d.get('width'); height=d.get('height')
        if type(width) is not int or type(height) is not int or min(width,height)<EXPORT_MIN_SIDE or width*height>EXPORT_MAX_PIXELS or abs(width/height-210/297)>EXPORT_RATIO_TOLERANCE: fail('Invalid export size')
        fmt=d.get('format','png')
        if fmt not in ('png','zip','pdf'): fail('Invalid export format')
        pid=request.args.get('page_id',d.get('page_id'))
        if fmt=='png':
            ids=[select_page(s,pid)['page_id']]
        else:
            if pid is not None: fail('Document export does not accept page_id')
            ids=list(s['page_sequence'])
        eid=uuid.uuid4().hex; record=dict(id=eid,revision=s['revision'],width=width,height=height,status='pending',format=fmt,page_ids=ids)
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
        if request.form.get('error'):
            if auth('images'): fail('Browser only',403)
            d.update(status='failed',error=request.form['error'][:500]); write(f,d); return no_cache(d)
        upload=request.files.get('image')
        if not upload: fail('Image required')
        fmt=d.get('format','png')
        def validate_png(stream):
            with Image.open(stream) as im:
                if im.format!='PNG' or im.size!=(d['width'],d['height']): fail('Invalid PNG')
                im.verify()
        try:
            if fmt=='png': validate_png(upload.stream)
            elif fmt=='zip':
                with zipfile.ZipFile(upload.stream) as z:
                    count=len(d['page_ids']); digits=max(3,len(str(count)))
                    names=[f'page_{i:0{digits}d}.png' for i in range(1,count+1)]
                    if z.namelist()!=names: fail('Invalid ZIP page list')
                    for info in z.infolist():
                        if info.file_size>MANGA_EXPORT_REQUEST_LIMIT: fail('Export size limit',413)
                        with z.open(info) as stream: validate_png(stream)
            elif fmt=='pdf':
                if upload.stream.read(9)!=b'%PDF-1.4\n': fail('Invalid PDF')
                upload.stream.seek(-6,2)
                if upload.stream.read()!=b'%%EOF\n': fail('Invalid PDF')
            else: fail('Invalid export format')
        except (OSError,ValueError,zipfile.BadZipFile): fail('Invalid export file')
        upload.stream.seek(0); upload.save(path().parent/('export-'+eid+'.'+fmt)); d['status']='completed'; write(f,d); return no_cache(d)

@bp.get(BASE+'/exports/<eid>/image')
@bp.get(BASE+'/exports/<eid>/file')
def download_export(eid):
    with LOCK:
        auth('images'); eid=ident(eid); d=read(path().parent/('export-'+eid+'.json'))
        if not d or d['status']!='completed': fail('Export not found',404)
        fmt=d.get('format','png'); f=path().parent/('export-'+eid+'.'+fmt)
        if not f.is_file(): fail('Export not found',404)
        return send_file(f,mimetype={'png':'image/png','zip':'application/zip','pdf':'application/pdf'}[fmt],as_attachment=True,download_name='manga.'+fmt)
