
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
    onBusyChange = () => {},
    onError = message => window.AppStatus?.error ? window.AppStatus.error(message) : window.alert(message),
    autoDiscover = false
}) {
    let serverOnline = false;
    let externalBusy = false;
    let translating = false;

    const entries = [];
    const registered = new WeakSet();
    const read = source => source instanceof HTMLTextAreaElement ? source.value : source.textContent;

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
                      entry.source.disabled || !read(entry.source).trim() || read(entry.source).trim() === "-";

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

        if (entry.preview instanceof HTMLTextAreaElement) entry.preview.value = entry.cachedTranslation;
        else entry.preview.textContent = entry.cachedTranslation;
        entry.showing = true;

        entry.source.hidden = true;
        entry.preview.hidden = false;

        updateButtons();
    }

    // --------------------------------------------------
    // 原文の変更確認
    // --------------------------------------------------

    function synchronizeEntry(entry) {
        const currentSource = read(entry.source);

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
            translating || entry.source.disabled
        ) {
            return;
        }

        const sourceText = read(entry.source);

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
            if (!entry.source.isConnected || read(entry.source) !== sourceText) {
                return;
            }

            entry.cachedSource = sourceText;

            entry.cachedTranslation = [
                loraTags.join(", "),
                data.translated_text.trim()
            ].filter(Boolean).join(", ");

            showTranslation(entry);

        } catch (error) {
            onError(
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

    function register(button, source) {
        if (!source || registered.has(source)) return;
        registered.add(source);
        source.classList.add("prompt-translation-source");
        const isTextarea = source instanceof HTMLTextAreaElement;
        const preview = document.createElement(isTextarea ? "textarea" : "div");
        preview.className = "prompt-translation-preview" + (isTextarea ? "" : " " + source.className.replace("prompt-translation-source", ""));
        if (source.id) preview.id = `${source.id}JapanesePreview`;
        if (isTextarea) { preview.readOnly = true; preview.rows = source.rows; }
        preview.hidden = true;
        preview.setAttribute("aria-label", "プロンプトの日本語訳");
        source.insertAdjacentElement("afterend", preview);
        const entry = {button, source, preview, showing:false, loading:false,
            lastSource:read(source), cachedSource:null, cachedTranslation:""};
        entries.push(entry);
        button.addEventListener("click", () => toggleTranslation(entry));
        source.addEventListener("input", () => { synchronizeEntry(entry); updateButtons(); });
    }
    function discover() {
        document.querySelectorAll(".prompt-translation-toggle[data-translation-target]").forEach(button => {
            register(button, document.getElementById(button.dataset.translationTarget));
        });
        if (!autoDiscover) return;
        document.querySelectorAll("[data-prompt-translate]").forEach(source => {
            if (registered.has(source)) return;
            const button = document.createElement("button");
            button.type = "button";
            button.className = "prompt-translation-toggle";
            button.disabled = true;
            button.textContent = "和訳表示";
            source.insertAdjacentElement("beforebegin", button);
            register(button, source);
        });
    }
    discover();

    // 履歴読み込みや最終プロンプトの自動更新など、
    // JavaScriptによるvalueの変更も検出する
    setInterval(() => {
        for (let i = entries.length - 1; i >= 0; i--) {
            if (!entries[i].source.isConnected) entries.splice(i, 1);
        }
        discover();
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
