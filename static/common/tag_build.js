"use strict";
document.addEventListener("DOMContentLoaded",()=>{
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


    let sourceAvailable=false, processedAvailable=false;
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
            const response = await fetch("/api/tag-dictionary/status", {cache:"no-store"});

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


        await refreshTagDictionaryStatus();
        try { const r=await fetch("/api/tag-dictionary/progress",{cache:"no-store"}); if(r.ok && (await r.json()).running) { buildTagDictionaryButton.disabled=true; startProgressPolling(); } } catch (_) {}
    }

    function hideTagBuildModal() {
        tagBuildModal.hidden = true;
    }

    // Resume monitoring if the start page was reopened during a build.
    fetch("/api/tag-dictionary/progress",{cache:"no-store"}).then(r=>r.json()).then(d=>{if(d.running){buildTagDictionaryButton.disabled=true;startProgressPolling();}}).catch(()=>{});
    openTagBuildModal?.addEventListener("click", showTagBuildModal);
    closeTagBuildModal?.addEventListener("click", hideTagBuildModal);


    document.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            hideTagBuildModal();
    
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

    let checkingProgress=false;
    async function fetchBuildProgress() {
        if(checkingProgress)return;checkingProgress=true;
        try {
            const response = await fetch("/api/tag-dictionary/progress", {cache:"no-store"});

            if (!response.ok) {
                throw new Error("進捗情報を取得できませんでした。");
            }

            const data = await response.json();

            updateProgressDisplay(data);

            if (data.running) {
                buildTagDictionaryButton.disabled = true;
                return;
            }

            stopProgressPolling();

            buildTagDictionaryButton.disabled = !sourceAvailable;

            if (data.completed) {


                try { localStorage.setItem("studio-tag-dictionary-revision", `${Date.now()}-${Math.random()}`); } catch (_) {}
                document.dispatchEvent(new Event("tag-dictionary-built"));

                await refreshTagDictionaryStatus();
                setBuildMessage(`構築が完了しました。\n総タグ数：${data.total.toLocaleString()}件`, "success");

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
        } finally {checkingProgress=false;}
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

});
