from __future__ import annotations

import json
import atexit
import base64
import math
from PIL import Image
from io import BytesIO
from routes.forge_image_size import aligned, padding_box, pad_image, encode_png
import re
import threading
import sys
import time
import webbrowser
import subprocess
import shutil
import ipaddress
import os
from urllib.request import build_opener, ProxyHandler
import requests
import sqlite3
import logging

from pathlib import Path
from typing import Any
from waitress import create_server
from routes.muse_limits import MUSE_SERVER_THREADS, MUSE_CONNECTION_LIMIT, MUSE_CHANNEL_TIMEOUT, MUSE_REQUEST_LIMIT
from contextlib import closing
from flask import Flask, jsonify, render_template, request, Response
from functools import lru_cache

from routes.viewer_routes import viewer_bp
from routes.image_routes import image_bp
from routes.project_routes import project_bp
from routes.editor_routes import editor_bp
from routes.translation_routes import translation_bp
from routes.lora_routes import lora_bp, muse_bp as lora_muse_bp
from routes.slideshow_routes import slideshow_bp
from routes.animation_routes import animation_bp
from routes.object_editor_routes import object_editor_bp
from routes.background_routes import background_bp
from routes.cleaner_routes import cleaner_bp

BASE_DIR = Path(__file__).resolve().parent
CONFIG_PATH = BASE_DIR / "config.json"
TAG_DICTIONARY_PATH = BASE_DIR / "usr-data" / "tags" / "tags.json"
TAG_DICTIONARY_PROCESSED_PATH = BASE_DIR / "usr-data" / "tags" / "tags_processed.json"
NSFW_KEYWORDS_PATH = BASE_DIR / "static" / "data" / "nsfw_keywords.json"

DEFAULT_CONFIG = {
    "forge_server_url": "http://127.0.0.1:7860",
    "forge_request_timeout_seconds": 1800,
    "llama_server_url": "http://127.0.0.1:53843",
    "rikai_mode": "local",
    "rikai_port": 53843,
    "rikai_external_url": "http://127.0.0.1:53843",
    "api_key": "",
    "model": "local-model",
    "port": 53841,
    "muse_port": 53842,
    "mobile_port": 53844,
    "mobile_username": "",
    "mobile_password_hash": "",
    "tailscale": False,
    "request_timeout_seconds": 1800,
    "temperature": 0.2,
    "top_p": 0.9,
    "max_tokens": 1024,
    "viewer_output_dir": ""
}


# タグ辞書構築状態
TAG_BUILD_LOCK = threading.Lock()
TAG_BUILD_STATUS_LOCK = threading.Lock()

TAG_BUILD_STATUS = {
    "running": False,
    "completed": False,
    "total": 0,
    "processed": 0,
    "nsfw_count": 0,
    "progress": 0,
    "stage": "待機中",
    "error": ""
}

app = Flask(__name__)


class WaitressQueueFilter(logging.Filter):
    def filter(self, record):
        return not record.getMessage().startswith(
            "Task queue depth is "
        )


logging.getLogger("waitress.queue").addFilter(
    WaitressQueueFilter()
)

def update_background_busy():
    from routes import animation_routes, slideshow_routes, manga_routes, prompt_list_routes
    if lora_training_active() or TAG_BUILD_STATUS.get("running") or manga_routes.ACTIVE_JOB or prompt_list_routes.ACTIVE:
        return True
    for module in (animation_routes, slideshow_routes):
        with module.lock:
            if any(job.get("state") in ("queued", "running") for job in module.jobs.values()):
                return True
    return False


from routes.update_runtime import install as install_update_runtime
install_update_runtime(app, update_background_busy)



def load_config() -> dict[str, Any]:
    if not CONFIG_PATH.exists():
        CONFIG_PATH.write_text(
            json.dumps(DEFAULT_CONFIG, ensure_ascii=False, indent=2),
            encoding="utf-8"
        )

    try:
        user_config = json.loads(
            CONFIG_PATH.read_text(encoding="utf-8")
        )
    except Exception as exc:
        raise RuntimeError(
            f"config.jsonを読み込めません: {exc}"
        ) from exc

    config = DEFAULT_CONFIG.copy()
    config.update(user_config)
    # 旧設定の接続先を維持する。旧アプリから起動可能だったURLだけローカル扱い。
    if "rikai_mode" not in user_config:
        url = config["llama_server_url"]
        if "llama_server_url" in user_config:
            config["rikai_external_url"] = url
            if url.rstrip("/") in ("http://127.0.0.1:8080", "http://localhost:8080"):
                config["rikai_port"] = 8080
            else:
                config["rikai_mode"] = "external"
    if config != user_config:
        write_config(config)
    return config


CONFIG_LOCK = threading.RLock()
NETWORK_KEYS = ("port", "muse_port", "tailscale", "mobile_port", "mobile_username", "mobile_password_hash")

def write_config(config):
    temp = CONFIG_PATH.with_suffix(".tmp")
    temp.write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding="utf-8")
    temp.replace(CONFIG_PATH)


CONFIG = load_config()


def save_config() -> None:
    # Preserve network settings saved by the settings dialog.
    with CONFIG_LOCK:
        disk = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        merged = {**disk, **CONFIG}
        for key in NETWORK_KEYS:
            if key in disk:
                merged[key] = disk[key]
        write_config(merged)


def tailscale_ipv4():
    exe = shutil.which("tailscale") or shutil.which("tailscale.exe")
    if not exe:
        candidate = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Tailscale" / "tailscale.exe"
        if candidate.is_file():
            exe = str(candidate)
    if not exe:
        raise RuntimeError("Tailscaleが見つかりません。")
    result = subprocess.run([exe, "ip", "-4"], capture_output=True, text=True, timeout=5, check=True)
    address = ipaddress.IPv4Address(result.stdout.strip())
    if address not in ipaddress.IPv4Network("100.64.0.0/10"):
        raise ValueError("Tailscale IPv4アドレスが無効です。")
    return str(address)


# Each listener owns its own waitress socket map and worker pool.
NETWORK_SERVERS = {}
SERVE_SESSIONS = {}

from routes import network_serve


@atexit.register
def close_serve_sessions():
    for process in list(SERVE_SESSIONS.values()):
        network_serve.stop(process)


def muse_only(environ, start_response):
    if not environ.get("PATH_INFO", "").startswith("/api/muse/"):
        start_response("404 Not Found", [("Content-Type", "text/plain")])
        return [b"Not found"]
    environ["prompt_list.muse_only"] = True
    return app(environ, start_response)


def listener_targets(config, host):
    targets = {"muse": ("127.0.0.1", 0 if config["tailscale"] else config["muse_port"], host, config["muse_port"])}
    if config["tailscale"] and config.get("mobile_username") and config.get("mobile_password_hash"):
        targets["mobile"] = ("127.0.0.1", 0, host, config["mobile_port"])
    return targets


def stop_listener(name):
    process = SERVE_SESSIONS.get(name)
    if process is not None:
        network_serve.stop(process)
        SERVE_SESSIONS.pop(name, None)
    entry = NETWORK_SERVERS.get(name)
    if entry:
        _, server, thread, sockets, stopping, stop_lock, stopped = entry
        with stop_lock:
            stopping.set()
        try:
            server.trigger.pull_trigger()
        except Exception:
            with stop_lock:
                if not stopped.is_set():
                    stopping.clear()
                    raise
        if not stopped.wait(timeout=5):
            with stop_lock:
                if not stopped.is_set():
                    stopping.clear()
                    raise RuntimeError("APIの停止に失敗しました。")
        NETWORK_SERVERS.pop(name, None)
        try:
            server.task_dispatcher.shutdown(timeout=5)
        finally:
            for channel in list(sockets.values()):
                channel.close()
    app.config.pop("EXTERNAL_API_URL" if name == "muse" else "MOBILE_URL", None)


def start_listener(name, target, config):
    from waitress import wasyncore
    host, port, public_host, public_port = target
    sockets = {}
    def factory(application, **kwargs):
        return create_server(application, map=sockets, **kwargs)
    if name == "muse":
        server = factory(muse_only, host=host, port=port, threads=MUSE_SERVER_THREADS,
                         max_request_body_size=MUSE_REQUEST_LIMIT, connection_limit=MUSE_CONNECTION_LIMIT, channel_timeout=MUSE_CHANNEL_TIMEOUT)
    else:
        server = create_mobile(app, host, factory, config, port=port)
    stopping = threading.Event()
    stop_lock = threading.Lock()
    stopped = threading.Event()
    def run():
        try:
            while sockets:
                with stop_lock:
                    if stopping.is_set():
                        stopped.set()
                        return
                wasyncore.loop(timeout=1, count=1, map=sockets)
        finally:
            with stop_lock:
                stopped.set()
    thread = threading.Thread(target=run, daemon=True)
    NETWORK_SERVERS[name] = (target, server, thread, sockets, stopping, stop_lock, stopped)
    thread.start()
    url = f"http://{host}:{server.effective_port}"
    try:
        if public_host:
            process, url = network_serve.start(public_host, public_port, url,
                                               "/api/muse/status" if name == "muse" else "/mobile/")
            SERVE_SESSIONS[name] = process
    except BaseException:
        stop_listener(name)
        raise
    url += "/mobile/" if name == "mobile" else ""
    app.config["EXTERNAL_API_URL" if name == "muse" else "MOBILE_URL"] = url
    print(f"{'Muse API' if name == 'muse' else 'Mobile Viewer'}: {url}")


def reconcile_listeners(targets, config):
    for name, entry in list(NETWORK_SERVERS.items()):
        if targets.get(name) != entry[0] or not entry[2].is_alive() or (name in SERVE_SESSIONS and SERVE_SESSIONS[name].poll() is not None):
            stop_listener(name)
    for name, target in targets.items():
        if name not in NETWORK_SERVERS:
            start_listener(name, target, config)


@lru_cache(maxsize=8)
def mobile_qr_png(url):
    import qrcode
    buffer = BytesIO()
    qrcode.make(url).save(buffer, format="PNG")
    return buffer.getvalue()


@app.get("/api/app-settings/mobile-qr")
def app_settings_mobile_qr():
    from routes.prompt_list_routes import local
    if not local():
        return "", 403
    url = app.config.get("MOBILE_URL")
    if not url or request.args.get("url") != url:
        return "", 404
    return Response(mobile_qr_png(url), mimetype="image/png", headers={"Cache-Control": "no-store"})


@app.route("/api/app-settings", methods=["GET", "POST"])
def app_settings():
    from routes.prompt_list_routes import local
    if not local() or (request.headers.get("Origin") and request.headers["Origin"] != request.host_url.rstrip("/")):
        return jsonify(error="ローカル管理画面からのみ操作できます。"), 403
    with CONFIG_LOCK:
        disk = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        from routes import network_firewall
        from werkzeug.security import generate_password_hash
        def public_settings(values):
            result = {k: values.get(k, DEFAULT_CONFIG[k]) for k in NETWORK_KEYS if k != "mobile_password_hash"}
            result["mobile_password_set"] = bool(values.get("mobile_password_hash"))
            url = app.config.get("MOBILE_URL") if values.get("tailscale") else None
            result["mobile_url"] = url
            return result
        if request.method == "GET":
            return jsonify(public_settings(disk))
        data = request.get_json(silent=True)
        expected = (set(NETWORK_KEYS) - {"mobile_password_hash"}) | {"mobile_password"}
        if not isinstance(data, dict) or set(data) != expected:
            return jsonify(error="設定値が不正です。"), 400
        ports = [data[k] for k in ("port", "muse_port", "mobile_port")]
        if type(data["tailscale"]) is not bool or any(type(p) is not int or not 1 <= p <= 65535 for p in ports):
            return jsonify(error="ポート番号は1～65535の整数で指定してください。"), 400
        if 5000 in ports or (disk.get("rikai_mode", "local") == "local" and disk.get("rikai_port", 53843) == data["port"]):
            return jsonify(error="予約済みまたは重複したポート番号です。"), 400
        username, password = data["mobile_username"], data.pop("mobile_password")
        if not isinstance(username, str) or not isinstance(password, str) or len(username) > 128 or len(password) > 256 or ":" in username or any(ord(c) < 32 for c in username):
            return jsonify(error="認証情報が不正です。"), 400
        data["mobile_username"] = username.strip()
        if password:
            data["mobile_password_hash"] = generate_password_hash(password)
        proposed = {**DEFAULT_CONFIG, **disk, **data}
        try:
            host = network_serve.hostname() if proposed["tailscale"] else None
            targets = listener_targets(proposed, host)
            if len({target[3] for target in targets.values()}) != len(targets):
                raise ValueError("APIの待ち受けアドレスが重複しています。")
            local_ports = {CONFIG["port"], proposed["port"]}
            if disk.get("rikai_mode", "local") == "local":
                local_ports.add(disk.get("rikai_port", 53843))
            if any(addr == "127.0.0.1" and port in local_ports for addr, port, _, _ in targets.values()):
                raise ValueError("ローカルポートが重複しています。")
            old_targets = {name: entry[0] for name, entry in NETWORK_SERVERS.items() if entry[2].is_alive() and (name not in SERVE_SESSIONS or SERVE_SESSIONS[name].poll() is None)}
            if host:
                serve_config = network_serve.query('serve', 'status', '--json')
                owned_ports = {target[3] for name, target in old_targets.items() if name in SERVE_SESSIONS}
                for target in targets.values():
                    if target[3] not in owned_ports and network_serve.occupied(serve_config, target[3]):
                        raise ValueError(f"Tailscale Serveポート {target[3]} は使用中です。")
            old_rules = None
            try:
                # Stop only changed listeners. Actual bind checks the address and port.
                for name, entry in list(NETWORK_SERVERS.items()):
                    if targets.get(name) != entry[0] or not entry[2].is_alive() or (name in SERVE_SESSIONS and SERVE_SESSIONS[name].poll() is not None):
                        stop_listener(name)
                if targets != old_targets or proposed["tailscale"] != CONFIG["tailscale"]:
                    old_rules = network_firewall.configure({**proposed, "tailscale": False}, None)
                reconcile_listeners(targets, proposed)
                write_config(proposed)
            except Exception as failure:
                restore_errors = []
                try:
                    network_firewall.restore(old_rules)
                except Exception as exc:
                    restore_errors.append(str(exc))
                try:
                    reconcile_listeners(old_targets, CONFIG)
                except Exception as exc:
                    restore_errors.append(str(exc))
                if restore_errors:
                    raise RuntimeError(f"{failure}; 復元失敗: {'; '.join(restore_errors)}") from failure
                raise
            CONFIG.update({k: proposed[k] for k in NETWORK_KEYS if k != "port"})
        except Exception as exc:
            return jsonify(error=str(exc)), 400
        return jsonify(success=True, **public_settings(proposed))


app.config["APP_CONFIG"] = CONFIG
app.config["SAVE_APP_CONFIG"] = save_config
app.config["CONFIG_LOCK"] = CONFIG_LOCK
app.config["TAILSCALE_IPV4"] = tailscale_ipv4
from routes.start_routes import start_bp
app.register_blueprint(start_bp)

app.register_blueprint(translation_bp)
app.register_blueprint(lora_bp)
app.register_blueprint(lora_muse_bp)
app.register_blueprint(viewer_bp)
from routes.mobile_routes import mobile_bp, create_mobile
app.register_blueprint(mobile_bp)

app.config["SLIDESHOW_FFMPEG"] = str(
    BASE_DIR / "tools" / "ffmpeg" / "ffmpeg.exe"
)
app.register_blueprint(slideshow_bp)
app.register_blueprint(animation_bp)
app.register_blueprint(object_editor_bp)
app.register_blueprint(background_bp)
app.register_blueprint(cleaner_bp)

# ImageEditor
IMAGE_EDITOR_PROJECT_DIR = BASE_DIR / "usr-data" / "projects"
IMAGE_EDITOR_PROJECT_DIR.mkdir(parents=True, exist_ok=True)

app.config["PROJECT_DIR"] = IMAGE_EDITOR_PROJECT_DIR

app.register_blueprint(image_bp, url_prefix="/api/image")
app.register_blueprint(project_bp, url_prefix="/api/project")
app.register_blueprint(editor_bp, url_prefix="/image-editor")



# --------------------------------------------------
# 履歴データベース
# --------------------------------------------------

HISTORY_DB = BASE_DIR /  "usr-data" / "history.db"


def get_history_db():
    conn = sqlite3.connect(HISTORY_DB, timeout=10)
    conn.row_factory = sqlite3.Row
    return conn


def get_now():
    return __import__("datetime").datetime.now().astimezone().isoformat(
        timespec="seconds"
    )


def make_history_title(title: str) -> str:
    title = " ".join(title.split())
    return title[:60] if title else "無題"


def init_history_db():
    with closing(get_history_db()) as conn:
        with conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    title TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    settings_json TEXT NOT NULL,
                    model TEXT NOT NULL
                )
            """)


init_history_db()


@app.get("/prompt/")
def prompt_editor():


    return render_template(
        "prompt_editor.html",
        selected_model="anima"
    )


@app.get("/api/status")
def api_status():

    base = CONFIG["llama_server_url"].rstrip("/")

    try:
        response = requests.get(
            f"{base}/health",
            timeout=3
        )

        llama_ok = response.ok
        detail = response.text[:200]

    except requests.RequestException as exc:
        llama_ok = False
        detail = str(exc)

    return jsonify({
        "llama_server": "online" if llama_ok else "offline",
        "detail": detail
    })


# --------------------------------------------------
# タグ辞書 API
# --------------------------------------------------

def is_nsfw_tag(tag: dict, keywords: list[str]) -> bool:
    texts = [
        str(tag.get("t") or ""),
        str(tag.get("ja") or ""),
    ]

    aliases = tag.get("a", [])
    if isinstance(aliases, list):
        texts.extend(str(alias) for alias in aliases)

    for text in texts:
        text = text.lower()

        for keyword in keywords:
            keyword = keyword.lower()

            if not keyword:
                continue

            if (
                keyword.isascii()
                and re.fullmatch(r"[a-z0-9 ]+", keyword)
            ):
                pattern = (
                    r"(?<![a-z0-9])"
                    + re.escape(keyword)
                    + r"(?![a-z0-9])"
                )

                if re.search(pattern, text, re.IGNORECASE):
                    return True

            elif keyword in text:
                return True

    return False


@app.get("/api/tag-dictionary/status")
def tag_dictionary_status():
    return jsonify({
        "source_available": TAG_DICTIONARY_PATH.is_file(),
        "processed_available": TAG_DICTIONARY_PROCESSED_PATH.is_file()
    })


def load_validated_tag_dictionary(path: Path) -> list[dict]:
    def reject_constant(value):
        raise ValueError(f"JSONに不正な数値があります：{value}")

    with path.open("r", encoding="utf-8") as f:
        tags = json.load(f, parse_constant=reject_constant)

    if not isinstance(tags, list) or not tags:
        raise ValueError("タグデータは1件以上の配列である必要があります。")

    names = set()
    for index, tag in enumerate(tags, start=1):
        def invalid(field, reason):
            raise ValueError(f"タグデータの{index}件目（{field}）：{reason}")

        if not isinstance(tag, dict):
            invalid("データ", "オブジェクトではありません。")
        name = tag.get("t")
        if not isinstance(name, str) or not name.strip():
            invalid("t", "タグ名がありません。")
        if name in names:
            invalid("t", f"タグ名が重複しています：{name}")
        names.add(name)

        # 日本語訳・別名は既存の検索処理で省略可能。
        japanese = tag.get("ja")
        if japanese is not None and not isinstance(japanese, str):
            invalid("ja", "日本語訳は文字列である必要があります。")
        aliases = tag.get("a")
        if aliases is not None and (
            not isinstance(aliases, list)
            or not all(isinstance(alias, str) for alias in aliases)
        ):
            invalid("a", "別名は文字列の配列である必要があります。")

        # 既存画面は未指定のカテゴリー・件数を Unknown・0 と表示する。
        # 数値文字列も既存画面が扱えるため許可する。
        for field in ("c", "cnt"):
            value = tag.get(field)
            if value is None:
                continue
            if type(value) is int and value >= 0:
                continue
            if isinstance(value, str) and re.fullmatch(r"[0-9]+", value):
                continue
            invalid(field, "0以上の整数である必要があります。")

        # 構築後は ensure_ascii=False で全項目を UTF-8 保存する。
        # 未使用の追加項目も含め、保存不能な文字や非有限数を拒否する。
        try:
            json.dumps(tag, ensure_ascii=False, allow_nan=False).encode("utf-8")
        except (ValueError, UnicodeError):
            invalid("データ", "UTF-8で保存できない文字または不正な数値があります。")

    return tags


@app.post("/api/tag-dictionary/source")
def upload_tag_dictionary_source():
    import tempfile
    from routes.prompt_list_routes import local

    if not local() or request.headers.get("Origin") != request.host_url.rstrip("/"):
        return jsonify({"error": "ローカル管理画面から操作してください。"}), 403

    if not TAG_BUILD_LOCK.acquire(blocking=False):
        return jsonify({"error": "タグ辞書の構築または読み込み中です。"}), 409

    temp_path = None
    try:
        files = request.files.getlist("file")
        if len(files) != 1 or files[0].filename != "tags.json":
            return jsonify({"error": "tags.jsonを1つ選択してください。"}), 400

        if TAG_DICTIONARY_PATH.exists() and request.form.get("overwrite") != "true":
            return jsonify({
                "error": "元データがすでに存在します。",
                "overwrite_required": True
            }), 409

        TAG_DICTIONARY_PATH.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(
            dir=TAG_DICTIONARY_PATH.parent, suffix=".tmp", delete=False
        ) as temp:
            temp_path = Path(temp.name)
            files[0].save(temp)

        tags = load_validated_tag_dictionary(temp_path)
        temp_path.replace(TAG_DICTIONARY_PATH)
        return jsonify({"success": True, "count": len(tags)})
    except (json.JSONDecodeError, UnicodeError, RecursionError):
        return jsonify({"error": "tags.jsonを読み込めません。JSONの形式を確認してください。"}), 400
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    except OSError:
        return jsonify({"error": "tags.jsonを保存できませんでした。"}), 500
    finally:
        try:
            if temp_path is not None:
                temp_path.unlink(missing_ok=True)
        finally:
            TAG_BUILD_LOCK.release()


def update_tag_build_status(**kwargs):
    with TAG_BUILD_STATUS_LOCK:
        TAG_BUILD_STATUS.update(kwargs)


def build_tag_dictionary_worker():
    try:
        update_tag_build_status(
            stage="元データ読み込み中",
            progress=0,
            processed=0,
            total=0,
            nsfw_count=0,
            error=""
        )

        tags = load_validated_tag_dictionary(TAG_DICTIONARY_PATH)

        with NSFW_KEYWORDS_PATH.open("r", encoding="utf-8") as f:
            keywords = json.load(f)

        if not isinstance(keywords, list):
            raise ValueError("nsfw_keywords.jsonの形式が正しくありません。")

        if not all(isinstance(keyword, str) for keyword in keywords):
            raise ValueError("NSFWキーワードに不正な項目があります。")

        total = len(tags)
        nsfw_count = 0

        update_tag_build_status(
            total=total,
            processed=0,
            progress=0,
            stage="処理中"
        )

        for index, tag in enumerate(tags, start=1):
            tag["is_nsfw"] = is_nsfw_tag(tag, keywords)

            if tag["is_nsfw"]:
                nsfw_count += 1

            # 100件ごと、または最後のタグで進捗を更新
            if index % 100 == 0 or index == total:
                progress = (
                    int(index / total * 100)
                    if total > 0 else 100
                )

                update_tag_build_status(
                    processed=index,
                    total=total,
                    nsfw_count=nsfw_count,
                    progress=progress
                )

        update_tag_build_status(
            stage="ファイル保存中",
            progress=99
        )

        TAG_DICTIONARY_PROCESSED_PATH.parent.mkdir(
            parents=True,
            exist_ok=True
        )

        temp_path = TAG_DICTIONARY_PROCESSED_PATH.with_suffix(".tmp")

        temp_path.write_text(
            json.dumps(tags, ensure_ascii=False),
            encoding="utf-8"
        )

        temp_path.replace(TAG_DICTIONARY_PROCESSED_PATH)

        update_tag_build_status(
            running=False,
            completed=True,
            processed=total,
            total=total,
            nsfw_count=nsfw_count,
            progress=100,
            stage="構築完了"
        )

    except Exception as exc:
        update_tag_build_status(
            running=False,
            completed=False,
            stage="エラー",
            error=str(exc)
        )

    finally:
        TAG_BUILD_LOCK.release()

@app.post("/api/tag-dictionary/build")
def build_tag_dictionary():
    if not TAG_DICTIONARY_PATH.is_file():
        return jsonify({
            "error": "tags.jsonを読み込んでください。"
        }), 404

    data = request.get_json(silent=True) or {}
    overwrite = data.get("overwrite", False)

    if not isinstance(overwrite, bool):
        return jsonify({
            "error": "上書き指定の形式が正しくありません。"
        }), 400

    if TAG_DICTIONARY_PROCESSED_PATH.exists() and not overwrite:
        return jsonify({
            "error": "処理済みファイルがすでに存在します。",
            "overwrite_required": True
        }), 409

    if not TAG_BUILD_LOCK.acquire(blocking=False):
        return jsonify({
            "error": "タグ辞書はすでに構築中です。"
        }), 409

    update_tag_build_status(
        running=True,
        completed=False,
        total=0,
        processed=0,
        nsfw_count=0,
        progress=0,
        stage="開始準備中",
        error=""
    )

    worker = threading.Thread(
        target=build_tag_dictionary_worker,
        daemon=True
    )
    worker.start()

    return jsonify({
        "success": True,
        "message": "構築を開始しました。"
    }), 202


@app.get("/api/tag-dictionary/progress")
def tag_dictionary_progress():
    with TAG_BUILD_STATUS_LOCK:
        return jsonify(TAG_BUILD_STATUS.copy())

@app.get("/api/tag-dictionary")
def get_tag_dictionary():
    if not TAG_DICTIONARY_PROCESSED_PATH.is_file():
        return jsonify({
            "error": "処理済みタグ辞書がありません。先にデータを構築してください。"
        }), 404

    try:
        with TAG_DICTIONARY_PROCESSED_PATH.open("r", encoding="utf-8") as f:
            data = json.load(f)

        if not isinstance(data, list):
            raise ValueError("処理済みタグ辞書の形式が正しくありません。")

        return jsonify(data)

    except (json.JSONDecodeError, OSError, ValueError) as exc:
        return jsonify({"error": str(exc)}), 500

# --------------------------------------------------
# Forge Neo API
# --------------------------------------------------

FORGE_GENERATION_LOCK = threading.Lock()
app.config["FORGE_GENERATION_LOCK"] = FORGE_GENERATION_LOCK
from routes.prompt_list_routes import bp as prompt_list_bp
app.register_blueprint(prompt_list_bp)
from routes.lora_training import bp as lora_training_bp, active as lora_training_active
app.register_blueprint(lora_training_bp)
from routes.manga_routes import bp as manga_bp
app.register_blueprint(manga_bp)


def get_forge_base_url() -> str:
    return CONFIG["forge_server_url"].rstrip("/")


def get_forge_progress() -> dict[str, Any]:
    response = requests.get(
        f"{get_forge_base_url()}/sdapi/v1/progress",
        params={"skip_current_image": "true"},
        timeout=5
    )

    response.raise_for_status()

    data = response.json()
    state = data.get("state", {})

    job_count = int(state.get("job_count") or 0)
    job = str(state.get("job") or "")

    return {
        "busy": job_count > 0 or bool(job),
        "progress": data.get("progress", 0),
        "job": job,
        "job_count": job_count,
        "sampling_step": state.get("sampling_step", 0),
        "sampling_steps": state.get("sampling_steps", 0)
    }


@app.get("/api/forge/status")
def api_forge_status():

    try:
        status = get_forge_progress()

        return jsonify({
            "online": True,
            **status
        })

    except requests.RequestException as exc:
        return jsonify({
            "online": False,
            "busy": False,
            "error": str(exc)
        }), 503

@app.get("/api/forge/loras")
def api_forge_loras():

    try:
        response = requests.get(
            f"{get_forge_base_url()}/sdapi/v1/loras",
            timeout=30
        )

        response.raise_for_status()
        loras = response.json()

        if not isinstance(loras, list):
            raise ValueError("LoRA一覧の形式が正しくありません。")

        return jsonify(loras)

    except (requests.RequestException, ValueError) as exc:
        return jsonify({
            "error": f"LoRA一覧を取得できません。\n{exc}"
        }), 502


@app.post("/api/forge/loras/refresh")
def api_forge_loras_refresh():

    try:
        response = requests.post(
            f"{get_forge_base_url()}/sdapi/v1/refresh-loras",
            timeout=120
        )

        response.raise_for_status()

        return jsonify({
            "success": True
        })

    except requests.RequestException as exc:
        return jsonify({
            "error": f"LoRA一覧の更新に失敗しました。\n{exc}"
        }), 502

@app.get("/api/forge/samplers")
def api_forge_samplers():
    try:
        response = requests.get(
            f"{get_forge_base_url()}/sdapi/v1/samplers",
            timeout=10
        )

        response.raise_for_status()
        samplers = response.json()

        if not isinstance(samplers, list):
            raise ValueError("サンプラー一覧の形式が正しくありません。")

        return jsonify(samplers)

    except (requests.RequestException, ValueError) as exc:
        return jsonify({
            "error": f"サンプラー一覧を取得できません。\n{exc}"
        }), 502


@app.get("/api/forge/schedulers")
def api_forge_schedulers():
    try:
        response = requests.get(
            f"{get_forge_base_url()}/sdapi/v1/schedulers",
            timeout=10
        )

        response.raise_for_status()
        schedulers = response.json()

        if not isinstance(schedulers, list):
            raise ValueError("スケジューラ一覧の形式が正しくありません。")

        return jsonify(schedulers)

    except (requests.RequestException, ValueError) as exc:
        return jsonify({
            "error": f"スケジューラ一覧を取得できません。\n{exc}"
        }), 502

@app.post("/api/forge/generate")
def api_forge_generate():

    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({
            "error": "リクエストの形式が正しくありません。"
        }), 400

    prompt = data.get("prompt")
    negative_prompt = data.get("negative_prompt", "")

    sampler_name = data.get("sampler_name", "Euler")
    scheduler = data.get("scheduler", "Normal")

    if not isinstance(sampler_name, str) or not sampler_name.strip():
        return jsonify({
            "error": "サンプラーの指定が正しくありません。"
        }), 400

    if not isinstance(scheduler, str) or not scheduler.strip():
        return jsonify({
            "error": "スケジューラの指定が正しくありません。"
        }), 400

    if not isinstance(prompt, str) or not prompt.strip():
        return jsonify({
            "error": "ポジティブプロンプトが空です。"
        }), 400

    if not isinstance(negative_prompt, str):
        return jsonify({
            "error": "ネガティブプロンプトの形式が正しくありません。"
        }), 400

    try:
        width = int(data.get("width"))
        height = int(data.get("height"))
        steps = int(data.get("steps", 30))
        seed = int(data.get("seed", -1))

        if not (64 <= width <= 4096 and 64 <= height <= 4096):
            raise ValueError()

        if not aligned(width, height):
            return jsonify(error="幅・高さは64の倍数にしてください。"), 400

        if not 1 <= steps <= 150:
            raise ValueError()

        if seed < -1 or seed > 4294967295:
            raise ValueError()

    except (TypeError, ValueError):
        return jsonify({
            "error": "画像サイズまたはシード値が正しくありません。"
        }), 400

    if not FORGE_GENERATION_LOCK.acquire(blocking=False):
        return jsonify({
            "error": "別の生成要求が実行中です。"
        }), 409

    try:
        # Forge Neoがアイドル状態か確認
        try:
            status = get_forge_progress()
        except requests.RequestException as exc:
            return jsonify({
                "error": f"Forge Neoに接続できません。\n{exc}"
            }), 503

        if status["busy"]:
            return jsonify({
                "error": "Forge Neoは現在生成中です。"
            }), 409

        payload = {
            "prompt": prompt,
            "negative_prompt": negative_prompt,
            "width": width,
            "height": height,
            "steps": steps,
            "seed": seed,
            "sampler_name": sampler_name,
            "scheduler": scheduler,
            "batch_size": 1,
            "n_iter": 1,
            "save_images": True
        }

        try:
            response = requests.post(
                f"{get_forge_base_url()}/sdapi/v1/txt2img",
                json=payload,
                timeout=(
                    5,
                    int(CONFIG["forge_request_timeout_seconds"])
                )
            )

            response.raise_for_status()
            result = response.json()

        except requests.Timeout:
            return jsonify({
                "error": "画像生成がタイムアウトしました。"
            }), 504

        except requests.RequestException as exc:
            return jsonify({
                "error": f"画像生成APIでエラーが発生しました。\n{exc}"
            }), 502

        # 実際に使用されたシード値を取得
        info = result.get("info", {})

        if isinstance(info, str):
            try:
                info = json.loads(info)
            except json.JSONDecodeError:
                info = {}

        seeds = info.get("all_seeds", [])

        actual_seed = (
            seeds[0]
            if seeds
            else info.get("seed", seed)
        )

        return jsonify({
            "success": True,
            "seed": actual_seed,
            "image_count": len(result.get("images", [])),
            "image": result["images"][0] if result.get("images") else None
        })

    finally:
        FORGE_GENERATION_LOCK.release()


@app.post("/api/forge/inpaint")
@app.post("/api/forge/img2img")
def api_forge_img2img():
    try:
        upload = request.files["image"]
        data = json.loads(request.form["settings"])
        with Image.open(upload.stream) as image:
            width, height = image.size
            if image.format != "PNG" or not (64 <= width <= 4096 and 64 <= height <= 4096) or width * height > 16000000:
                raise ValueError("画像サイズは64～4096、最大1600万画素のPNGにしてください。")
            image.verify()
        upload.stream.seek(0)
        send_size, crop_box = padding_box(width, height)
        padded = send_size != (width, height)
        if padded and data.get('allow_padding') is not True:
            raise ValueError('余白追加の承認が必要です。')
        original_bytes = upload.read()
        init_encoded = base64.b64encode(original_bytes).decode('ascii')
        if padded:
            with Image.open(BytesIO(original_bytes)) as im:
                init_encoded = encode_png(pad_image(im, send_size, crop_box))
        steps, seed = int(data["steps"]), int(data["seed"])
        cfg, distilled, denoise = (float(data[k]) for k in ("cfg_scale", "distilled_cfg_scale", "denoising_strength"))
        if not (1 <= steps <= 150 and -1 <= seed <= 4294967295 and all(math.isfinite(v) for v in (cfg, distilled, denoise)) and 0 <= cfg <= 30 and 0 <= distilled <= 30 and 0 <= denoise <= 1):
            raise ValueError("生成パラメータが範囲外です。")
        for key in ("prompt", "negative_prompt", "sampler_name", "scheduler"):
            if not isinstance(data[key], str) or (key in ("sampler_name", "scheduler") and not data[key].strip()):
                raise ValueError("生成設定が正しくありません。")
        payload = {k: data[k] for k in ("prompt", "negative_prompt", "sampler_name", "scheduler")}
        payload.update(init_images=[init_encoded], width=send_size[0], height=send_size[1],
                       steps=steps, seed=seed, cfg_scale=cfg, distilled_cfg_scale=distilled,
                       denoising_strength=denoise, resize_mode=0, batch_size=1, n_iter=1,
                       send_images=True, save_images=True, include_init_images=False)
        inpaint = request.path.endswith('/inpaint')
        if inpaint:
            from PIL import ImageFilter, ImageChops, PngImagePlugin
            with Image.open(request.files['mask'].stream) as im:
                if im.size != (width, height) or im.format != 'PNG':
                    raise ValueError('マスクのサイズまたは形式が不正です。')
                mask = im.convert('L').point(lambda x: 255 if x >= 128 else 0)
            if not mask.getbbox():
                raise ValueError('マスクを描いてください。')
            blur, padding, fill, full = (int(data[k]) for k in ('mask_blur', 'inpaint_full_res_padding', 'inpainting_fill', 'inpaint_full_res'))
            if not (0 <= blur <= 64 and 0 <= padding <= 256 and fill in range(4) and full in (0, 1)):
                raise ValueError('inpaint設定が範囲外です。')
            buf = BytesIO(); (pad_image(mask, send_size, crop_box, mask=True) if padded else mask).save(buf, format='PNG')
            payload.update(mask=base64.b64encode(buf.getvalue()).decode('ascii'), mask_blur=blur,
                           inpaint_full_res=bool(full), inpaint_full_res_padding=padding,
                           inpainting_fill=fill, inpainting_mask_invert=0)

    except (KeyError, TypeError, ValueError, OSError, Image.DecompressionBombError) as exc:
        return jsonify(error=f"入力が正しくありません。 {exc}"), 400

    if not FORGE_GENERATION_LOCK.acquire(blocking=False):
        return jsonify(error="別の生成要求が実行中です。"), 409
    try:
        if get_forge_progress()["busy"]:
            return jsonify(error="Forge Neoは現在生成中です。"), 409
        response = requests.post(f"{get_forge_base_url()}/sdapi/v1/img2img", json=payload,
                                 timeout=(5, int(CONFIG["forge_request_timeout_seconds"])))
        response.raise_for_status()
        result = response.json()
        if not result.get("images"):
            return jsonify(error="生成画像が返されませんでした。"), 502
        info = result.get("info", {})
        if isinstance(info, str):
            try:
                info = json.loads(info)
            except ValueError:
                info = {}
        if not isinstance(info, dict):
            info = {}
        seeds = info.get("all_seeds") or []
        output = result['images'][0]
        if padded:
            with Image.open(BytesIO(base64.b64decode(output.split(',', 1)[-1]))) as generated:
                if generated.size != send_size:
                    return jsonify(error='生成画像のサイズが送信サイズと異なります。'), 502
                output = encode_png(generated.crop(crop_box), generated.info.get('parameters'))
        if inpaint:
            with Image.open(BytesIO(base64.b64decode(output.split(',', 1)[-1]))) as generated:
                if generated.size != (width, height):
                    return jsonify(error='生成画像のサイズが元画像と異なります。'), 502
                with Image.open(BytesIO(original_bytes)) as original:
                    alpha = ImageChops.multiply(mask, mask.filter(ImageFilter.GaussianBlur(blur))) if blur else mask
                    merged = Image.composite(generated.convert('RGBA'), original.convert('RGBA'), alpha)
                metadata = PngImagePlugin.PngInfo()
                parameters = generated.info.get('parameters')
                if isinstance(parameters, str): metadata.add_text('parameters', parameters)
                buf = BytesIO(); merged.save(buf, format='PNG', pnginfo=metadata)
                output = base64.b64encode(buf.getvalue()).decode('ascii')
        return jsonify(success=True, image=output, seed=seeds[0] if seeds else info.get("seed", seed))
    except requests.Timeout:
        return jsonify(error="画像生成がタイムアウトしました。Forge Neo側の状態を確認してください。"), 504
    except (requests.RequestException, ValueError, OSError) as exc:
        return jsonify(error=f"Forge Neoとの通信に失敗しました。 {exc}"), 502
    finally:
        FORGE_GENERATION_LOCK.release()


@app.post("/api/forge/interrupt")
def api_forge_interrupt():

    try:
        response = requests.post(
            f"{get_forge_base_url()}/sdapi/v1/interrupt",
            timeout=10
        )

        response.raise_for_status()

        return jsonify({
            "success": True
        })

    except requests.RequestException as exc:
        return jsonify({
            "error": f"中断要求に失敗しました。\n{exc}"
        }), 502


# --------------------------------------------------
# 履歴API
# --------------------------------------------------

@app.get("/api/history")
def api_history_list():

    model = request.args.get("model", "anima")

    with closing(get_history_db()) as conn:
        rows = conn.execute("""
            SELECT id, title, created_at, updated_at
            FROM history
            WHERE model = ?
            ORDER BY updated_at DESC, id DESC
        """, (model,)).fetchall()

    return jsonify([
        dict(row) for row in rows
    ])



@app.get("/api/history/<int:record_id>")
def api_history_get(record_id):

    model = request.args.get("model", "anima")

    with closing(get_history_db()) as conn:
        row = conn.execute("""
            SELECT *
            FROM history
            WHERE id = ? AND model = ?
        """, (record_id, model)).fetchone()

    if row is None:
        return jsonify({
            "error": "指定された履歴が見つかりません。"
        }), 404

    result = dict(row)

    try:
        result["settings"] = json.loads(result["settings_json"])
    except (json.JSONDecodeError, TypeError):
        return jsonify({
            "error": "履歴の設定データが壊れています。"
        }), 500

    del result["settings_json"]

    return jsonify(result)



@app.post("/api/history")
def api_history_create():

    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({
            "error": "保存データの形式が正しくありません。"
        }), 400

    settings = data.get("settings")
    model = data.get("model", "anima")

    if not isinstance(settings, dict):
        return jsonify({
            "error": "設定データの形式が正しくありません。"
        }), 400

    if not isinstance(model, str) or not model:
        return jsonify({
            "error": "履歴の識別情報が正しくありません。"
        }), 400


    title_value = settings.get("title", "")
    if not isinstance(title_value, str):
        return jsonify({"error": "タイトルは文字列で指定してください"}), 400

    title = make_history_title(title_value)

    try:
        settings_json = json.dumps(
            settings,
            ensure_ascii=False
        )
    except (TypeError, ValueError):
        return jsonify({
            "error": "設定データをJSONに変換できません。"
        }), 400

    if len(settings_json) > 100000:
        return jsonify({
            "error": "設定データが大きすぎます。"
        }), 400

    now = get_now()

    with closing(get_history_db()) as conn:
        with conn:
            cursor = conn.execute("""
                INSERT INTO history (
                    title,
                    created_at,
                    updated_at,
                    settings_json,
                    model
                )
                VALUES (?, ?, ?, ?, ?)
            """, (
                title,
                now,
                now,
                settings_json,
                model
            ))

            record_id = cursor.lastrowid

    return jsonify({
        "id": record_id,
        "title": title,
        "created_at": now,
        "updated_at": now
    }), 201



@app.put("/api/history/<int:record_id>")
def api_history_update(record_id):

    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({
            "error": "保存データの形式が正しくありません。"
        }), 400

    settings = data.get("settings")
    model = data.get("model", "anima")

    if not isinstance(settings, dict):
        return jsonify({
            "error": "設定データの形式が正しくありません。"
        }), 400

    if not isinstance(model, str) or not model:
        return jsonify({
            "error": "履歴の識別情報が正しくありません。"
        }), 400

    title_value = settings.get("title", "")
    if not isinstance(title_value, str):
        return jsonify({"error": "タイトルは文字列で指定してください"}), 400

    title = make_history_title(title_value)

    try:
        settings_json = json.dumps(
            settings,
            ensure_ascii=False
        )
    except (TypeError, ValueError):
        return jsonify({
            "error": "設定データをJSONに変換できません。"
        }), 400

    if len(settings_json) > 100000:
        return jsonify({
            "error": "設定データが大きすぎます。"
        }), 400

    now = get_now()

    with closing(get_history_db()) as conn:
        with conn:
            cursor = conn.execute("""
                UPDATE history
                SET title = ?,
                    updated_at = ?,
                    settings_json = ?
                WHERE id = ? AND model = ?
            """, (
                title,
                now,
                settings_json,
                record_id,
                model
            ))

            if cursor.rowcount == 0:
                return jsonify({
                    "error": "指定された履歴が見つかりません。"
                }), 404

    return jsonify({
        "id": record_id,
        "title": title,
        "updated_at": now
    })


@app.delete("/api/history/<int:record_id>")
def api_history_delete(record_id):

    model = request.args.get("model", "anima")

    with closing(get_history_db()) as conn:
        with conn:
            cursor = conn.execute("""
                DELETE FROM history
                WHERE id = ? AND model = ?
            """, (record_id, model))

            if cursor.rowcount == 0:
                return jsonify({
                    "error": "指定された履歴が見つかりません。"
                }), 404

    return jsonify({
        "success": True,
        "id": record_id
    })


@app.get("/api/startup-ready")
def startup_ready():
    return "ready", 200


@app.get("/api/launcher-ready")
def launcher_ready():
    token = os.environ.get("PROMPTORIA_LAUNCH_TOKEN", "")
    if not token or request.headers.get("X-Launch-Token") != token:
        return "Not found", 404
    return "ready", 200


if __name__ == "__main__":

    try:
        bind_host = "127.0.0.1"
        port = int(CONFIG["port"])
        if port == 5000:
            port = 53841
            CONFIG["port"] = port
            with CONFIG_LOCK:
                disk = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
                disk["port"] = port
                write_config(disk)
        if not 1 <= port <= 65535:
            raise ValueError("ポート番号は1～65535で指定してください。")

        url = f"http://{bind_host}:{port}"
        try:
            server = create_server(app, host=bind_host, port=port, threads=4)
        except OSError as exc:
            raise RuntimeError(f"ポート {port} を使用できません。config.json の port を確認してください: {exc}") from exc

        launch_token = os.environ.get("PROMPTORIA_LAUNCH_TOKEN", "")
        if re.fullmatch(r"[a-f0-9]{32}", launch_token):
            state_path = BASE_DIR / "usr-data" / "launcher-state.json"
            temp_path = state_path.with_suffix(".tmp")
            temp_path.write_text(
                json.dumps({"port": port, "token": launch_token}),
                encoding="utf-8",
            )
            temp_path.replace(state_path)

        print(
            f"Promptoria Studio illustration: {url}"
        )

        print("ローカルホストのみで起動します。")

        def open_browser_when_ready():
            opener = build_opener(ProxyHandler({}))
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline:
                try:
                    with opener.open(url + "/api/startup-ready", timeout=1) as response:
                        if response.status == 200:
                            break
                except OSError:
                    pass
                time.sleep(0.25)
            else:
                print(f"ブラウザを自動起動できませんでした: {url}", flush=True)
                return
            try:
                if not webbrowser.open(url):
                    print(f"ブラウザを手動で開いてください: {url}", flush=True)
            except Exception as exc:
                print(f"ブラウザ起動エラー: {exc}", flush=True)

        if os.environ.get("PROMPTORIA_UPDATE_RESTART") != "1":
            threading.Thread(target=open_browser_when_ready, daemon=True).start()
        try:
            host = network_serve.hostname() if CONFIG["tailscale"] else None
            from routes import network_firewall
            network_firewall.configure({**CONFIG, "tailscale": False}, None)
            for name, target in listener_targets(CONFIG, host).items():
                try:
                    start_listener(name, target, CONFIG)
                except Exception as exc:
                    print(f"{name} APIを起動できません: {exc}", file=sys.stderr)
        except Exception as exc:
            print(f"APIを起動できません: {exc}", file=sys.stderr)
        server.run()

    except Exception as exc:

        print(
            f"起動エラー: {exc}",
            file=sys.stderr
        )

        sys.exit(1)