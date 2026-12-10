
from flask import Blueprint, current_app, jsonify, request, send_file
from pathlib import Path
from send2trash import send2trash
from image_editor.services.project_manager import (
    save_project,
    load_project,
    load_thumbnail
)
from io import BytesIO
from datetime import datetime
import re

project_bp = Blueprint("project", __name__)

def safe_name(name):
    name = re.sub(
        r"[^A-Za-z0-9ぁ-んァ-ヶ一-龠_-]+",
        "_",
        str(name)
    ).strip("._")
    return (name or "untitled")[:80]


def get_project_path(filename):
    if (
        not isinstance(filename, str)
        or Path(filename).name != filename
        or "\\" in filename
        or not filename.endswith(".imgproj")
    ):
        return None

    return Path(current_app.config["PROJECT_DIR"]) / filename


@project_bp.post("/save")
def save():
    data = request.get_json(silent=True) or {}
    name = safe_name(data.get("name", "untitled"))
    path = Path(current_app.config["PROJECT_DIR"]) / f"{name}.imgproj"

    try:
        save_project(data.get("project", {}), path)
        return jsonify(ok=True, filename=path.name)
    except Exception as exc:
        return jsonify(error=str(exc)), 400


@project_bp.get("/list")
def list_projects():
    folder = Path(current_app.config["PROJECT_DIR"])
    folder.mkdir(parents=True, exist_ok=True)

    projects = []

    for path in folder.glob("*.imgproj"):
        if path.stem.casefold() in {"_autosave", "autosave"}:
            continue

        stat = path.stat()

        projects.append({
            "filename": path.name,
            "name": path.stem,
            "updated_at": datetime.fromtimestamp(
                stat.st_mtime
            ).astimezone().isoformat(),
            "size_bytes": stat.st_size,
        })

    projects.sort(
        key=lambda project: project["updated_at"],
        reverse=True
    )

    return jsonify(projects=projects)


@project_bp.get("/open/<filename>")
def open_project(filename):
    path = get_project_path(filename)

    if path is None:
        return jsonify(error="不正なファイル名です。"), 400

    if not path.is_file():
        return jsonify(error="プロジェクトが見つかりません。"), 404

    try:
        return jsonify(project=load_project(path))
    except Exception as exc:
        return jsonify(error=str(exc)), 400


@project_bp.get("/download/<filename>")
def download_project(filename):
    path = get_project_path(filename)

    if path is None:
        return jsonify(error="不正なファイル名です。"), 400

    if not path.is_file():
        return jsonify(error="プロジェクトが見つかりません。"), 404

    return send_file(path, as_attachment=True)


@project_bp.delete("/delete/<filename>")
def delete_project(filename):
    path = get_project_path(filename)

    if path is None:
        return jsonify(error="不正なファイル名です。"), 400

    if not path.is_file():
        return jsonify(error="プロジェクトが見つかりません。"), 404

    try:
        send2trash(str(path))
        return jsonify(ok=True)
    except Exception as exc:
        return jsonify(error=str(exc)), 400


@project_bp.patch("/rename/<filename>")
def rename_project(filename):
    path = get_project_path(filename)

    if path is None:
        return jsonify(error="不正なファイル名です。"), 400

    if not path.is_file():
        return jsonify(error="プロジェクトが見つかりません。"), 404

    data = request.get_json(silent=True) or {}
    new_name = safe_name(data.get("name", ""))

    new_path = path.with_name(f"{new_name}.imgproj")

    if new_path == path:
        return jsonify(ok=True, filename=path.name)

    if new_path.exists():
        return jsonify(error="同じ名前のプロジェクトが既に存在します。"), 409

    try:
        path.rename(new_path)
        return jsonify(ok=True, filename=new_path.name)
    except Exception as exc:
        return jsonify(error=str(exc)), 400



@project_bp.get("/thumbnail/<filename>")
def project_thumbnail(filename):
    path = get_project_path(filename)

    if path is None:
        return jsonify(error="不正なファイル名です。"), 400

    if not path.is_file():
        return jsonify(error="プロジェクトが見つかりません。"), 404

    try:
        thumbnail = load_thumbnail(path)

        if thumbnail is None:
            return "", 404

        return send_file(
            BytesIO(thumbnail),
            mimetype="image/png",
            max_age=0
        )

    except Exception as exc:
        return jsonify(error=str(exc)), 400
