
import base64
import json
import zipfile
from pathlib import Path

PROJECT_VERSION = 1


def save_project(project: dict, path: Path):
    payload = dict(project)
    payload["format_version"] = PROJECT_VERSION

    thumbnail = payload.pop("thumbnail", None)

    thumbnail_bytes = None

    if thumbnail:
        prefix = "data:image/png;base64,"

        if not thumbnail.startswith(prefix):
            raise ValueError("未対応のサムネイル形式です。")

        thumbnail_bytes = base64.b64decode(
            thumbnail[len(prefix):],
            validate=True
        )

    with zipfile.ZipFile(
        path,
        "w",
        compression=zipfile.ZIP_DEFLATED
    ) as archive:

        archive.writestr(
            "project.json",
            json.dumps(
                payload,
                ensure_ascii=False,
                indent=2
            )
        )

        if thumbnail_bytes:
            archive.writestr(
                "thumbnail.png",
                thumbnail_bytes
            )


def load_project(path: Path) -> dict:
    with zipfile.ZipFile(path, "r") as archive:
        if "project.json" not in archive.namelist():
            raise ValueError(
                "プロジェクト内に project.json がありません。"
            )

        data = json.loads(
            archive.read("project.json").decode("utf-8")
        )

    if data.get("format_version") != PROJECT_VERSION:
        raise ValueError("未対応のプロジェクト形式です。")

    return data


def load_thumbnail(path: Path) -> bytes | None:
    with zipfile.ZipFile(path, "r") as archive:
        if "thumbnail.png" not in archive.namelist():
            return None

        return archive.read("thumbnail.png")
