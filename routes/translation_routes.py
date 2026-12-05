from __future__ import annotations

from typing import Any

import requests

from flask import Blueprint, current_app, jsonify, request


translation_bp = Blueprint("translation", __name__)

# --------------------------------------------------
# 翻訳処理
# --------------------------------------------------

SYSTEM_PROMPTS = {
    "ja_to_en": "Translate the following Japanese text into English.",
    "en_to_ja": "Translate the following English text into Japanese."
}


def translate_to_english(
    japanese_text: str,
    config: dict[str, Any],
    direction: str = "ja_to_en"
) -> dict[str, Any]:
    """
    日本語を英語に翻訳し、LLMの計測情報も返す。
    """

    payload = {
        "model": config["model"],
        "messages": [
        {
            "role": "system",
            "content": SYSTEM_PROMPTS[direction]
        },
        {
            "role": "user",
            "content": japanese_text
        }
    ],
        "temperature": float(config["temperature"]),
        "top_p": float(config["top_p"]),
        "max_tokens": int(config["max_tokens"]),
        "cache_prompt": True,
        "stream": False
    }

    headers = {
        "Content-Type": "application/json"
    }

    if config.get("api_key"):
        headers["Authorization"] = (
            f"Bearer {config['api_key']}"
        )

    response = requests.post(
        f"{config['llama_server_url'].rstrip('/')}/v1/chat/completions",
        json=payload,
        headers=headers,
        timeout=int(config["request_timeout_seconds"])
    )

    response.raise_for_status()

    result = response.json()
    choices = result.get("choices") or []

    if not choices:
        raise ValueError("翻訳結果が返されませんでした。")

    message = choices[0].get("message") or {}
    output = message.get("content") or ""

    if isinstance(output, list):
        output = "".join(
            part.get("text", "")
            if isinstance(part, dict)
            else str(part)
            for part in output
        )

    print("LLM RAW OUTPUT:", repr(output))

    translated_text = str(output).strip()
    translated_text = translated_text.replace("</s>", "").strip()

    print("TRANSLATED TEXT:", repr(translated_text))

    if not translated_text:
        raise ValueError("翻訳結果が空です。")

    if len(translated_text) > 30000:
        raise ValueError("翻訳結果が文字数上限を超えています。")

    # トークン使用量
    usage = result.get("usage") or {}

    prompt_tokens = usage.get("prompt_tokens")
    completion_tokens = usage.get("completion_tokens")

    # llama.cpp固有の計測情報
    timings = result.get("timings") or {}

    if prompt_tokens is None:
        prompt_tokens = timings.get("prompt_n")

    if completion_tokens is None:
        completion_tokens = timings.get("predicted_n")

    # キャッシュトークン数
    prompt_details = usage.get("prompt_tokens_details") or {}

    cache_tokens = prompt_details.get("cached_tokens")

    if cache_tokens is None:
        cache_tokens = timings.get("cache_n")

    # トークン生成速度
    prompt_tokens_per_second = timings.get("prompt_per_second")
    generation_tokens_per_second = timings.get("predicted_per_second")

    return {
        "translated_text": translated_text,
        "cache_tokens": cache_tokens,
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "prompt_tokens_per_second": prompt_tokens_per_second,
        "generation_tokens_per_second": generation_tokens_per_second,
        "timings_available": bool(timings)
    }


@translation_bp.post("/api/translate")
def api_translate():

    data = request.get_json(silent=True) or {}

    direction = data.get("direction", "ja_to_en")
    if not isinstance(direction, str) or direction not in SYSTEM_PROMPTS:
        return jsonify({"error": "翻訳方向の指定が正しくありません。"}), 400

    japanese_text = str(
        data.get("text", "")
    ).strip()

    if not japanese_text:
        return jsonify({
            "error": "翻訳する文章を入力してください。"
        }), 400

    if len(japanese_text) > 12000:
        return jsonify({
            "error": "入力が長すぎます（最大12,000文字）。"
        }), 400

    config = current_app.config["APP_CONFIG"]

    try:
        result = translate_to_english(
            japanese_text=japanese_text,
            config=config,
            direction=direction
        )

        return jsonify(result)

    except requests.HTTPError as exc:
        detail = (
            exc.response.text[:2000]
            if exc.response is not None
            else str(exc)
        )

        return jsonify({
            "error": f"llama-server APIエラー: {detail}"
        }), 502

    except requests.RequestException as exc:
        return jsonify({
            "error": f"llama-serverに接続できません: {exc}"
        }), 502

    except (ValueError, KeyError, TypeError) as exc:
        return jsonify({
            "error": f"応答の解析に失敗しました: {exc}"
        }), 502