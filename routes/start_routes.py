from urllib.parse import urlsplit
from flask import Blueprint, current_app, jsonify, render_template, request
from routes.prompt_list_routes import local, control, LOCK, root

start_bp = Blueprint('start', __name__)
KEYS = {'rikai': 'llama_server_url', 'forge': 'forge_server_url'}

@start_bp.before_request
def guard():
    if not local() or (request.headers.get('Origin') and request.headers['Origin'] != request.host_url.rstrip('/')):
        return jsonify(error='ローカル管理画面からのみ操作できます。'), 403

@start_bp.get('/')
def index():
    return render_template('index.html')

@start_bp.get('/api/start/settings')
def settings():
    cfg = current_app.config['APP_CONFIG']
    return jsonify({name: cfg[key] for name, key in KEYS.items()})

@start_bp.post('/api/start/settings')
def save_settings():
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or set(data) != {'service', 'url'} or data['service'] not in KEYS:
        return jsonify(error='設定が不正です。'), 400
    url = data['url']
    try:
        if not isinstance(url, str) or len(url) > 2048 or any(c.isspace() for c in url):
            raise ValueError()
        parsed = urlsplit(url)
        if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ('', '/'):
            raise ValueError()
        if parsed.port is not None and not 1 <= parsed.port <= 65535:
            raise ValueError()
    except ValueError:
        return jsonify(error='http://127.0.0.1:8080 のような接続先を指定してください。'), 400
    cfg = current_app.config['APP_CONFIG']; key = KEYS[data['service']]
    with current_app.config['CONFIG_LOCK']:
        old = cfg[key]; cfg[key] = url.rstrip('/')
        try:
            current_app.config['SAVE_APP_CONFIG']()
        except Exception:
            cfg[key] = old
            raise
    return jsonify(success=True)

@start_bp.get('/api/start/network')
def network():
    cfg = current_app.config['APP_CONFIG']
    try:
        ip = current_app.config['TAILSCALE_IPV4']()
        detail = ''
    except Exception as exc:
        ip = None; detail = str(exc)
    with LOCK:
        c = control()
        log = root() / 'audit.log'
        last = None
        if log.is_file():
            with log.open('rb') as f:
                f.seek(max(0, log.stat().st_size - 4096)); lines = f.read().decode('utf-8', errors='replace').splitlines()
            if lines: last = lines[-1][:23]
    return jsonify(tailscale=dict(ip=ip, detail=detail, active=cfg['tailscale']), muse=dict(enabled=c['enabled'], url=current_app.config.get('EXTERNAL_API_URL'), last_api_access=last))

@start_bp.route('/api/start/update-status', methods=['GET', 'POST'])
def update_status():
    from routes.update_status import check
    return jsonify(check(current_app.root_path, force=request.method == 'POST'))
