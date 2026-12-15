"use strict";
document.addEventListener("DOMContentLoaded", async () => {
    const {setupTranslationDirection} = await import("../shared/translation-ui.js");
    const {decorateCopy, copyText} = await import("../shared/copy.js");
    const {checkServerStatus} = await import("../prompt/modules/server/server-status.js");
    const {fetchJson} = await import("../prompt/modules/api.js");
    const $ = id => document.getElementById(id);
    const searchInput = $("tagDictionarySearch"), categorySelect = $("tagDictionaryCategory"), resultsContainer = $("tagDictionaryResults"), showNsfwCheckbox = $("showNsfwTags");
    let tags = [], loaded = false, loading = false;
    const categories = {0:"General",1:"Artist",3:"Copyright",4:"Character",5:"Meta"};
    let dictionaryRevision=0;
    window.addEventListener("storage", event=>{
        if(event.key!=="studio-tag-dictionary-revision")return;
        dictionaryRevision++;loaded=false;tags=[];
        resultsContainer.textContent="タグ辞書を更新しています。";
        loadDictionary();
    });
    async function loadDictionary() {
        if (loaded || loading) return;

        const revision=dictionaryRevision;
        loading = true;
        resultsContainer.textContent = "タグ辞書を読み込んでいます。";

        try {
            const response = await fetch("/api/tag-dictionary", {cache:"no-store"});

            const data = await response.json();

            if (!response.ok) {
                throw new Error(
                    data.error || "タグ辞書を取得できませんでした。"
                );
            }

            if (!Array.isArray(data)) {
                throw new Error("JSONの形式が正しくありません。");
            }

            if(revision!==dictionaryRevision)return;
            tags = data;
            loaded = true;

            resultsContainer.textContent =
                `タグ辞書を読み込みました（${tags.length.toLocaleString()}件）。`;

            searchTags();

        } catch (error) {
            console.error(error);
            resultsContainer.textContent = error.message;

        } finally {
            loading = false;
            if(revision!==dictionaryRevision)loadDictionary();
        }
    }

    // ------------------------------------------
    // タグ検索
    // ------------------------------------------

    function searchTags() {
        if (!loaded) return;

        const keyword = searchInput.value.trim().toLowerCase();
        const category = categorySelect.value;
        const showNsfw = showNsfwCheckbox?.checked ?? false;

        if (!keyword) {
            resultsContainer.textContent = "タグを検索してください。";
            return;
        }

        const results = [];

        for (const tag of tags) {
            if (
                category !== "all" &&
                String(tag.c) !== category
            ) {
                continue;
            }

            if (!showNsfw && tag.is_nsfw) {
                continue;
            }

            const tagName = String(tag.t || "");
            const japanese = String(tag.ja || "");
            const aliases = Array.isArray(tag.a) ? tag.a : [];

            const matched =
                tagName.toLowerCase().includes(keyword) ||
                japanese.toLowerCase().includes(keyword) ||
                aliases.some(alias =>
                    String(alias).toLowerCase().includes(keyword)
                );

            if (matched) {
                results.push(tag);

                if (results.length >= 50) break;
            }
        }

        displayResults(results);
    }

    // ------------------------------------------
    // 検索結果表示
    // ------------------------------------------

    function displayResults(results) {
        resultsContainer.replaceChildren();

        if (results.length === 0) {
            resultsContainer.textContent = "該当するタグはありません。";
            return;
        }

        const count = document.createElement("p");
        count.className = "hint";
        count.textContent =
            `検索結果：${results.length}件（最大50件表示）`;

        resultsContainer.appendChild(count);

        const list = document.createElement("div");
        list.className = "tag-dictionary-list";

        results.forEach(tag => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "tag-dictionary-item";

            const name = document.createElement("span");
            name.className = "tag-dictionary-name";
            name.textContent = tag.t || "";

            const japanese = document.createElement("span");
            japanese.className = "tag-dictionary-japanese";
            japanese.textContent = tag.ja || "日本語訳なし";

            const info = document.createElement("span");
            info.className = "tag-dictionary-info";

            const categoryName = categories[tag.c] || "Unknown";
            const countValue = Number(tag.cnt) || 0;

            info.textContent =
                `${categoryName} / ${countValue.toLocaleString()}件`;

            button.append(name, japanese, info);

            button.addEventListener("click", async () => {
                try {
                    await navigator.clipboard.writeText(tag.t);
                    button.classList.add("copied");

                    setTimeout(() => {
                        button.classList.remove("copied");
                    }, 800);

                } catch (error) {
                    console.error("タグのコピーに失敗:", error);
                }
            });

            list.appendChild(button);
        });

        resultsContainer.appendChild(list);
    }

    searchInput.addEventListener("input", searchTags);
    categorySelect.addEventListener("change", searchTags);
    showNsfwCheckbox?.addEventListener("change", searchTags);

    const tabs = document.querySelectorAll(".support-tab");
    function switchTab(name) {
        tabs.forEach(b => { const active = b.dataset.supportTab === name; b.classList.toggle("active", active); b.setAttribute("aria-selected", String(active)); });
        document.querySelectorAll("[data-support-panel]").forEach(p => p.hidden = p.dataset.supportPanel !== name);
        if (name === "tag-dictionary") loadDictionary();
    }
    tabs.forEach(b => b.addEventListener("click", () => switchTab(b.dataset.supportTab)));
    switchTab("tag-dictionary");
    const mode = setupTranslationDirection($("inputText"), $("translatedText"), $("translateButton"));
    const copyButton = decorateCopy($("copyTranslatedTextButton"));
    let translating = false, online = false;
    function sync() { $("translateButton").disabled = translating || !online; mode.toggle.disabled = translating; }
    function status() { return checkServerStatus($("serverStatus"), fetchJson, value => { online = value; sync(); }); }
    sync(); status(); setInterval(status, 10000);
    $("translateButton").addEventListener("click", async () => {
        const text = $("inputText").value.trim(); if (!text || translating || !online) return;
        translating = true; sync(); $("busyText").textContent = "翻訳中..."; $("metrics").textContent = "";
        try {
            const r = await fetch("/api/translate", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({text, direction: mode.get()})});
            const d = await r.json(); if (!r.ok || d.error) throw Error(d.error || `HTTP ${r.status}`);
            if (typeof d.translated_text !== "string") throw Error("翻訳結果の形式が正しくありません。");
            $("translatedText").value = d.translated_text;
            $("metrics").textContent = [["入力",d.prompt_tokens," tokens"],["出力",d.completion_tokens," tokens"],["生成速度",d.generation_tokens_per_second," t/s"]].filter(x=>typeof x[1]==="number").map(x=>`${x[0]}: ${Number(x[1].toFixed(2))}${x[2]}`).join(" / ");
            $("busyText").textContent = "翻訳完了";
        } catch(e) { $("busyText").textContent = e.message; }
        finally { translating = false; sync(); }
    });
    $("copyTranslatedTextButton").addEventListener("click", async () => { try { await copyText($("translatedText").value, copyButton); $("busyText").textContent = "コピーしました"; } catch(e) { $("busyText").textContent = e.message; } });
});
