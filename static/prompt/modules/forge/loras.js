"use strict";

// --------------------------------------------------
// LoRA管理
// --------------------------------------------------

export function initializeLoras() {
    const loraSelect = document.getElementById("loraSelect");
    const refreshButton = document.getElementById("refreshLoras");
    const addButton = document.getElementById("addLora");
    const metadataContainer = document.getElementById("loraMetadata");
    const selectedContainer = document.getElementById("selectedLoras");

    if (
        !loraSelect ||
        !refreshButton ||
        !addButton ||
        !metadataContainer ||
        !selectedContainer
    ) {
        return null;
    }

    let availableLoras = [];
    let triggerDraft = [];

    const selectedLoras = [];

    function notifyChange() {
        document.dispatchEvent(new Event("loraschange"));
    }

    // --------------------------------------------------
    // トリガーワード解析
    // --------------------------------------------------

    function parseTriggerWords(value) {
        if (Array.isArray(value)) {
            value = value.join(",");
        }

        if (typeof value !== "string") {
            return [];
        }

        return [...new Set(
            value
                .split(/[,\n，]+/)
                .map(word => word.trim())
                .filter(Boolean)
        )];
    }

    function findTriggerWords(metadata) {
        const triggerKeys = new Set([
            "trainedwords",
            "trained_words",
            "triggerwords",
            "trigger_words",
            "activationtext",
            "activation_text",
            "activation",
            "modelspec.trigger_phrase"
        ]);

        function search(value) {
            if (!value || typeof value !== "object") {
                return [];
            }

            for (const [key, item] of Object.entries(value)) {
                const normalizedKey = key
                    .toLowerCase()
                    .replace(/[\s-]/g, "");

                if (triggerKeys.has(normalizedKey)) {
                    const words = parseTriggerWords(item);

                    if (words.length > 0) {
                        return words;
                    }
                }

                if (item && typeof item === "object") {
                    const result = search(item);

                    if (result.length > 0) {
                        return result;
                    }
                }
            }

            return [];
        }

        return search(metadata);
    }

    // --------------------------------------------------
    // 選択中LoRAのトリガーワード編集欄
    // --------------------------------------------------

    function showMetadata(lora) {
        metadataContainer.replaceChildren();

        if (!lora) {
            triggerDraft = [];
            return;
        }

        triggerDraft = findTriggerWords(lora.metadata || {});

        const heading = document.createElement("h3");
        heading.textContent = "トリガーワード";

        const textarea = document.createElement("textarea");
        textarea.rows = 3;
        textarea.placeholder =
            "トリガーワードをカンマまたは改行で区切って入力";

        textarea.value = triggerDraft.join(", ");

        textarea.addEventListener("input", () => {
            triggerDraft = parseTriggerWords(textarea.value);
        });

        const hint = document.createElement("p");
        hint.className = "hint";
        hint.textContent =
            "複数の語句はカンマまたは改行で区切ってください。";

        metadataContainer.append(
            heading,
            textarea,
            hint
        );
    }

    // --------------------------------------------------
    // 追加済みLoRAの表示
    // --------------------------------------------------

    function renderSelectedLoras() {
        selectedContainer.replaceChildren();

        if (selectedLoras.length === 0) {
            const hint = document.createElement("p");
            hint.className = "hint";
            hint.textContent = "LoRAは追加されていません。";
            selectedContainer.appendChild(hint);
            return;
        }

        selectedLoras.forEach((lora, index) => {
            const item = document.createElement("div");
            item.className = "selected-lora";

            const name = document.createElement("div");
            name.className = "selected-lora-name";
            name.textContent = lora.name;

            // 重み
            const weightGroup = document.createElement("div");
            weightGroup.className = "selected-lora-weight-group";

            const weightLabel = document.createElement("label");
            weightLabel.textContent = "重み";

            const weight = document.createElement("input");
            weight.type = "number";
            weight.min = "0";
            weight.max = "2";
            weight.step = "0.05";
            weight.value = String(lora.weight);
            weight.className = "selected-lora-weight";

            weight.addEventListener("input", () => {
                if (weight.value === "") return;

                const value = Number(weight.value);

                if (!Number.isFinite(value)) return;

                selectedLoras[index].weight = Math.min(
                    2,
                    Math.max(0, value)
                );

                notifyChange();
            });

            weightGroup.append(weightLabel, weight);

            // トリガーワード
            const triggerInput = document.createElement("input");
            triggerInput.type = "text";
            triggerInput.value = lora.triggerWords.join(", ");
            triggerInput.placeholder = "トリガーワードがあればここに記述";
            triggerInput.className = "selected-lora-trigger-input";

            triggerInput.addEventListener("input", () => {
                selectedLoras[index].triggerWords =
                    parseTriggerWords(triggerInput.value);

                notifyChange();
            });

            // 削除
            const removeButton = document.createElement("button");
            removeButton.type = "button";
            removeButton.textContent = "削除";

            removeButton.addEventListener("click", () => {
                selectedLoras.splice(index, 1);
                renderSelectedLoras();
                notifyChange();
            });

            item.append(
                name,
                weightGroup,
                triggerInput,
                removeButton
            );

            selectedContainer.appendChild(item);

        });
    }

    // --------------------------------------------------
    // LoRA一覧取得
    // --------------------------------------------------

    async function loadLoras() {
        refreshButton.disabled = true;

        try {
            const response = await fetch("/api/forge/loras");
            const data = await response.json();

            if (!response.ok) {
                throw new Error(
                    data.error || "LoRA一覧を取得できません。"
                );
            }

            if (!Array.isArray(data)) {
                throw new Error("LoRA一覧の形式が正しくありません。");
            }

            availableLoras = data;

            loraSelect.replaceChildren();

            const placeholder = document.createElement("option");
            placeholder.value = "";
            placeholder.textContent = "LoRAを選択してください";
            loraSelect.appendChild(placeholder);

            availableLoras.forEach((lora, index) => {
                const option = document.createElement("option");
                option.value = String(index);
                option.textContent = lora.name || `LoRA ${index + 1}`;
                loraSelect.appendChild(option);
            });

            showMetadata(null);

        } catch (error) {
            metadataContainer.textContent = error.message;
            console.error("LoRA一覧取得エラー:", error);

        } finally {
            refreshButton.disabled = false;
        }
    }

    // --------------------------------------------------
    // イベント
    // --------------------------------------------------

    addButton.addEventListener("click", () => {
        if (loraSelect.value === "") {
            return;
        }

        const index = Number(loraSelect.value);
        const lora = availableLoras[index];

        if (
            !lora ||
            selectedLoras.some(item => item.name === lora.name)
        ) {
            return;
        }

        selectedLoras.push({
            name: lora.name,
            weight: 1,
            triggerWords: findTriggerWords(lora.metadata || {})
        });

        renderSelectedLoras();
        notifyChange();
    });

    refreshButton.addEventListener("click", async () => {
        refreshButton.disabled = true;

        try {
            const response = await fetch(
                "/api/forge/loras/refresh",
                { method: "POST" }
            );

            const data = await response.json();

            if (!response.ok) {
                throw new Error(
                    data.error || "LoRA一覧を更新できません。"
                );
            }

            await loadLoras();

        } catch (error) {
            metadataContainer.textContent = error.message;
            console.error("LoRA一覧更新エラー:", error);

        } finally {
            refreshButton.disabled = false;
        }
    });

    // 初回読み込み
    loadLoras();

    // --------------------------------------------------
    // プロンプト・設定取得
    // --------------------------------------------------

    return {
        getTags() {
            const loraTags = selectedLoras.map(lora =>
                `<lora:${lora.name}:${lora.weight}>`
            );

            const triggerWords = [
                ...new Set(
                    selectedLoras.flatMap(lora => lora.triggerWords)
                )
            ];

            return [
                ...loraTags,
                ...triggerWords
            ];
        },

        getSettings() {
            return selectedLoras.map(lora => ({
                name: lora.name,
                weight: lora.weight,
                triggerWords: [...lora.triggerWords]
            }));
        },

        restoreSettings(settings) {
            selectedLoras.length = 0;

            if (Array.isArray(settings)) {
                settings.forEach(lora => {
                    if (!lora || typeof lora.name !== "string") {
                        return;
                    }

                    const weight = Number(lora.weight);

                    selectedLoras.push({
                        name: lora.name,
                        weight: Number.isFinite(weight)
                            ? Math.min(2, Math.max(0, weight))
                            : 1,
                        triggerWords: parseTriggerWords(
                            lora.triggerWords
                        )
                    });
                });
            }

            renderSelectedLoras();
            notifyChange();
        }
    };
}