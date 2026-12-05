"use strict";

document.addEventListener("DOMContentLoaded", () => {
    const searchInput = document.getElementById("tagDictionarySearch");
    const categorySelect = document.getElementById("tagDictionaryCategory");
    const resultsContainer = document.getElementById("tagDictionaryResults");
    const showNsfwCheckbox = document.getElementById("showNsfwTags");
    const dictionaryTab = document.querySelector('[data-support-tab="tag-dictionary"]');

    const hamburgerButton = document.getElementById("hamburgerButton");
    const hamburgerMenu = document.getElementById("hamburgerMenu");
    const openTagBuildModal = document.getElementById("openTagBuildModal");

    const tagBuildModal = document.getElementById("tagBuildModal");
    const closeTagBuildModal = document.getElementById("closeTagBuildModal");
    const tagSourceStatus = document.getElementById("tagSourceStatus");
    const tagProcessedStatus = document.getElementById("tagProcessedStatus");
    const tagBuildMessage = document.getElementById("tagBuildMessage");
    const buildTagDictionaryButton = document.getElementById("buildTagDictionaryButton");
    const tagBuildProgress = document.getElementById("tagBuildProgress");
    const tagBuildProgressCount = document.getElementById("tagBuildProgressCount");
    const tagBuildProgressPercent = document.getElementById("tagBuildProgressPercent");
    const tagBuildProgressBar = document.getElementById("tagBuildProgressBar");
    const tagBuildProgressStage = document.getElementById("tagBuildProgressStage");

    let progressTimer = null;


    if (!searchInput || !categorySelect || !resultsContainer) {
        return;
    }

    let tags = [];
    let loaded = false;
    let loading = false;
    let processedAvailable = false;
    let sourceAvailable = false;

    const categories = {
        0: "General",
        1: "Artist",
        3: "Copyright",
        4: "Character",
        5: "Meta"
    };

    // ------------------------------------------
    // ハンバーガーメニュー
    // ------------------------------------------

    function closeHamburgerMenu() {
        hamburgerMenu.hidden = true;
        hamburgerButton.setAttribute("aria-expanded", "false");
    }

    hamburgerButton?.addEventListener("click", () => {
        const willOpen = hamburgerMenu.hidden;

        hamburgerMenu.hidden = !willOpen;
        hamburgerButton.setAttribute(
            "aria-expanded",
            String(willOpen)
        );
    });

    document.addEventListener("click", event => {
        if (
            hamburgerMenu &&
            hamburgerButton &&
            !hamburgerMenu.contains(event.target) &&
            !hamburgerButton.contains(event.target)
        ) {
            closeHamburgerMenu();
        }
    });

    // ------------------------------------------
    // モーダル
    // ------------------------------------------

    function setBuildMessage(message, type = "") {
        tagBuildMessage.textContent = message;
        tagBuildMessage.className = "tag-build-message";

        if (type) {
            tagBuildMessage.classList.add(type);
        }
    }

    async function refreshTagDictionaryStatus() {
        tagSourceStatus.textContent = "確認中...";
        tagProcessedStatus.textContent = "確認中...";
        buildTagDictionaryButton.disabled = true;

        try {
            const response = await fetch("/api/tag-dictionary/status");

            if (!response.ok) {
                throw new Error("ファイル状態を取得できませんでした。");
            }

            const data = await response.json();

            sourceAvailable = data.source_available;
            processedAvailable = data.processed_available;

            tagSourceStatus.textContent = sourceAvailable
                ? "配置済み"
                : "未配置";

            tagProcessedStatus.textContent = processedAvailable
                ? "構築済み"
                : "未構築";

            buildTagDictionaryButton.disabled = !sourceAvailable;

            buildTagDictionaryButton.textContent = processedAvailable
                ? "データを再構築"
                : "データを構築";

            if (!sourceAvailable) {
                setBuildMessage(
                    "usr-data/tags/にtags.jsonを入れてください。",
                    "error"
                );
            } else if (processedAvailable) {
                setBuildMessage(
                    "処理済みデータが存在します。再構築すると上書きされます。"
                );
            } else {
                setBuildMessage(
                    "構築ボタンを押すと、本アプリ用のデータを生成します。"
                );
            }

        } catch (error) {
            console.error(error);
            setBuildMessage(error.message, "error");
        }
    }

    async function showTagBuildModal() {
        tagBuildModal.hidden = false;
        closeHamburgerMenu();

        await refreshTagDictionaryStatus();
    }

    function hideTagBuildModal() {
        tagBuildModal.hidden = true;
    }

    openTagBuildModal?.addEventListener("click", showTagBuildModal);
    closeTagBuildModal?.addEventListener("click", hideTagBuildModal);


    document.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            hideTagBuildModal();
            closeHamburgerMenu();
        }
    });

    // ------------------------------------------
    // 構築進捗の取得
    // ------------------------------------------

    function stopProgressPolling() {
        if (progressTimer !== null) {
            clearInterval(progressTimer);
            progressTimer = null;
        }
    }

    function updateProgressDisplay(data) {
        const total = Number(data.total) || 0;
        const processed = Number(data.processed) || 0;
        const progress = Number(data.progress) || 0;

        tagBuildProgress.hidden = false;

        tagBuildProgressCount.textContent =
            `${processed.toLocaleString()} / ${total.toLocaleString()} 件`;

        tagBuildProgressPercent.textContent = `${progress}%`;

        tagBuildProgressBar.style.width =
            `${Math.min(100, Math.max(0, progress))}%`;

        tagBuildProgressStage.textContent = data.stage || "";
    }

    async function fetchBuildProgress() {
        try {
            const response = await fetch("/api/tag-dictionary/progress");

            if (!response.ok) {
                throw new Error("進捗情報を取得できませんでした。");
            }

            const data = await response.json();

            updateProgressDisplay(data);

            if (data.running) {
                return;
            }

            stopProgressPolling();

            buildTagDictionaryButton.disabled = !sourceAvailable;

            if (data.completed) {
                setBuildMessage(
                    `構築が完了しました。\n` +
                    `総タグ数：${data.total.toLocaleString()}件\n`,
                    "success"
                );

                loaded = false;
                tags = [];

                await refreshTagDictionaryStatus();

                // 完了時の進捗表示を維持
                updateProgressDisplay(data);

            } else if (data.error) {
                setBuildMessage(data.error, "error");
            }

        } catch (error) {
            console.error(error);
            stopProgressPolling();
            buildTagDictionaryButton.disabled = !sourceAvailable;
            setBuildMessage(error.message, "error");
        }
    }

    function startProgressPolling() {
        stopProgressPolling();

        tagBuildProgress.hidden = false;

        progressTimer = setInterval(fetchBuildProgress, 1000);

        fetchBuildProgress();
    }

    // ------------------------------------------
    // タグ辞書の構築
    // ------------------------------------------

    buildTagDictionaryButton?.addEventListener("click", async () => {
        if (!sourceAvailable) {
            return;
        }

        if (
            processedAvailable &&
            !confirm(
                "処理済みタグ辞書を上書きします。\nよろしいですか？"
            )
        ) {
            return;
        }

        buildTagDictionaryButton.disabled = true;

        tagBuildProgress.hidden = false;
        updateProgressDisplay({
            total: 0,
            processed: 0,
            progress: 0,
            stage: "開始準備中"
        });

        setBuildMessage("タグ辞書を構築しています。");

        try {
            const response = await fetch("/api/tag-dictionary/build", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    overwrite: processedAvailable
                })
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(
                    data.error || "タグ辞書の構築を開始できませんでした。"
                );
            }

            startProgressPolling();

        } catch (error) {
            console.error(error);
            buildTagDictionaryButton.disabled = !sourceAvailable;
            setBuildMessage(error.message, "error");
        }
    });

    // ------------------------------------------
    // タグ辞書読み込み
    // ------------------------------------------

    async function loadDictionary() {
        if (loaded || loading) return;

        loading = true;
        resultsContainer.textContent = "タグ辞書を読み込んでいます。";

        try {
            const response = await fetch("/api/tag-dictionary");

            const data = await response.json();

            if (!response.ok) {
                throw new Error(
                    data.error || "タグ辞書を取得できませんでした。"
                );
            }

            if (!Array.isArray(data)) {
                throw new Error("JSONの形式が正しくありません。");
            }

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