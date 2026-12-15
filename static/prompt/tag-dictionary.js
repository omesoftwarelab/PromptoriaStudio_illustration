"use strict";

document.addEventListener("DOMContentLoaded", () => {
    const searchInput = document.getElementById("tagDictionarySearch");
    const categorySelect = document.getElementById("tagDictionaryCategory");
    const resultsContainer = document.getElementById("tagDictionaryResults");
    const showNsfwCheckbox = document.getElementById("showNsfwTags");
    const dictionaryTab = document.querySelector('[data-support-tab="tag-dictionary"]');

    if (!searchInput || !categorySelect || !resultsContainer) {
        return;
    }

    let tags = [];
    let loaded = false;
    let loading = false;

    const categories = {
        0: "General",
        1: "Artist",
        3: "Copyright",
        4: "Character",
        5: "Meta"
    };

    // ------------------------------------------
    // タグ辞書読み込み
    // ------------------------------------------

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

    dictionaryTab?.addEventListener("click", loadDictionary);

    if (dictionaryTab?.classList.contains("active")) {
        loadDictionary();
    }
});