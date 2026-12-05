from pathlib import Path

from flask import (
    Blueprint,
    render_template,
    current_app,
    url_for,
    send_from_directory,
    abort,
)

editor_bp = Blueprint("image_editor", __name__)

FONT_EXTENSIONS = {".ttf", ".otf", ".woff", ".woff2"}


def get_fonts_dir():
    return Path(current_app.root_path) / "usr-data" / "fonts"


@editor_bp.get("/")
def index():
    fonts_dir = get_fonts_dir()
    fonts = []

    if fonts_dir.exists():
        for font_path in sorted(fonts_dir.iterdir()):
            if font_path.is_file() and font_path.suffix.lower() in FONT_EXTENSIONS:
                fonts.append({
                    "name": font_path.stem,
                    "url": url_for(
                        "image_editor.custom_font",
                        filename=font_path.name
                    )
                })

    return render_template(
        "image_editor.html",
        custom_fonts=fonts
    )


@editor_bp.get("/fonts/<path:filename>")
def custom_font(filename):
    fonts_dir = get_fonts_dir()

    if Path(filename).suffix.lower() not in FONT_EXTENSIONS:
        abort(404)

    return send_from_directory(fonts_dir, filename)