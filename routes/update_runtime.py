"""Local browser update coordination; the launcher owns file replacement."""
import hashlib
import json
import os
import re
import threading
import time
import uuid
from pathlib import Path
from flask import g, jsonify, request
from routes.prompt_list_routes import local
from routes.update_status import check, read

INSTANCE = uuid.uuid4().hex
LOCK = threading.RLock()
active = 0
stopping = False

# Only explicitly verified read-only requests bypass the busy counter.
PASSIVE_PATHS = frozenset({
    '/api/status',
    '/api/start/rikai-launcher/status',
    '/api/start/forge-launcher/status',
    '/api/start/settings',
    '/api/forge/status',
    '/api/tag-dictionary/status',
    '/api/tag-dictionary/progress',
    '/lora-training/api/status',
    '/lora-training/api/system',
})


def code_fingerprint(root):
    """Hash application contents, not timestamps or user data."""
    paths = [root / name for name in ('app.py', 'version.json', 'requirements.txt') if (root / name).is_file()]
    for directory in ('routes', 'image_editor', 'templates', 'static'):
        paths.extend(p for p in (root / directory).rglob('*')
                     if p.is_file() and '__pycache__' not in p.parts
                     and p.suffix not in ('.pyc', '.pyo'))
    digest = hashlib.sha256()
    for path in sorted(paths, key=lambda p: p.relative_to(root).as_posix()):
        name = path.relative_to(root).as_posix().encode('utf-8')
        digest.update(len(name).to_bytes(8, 'big'))
        digest.update(name)
        digest.update(hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def install(app, background_busy):
    root = Path(app.root_path)
    data = root / 'usr-data'
    revision = code_fingerprint(root)

    @app.before_request
    def update_gate():
        global active
        if request.path == '/api/update/runtime':
            return None
        with LOCK:
            if stopping:
                return jsonify(error='アップデート準備中です。'), 503
            if request.method in ('GET', 'HEAD'):
                if request.path in PASSIVE_PATHS or request.endpoint == 'static':
                    return None
                # The first network check can create the Muse control file.
                if (request.path == '/api/start/network'
                        and (data / 'prompt-list' / 'control.json').is_file()):
                    return None
                if request.endpoint == 'viewer.original':
                    return None
            active += 1
            g.update_counted = True

    @app.teardown_request
    def release_request(exc):
        global active
        if g.pop('update_counted', False):
            with LOCK:
                active -= 1

    @app.after_request
    def browser_assets(response):
        if response.mimetype == 'text/html' and not response.direct_passthrough and response.status_code == 200:
            html = response.get_data(as_text=True)
            html = re.sub(r'(<head\b[^>]*>)', lambda m: m[0] +
                f'<meta name="studio-instance" content="{INSTANCE}"><meta name="studio-revision" content="{revision}"><script src="/static/common/update-runtime.js?v={revision}"></script>', html, count=1, flags=re.I)
            # Version local CSS and JS URLs without disabling normal caching.
            html = re.sub(r'((?:src|href)=["\'])(/static/[^"\']+\.(?:js|css))(["\'])', lambda m: m[1] + m[2] + '?v=' + revision + m[3], html, flags=re.I)
            response.set_data(html)
        return response

    @app.get('/api/update/runtime')
    def runtime():
        if not local():
            return jsonify(error='ローカル専用です。'), 403
        response = jsonify(instance=INSTANCE, revision=revision, stopping=stopping, result=read(data / 'update-result.json'))
        response.headers['Cache-Control'] = 'no-store'
        return response

    @app.post('/api/start/apply-update')
    def apply_update():
        global stopping
        if not local() or request.headers.get('Origin') != request.host_url.rstrip('/') or request.headers.get('X-Studio-Instance') != INSTANCE:
            return jsonify(error='ローカル管理画面からのみ操作できます。'), 403
        if not re.fullmatch(r'[a-f0-9]{32}', os.environ.get('PROMPTORIA_LAUNCH_TOKEN', '')):
            return jsonify(error='start.bat から起動してください。'), 409
        payload = request.get_json(silent=True)
        target = payload.get('target') if isinstance(payload, dict) else None
        info = check(root, force=True)
        if info['status'] != 'available' or target != info['latest']:
            return jsonify(error='更新情報が変わりました。再確認してください。'), 409
        with LOCK:
            if stopping or active != 1 or background_busy():
                return jsonify(error='処理中の作業があります。完了後に再試行してください。'), 409
            # A successful request is the only path to the reserved launcher exit code.
            temp = data / 'update-request.tmp'
            temp.write_text(json.dumps({'target': target, 'instance': INSTANCE, 'port': request.host.split(':')[-1]}), encoding='utf-8')
            temp.replace(data / 'update-request.json')
            stopping = True
        def finish():
            # Allow the HTTP response to reach the browser before terminating.
            time.sleep(2)
            os._exit(42)
        threading.Thread(target=finish, daemon=True).start()
        return jsonify(success=True)
