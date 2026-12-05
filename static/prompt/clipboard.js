
"use strict";

// テキストエリアの内容をコピー
async function copyTextareaToClipboard(textarea, button) {
    if (!textarea || !button) {
        return;
    }

    try {
        const {copyText} = await import("../shared/copy.js");
        await copyText(textarea.value, button);
    } catch (error) {
        window.AppStatus.show(
            `コピーに失敗しました。\n${error.message}`,
            "error"
        );
    }
}

// IDを指定してコピー
async function copyTextareaById(targetId, button) {
    const textarea = document.getElementById(targetId);

    if (!textarea) {
        return;
    }

    await copyTextareaToClipboard(textarea, button);
}
