
"use strict";

function separateLoraTags(text) {
    const loraTags = [];

    const translationText = text.replace(
        /<lora:[^<>]+>\s*,?[ \t]*/gi,
        match => {
            loraTags.push(match.match(/<lora:[^<>]+>/i)[0]);
            return "";
        }
    ).trim();

    return {
        loraTags,
        translationText
    };
}

export function initializePromptTranslation({
    fetchJson,
    onBusyChange = () => {}
}) {
    let serverOnline = false;
    let externalBusy = false;
    let translating = false;

    const entries = [];

    // --------------------------------------------------
    // ボタン状態の更新
    // --------------------------------------------------

    function updateButtons() {
        for (const entry of entries) {
            entry.button.disabled =
                entry.showing
                    ? false
                    : !serverOnline ||
                      externalBusy ||
                      translating ||
                      !entry.source.value.trim();

            entry.button.setAttribute(
                "aria-pressed",
                String(entry.showing)
            );

            entry.button.textContent = entry.loading
                ? "翻訳中..."
                : entry.showing
                    ? "原文表示"
                    : "和訳表示";
        }
    }

    // --------------------------------------------------
    // 原文表示
    // --------------------------------------------------

    function showOriginal(entry) {
        entry.showing = false;
        entry.preview.hidden = true;
        entry.source.hidden = false;

        updateButtons();
    }

    // --------------------------------------------------
    // 和訳表示
    // --------------------------------------------------

    function showTranslation(entry) {
        const height =
            entry.source.getBoundingClientRect().height;

        if (height > 0) {
            entry.preview.style.height = `${height}px`;
        }

        entry.preview.value = entry.cachedTranslation;
        entry.showing = true;

        entry.source.hidden = true;
        entry.preview.hidden = false;

        updateButtons();
    }

    // --------------------------------------------------
    // 原文の変更確認
    // --------------------------------------------------

    function synchronizeEntry(entry) {
        const currentSource = entry.source.value;

        if (currentSource === entry.lastSource) {
            return;
        }

        entry.lastSource = currentSource;
        entry.cachedSource = null;
        entry.cachedTranslation = "";

        if (entry.showing) {
            showOriginal(entry);
        }
    }

    // --------------------------------------------------
    // 翻訳処理
    // --------------------------------------------------

    async function toggleTranslation(entry) {
        synchronizeEntry(entry);

        if (entry.showing) {
            showOriginal(entry);
            return;
        }

        if (
            !serverOnline ||
            externalBusy ||
            translating
        ) {
            return;
        }

        const sourceText = entry.source.value;

        if (!sourceText.trim()) {
            return;
        }

        // キャッシュが有効なら再翻訳しない
        if (
            entry.cachedSource === sourceText &&
            entry.cachedTranslation
        ) {
            showTranslation(entry);
            return;
        }

        translating = true;
        entry.loading = true;

        updateButtons();
        onBusyChange(true);

        try {
            const { loraTags, translationText } =
                separateLoraTags(sourceText);

            const data = translationText
                ? await fetchJson("/api/translate", {
                    method: "POST",
                    body: JSON.stringify({
                        text: translationText,
                        direction: "en_to_ja"
                    })
                })
                : { translated_text: "" };

            if (
                typeof data.translated_text !== "string" ||
                (translationText && !data.translated_text.trim())
            ) {
                throw new Error(
                    "翻訳結果の形式が正しくありません。"
                );
            }

            // 翻訳中に原文が変更された場合は表示しない
            if (entry.source.value !== sourceText) {
                return;
            }

            entry.cachedSource = sourceText;

            entry.cachedTranslation = [
                loraTags.join(", "),
                data.translated_text.trim()
            ].filter(Boolean).join(", ");

            showTranslation(entry);

        } catch (error) {
            window.AppStatus.error(
                `プロンプトの和訳に失敗しました。\n${error.message}`
            );

        } finally {
            translating = false;
            entry.loading = false;

            updateButtons();
            onBusyChange(false);
        }
    }

    // --------------------------------------------------
    // 初期化
    // --------------------------------------------------

    document.querySelectorAll(
        ".prompt-translation-toggle"
    ).forEach(button => {
        const source = document.getElementById(
            button.dataset.translationTarget
        );

        if (!(source instanceof HTMLTextAreaElement)) {
            return;
        }

        source.classList.add("prompt-translation-source");

        const preview = document.createElement("textarea");

        preview.id = `${source.id}JapanesePreview`;
        preview.className = "prompt-translation-preview";
        preview.readOnly = true;
        preview.hidden = true;
        preview.rows = source.rows;

        preview.setAttribute(
            "aria-label",
            "プロンプトの日本語訳"
        );

        source.insertAdjacentElement("afterend", preview);

        const entry = {
            button,
            source,
            preview,
            showing: false,
            loading: false,
            lastSource: source.value,
            cachedSource: null,
            cachedTranslation: ""
        };

        entries.push(entry);

        button.addEventListener("click", () => {
            toggleTranslation(entry);
        });

        source.addEventListener("input", () => {
            synchronizeEntry(entry);
            updateButtons();
        });
    });

    // 履歴読み込みや最終プロンプトの自動更新など、
    // JavaScriptによるvalueの変更も検出する
    setInterval(() => {
        entries.forEach(synchronizeEntry);
        updateButtons();
    }, 200);

    updateButtons();

    // --------------------------------------------------
    // 外部連携
    // --------------------------------------------------

    return {
        setServerOnline(online) {
            serverOnline = Boolean(online);
            updateButtons();
        },

        setExternalBusy(busy) {
            externalBusy = Boolean(busy);
            updateButtons();
        },

        isBusy() {
            return translating;
        }
    };
}
