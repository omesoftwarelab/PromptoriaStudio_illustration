"use strict";

export async function fetchJson(url, options = {}) {
    const response = await fetch(url, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            ...(options.headers || {})
        }
    });

    let data;

    try {
        data = await response.json();
    } catch {
        throw new Error(`サーバーから不正な応答が返されました (${response.status})`);
    }

    if (!response.ok) {
        throw new Error(data.error || `HTTPエラー: ${response.status}`);
    }

    return data;
}