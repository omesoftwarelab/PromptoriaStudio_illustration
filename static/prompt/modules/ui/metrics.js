"use strict";

export function displayMetrics(metrics, data) {
    metrics.replaceChildren();

    const formatNumber = value =>
        new Intl.NumberFormat("ja-JP", {
            maximumFractionDigits: 2
        }).format(value);

    const items = [
        [
            "キャッシュ",
            data.cache_tokens != null
                ? `${data.cache_tokens} tokens`
                : "取得不可"
        ],
        [
            "入力",
            data.prompt_tokens != null
                ? `${data.prompt_tokens} tokens`
                : "取得不可"
        ],
        [
            "出力",
            data.completion_tokens != null
                ? `${data.completion_tokens} tokens`
                : "取得不可"
        ],
        [
            "入力速度",
            data.prompt_tokens_per_second != null
                ? `${formatNumber(data.prompt_tokens_per_second)} tokens/s`
                : "取得不可"
        ],
        [
            "生成速度",
            data.generation_tokens_per_second != null
                ? `${formatNumber(data.generation_tokens_per_second)} tokens/s`
                : "取得不可"
        ]
    ];

    for (const [label, value] of items) {
        const item = document.createElement("span");
        item.className = "metric";

        const name = document.createElement("span");
        name.textContent = `${label}:`;

        const result = document.createElement("strong");
        result.textContent = value;

        item.append(name, result);
        metrics.appendChild(item);
    }

    if (data.timings_available === false) {
        const note = document.createElement("span");
        note.className = "metric";
        note.textContent =
            "※ 一部の計測値はサーバーから取得できません。";

        metrics.appendChild(note);
    }
}