
"use strict";

// テキストエリアの内容をコピー
async function copyTextareaToClipboard(textarea, button) {
    if (!textarea || !button) {
        return;
    }

    try {
        await navigator.clipboard.writeText(textarea.value);

        // アイコンボタンの場合
        if (
            button.classList.contains("lora-copy-button") ||
            button.classList.contains("copy-icon-button")
        ) {
            button.classList.add("copied");
            button.title = "コピーしました";

            setTimeout(() => {
                button.classList.remove("copied");
                button.title = "コピー";
            }, 1200);

        // テキストボタンの場合
        } else {
            const originalText = button.textContent;
            button.textContent = "コピー済み";

            setTimeout(() => {
                button.textContent = originalText;
            }, 1200);
        }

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
