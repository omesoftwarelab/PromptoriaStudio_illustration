from urllib.parse import urlsplit
from flask import Blueprint, current_app, jsonify, render_template, request
from routes.prompt_list_routes import local, control, LOCK, root

start_bp = Blueprint('start', __name__)
KEYS = {'forge': 'forge_server_url'}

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


# RikAI launcher (local administration only, via the existing blueprint guard).
import os
import shutil
import socket
import subprocess
import threading
from pathlib import Path
from routes.native_dialog import choose_path

_RIKAI_LOCK = threading.Lock()
_RIKAI_PROCESS = None


def _detect_rikai_exe():
    exe = shutil.which('llama-server.exe')
    if exe:
        return exe
    if os.name != 'nt':
        return ''

    # 起動後に更新された Windows の PATH も検索する。
    import winreg
    for hive, key in (
        (winreg.HKEY_CURRENT_USER, r'Environment'),
        (winreg.HKEY_LOCAL_MACHINE, r'SYSTEM\CurrentControlSet\Control\Session Manager\Environment'),
    ):
        try:
            with winreg.OpenKey(hive, key) as handle:
                value, _ = winreg.QueryValueEx(handle, 'Path')
            exe = shutil.which('llama-server.exe', path=os.path.expandvars(value))
            if exe:
                return exe
        except OSError:
            continue

    # WinGet の標準インストール先とコマンドリンクを検索する。
    local_appdata = os.environ.get('LOCALAPPDATA')
    if local_appdata:
        winget = Path(local_appdata) / 'Microsoft' / 'WinGet'
        link = winget / 'Links' / 'llama-server.exe'
        if link.is_file():
            return str(link.resolve())
        packages = winget / 'Packages'
        try:
            for folder in sorted(packages.glob('ggml.llamacpp_*')):
                exe = folder / 'llama-server.exe'
                if exe.is_file():
                    return str(exe)
                for exe in sorted(folder.glob('*/llama-server.exe')):
                    if exe.is_file():
                        return str(exe)
        except OSError:
            pass
    return ''


def _save_rikai_path(value):
    cfg = current_app.config['APP_CONFIG']
    with current_app.config['CONFIG_LOCK']:
        old = cfg.get('rikai_server_exe', '')
        if old == value:
            return
        cfg['rikai_server_exe'] = value
        try:
            current_app.config['SAVE_APP_CONFIG']()
        except Exception:
            cfg['rikai_server_exe'] = old
            raise


def _rikai_exe():
    # 保存済みの実体が有効なら検索しない。
    with current_app.config['CONFIG_LOCK']:
        configured = current_app.config['APP_CONFIG'].get('rikai_server_exe', '')
        if configured and Path(configured).is_file():
            return configured
        detected = _detect_rikai_exe()
        if detected and Path(detected).is_file():
            _save_rikai_path(detected)
            return detected
        return ''


def _rikai_port_busy(port):
    # bindで待受前の予約も検出する。Windowsでは排他的に確認する。
    with socket.socket() as sock:
        if hasattr(socket, 'SO_EXCLUSIVEADDRUSE'):
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            sock.bind(('127.0.0.1', port))
        except OSError:
            return True
        return False


def _rikai_settings(cfg, exe):
    return dict(path=exe, available=bool(exe), mode=cfg['rikai_mode'],
                port=cfg['rikai_port'], external_url=cfg['rikai_external_url'])


@start_bp.route('/api/start/rikai-launcher', methods=['GET', 'POST'])
def rikai_launcher():
    cfg = current_app.config['APP_CONFIG']
    if request.method == 'POST':
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or data.get('mode') not in ('local', 'external'):
            return jsonify(error='利用方式が不正です。'), 400
        mode = data['mode']
        changes = {'rikai_mode': mode}
        if mode == 'local':
            value, port = data.get('path'), data.get('port')
            if not isinstance(value, str) or type(port) is not int or not 1 <= port <= 65535:
                return jsonify(error='パスまたはポート番号が不正です。'), 400
            value = value.strip()
            if value:
                path = Path(value)
                if not path.is_absolute() or path.name.lower() != 'llama-server.exe' or not path.is_file():
                    return jsonify(error='llama-server.exeを指定してください。'), 400
            changes.update(rikai_server_exe=value, rikai_port=port,
                           llama_server_url=f'http://127.0.0.1:{port}')
        else:
            url = data.get('external_url')
            try:
                if not isinstance(url, str) or len(url) > 2048 or any(c.isspace() for c in url):
                    raise ValueError()
                parsed = urlsplit(url)
                if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ('', '/'):
                    raise ValueError()
                if parsed.port is not None and not 1 <= parsed.port <= 65535:
                    raise ValueError()
            except ValueError:
                return jsonify(error='接続先URLが不正です。'), 400
            changes.update(rikai_external_url=url.rstrip('/'), llama_server_url=url.rstrip('/'))
        with _RIKAI_LOCK, current_app.config['CONFIG_LOCK']:
            old = cfg.copy()
            cfg.update(changes)
            try:
                current_app.config['SAVE_APP_CONFIG']()
            except Exception:
                cfg.clear(); cfg.update(old)
                raise
            return jsonify(_rikai_settings(cfg, cfg.get('rikai_server_exe', '')))
    exe = _rikai_exe() if cfg['rikai_mode'] == 'local' else cfg.get('rikai_server_exe', '')
    return jsonify(_rikai_settings(cfg, exe))


@start_bp.get('/api/start/rikai-launcher/status')
def rikai_launcher_status():
    cfg = current_app.config['APP_CONFIG']
    with _RIKAI_LOCK:
        running = _RIKAI_PROCESS is not None and _RIKAI_PROCESS.poll() is None
        local_mode = cfg['rikai_mode'] == 'local'
        return jsonify(launching=running, occupied=local_mode and _rikai_port_busy(cfg['rikai_port']), local_url=local_mode)


@start_bp.post('/api/start/rikai-launcher/browse')
def rikai_browse():
    try:
        return jsonify(path=choose_path((request.get_json(silent=True) or {}).get('path') or _rikai_exe(), file=True, title='llama-server.exeを選択', file_filter='llama-server.exe|llama-server.exe'))
    except Exception as exc:
        return jsonify(error=str(exc)), 400


@start_bp.post('/api/start/rikai-launch')
def rikai_launch():
    global _RIKAI_PROCESS
    with _RIKAI_LOCK:
        if os.name != 'nt':
            return jsonify(error='Windows環境専用です。'), 400
        cfg = current_app.config['APP_CONFIG']
        if cfg['rikai_mode'] != 'local':
            return jsonify(error='外部LLMサーバーを利用する設定です。'), 400
        port = cfg['rikai_port']
        if (_RIKAI_PROCESS is not None and _RIKAI_PROCESS.poll() is None) or _rikai_port_busy(port):
            return jsonify(error=f'起動済み、起動中、またはポート{port}が使用中です。'), 409
        exe = _rikai_exe()
        env = os.environ.copy()
        env['PROMPTORIA_LLAMA_SERVER'] = exe or 'llama-server.exe'
        env['PROMPTORIA_RIKAI_PORT'] = str(port)
        try:
            _RIKAI_PROCESS = subprocess.Popen([os.environ.get('COMSPEC', 'cmd.exe'), '/d', '/v:off', '/c', 'start-rikai.bat'], cwd=current_app.root_path, env=env, creationflags=subprocess.CREATE_NEW_CONSOLE)
        except OSError as exc:
            current_app.logger.exception('RikAI launch failed')
            return jsonify(error='RikAIを起動できませんでした。'), 400
        return jsonify(ok=True)


@start_bp.get('/api/start/forge-launcher/status')
def forge_launcher_status():
    from routes import lora_training
    with lora_training.LAUNCH_LOCK:
        process = lora_training.LAUNCH_PROCESS
        return jsonify(launching=process is not None and process.poll() is None)
