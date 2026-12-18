"""Local TrainTrain bridge; browser lifetime is independent of the job."""
import csv
import re
import zipfile
from routes.lora_metadata import enrich, saved_file, additions
import json
import os
from urllib.parse import urlsplit
import math
import subprocess
import threading
import time
import uuid
from pathlib import Path

import requests
from PIL import Image
from flask import Blueprint, current_app, jsonify, render_template, request
from routes.lora_routes import title_of
from routes.prompt_list_routes import local
from routes.native_dialog import choose_path

bp = Blueprint('lora_training', __name__, url_prefix='/lora-training')
LOCK = threading.RLock()
JOB = {'state': 'idle'}
ACTIVE = {'submitting', 'queued', 'preparing', 'running', 'stopping', 'unknown'}
FIELDS = {
    'model': '学習モデル', 'vae': 'VAE', 'text encoder': 'Text Encoder',
    'save lora name': 'LoRA保存名', 'image size(height, width)': '学習解像度',
    'train iterations': '学習ステップ数', 'train batch size': 'バッチサイズ',
    'train learning rate': '学習率', 'network rank': 'Network Rank',
    'network alpha': 'Network Alpha', 'train optimizer': 'Optimizer',
    'train lr scheduler': 'LR Scheduler',
    'train model precision': 'モデル精度', 'train lora precision': 'LoRA学習精度',
    'save precision': '保存精度',
}
CACHE_LOCK = threading.Lock()
CACHE = {}
LAUNCH_LOCK = threading.Lock()
LAUNCH_PROCESS = None

@bp.before_request
def local_only():
    if request.endpoint == 'lora_training.system': return None
    if not local() or (request.headers.get('Origin') and request.headers['Origin'] != request.host_url.rstrip('/')):
        return jsonify(error='ローカル管理画面からのみ操作できます。'), 403

def extension_path():
    if urlsplit(base()).hostname not in ('localhost', '127.0.0.1', '::1'):
        raise ValueError('別PCのTrainTrainは自動検出できません。')
    bat = current_app.config['APP_CONFIG'].get('forge_start_bat', '')
    roots = [Path(bat).parent] if bat else []
    if os.name == 'nt':
        port = urlsplit(base()).port or 80
        command = f"Get-NetTCPConnection -State Listen -LocalPort {port} -ErrorAction SilentlyContinue | ForEach-Object {{ (Get-CimInstance Win32_Process -Filter ('ProcessId=' + $_.OwningProcess)).ExecutablePath }}"
        try:
            r = subprocess.run(['powershell.exe','-NoProfile','-NonInteractive','-Command',command], capture_output=True, text=True, timeout=8, creationflags=subprocess.CREATE_NO_WINDOW)
            for line in r.stdout.splitlines():
                if line.strip(): roots.extend(Path(line.strip()).parents)
        except (OSError, subprocess.SubprocessError): pass
    for root in roots:
        candidate = root/'extensions'/'sd-webui-traintrain'
        if (candidate/'trainer'/'train.py').is_file(): return candidate
    raise ValueError('TrainTrainを自動検出できません。Forge Neoの起動BATを登録してください。')

@bp.route('/api/launcher', methods=['GET','POST'])
def launcher():
    cfg = current_app.config['APP_CONFIG']
    if request.method == 'POST':
        path = Path(request.get_json()['path'])
        if any(c in str(path) for c in '%!&|<>^\"') or not path.is_absolute() or path.suffix.lower() != '.bat' or not path.is_file(): return jsonify(error='有効なBATファイルを指定してください。'),400
        with current_app.config['CONFIG_LOCK']:
            cfg['forge_start_bat'] = str(path)
            current_app.config['SAVE_APP_CONFIG']()
    return jsonify(path=cfg.get('forge_start_bat',''), launching=LAUNCH_PROCESS is not None and LAUNCH_PROCESS.poll() is None)

@bp.post('/api/launcher/browse')
def browse_launcher():
    try:
        initial = (request.get_json(silent=True) or {}).get('path') or current_app.config['APP_CONFIG'].get('forge_start_bat', '')
        return jsonify(path=choose_path(initial, file=True, title='Forge Neo 起動BATを選択'))
    except Exception as e:
        return jsonify(error=str(e)), 400


def prepare_forge_launch_bat(source, root):
    # 標準の webui-user.bat の直線的な設定だけを安全に変換する。
    # バイト列のまま処理し、元の文字コードと改行を維持する。
    raw = source.read_bytes()
    error = '起動BATの形式を安全に変換できません。本アプリ外から --api を指定して起動してください。'
    if b'\x00' in raw or raw.startswith(b'\xef\xbb\xbf'):
        raise ValueError(error)
    lines = raw.splitlines(keepends=True)
    result = []
    calls = 0
    for line in lines:
        body = line.rstrip(b'\r\n')
        ending = line[len(body):]
        stripped = body.strip()
        if b'^' in body or b'\x1a' in body:
            raise ValueError(error)
        if not stripped or re.fullmatch(rb'@?echo\s+off', stripped, re.I) or re.match(rb'(?:rem(?:\s|$)|::)', stripped, re.I):
            result.append(line)
            continue
        if calls:
            raise ValueError(error)
        # %~dp0 はコピー先ではなく元のBATのディレクトリを参照する。
        body = re.sub(rb'%~dp0', b'%PROMPTORIA_FORGE_SOURCE_DIR%', body, flags=re.I)
        stripped = body.strip()
        if re.fullmatch(rb'@?call\s+(?:webui\.bat|"webui\.bat"|"?%PROMPTORIA_FORGE_SOURCE_DIR%webui\.bat"?)', stripped, re.I):
            # 最終設定の後に追加するため、既存の引数や変数展開を維持する。
            result.append(b'set "COMMANDLINE_ARGS=%COMMANDLINE_ARGS% --api"\r\n')
            result.append(body + ending)
            calls += 1
            continue
        if not re.fullmatch(rb'@?set\s+(?:"[A-Za-z_][A-Za-z0-9_]*=[^"\r\n]*"|[A-Za-z_][A-Za-z0-9_]*=.*)', stripped, re.I):
            raise ValueError(error)
        if re.search(rb'[&|<>^!]|%[0-9*]|%~', body) or re.match(rb'@?set\s+"?PROMPTORIA_FORGE_SOURCE_DIR=', stripped, re.I):
            raise ValueError(error)
        result.append(body + ending)
    if calls != 1:
        raise ValueError(error)
    # 既存のリテラル指定がある場合は追加行を省略する。
    assignments = [re.match(rb'\s*@?set\s+"?COMMANDLINE_ARGS=(.*?)"?\s*$', x.rstrip(b'\r\n'), re.I) for x in result if x != b'set "COMMANDLINE_ARGS=%COMMANDLINE_ARGS% --api"\r\n']
    # 最後の代入を確認する（コメントや後続の空行にも対応）。
    args = [m.group(1) for m in assignments if m]
    if args and b'"' not in args[-1] and re.search(rb'(?:^|\s)--api(?:\s|$)', args[-1]):
        result.remove(b'set "COMMANDLINE_ARGS=%COMMANDLINE_ARGS% --api"\r\n')
    folder = Path(root) / 'usr-data' / 'forge-launcher'
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / 'webui-promptoria.bat'
    if any(c in str(target) for c in '%!&|<>^"'):
        raise ValueError(error)
    if target.resolve() == source.resolve():
        raise ValueError('元の起動BATを指定してください。')
    temp = folder / (uuid.uuid4().hex + '.tmp')
    try:
        temp.write_bytes(b''.join(result))
        os.replace(temp, target)
    finally:
        temp.unlink(missing_ok=True)
    return target


@bp.post('/api/launch')
def launch():
    global LAUNCH_PROCESS
    with LAUNCH_LOCK:
        try:
            if os.name != 'nt' or urlsplit(base()).hostname not in ('localhost','127.0.0.1','::1'): raise ValueError('ローカルWindows環境専用です。')
            if LAUNCH_PROCESS is not None and LAUNCH_PROCESS.poll() is None: raise ValueError('起動済みまたは起動中です。')
            try:
                r = requests.get(base()+'/config',timeout=2)
                if r.ok: return jsonify(error='Forge Neoは起動済みです。'),409
            except requests.RequestException: pass
            path = Path(current_app.config['APP_CONFIG'].get('forge_start_bat',''))
            if any(c in str(path) for c in '%!&|<>^\"') or not path.is_absolute() or path.suffix.lower() != '.bat' or not path.is_file(): raise ValueError('起動BATを登録してください。')
            generated = prepare_forge_launch_bat(path, current_app.root_path)
            env = os.environ.copy()
            env['PROMPTORIA_FORGE_SOURCE_DIR'] = str(path.parent) + os.sep
            LAUNCH_PROCESS = subprocess.Popen([os.environ.get('COMSPEC','cmd.exe'),'/d','/v:off','/c','call',str(generated)], cwd=path.parent, env=env, creationflags=subprocess.CREATE_NEW_CONSOLE)
            return jsonify(ok=True)
        except Exception as e: return jsonify(error=str(e)),400

def preset_root():
    root = Path(current_app.root_path)/'usr-data'/'lora-training'/'presets'
    root.mkdir(parents=True,exist_ok=True)
    return root

@bp.get('/api/presets')
def presets():
    return jsonify(names=sorted(p.stem for p in preset_root().glob('*.json')))

@bp.post('/api/preset')
def preset():
    try:
        d=request.get_json(); name=title_of(d['name']); root=preset_root(); path=root/(name+'.json')
        with LOCK:
            if d['action']=='open': return jsonify(data=json.loads(path.read_text(encoding='utf-8')))
            if d['action']=='delete':
                from send2trash import send2trash
                send2trash(str(path)); return jsonify(ok=True)
            if d['action']!='save': raise ValueError('操作が不正です。')
            if path.exists() and not d.get('overwrite'): return jsonify(error='同名の設定があります。'),409
            data=d['data']
            data.pop('directory', None)
            data.get('settings', {}).pop('use gradient checkpointing', None)
            if set(data.get('settings',{})) != set(FIELDS): raise ValueError('設定項目が不正です。')
            temp=root/(uuid.uuid4().hex+'.tmp')
            try:
                temp.write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf-8'); temp.replace(path)
            finally: temp.unlink(missing_ok=True)
            return jsonify(ok=True)
    except Exception as e: return jsonify(error=str(e)),400



def active():
    with LOCK:
        return JOB['state'] in ACTIVE


def base():
    return current_app.config['APP_CONFIG']['forge_server_url'].rstrip('/')


def config(url):
    r = requests.get(url + '/config', timeout=5)
    r.raise_for_status()
    c = r.json()
    deps = {d.get('api_name'): d for d in c['dependencies']}
    if not all(k in deps for k in ('train', 'stop_time', 'stop_time_1')):
        raise ValueError('TrainTrain APIが見つかりません。')
    components = {x['id']: x for x in c['components']}
    inputs = [components[i] for i in deps['train']['inputs']]
    labels = {}
    for i, x in enumerate(inputs):
        label = str(x['props'].get('label') or '').lower().replace('_', ' ')
        if label:
            labels.setdefault(label, []).append(i)
    required = set(FIELDS) | {'use gradient checkpointing', 'mode', 'lora data directory', 'lora trigger word', 'logging save csv', 'save overwrite', 'use 2nd pass settings', 'network train text encoder'}
    if not required <= labels.keys() or inputs[0]['type'] != 'checkbox':
        raise ValueError('未対応のTrainTrain入力構成です。')
    if c.get('protocol') not in ('sse_v1', 'sse_v2', 'sse_v3'):
        raise ValueError('未対応のGradioキュープロトコルです。')
    return deps, inputs, labels


def invoke(url, dep, data, notify=None):
    import json
    session = uuid.uuid4().hex
    def report(state, message):
        if notify:
            notify(state, message)
    report('submitting', 'Forge Neoへ学習開始要求を送信中')
    r = requests.post(url + '/queue/join', json={'data': data, 'fn_index': dep['id'], 'session_hash': session, 'event_data': None, 'trigger_id': None}, timeout=10)
    if not r.ok:
        raise RuntimeError(f'queue/join HTTP {r.status_code}: {r.text[:2000]}')
    event = r.json()['event_id']
    report('queued', 'Forge Neoが要求を受理しました。実行開始待ち')
    with requests.get(url + '/queue/data', params={'session_hash': session}, stream=True, timeout=(5, None)) as stream:
        if not stream.ok:
            raise RuntimeError(f'queue/data HTTP {stream.status_code}: {stream.text[:2000]}')
        for line in stream.iter_lines(chunk_size=1):
            if not line.startswith(b'data:'):
                continue
            msg = json.loads(line[5:])
            if msg.get('event_id') not in (None, event):
                continue
            kind = msg.get('msg')
            if kind == 'estimation':
                rank = msg.get('rank')
                report('queued', f'実行開始待ち（待ち順: {rank + 1}）' if isinstance(rank, int) else '実行開始待ち')
            elif kind == 'process_starts':
                report('preparing', 'TrainTrainの処理が開始されました。最初の学習ログ待ち')
            elif kind == 'process_completed':
                output = msg.get('output') or {}
                if not msg.get('success'):
                    raise RuntimeError('TrainTrain実行失敗: ' + json.dumps(output, ensure_ascii=False) + '（詳細がない場合はForge Neoのコンソールを確認）')
                return output.get('data', [])
            elif kind in ('queue_full', 'unexpected_error', 'server_stopped'):
                raise RuntimeError(str(msg))
    raise ConnectionError('学習APIの接続が終了しました。')


def gpu_status():
    with CACHE_LOCK:
        now = time.monotonic()
        if now - CACHE.get('time', -100) < 5:
            return CACHE['value']
        try:
            r = subprocess.run(['nvidia-smi', '--query-gpu=name,memory.used,memory.total,utilization.gpu,temperature.gpu,power.draw', '--format=csv,noheader,nounits'], capture_output=True, text=True, timeout=4, check=True, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            def metric(value):
                try:
                    result = float(value.strip())
                    return result if math.isfinite(result) else None
                except ValueError:
                    return None
            value = [{'name': n.strip(), 'used': int(u), 'total': int(t), 'free': int(t)-int(u), 'utilization': metric(util), 'temperature': metric(temp), 'power': metric(power)} for n,u,t,util,temp,power in csv.reader(r.stdout.splitlines())]
        except (OSError, ValueError, subprocess.SubprocessError):
            value = []
        CACHE.update(time=now, value=value)
        return value


def snapshot():
    with LOCK:
        return dict(JOB)


def points(job):
    if not job.get('logs'):
        return []
    root = Path(job['logs'])
    candidates = [p for p in root.glob('*/*.csv') if p.name.startswith(job['name']+'-') and p.name not in job['existing'] and not p.name.endswith('_copy.csv')]
    if len(candidates) != 1:
        return []
    try:
        with candidates[0].open(encoding='utf-8', newline='') as f:
            rows = csv.reader(f)
            found = False
            out = []
            for row in rows:
                if row[:2] == ['Step', 'Loss']:
                    found = True
                    continue
                if found and len(row) >= 2:
                    try:
                        step, loss = int(row[0]), float(row[1])
                        if math.isfinite(loss): out.append([step, loss])
                    except ValueError:
                        pass
            return out
    except OSError:
        return []


@bp.get('/')
def page():
    return render_template('lora_training.html')


def dataset_path(d):
    root = Path(current_app.root_path)/'usr-data'/'lora'
    name = title_of(d['project'])
    path = root/name
    if not (root/(name+'.loraproj')).is_file() or not path.is_dir() or path.resolve().parent != root.resolve():
        raise ValueError('保存済み学習データを選択してください。')
    return path


def validate_dataset(root):
    errors, warnings = [], []
    extensions = {'.jpg','.jpeg','.png','.gif','.tif','.tiff','.bmp','.webp','.pcx','.ico'}
    images, captions, pairs = [], [], 0
    if not root.is_absolute() or not root.is_dir():
        errors.append('学習データフォルダが存在しません。')
    else:
        for folder, _, names in os.walk(root, onerror=lambda e: errors.append(str(e))):
            for name in names:
                p = Path(folder)/name
                if p.suffix in extensions and not name.startswith('.'):
                    images.append(p)
                elif p.suffix.lower() in extensions and p.suffix not in extensions:
                    warnings.append(f'大文字の画像拡張子: {p.relative_to(root)}')
                elif p.suffix in ('.txt','.caption'):
                    captions.append(p)
        used = set()
        for p in images:
            name = str(p.relative_to(root))
            try:
                with Image.open(p) as im: im.load()
            except Exception as e: errors.append(f'画像読み込み失敗: {name}: {e}')
            txt, cap = p.with_suffix('.txt'), p.with_suffix('.caption')
            existing = [x for x in (txt,cap) if x.is_file()]
            used.update(existing)
            if not existing:
                warnings.append(f'キャプションなし: {name}')
                continue
            pairs += 1
            if len(existing)==2: warnings.append(f'TXTとCAPTIONが重複（TXT優先）: {name}')
            try:
                if not existing[0].read_text(encoding='utf-8').strip(): warnings.append(f'空のキャプション: {existing[0].relative_to(root)}')
            except (OSError, UnicodeError) as e: errors.append(f'キャプション読み込み失敗: {existing[0].relative_to(root)}: {e}')
        for p in captions:
            if p not in used: warnings.append(f'対応画像なし: {p.relative_to(root)}')
        if not images: errors.append('学習対象画像がありません。')
    return dict(errors=errors,warnings=warnings,images=len(images),captions=len(captions),pairs=pairs)


@bp.post('/api/dataset/check')
def check_dataset():
    try: return jsonify(validate_dataset(dataset_path(request.get_json())))
    except Exception as e: return jsonify(error=str(e)),400


@bp.get('/api/connection')
def connection():
    try:
        r = requests.get(base()+'/config', timeout=5)
        r.raise_for_status()
    except Exception as e: return jsonify(online=False,traintrain=False,message='Forge Neo接続不可: '+str(e))
    try:
        config(base())
        extension_path()
        return jsonify(online=True,traintrain=True,message='Forge Neo・TrainTrain 接続済み')
    except Exception as e: return jsonify(online=True,traintrain=False,message='Forge Neo接続済み / '+str(e))


@bp.get('/api/settings')
def settings():
    try:
        _, inputs, labels = config(base())
        fields = []
        for key, title in FIELDS.items():
            x = inputs[labels[key][0]]
            p = x['props']
            fields.append(dict(key=key, title=title, type=x['type'], value='1' if key == 'train batch size' else p.get('value'), choices=[v[1] if isinstance(v,list) else v for v in p.get('choices', []) if not str(v).startswith('---')]))
        root = Path(current_app.root_path)/'usr-data'/'lora'
        projects = sorted(p.stem for p in root.glob('*.loraproj') if (root/p.stem).is_dir())
        return jsonify(fields=fields, projects=projects)
    except Exception as e:
        return jsonify(error=str(e)), 503


@bp.get('/api/status')
def status():
    job = snapshot()
    series = points(job)
    state = 'running' if series and job['state'] in ('queued', 'preparing', 'running') else job['state']
    return jsonify(state=state, elapsed=int(time.monotonic()-job['started']) if job['state'] in ACTIVE and 'started' in job else job.get('elapsed',0), notice=job.get('notice',''), name=job.get('name'), settings=job.get('settings'), message=job.get('message',''), step=series[-1][0] if series else 0, total=job.get('total',0), points=series)


@bp.get('/api/system')
def system():
    job = snapshot()
    series = points(job) if job['state'] in ACTIVE else []
    try:
        r = requests.get(base()+'/sdapi/v1/progress', params={'skip_current_image':'true'}, timeout=2)
        online = r.ok
    except requests.RequestException:
        online = False
    return jsonify(online=online, gpu=gpu_status(), state='running' if series and job['state'] in ('queued','preparing','running') else job['state'], step=series[-1][0] if series else 0, total=job.get('total',0))


@bp.post('/api/start')
def start():
    try:
        d = request.get_json()
        d.pop('directory', None)
        url = base()
        deps, inputs, labels = config(url)
        values = d['settings']
        values.pop('use gradient checkpointing', None)
        if set(values) != set(FIELDS): raise ValueError('設定項目が不正です。')
        name = title_of(values['save lora name'])
        if not re.fullmatch(r'[A-Za-z0-9_-]+', name):
            raise ValueError('LoRA保存名は半角英数字・アンダースコア・ハイフンのみ使用できます。')
        dataset = dataset_path(d)
        check = validate_dataset(dataset)
        if check['errors']: raise ValueError('\n'.join(check['errors']))
        if check['warnings'] and not d.get('accept_warnings'): raise ValueError('学習データの警告を確認してください。')
        extension = extension_path()
        if not extension.is_absolute() or not (extension/'trainer'/'train.py').is_file():
            raise ValueError('TrainTrainの拡張機能フォルダを指定してください。')
        data = [
            '' if x['type'] == 'textbox' and x['props'].get('value') is None
            else x['props'].get('value')
            for x in inputs
        ]
        data[0] = False
        ignore_vae = 'anima' in str(values['model']).lower()
        for key, value in values.items():
            x = inputs[labels[key][0]]
            if key == 'vae' and ignore_vae:
                data[labels[key][0]] = 'None'
                continue
            if x['type'] == 'dropdown':
                choices = [v[1] if isinstance(v,list) else v for v in x['props'].get('choices', [])]
                if value not in choices or str(value).startswith('---') or (key=='model' and not value): raise ValueError(key+' の選択値が不正です。')
            elif x['type'] == 'checkbox':
                if not isinstance(value,bool): raise ValueError(key)
            else:
                value = str(value)
            data[labels[key][0]] = value
        # Anima uses the VAE already loaded by Forge Neo.
        total = int(values['train iterations'])
        if total <= 0 or int(values['train batch size']) <= 0 or not math.isfinite(float(values['train learning rate'])) or float(values['train learning rate']) <= 0: raise ValueError('学習数値が不正です。')
        if len(str(values['image size(height, width)']).split(',')) not in (1,2) or any(int(x)<=0 or int(x)%64 for x in str(values['image size(height, width)']).split(',')): raise ValueError('解像度が不正です。')
        for key,value in {'use gradient checkpointing':True,'mode':'LoRA','lora data directory':str(dataset),'lora trigger word':'','logging save csv':True,'save overwrite':False,'use 2nd pass settings':False,'network train text encoder':False}.items():
            for i in labels[key]: data[i]=value
        trigger = ''
        with zipfile.ZipFile(dataset.parent/(dataset.name+'.loraproj')) as archive:
            trigger = str(json.loads(archive.read('project.json')).get('trigger') or '').strip()
        logs = extension/'logs'
        started_wall = time.time()
        with LOCK:
            if active(): return jsonify(error='学習中または状態不明です。'),409
            JOB.clear()
            JOB.update(state='submitting', started=time.monotonic(), name=name, total=total, logs=str(logs), existing=[p.name for p in logs.glob('*/*.csv')], settings=d, message='学習APIに接続中', url=url, notice='Animaの学習ではVAEの指定は無視されます。' if ignore_vae else '')
            def worker():
                try:
                    def notify(state, message):
                        with LOCK:
                            if JOB['state'] != 'stopping': JOB.update(state=state, message=message)
                    result = invoke(url,deps['train'],data,notify)
                    message = '\n'.join(str(x) for x in result)
                    state = 'stopped' if message.startswith('Stopped') else 'completed' if message.startswith('Successfully created') else 'failed'
                except Exception as e:
                    state,message='unknown',f'{type(e).__name__}: {e}'
                    with LOCK:
                        if JOB['state']=='submitting' and isinstance(e, RuntimeError): state='failed'
                        if str(e).startswith(('TrainTrain実行失敗:', "{'msg': 'queue_full'")): state='failed'
                if state in ('completed', 'stopped'):
                    try:
                        path = saved_file(message, name, extension.parent.parent, started_wall)
                        if path is not None:
                            match = re.search(r'_(\d+)steps(?:_\d+)?$', path.stem)
                            steps = int(match.group(1)) if match else total if state == 'completed' else None
                            enrich(path, additions(path, values, trigger, steps))
                            message += '\nメタデータを保存しました。'
                            try:
                                requests.post(url+'/sdapi/v1/refresh-loras', timeout=120).raise_for_status()
                            except requests.RequestException as e:
                                message += '\nLoRA一覧の更新に失敗しました: '+str(e)
                        elif state == 'completed' or 'Successfully created' in message:
                            raise ValueError('出力ファイルを特定できません。')
                    except Exception as e:
                        message += '\nメタデータ追加失敗（学習結果は保持）: '+str(e)
                with LOCK: JOB.update(state=state,message=message,elapsed=int(time.monotonic()-JOB['started']))
            threading.Thread(target=worker,daemon=True).start()
        return jsonify(ok=True)
    except Exception as e:
        return jsonify(error=str(e)),400


@bp.post('/api/stop')
def stop():
    save = request.get_json().get('save') is True
    with LOCK:
        if JOB['state'] not in ('preparing','running'): return jsonify(error='停止可能な学習がありません。'),409
        url=JOB['url']; previous=JOB['state']; JOB['state']='stopping'
    def worker():
        try:
            deps,_,_=config(url)
            invoke(url,deps['stop_time_1' if save else 'stop_time'],[save])
        except Exception as e:
            with LOCK:
                if JOB['state']=='stopping': JOB.update(state=previous,message='停止要求失敗: '+str(e))
    threading.Thread(target=worker,daemon=True).start()
    return jsonify(ok=True)
