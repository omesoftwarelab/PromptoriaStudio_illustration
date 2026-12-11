
from __future__ import annotations

import hashlib
import json
import subprocess
import tempfile
import threading
import os
from pathlib import Path
import re
import sqlite3

from flask import (
    Blueprint,
    abort,
    current_app,
    jsonify,
    render_template,
    request,
    send_file,
    url_for,
)

from PIL import Image, ImageOps
from send2trash import send2trash


viewer_bp = Blueprint(
    "viewer",
    __name__,
    url_prefix="/viewer"
)

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / "cache"
CACHE_DIR.mkdir(parents=True, exist_ok=True)

THUMB_SPEC = "webp-320-q75-m2-v1"
THUMB_MAX_AGE = 30 * 24 * 60 * 60
THUMB_LOCKS = tuple(threading.Lock() for _ in range(64))


def thumb_key(path, stat):
    return hashlib.sha256(json.dumps([
        str(path.resolve()), stat.st_mtime_ns, stat.st_size, THUMB_SPEC
    ], ensure_ascii=False).encode("utf-8")).hexdigest()


ALLOWED = {".png", ".jpg", ".jpeg", ".webp", ".gif"}

# NSFWキーワード
NSFW_KEYWORDS_PATH = ROOT / "static" / "data" / "nsfw_keywords.json"
with NSFW_KEYWORDS_PATH.open("r", encoding="utf-8") as f:
    NSFW_KEYWORDS = set(json.load(f))


# 永続メタデータキャッシュ
METADATA_DB = CACHE_DIR / "viewer_metadata.sqlite3"


def get_metadata_db():
    db = sqlite3.connect(METADATA_DB, timeout=30)

    db.execute("""
        CREATE TABLE IF NOT EXISTS image_metadata_v2 (
            path TEXT PRIMARY KEY,
            mtime_ns INTEGER NOT NULL,
            file_size INTEGER NOT NULL,
            seed TEXT,
            nsfw INTEGER NOT NULL
        )
    """)

    return db


def get_config():
    return current_app.config["APP_CONFIG"]


def get_output_dir() -> Path | None:
    configured = get_config().get("viewer_output_dir", "")

    if not configured:
        return None

    path = Path(configured).expanduser().resolve()

    if not path.is_dir():
        return None

    return path


def safe_file(rel: str) -> Path:
    output_dir = get_output_dir()

    if output_dir is None:
        abort(404)

    candidate = (output_dir / rel).resolve()

    try:
        candidate.relative_to(output_dir)
    except ValueError:
        abort(404)

    if not candidate.is_file():
        abort(404)

    if candidate.suffix.lower() not in ALLOWED:
        abort(404)

    return candidate


def split_parameters(parameters):
    negative = re.search(r"(?m)^Negative prompt:[ \t]*", parameters)
    steps = re.search(r"(?m)^Steps:[ \t]*", parameters)
    end = steps.start() if steps else len(parameters)
    if negative and negative.start() < end:
        return parameters[:negative.start()].strip(), parameters[negative.end():end].strip(), steps
    return parameters[:end].strip(), "", steps


def is_nsfw(text):
    text = text.lower()
    for keyword in NSFW_KEYWORDS:
        keyword = keyword.lower()
        if keyword.isascii() and keyword.replace(" ", "").isalnum():
            if re.search(r"(?<![a-z0-9])" + re.escape(keyword) + r"(?![a-z0-9])", text):
                return True
        elif keyword in text:
            return True
    return False


def get_image_metadata(path: Path, stat, cache: dict, updates: list) -> tuple:
    """
    SQLiteキャッシュを使用してSeedとNSFW判定を取得する。
    更新日時とファイルサイズが一致すれば解析を省略する。
    """

    if path.suffix.lower() != ".png":
        return None, False

    cache_key = str(path.resolve())
    mtime_ns = stat.st_mtime_ns
    file_size = stat.st_size

    cached = cache.get(cache_key)

    if cached:
        cached_mtime, cached_size, seed, nsfw = cached

        if cached_mtime == mtime_ns and cached_size == file_size:
            return seed, nsfw

    seed = None
    nsfw = False

    try:
        with Image.open(path) as image:
            prompt_data = image.info.get("prompt")
            parameters = image.info.get("parameters", "")

        if parameters:
            positive, _, steps = split_parameters(parameters)
            nsfw = is_nsfw(positive)
            if steps:
                match = re.search(r"(?:^|,\s*)Seed:\s*(\d+)", parameters[steps.start():])
                if match:
                    seed = match.group(1)
        elif prompt_data:
            workflow = json.loads(prompt_data)

            if isinstance(workflow, dict):
                seeds = []
                negative_nodes = set()
                texts = []

                for node_id, node in workflow.items():
                    if not isinstance(node, dict):
                        continue

                    inputs = node.get("inputs", {})

                    if not isinstance(inputs, dict):
                        continue

                    if "seed" in inputs:
                        seeds.append(inputs["seed"])

                    for key, value in inputs.items():
                        if key.lower() == "negative":
                            if (
                                isinstance(value, list)
                                and value
                                and isinstance(value[0], str)
                            ):
                                negative_nodes.add(value[0])

                if len(seeds) == 1:
                    seed = seeds[0]

                for node_id, node in workflow.items():
                    if node_id in negative_nodes:
                        continue

                    if not isinstance(node, dict):
                        continue

                    inputs = node.get("inputs", {})

                    if not isinstance(inputs, dict):
                        continue

                    for key, value in inputs.items():
                        if key.lower() == "text" and isinstance(value, str):
                            texts.append(value)

                        if "lora" in key.lower() and isinstance(value, str):
                            texts.append(value)

                nsfw = is_nsfw(" ".join(texts))

    except Exception:
        pass

    cache[cache_key] = (
        mtime_ns,
        file_size,
        seed,
        nsfw
    )

    updates.append((
        cache_key,
        mtime_ns,
        file_size,
        None if seed is None else str(seed),
        int(nsfw)
    ))

    return seed, nsfw


def image_items():
    output_dir = get_output_dir()

    if output_dir is None:
        return []

    items = []
    updates = []

    db = get_metadata_db()

    try:
        rows = db.execute("""
            SELECT path, mtime_ns, file_size, seed, nsfw
            FROM image_metadata_v2
        """).fetchall()

        metadata_cache = {
            row[0]: (
                row[1],
                row[2],
                json.loads(row[3]) if row[3] is not None else None,
                bool(row[4])
            )
            for row in rows
        }

        for path in output_dir.rglob("*"):
            if not path.is_file():
                continue

            if path.suffix.lower() not in ALLOWED:
                continue

            try:
                rel = path.relative_to(output_dir).as_posix()
                stat = path.stat()

                seed, nsfw = get_image_metadata(
                    path,
                    stat,
                    metadata_cache,
                    updates
                )

                items.append({
                    "path": rel,
                    "name": path.name,
                    "size": stat.st_size,
                    "modified": stat.st_mtime,
                    "seed": seed,
                    "nsfw": nsfw,
                    "url": url_for(
                        "viewer.original",
                        rel=rel
                    ),
                    "thumb": url_for(
                        "viewer.thumbnail",
                        rel=rel,
                        v=thumb_key(path, stat)
                    ),
                })

            except (OSError, ValueError):
                continue

        if updates:
            db.executemany("""
                INSERT INTO image_metadata_v2 (
                    path,
                    mtime_ns,
                    file_size,
                    seed,
                    nsfw
                )
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(path) DO UPDATE SET
                    mtime_ns = excluded.mtime_ns,
                    file_size = excluded.file_size,
                    seed = excluded.seed,
                    nsfw = excluded.nsfw
            """, [
                (
                    path,
                    mtime,
                    size,
                    json.dumps(seed, ensure_ascii=False),
                    nsfw
                )
                for path, mtime, size, seed, nsfw in updates
            ])

            db.commit()

    finally:
        db.close()

    return items


def select_folder() -> str:
    """
    エクスプローラー形式のフォルダ選択ダイアログを開く。
    """

    script = r"""
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Windows.Forms

$dialog = New-Object System.Windows.Forms.OpenFileDialog

$dialog.Title = "画像フォルダを選択してください"
$dialog.Filter = "Folders|*.folder"
$dialog.ValidateNames = $false
$dialog.CheckFileExists = $false
$dialog.CheckPathExists = $true
$dialog.Multiselect = $false
$dialog.AutoUpgradeEnabled = $true
$dialog.FileName = "フォルダを選択"

try {
    if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
        $path = [System.IO.Path]::GetDirectoryName($dialog.FileName)

        if ([System.IO.Directory]::Exists($path)) {
            [Console]::Write($path)
        }
    }
}
finally {
    $dialog.Dispose()
}
"""

    result = subprocess.run(
        [
            "powershell.exe",
            "-NoProfile",
            "-STA",
            "-Command",
            script
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=300
    )

    if result.returncode != 0:
        raise RuntimeError(
            result.stderr.strip() or "フォルダ選択に失敗しました。"
        )

    return result.stdout.strip()


@viewer_bp.get("/")
def index():
    return render_template("viewer.html")


@viewer_bp.get("/api/images")
def api_images():
    items = image_items()
    items.sort(
        key=lambda item: item["modified"],
        reverse=True
    )

    return jsonify(
        items=items,
        folder=str(get_output_dir() or "")
    )


@viewer_bp.post("/api/select-folder")
def api_select_folder():
    try:
        selected = select_folder()

        if not selected:
            return jsonify({
                "cancelled": True
            })

        folder = Path(selected).expanduser().resolve()

        if not folder.is_dir():
            return jsonify({
                "error": "選択されたフォルダが存在しません。"
            }), 400

        config = get_config()
        config["viewer_output_dir"] = str(folder)

        current_app.config["SAVE_APP_CONFIG"]()

        return jsonify({
            "success": True,
            "folder": str(folder)
        })

    except subprocess.TimeoutExpired:
        return jsonify({
            "error": "フォルダ選択がタイムアウトしました。"
        }), 500

    except Exception as exc:
        return jsonify({
            "error": str(exc)
        }), 500

@viewer_bp.get("/api/metadata")
def api_metadata():
    rel = request.args.get("path", "")

    if not rel:
        return jsonify({
            "error": "画像パスが指定されていません。"
        }), 400

    path = safe_file(rel)

    return metadata_response(path)


def metadata_response(path):
    result = {
        "seed": None,
        "model": None,
        "loras": [],
        "positive_prompt": "",
        "negative_prompt": "",
        "steps": None,
        "sampler": None,
        "schedule_type": None,
        "cfg_scale": None,
        "distilled_cfg_scale": None,
        "shift": None,
        "size": None,
        "model_hash": None,
        "module_1": None,
        "module_2": None,
        "rng": None,
        "beta_schedule_alpha": None,
        "beta_schedule_beta": None,
        "version": None,
        "loras": [],
        "lora_hashes": None,
    }

    if isinstance(path, Path) and path.suffix.lower() != ".png":
        return jsonify(result)

    try:
        with Image.open(path) as image:
            parameters = image.info.get("parameters", "") if image.format == "PNG" else ""

        if not parameters:
            return jsonify(result)

        result["positive_prompt"], result["negative_prompt"], steps_match = split_parameters(parameters)

        # 使用LoRAの抽出
        lora_pattern = r"<lora:([^:<>]+):([^<>]+)>"

        for name, weight in re.findall(
            lora_pattern,
            result["positive_prompt"],
            flags=re.IGNORECASE
        ):
            result["loras"].append({
                "name": name.strip(),
                "strength": weight.strip()
            })

        # 生成パラメータ
        if steps_match:
            settings = parameters[steps_match.start():].strip()

            for item in re.split(
                r',\s*(?=(?:[^"]*"[^"]*")*[^"]*$)',
                settings
            ):
                if ": " not in item:
                    continue

                key, value = item.split(": ", 1)
                key = key.strip()
                value = value.strip()

                key_mapping = {
                    "Steps": "steps",
                    "Sampler": "sampler",
                    "Schedule type": "schedule_type",
                    "CFG scale": "cfg_scale",
                    "Distilled CFG Scale": "distilled_cfg_scale",
                    "Distilled CFG scale": "distilled_cfg_scale",
                    "Distilled CFG": "distilled_cfg_scale",
                    "Scheduler": "schedule_type",
                    "Shift": "shift",
                    "Seed": "seed",
                    "Size": "size",
                    "Model": "model",
                    "Model hash": "model_hash",
                    "Module 1": "module_1",
                    "Module 2": "module_2",
                    "RNG": "rng",
                    "Beta schedule alpha": "beta_schedule_alpha",
                    "Beta schedule beta": "beta_schedule_beta",
                    "Version": "version",
                    "Lora hashes": "lora_hashes",
                }

                field = key_mapping.get(key)

                if field:
                    result[field] = value

    except Exception as exc:
        current_app.logger.exception(
            "画像メタデータ取得失敗: %s",
            path
        )

        return jsonify({
            "error": str(exc)
        }), 500

    return jsonify(result)

@viewer_bp.get("/image/<path:rel>")
def original(rel):
    return send_file(
        safe_file(rel),
        conditional=True
    )


@viewer_bp.get("/thumb/<path:rel>")
def thumbnail(rel):
    src = safe_file(rel)

    key = thumb_key(src, src.stat())
    dest = CACHE_DIR / (key + ".webp")
    versioned = request.args.get("v") == key

    if not dest.exists():
        lock = THUMB_LOCKS[int(key[:8], 16) % len(THUMB_LOCKS)]
        with lock:
            if not dest.exists():
                temporary = None
                try:
                    with Image.open(src) as image:
                        image = ImageOps.exif_transpose(image)
                        image.thumbnail((320, 320))
                        if "A" in image.getbands() or "transparency" in image.info:
                            rgba = image.convert("RGBA")
                            background = Image.new("RGB", rgba.size, "white")
                            background.paste(rgba, mask=rgba.getchannel("A"))
                            image = background
                        else:
                            image = image.convert("RGB")

                        with tempfile.NamedTemporaryFile(
                            dir=CACHE_DIR, suffix=".tmp", delete=False
                        ) as f:
                            temporary = Path(f.name)
                            image.save(f, "WEBP", quality=75, method=2)

                    if thumb_key(src, src.stat()) != key:
                        abort(409)
                    os.replace(temporary, dest)
                except (OSError, ValueError):
                    abort(415)
                finally:
                    if temporary is not None:
                        temporary.unlink(missing_ok=True)

    response = send_file(
        dest, mimetype="image/webp", conditional=True,
        max_age=THUMB_MAX_AGE if versioned else 0
    )
    response.cache_control.public = False
    response.cache_control.private = True
    if versioned:
        response.cache_control.immutable = True
    else:
        response.cache_control.no_store = True
    return response


@viewer_bp.post("/api/delete")
def delete_image():
    data = request.get_json(silent=True) or {}
    rel = data.get("path", "")

    if not isinstance(rel, str) or not rel:
        return jsonify({
            "error": "画像パスが正しくありません。"
        }), 400

    target = safe_file(rel)
    try:
        send2trash(str(target))
    except Exception as exc:
        current_app.logger.exception("ゴミ箱への移動失敗: %s", target)
        return jsonify(error=f"ゴミ箱への移動に失敗しました。: {exc}"), 500

    return jsonify(ok=True)
