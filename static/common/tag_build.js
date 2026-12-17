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

    const tagSourceDrop = document.getElementById("tagSourceDrop");
    const tagSourceInput = document.getElementById("tagSourceInput");
    let uploading = false;
    let building = false;
    let progressTimer = null;

    function syncControls() {
        tagSourceDrop.disabled = uploading || building;
        tagSourceInput.disabled = uploading || building;
        buildTagDictionaryButton.disabled = uploading || building || !sourceAvailable;
    }

    async function uploadSource(files) {
        if (uploading || building) return;
        if (files.length !== 1 || files[0].name !== "tags.json") {
            tagSourceInput.value = "";
            setBuildMessage("tags.jsonを1つ選択してください。", "error");
            return;
        }
        const file = files[0];
        const confirmOverwrite = () => confirm("既存のtags.jsonを上書きします。\nよろしいですか？");
        let overwrite = false;
        if (sourceAvailable) {
            if (!confirmOverwrite()) {
                tagSourceInput.value = "";
                return;
            }
            overwrite = true;
        }
        uploading = true;
        syncControls();
        setBuildMessage("tags.jsonを読み込んでいます。");
        try {
            async function send(allowOverwrite) {
                const body = new FormData();
                body.append("file", file);
                body.append("overwrite", String(allowOverwrite));
                const response = await fetch("/api/tag-dictionary/source", {method: "POST", body});
                return {response, data: await response.json()};
            }
            let {response, data} = await send(overwrite);
            if (response.status === 409 && data.overwrite_required && !overwrite) {
                if (!confirmOverwrite()) {
                    await refreshTagDictionaryStatus();
                    return;
                }
                ({response, data} = await send(true));
            }
            if (!response.ok) throw new Error(data.error || "読み込みに失敗しました。");
            tagBuildProgress.hidden = true;
            await refreshTagDictionaryStatus();
            const count = Number(data.count).toLocaleString();
            setBuildMessage(processedAvailable
                ? `読み込み完了（${count}件）。データを再構築してください。`
                : `読み込み完了（${count}件）。データを構築してください。`, "success");
        } catch (error) {
            setBuildMessage(error.message, "error");
        } finally {
            uploading = false;
            tagSourceInput.value = "";
            syncControls();
        }
    }

    tagSourceDrop.addEventListener("click", () => tagSourceInput.click());
    tagSourceInput.addEventListener("change", () => uploadSource(tagSourceInput.files));
    tagBuildModal.addEventListener("dragover", event => {
        event.preventDefault();
        if (!uploading && !building) tagSourceDrop.classList.add("dragover");
    });
    tagBuildModal.addEventListener("dragleave", event => {
        if (!tagBuildModal.contains(event.relatedTarget)) tagSourceDrop.classList.remove("dragover");
    });
    tagBuildModal.addEventListener("drop", event => {
        event.preventDefault();
        tagSourceDrop.classList.remove("dragover");
        uploadSource(event.dataTransfer.files);
    });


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
                ? "読み込み済み"
                : "未読み込み";

            tagProcessedStatus.textContent = processedAvailable
                ? "構築済み"
                : "未構築";

            syncControls();

            buildTagDictionaryButton.textContent = processedAvailable
                ? "データを再構築"
                : "データを構築";

            if (!sourceAvailable) {
                setBuildMessage(
                    "tags.jsonを読み込んでください。",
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
        try { const r=await fetch("/api/tag-dictionary/progress",{cache:"no-store"}); if(r.ok && (await r.json()).running) { building=true; syncControls(); startProgressPolling(); } } catch (_) {}
    }

    function hideTagBuildModal() {
        tagBuildModal.hidden = true;
    }

    // Resume monitoring if the start page was reopened during a build.
    fetch("/api/tag-dictionary/progress",{cache:"no-store"}).then(r=>r.json()).then(d=>{if(d.running){building=true;syncControls();startProgressPolling();}}).catch(()=>{});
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
                building = true;
                syncControls();
                return;
            }

            stopProgressPolling();
            building = false;
            syncControls();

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
            building = false;
            syncControls();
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
        if (!sourceAvailable || uploading || building) {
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

        building = true;
        syncControls();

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
            building = false;
            syncControls();
            setBuildMessage(error.message, "error");
        }
    });

});
