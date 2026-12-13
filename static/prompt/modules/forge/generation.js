"use strict";

// --------------------------------------------------
// Forge Neo 画像生成
// --------------------------------------------------

const FORGE_STATUS_URL = "/api/forge/status";
const FORGE_GENERATE_URL = "/api/forge/generate";
const FORGE_INTERRUPT_URL = "/api/forge/interrupt";
const FORGE_SAMPLERS_URL = "/api/forge/samplers";
const FORGE_SCHEDULERS_URL = "/api/forge/schedulers";

// 約1メガピクセル。すべて64の倍数。
const IMAGE_SIZES = {
    "1:1":  [1024, 1024],
    "3:4":  [896, 1152],
    "4:3":  [1152, 896],
    "9:16": [576, 1024],
    "16:9": [1024, 576],
    "11:6": [1408, 768],
    "6:11": [768, 1408]
};

const POLL_INTERVAL = 2000;


async function requestJson(url, options = {}) {
    const response = await fetch(url, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            ...(options.headers || {})
        }
    });

    let data;

    try {
        data = await response.json();
    } catch {
        throw new Error(`サーバーから正しいJSONが返されませんでした。`);
    }

    if (!response.ok) {
        throw new Error(
            data.error || `HTTPエラー: ${response.status}`
        );
    }

    return data;
}


function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}


export function initializeGeneration() {

    const positivePrompt = document.getElementById("finalPromptPreview");
    const negativePrompt = document.getElementById("NegativePrompt");
    
    const sizeSelect = document.getElementById("generationSize");
    const stepsInput = document.getElementById("generationSteps");
    const samplerSelect = document.getElementById("generationSampler");
    const schedulerSelect = document.getElementById("generationScheduler");

    // Forge Neo状態表示
    const forgeStatus = document.createElement("div");
    forgeStatus.id = "forgeStatus";
    forgeStatus.className = "status status-unknown";
    forgeStatus.textContent = "Forge Neo: 確認中";

    sizeSelect.insertAdjacentElement("beforebegin", forgeStatus);

    const seedInput = document.getElementById("generationSeed");
    const seedToggle = document.getElementById("seedModeToggle");

    const generateButton = document.getElementById("generateImageButton");
    const interruptButton = document.getElementById("interruptImageButton");

    // --------------------------------------------------
    // 生成進捗表示
    // --------------------------------------------------

    const progressDisplay = document.createElement("div");
    progressDisplay.id = "generationProgress";

    const progressText = document.createElement("span");
    progressText.id = "generationProgressText";
    progressText.textContent = "待機中";

    const progressTrack = document.createElement("div");
    progressTrack.id = "generationProgressTrack";

    const progressBar = document.createElement("div");
    progressBar.id = "generationProgressBar";

    progressTrack.appendChild(progressBar);
    progressDisplay.appendChild(progressText);
    progressDisplay.appendChild(progressTrack);

    interruptButton.insertAdjacentElement(
        "afterend",
        progressDisplay
    );

    // --------------------------------------------------
    // 生成画像プレビュー
    // --------------------------------------------------

    const preview = document.createElement("div");
    preview.id = "generationPreview";

    const previewImage = document.createElement("img");
    previewImage.id = "generationPreviewImage";
    previewImage.alt = "生成画像";

    preview.appendChild(previewImage);
    document.body.appendChild(preview);

    const imageOverlay = document.createElement("div");
    imageOverlay.id = "generationImageOverlay";

    const enlargedImage = document.createElement("img");
    enlargedImage.id = "generationEnlargedImage";
    enlargedImage.alt = "生成画像（拡大）";

    imageOverlay.appendChild(enlargedImage);
    document.body.appendChild(imageOverlay);

    previewImage.addEventListener("click", () => {
        enlargedImage.src = previewImage.src;
        imageOverlay.classList.add("visible");
    });

    imageOverlay.addEventListener("click", () => {
        imageOverlay.classList.remove("visible");
    });

    if (
        !positivePrompt ||
        !negativePrompt ||
        !sizeSelect ||
        !stepsInput ||
        !samplerSelect ||
        !schedulerSelect ||
        !seedInput ||
        !seedToggle ||
        !generateButton ||
        !interruptButton
    ) {
        console.error("画像生成に必要なHTML要素が見つかりません。");
        return;
    }

    let generating = false;
    let waitingForIdle = false;
    let cancelRequested = false;
    let interruptRequested = false;

    let forgeOnline = false;
    let generationOptionsLoaded = false;

    function populateSelect(select, items, defaultValue, useLabel = false) {
        const previousValue = select.value;

        const options = items.map(item => {
            const value = useLabel
                ? (item.label || item.name)
                : item.name;

            if (typeof value !== "string" || !value) {
                return null;
            }

            const option = document.createElement("option");

            option.value = value;
            option.textContent = item.label || item.name;

            return option;
        }).filter(Boolean);

        if (!options.length) {
            throw new Error("選択肢を取得できませんでした。");
        }

        select.replaceChildren(...options);

        const values = options.map(option => option.value);

        if (values.includes(previousValue)) {
            select.value = previousValue;
        } else if (values.includes(defaultValue)) {
            select.value = defaultValue;
        } else {
            select.selectedIndex = 0;
        }
    }

    async function loadGenerationOptions() {
        const [samplers, schedulers] = await Promise.all([
            requestJson(FORGE_SAMPLERS_URL),
            requestJson(FORGE_SCHEDULERS_URL)
        ]);

        populateSelect(
            samplerSelect,
            samplers,
            "Euler"
        );

        populateSelect(
            schedulerSelect,
            schedulers,
            "Normal",
            true
        );

        generationOptionsLoaded = true;
    }

    function updateGenerateButton() {
        generateButton.disabled = generating || !forgeOnline;
    }

    // --------------------------------------------------
    // シードモード
    // --------------------------------------------------

    function isRandomSeed() {
        return seedToggle.getAttribute("aria-pressed") === "true";
    }

    function updateSeedMode() {
        const random = isRandomSeed();

        seedInput.disabled = random;
        seedToggle.setAttribute(
            "aria-pressed",
            random ? "true" : "false"
        );

        // CSSの疑似要素で表示するため、ボタン文字は空にする
        seedToggle.textContent = "";
        seedToggle.setAttribute(
            "aria-label",
            random ? "シード値：ランダム" : "シード値：固定"
        );
    }

    seedToggle.addEventListener("click", () => {
        const random = !isRandomSeed();

        seedToggle.setAttribute(
            "aria-pressed",
            random ? "true" : "false"
        );

        updateSeedMode();
    });

    updateSeedMode();

    // --------------------------------------------------
    // Forge Neoの状態確認
    // --------------------------------------------------

    async function getStatus() {
        return await requestJson(FORGE_STATUS_URL);
    }

    async function waitForIdle() {

        waitingForIdle = true;
        cancelRequested = false;

        updateGenerateButton();
        generateButton.textContent = "待機中...";

        interruptButton.disabled = false;
        interruptButton.textContent = "待機取消";

        try {
            while (true) {

                if (cancelRequested) {
                    throw new Error("生成待機をキャンセルしました。");
                }

                const status = await getStatus();

                if (!status.online) {
                    throw new Error("Forge Neoに接続できません。");
                }

                if (!status.busy) {
                    return;
                }

                await sleep(POLL_INTERVAL);
            }

        } finally {
            waitingForIdle = false;
            interruptButton.disabled = true;
            interruptButton.textContent = "中断";
        }
    }

    // --------------------------------------------------
    // 画像生成
    // --------------------------------------------------

    async function generateImage() {

        if (generating || !forgeOnline) {
            return;
        }

        const prompt = positivePrompt.value.trim();
        const negative = negativePrompt.value.trim();

        const steps = Number(stepsInput.value);
        const sampler = samplerSelect.value;
        const scheduler = schedulerSelect.value;

        if (!sampler || !scheduler) {
            alert("サンプラーとスケジューラを指定してください。");
            return;
        }

        if (
            !Number.isInteger(steps) ||
            steps < 1 ||
            steps > 150
        ) {
            alert("Sampling Stepsは1～150の整数で指定してください。");
            stepsInput.focus();
            return;
        }

        if (!prompt) {
            alert("ポジティブプロンプトが空です。");
            return;
        }

        const dimensions = IMAGE_SIZES[sizeSelect.value];

        if (!dimensions) {
            alert("画像サイズの指定が正しくありません。");
            return;
        }

        let seed = -1;

        if (!isRandomSeed()) {
            seed = Number(seedInput.value);

            if (
                !Number.isSafeInteger(seed) ||
                seed < 0 ||
                seed > 4294967295
            ) {
                alert("シード値は0～4294967295の整数で指定してください。");
                seedInput.focus();
                return;
            }
        }

        generating = true;
        cancelRequested = false;
        interruptRequested = false;

        updateGenerateButton();
        generateButton.textContent = "生成準備中...";

        try {

            // Forge Neoがアイドルになるまで待機
            await waitForIdle();

            if (cancelRequested) {
                return;
            }

            generateButton.textContent = "生成中...";

            interruptButton.disabled = false;
            interruptButton.textContent = "中断";

            const result = await requestJson(
                FORGE_GENERATE_URL,
                {
                    method: "POST",
                    body: JSON.stringify({
                        prompt: prompt,
                        negative_prompt: negative,
                        width: dimensions[0],
                        height: dimensions[1],
                        steps: steps,
                        seed: seed,
                        sampler_name: sampler,
                        scheduler: scheduler
                    })
                }
            );

            if (interruptRequested) {
                generateButton.textContent = "中断しました";
                return;
            }

            if (isRandomSeed() && Number.isInteger(result.seed)) {
                seedInput.value = result.seed;
            }

            if (result.image) {
                previewImage.src = result.image.startsWith("data:")
                    ? result.image
                    : `data:image/png;base64,${result.image}`;

                preview.classList.add("visible");
            }

            generateButton.textContent = "生成完了";

        } catch (error) {

            if (cancelRequested) {
                generateButton.textContent = "待機取消";
            } else {
                console.error("画像生成エラー:", error);
                alert(`画像生成に失敗しました。\n${error.message}`);
                generateButton.textContent = "生成失敗";
            }

        } finally {

            generating = false;
            waitingForIdle = false;

            updateGenerateButton();
            interruptButton.disabled = true;
            interruptButton.textContent = "中断";

            setTimeout(() => {
                if (!generating) {
                    generateButton.textContent = "イラスト生成";
                }
            }, 2000);
        }
    }

    // --------------------------------------------------
    // 中断・待機取消
    // --------------------------------------------------

    async function interruptGeneration() {

        if (waitingForIdle) {
            cancelRequested = true;
            interruptButton.disabled = true;
            return;
        }

        if (!generating || interruptRequested) {
            return;
        }

        interruptRequested = true;
        interruptButton.disabled = true;
        interruptButton.textContent = "中断要求中...";

        try {
            await requestJson(
                FORGE_INTERRUPT_URL,
                {
                    method: "POST",
                    body: JSON.stringify({})
                }
            );

        } catch (error) {
            console.error("中断要求エラー:", error);
            alert(`中断要求に失敗しました。\n${error.message}`);
            interruptRequested = false;
            interruptButton.disabled = false;
            interruptButton.textContent = "中断";
        }
    }

    // --------------------------------------------------
    // イベント
    // --------------------------------------------------

    generateButton.addEventListener("click", generateImage);
    interruptButton.addEventListener("click", interruptGeneration);

    // --------------------------------------------------
    // Forge Neoの生成状態・進捗監視
    // --------------------------------------------------

    let monitoring = false;

    async function monitorForge() {

        if (monitoring) {
            return;
        }

        monitoring = true;

        try {
            const status = await getStatus();

            forgeOnline = Boolean(status.online);

            if (forgeOnline && !generationOptionsLoaded) {
                try {
                    await loadGenerationOptions();
                } catch (error) {
                    console.error(
                        "生成設定一覧の取得に失敗しました:",
                        error
                    );
                }
            }

            updateGenerateButton();

            forgeStatus.textContent = forgeOnline
                ? "Forge Neo: Online"
                : "Forge Neo: Offline";

            forgeStatus.classList.toggle("online", forgeOnline);
            forgeStatus.classList.toggle("offline", !forgeOnline);

            if (!status.online) {
                progressText.textContent = "接続できません";
                progressBar.style.width = "0%";
                generateButton.title = "Forge Neo：接続できません";
                return;
            }

            if (status.busy) {

                const progress = Math.max(
                    0,
                    Math.min(100, Math.round(
                        Number(status.progress || 0) * 100
                    ))
                );

                const step = Number(status.sampling_step || 0);
                const total = Number(status.sampling_steps || 0);

                progressText.textContent = total > 0
                    ? `生成中 ${progress}% (${step}/${total})`
                    : `生成中 ${progress}%`;

                progressBar.style.width = `${progress}%`;

                generateButton.title = `Forge Neo：生成中 ${progress}%`;

            } else {

                progressText.textContent = "待機中";
                progressBar.style.width = "0%";

                generateButton.title = "Forge Neo：待機中";
            }

        } catch (error) {

            forgeOnline = false;
            updateGenerateButton();

            forgeStatus.textContent = "Forge Neo: Offline";
            forgeStatus.classList.remove("online");
            forgeStatus.classList.add("offline");

            progressText.textContent = "状態取得エラー";
            progressBar.style.width = "0%";

            generateButton.title = "Forge Neo：接続できません";

        } finally {
            monitoring = false;
        }
    }

    monitorForge();
    setInterval(monitorForge, 1000);
}