"""Restricted mobile viewer, served on a separate Tailscale-only listener."""
from werkzeug.security import check_password_hash
from pathlib import PurePosixPath
from werkzeug.exceptions import NotFound
from flask import Blueprint, current_app, request, jsonify, render_template, abort, send_file, url_for, Response
from routes.viewer_routes import image_items, safe_file, scaled_image, thumb_key, delete_image

mobile_bp = Blueprint('mobile', __name__, url_prefix='/mobile')

@mobile_bp.before_request
def authorize():
    if request.endpoint == 'mobile.setup':
        from routes.prompt_list_routes import local
        if not local() or request.environ.get('mobile.only'):
            abort(403)
        return
    if not request.environ.get('mobile.only'):
        abort(404)
    auth = request.authorization
    config = current_app.config['APP_CONFIG']
    password_hash = config.get('mobile_password_hash', '')
    if not password_hash or not auth or auth.type != 'basic' or auth.username != config.get('mobile_username') or not check_password_hash(password_hash, auth.password or ''):
        return Response('Authentication required', 401, {'WWW-Authenticate': 'Basic realm="Promptoria Mobile", charset="UTF-8"', 'Cache-Control': 'no-store'})
    if request.method == 'POST' and (request.headers.get('X-Mobile-Action') != '1' or request.headers.get('Origin') != (current_app.config.get('MOBILE_URL') or '').removesuffix('/mobile/')):
        abort(403)

@mobile_bp.after_request
def headers(response):
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['Referrer-Policy'] = 'no-referrer'
    response.headers['X-Frame-Options'] = 'DENY'
    if request.endpoint not in ('mobile.preview',):
        response.headers['Cache-Control'] = 'no-store'
    return response

@mobile_bp.get('/setup')
def setup():
    return render_template('mobile/setup.html', address=current_app.config.get('MOBILE_URL'), username=current_app.config['APP_CONFIG'].get('mobile_username'))

@mobile_bp.get('/')
def index():
    return render_template('mobile/viewer.html')

def filtered():
    items = image_items()
    if request.args.get('nsfw') != '1':
        items = [i for i in items if not i['nsfw']]
    return items

def folder(item):
    return str(PurePosixPath(item['path']).parent)

@mobile_bp.get('/folders')
def folders():
    groups = {}
    for item in filtered():
        key = folder(item)
        group = groups.setdefault(key, {'name': key, 'count': 0, 'modified': 0})
        group['count'] += 1
        group['modified'] = max(group['modified'], item['modified'])
    return jsonify(sorted(groups.values(), key=lambda x: (-x['modified'], x['name'])))

@mobile_bp.get('/images')
def images():
    items = filtered()
    selected = request.args.get('folder')
    if selected is not None:
        items = [i for i in items if folder(i) == selected]
    sort = request.args.get('sort', 'new')
    items.sort(key=lambda i: (i['name'].casefold(), i['path']) if sort == 'name' else (i['modified'], i['path']), reverse=sort == 'new')
    offset = max(0, request.args.get('offset', 0, type=int))
    result = []
    for item in items[offset:offset+30]:
        try:
            path = safe_file(item['path']); stat = path.stat()
        except (OSError, NotFound):
            continue
        entry = {k: item[k] for k in ('path','name','size','width','height')}
        for edge in (320,768,1280):
            entry[str(edge)] = url_for('mobile.preview', edge=edge, rel=item['path'], v=thumb_key(path, stat, edge))
        entry['download'] = url_for('mobile.download', rel=item['path'])
        result.append(entry)
    return jsonify(items=result, total=len(items), next_offset=min(offset+30,len(items)))

@mobile_bp.get('/preview/<int:edge>/<path:rel>')
def preview(edge, rel):
    if edge not in (320,768,1280): abort(404)
    return scaled_image(rel, edge)

@mobile_bp.get('/download/<path:rel>')
def download(rel):
    path = safe_file(rel)
    return send_file(path, as_attachment=True, download_name=path.name, conditional=True)

@mobile_bp.post('/trash')
def trash():
    return delete_image()

@mobile_bp.get('/training/')
def training_page():
    return render_template('lora_training.html', mobile_training=True)


@mobile_bp.route('/training/api/<path:action>', methods=['GET', 'POST'])
def training_api(action):
    from routes import lora_training as training
    handlers = {
        'GET': {'connection': training.connection, 'settings': training.settings,
                'status': training.status, 'presets': training.presets},
        'POST': {'dataset/check': training.check_dataset, 'preset': training.preset,
                 'start': training.start, 'stop': training.stop},
    }
    handler = handlers.get(request.method, {}).get(action)
    if handler is None:
        abort(404)
    return handler()


def create_mobile(app, host, create_server, config, port=None):
    if not config.get('mobile_username') or not config.get('mobile_password_hash'):
        return
    port = config['mobile_port'] if port is None else port
    allowed = {'/mobile/', '/mobile/folders', '/mobile/images', '/mobile/trash', '/static/mobile/viewer.js', '/static/mobile/viewer.css'}
    allowed.update({'/mobile/training/', '/static/mobile/navigation.css', '/static/mobile/training.css',
                    '/static/lora_training/app.js', '/static/lora_training/style.css',
                    '/static/common/project_explorer.js', '/static/common/project_explorer.css'})
    def only(environ, start_response):
        path = environ.get('PATH_INFO','')
        if path not in allowed and not path.startswith(('/mobile/preview/', '/mobile/download/', '/mobile/training/api/')):
            start_response('404 Not Found', [('Content-Type','text/plain')]); return [b'Not found']
        environ['mobile.only'] = True
        return app(environ, start_response)
    server = create_server(only, host=host, port=port, threads=4, max_request_body_size=16384, connection_limit=32, channel_timeout=30)
    return server
