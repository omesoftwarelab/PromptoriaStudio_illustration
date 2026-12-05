
"use strict";

// --------------------------------------------------
// カテゴリ別タグ取得
// --------------------------------------------------

function collectTags(categories) {
    const selector = categories
        .map(category => `.fixed-tag[data-category="${category}"]`)
        .join(", ");

    const tags = [];

    document.querySelectorAll(selector).forEach(element => {
        if (element.type === "checkbox") {
            if (element.checked && element.value) {
                tags.push(element.value);
            }
        } else if (element.value) {
            tags.push(element.value);
        }
    });

    return [...new Set(tags)];
}


// --------------------------------------------------
// ポジティブプロンプトの結合
// --------------------------------------------------

export function buildPositivePrompt(
    positiveTagsPrompt,
    positiveNaturalPrompt,
    loraTags = []
) {
    // LoRAタグ
    const loraPrompt = loraTags
        .filter(Boolean)
        .join(", ");

    // 品質・基本タグ
    const fixedTags = collectTags([
        "quality",
        "score",
        "meta",
        "year",
        "safety"
    ]);

    // 構図設定
    const viewTags =
        window.AnimaModel?.collectViewTags?.() ?? [];

    // プロンプト（タグ）
    const promptTags = positiveTagsPrompt?.value?.trim() || "";

    // プロンプト（自然文）
    const naturalText = positiveNaturalPrompt?.value?.trim() || "";

    // その他
    const otherTags = collectTags([
        "color",
        "style",
        "finish",
        "atmosphere"
    ]);

    const firstBlock = [
        loraPrompt,
        ...fixedTags,
        ...viewTags,
        promptTags
    ].filter(Boolean).join(", ");

    return [
        firstBlock,
        naturalText,
        otherTags.join(", ")
    ].filter(Boolean).join("\n\n");
}


// --------------------------------------------------
// 送信プロンプトのプレビュー
// --------------------------------------------------

export function updateFinalPromptPreview(
    finalPromptPreview,
    finalPromptContainer,
    positiveTagsPrompt,
    positiveNaturalPrompt,
    loraTags = []
) {
    if (!finalPromptPreview || !finalPromptContainer) {
        return;
    }

    finalPromptPreview.value = buildPositivePrompt(
        positiveTagsPrompt,
        positiveNaturalPrompt,
        loraTags
    );

    finalPromptContainer.hidden = false;
}
