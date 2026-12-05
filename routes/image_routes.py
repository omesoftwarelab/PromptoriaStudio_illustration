from flask import Blueprint, jsonify, request
from PIL import Image
from io import BytesIO
import base64

from image_editor.core.image_processor import image_info

image_bp = Blueprint("image", __name__)

@image_bp.post("/info")
def get_image_info():
    payload = request.get_json(silent=True) or {}
    data_url = payload.get("image")
    if not data_url or "," not in data_url:
        return jsonify(error="画像データがありません。"), 400
    try:
        raw = base64.b64decode(data_url.split(",", 1)[1])
        image = Image.open(BytesIO(raw)).convert("RGBA")
        return jsonify(image_info(image))
    except Exception as exc:
        return jsonify(error=f"画像を読み込めません: {exc}"), 400
