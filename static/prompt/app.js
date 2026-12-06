
"use strict";

import { setupTranslationDirection } from "../shared/translation-ui.js";
import { fetchJson } from "./modules/api.js";

import { initializeTabs } from "./modules/ui/tabs.js";
import { formatDate } from "./modules/ui/format.js";

import { checkServerStatus } from "./modules/server/server-status.js";
import { displayMetrics } from "./modules/ui/metrics.js";

import { initializeGeneration } from "./modules/forge/generation.js";
import { initializeLoras } from "./modules/forge/loras.js";

import { loadHistory } from "./modules/history/history.js";
import { updateHistoryButtons } from "./modules/history/buttons.js";

import {
    updateFinalPromptPreview as updateFinalPromptPreviewModule
} from "./modules/prompts/builder.js";

import { initializeTagOptions } from "./modules/prompts/tag-options.js";
import { initializePromptTranslation } from "./modules/prompts/prompt-translation.js";


let loraManager = null;

document.addEventListener("DOMContentLoaded", async () => {
    try {
        await initializeTagOptions();
    } catch (error) {
        window.AppStatus.error(
            `タグ一覧の読み込みに失敗しました。\n${error.message}`
        );
        return;
    }

    await initializeTagOptions();
    initializeTabs();
    initializeGeneration();

    loraManager = initializeLoras();

    document.addEventListener("loraschange", () => {
        updateFinalPromptPreviewModule(
            finalPromptPreview,
            finalPromptContainer,
            positiveTagsPrompt,
            positiveNaturalPrompt,
            loraManager?.getTags() ?? []
        );
    });

    // --------------------------------------------------
    // 要素取得
    // --------------------------------------------------

    const serverStatus = document.getElementById("serverStatus");
    const generationSize = document.getElementById("generationSize");
    const generationSteps = document.getElementById("generationSteps");
    const generationSampler = document.getElementById("generationSampler");
    const generationScheduler = document.getElementById("generationScheduler");

    const inputText = document.getElementById("inputText");
    const translateButton = document.getElementById("translateButton");
    const translatedText = document.getElementById("translatedText");

    const positiveTagsPrompt = document.getElementById("PositiveTags");
    const positiveNaturalPrompt = document.getElementById("PositiveNatural");
    const negativePrompt = document.getElementById("NegativePrompt");

    const viewPosition = document.getElementById("viewPosition");
    const viewAngle = document.getElementById("viewAngle");
    const viewShot = document.getElementById("viewShot");
    const viewSpecial = document.getElementById("viewSpecial");

    const historyTitle = document.getElementById("historyTitle");

    const showFinalPrompt = document.getElementById("showFinalPrompt");
    const finalPromptContainer = document.getElementById("finalPromptContainer");
    const finalPromptPreview = document.getElementById("finalPromptPreview");

    const metrics = document.getElementById("metrics");

    const historyList = document.getElementById("historyList");
    const reloadHistory = document.getElementById("reloadHistory");
    const saveButton = document.getElementById("saveButton");
    const overwriteButton = document.getElementById("overwriteButton");
    const deleteButton = document.getElementById("deleteButton");

    const translationMode = setupTranslationDirection(inputText, translatedText, translateButton);
    let translating = false;
    let serverOnline = false;
    let selectedHistoryId = null;

    const promptTranslation = initializePromptTranslation({
        fetchJson,
        onBusyChange: updateTranslateButton
    });

    // --------------------------------------------------
    // 共通処理
    // --------------------------------------------------

    function showError(message) {
        window.AppStatus.error(message);
    }



    function updateTranslateButton() {
        if (translateButton) {
            translateButton.disabled =
                translating ||
                !serverOnline ||
                promptTranslation.isBusy();
        }
    }

    function setBusy(busy) {
        translating = busy;

        translationMode.toggle.disabled = busy;

        promptTranslation.setExternalBusy(busy);

        updateTranslateButton();

        if (busy) {
            window.AppStatus.busy("翻訳しています...");
        } else {
            window.AppStatus.clear();
        }
    }

    // --------------------------------------------------
    // 履歴保存用の設定収集
    // --------------------------------------------------

    function collectPromptHistorySettings() {
        return {
            title: historyTitle.value,
            japanese: inputText.value,
            translation_direction: translationMode.get(),
            translated_text: translatedText.value,
            fixed_tags: AnimaModel.collectFixedTags(),
            view: {
                position: viewPosition.value,
                angle: viewAngle.value,
                shot: viewShot.value,
                special: viewSpecial.value
            },
            positive_prompt_tags: positiveTagsPrompt.value,
            positive_prompt_natural: positiveNaturalPrompt.value,
            negative_prompt: negativePrompt.value,

            generation_size: generationSize.value,
            generation_steps: Number(generationSteps.value),
            generation_sampler: generationSampler.value,
            generation_scheduler: generationScheduler.value,

            generation_seed: Number(document.getElementById("generationSeed").value),
            seed_mode: document.getElementById("seedModeToggle").getAttribute("aria-pressed") === "true"
                ? "random"
                : "fixed",
            loras: loraManager?.getSettings() ?? []
        };
    }


    // --------------------------------------------------
    // 日本語から英語への翻訳
    // --------------------------------------------------

    async function translate() {
        if (
            translating ||
            !serverOnline ||
            promptTranslation.isBusy()
        ) {
            return;
        }

        const text = inputText.value.trim();

        if (!text) {
            showError("翻訳する文章を入力してください。");
            inputText.focus();
            return;
        }

        metrics.replaceChildren();

        setBusy(true);

        try {
            const data = await fetchJson("/api/translate", {
                method: "POST",
                body: JSON.stringify({
                    text: text,
                    direction: translationMode.get()
                })
            });

            if (typeof data.translated_text !== "string") {
                throw new Error(
                    "翻訳結果の形式が正しくありません。"
                );
            }

            translatedText.value = data.translated_text;
            displayMetrics(metrics, data);

        } catch (error) {
            translatedText.value = "";
            metrics.replaceChildren();

            showError(`翻訳に失敗しました。\n${error.message}`);

        } finally {
            setBusy(false);
        }
    }

    // --------------------------------------------------
    // 履歴選択
    // --------------------------------------------------

    async function selectHistory(recordId) {

        if (!confirm(
            "選択した履歴データを読み込みますか？\n\n" +
            "現在編集中の内容は上書きされます。\n" +
            "保存していない変更は失われます。"
        )) {
            return;
        }

        try {
            const record = await AppStorage.getHistory(
                recordId,
                "anima"
            );

            const settings = record.settings;
            historyTitle.value = settings.title ?? "";

            if (!settings || typeof settings !== "object") {
                throw new Error("履歴の設定データが正しくありません。");
            }

            selectedHistoryId = record.id;

            AnimaModel.restoreFixedTags(settings.fixed_tags ?? []);

            translationMode.set(settings.translation_direction);
            inputText.value = settings.japanese ?? "";
            translatedText.value = settings.translated_text ?? "";

            viewPosition.value = settings.view?.position ?? "";
            viewAngle.value = settings.view?.angle ?? "";
            viewShot.value = settings.view?.shot ?? "";
            viewSpecial.value = settings.view?.special ?? "";

            positiveTagsPrompt.value = settings.positive_prompt_tags ?? "";
            positiveNaturalPrompt.value = settings.positive_prompt_natural ?? "";
            negativePrompt.value = settings.negative_prompt ?? "";

            generationSize.value = settings.generation_size ?? "1:1";
            generationSteps.value = settings.generation_steps ?? 30;
            generationSampler.value = settings.generation_sampler ?? "Euler";
            generationScheduler.value = settings.generation_scheduler ?? "Normal";

            const generationSeed = document.getElementById("generationSeed");
            const seedModeToggle = document.getElementById("seedModeToggle");

            generationSeed.value = settings.generation_seed ?? -1;

            const isRandomSeed = (settings.seed_mode ?? "random") === "random";

            seedModeToggle.setAttribute(
                "aria-pressed",
                String(isRandomSeed)
            );

            loraManager?.restoreSettings(settings.loras ?? []);

            metrics.replaceChildren();

            updateFinalPromptPreviewModule(
                finalPromptPreview,
                finalPromptContainer,
                positiveTagsPrompt,
                positiveNaturalPrompt,
                loraManager?.getTags() ?? []
            );

            updateHistoryButtons(
                selectedHistoryId,
                overwriteButton,
                deleteButton
            );

            await loadHistory(
                historyList,
                () => "anima",
                () => selectedHistoryId,
                formatDate,
                selectHistory
            );

        } catch (error) {
            showError(`履歴を読み込めませんでした。\n${error.message}`);
        }
    }


    // --------------------------------------------------
    // 新規保存
    // --------------------------------------------------

    async function saveHistory() {

        saveButton.disabled = true;

        try {
            const settings = collectPromptHistorySettings();

            const data = await AppStorage.saveHistory(
                settings,
                "anima"
            );

            selectedHistoryId = data.id;

            updateHistoryButtons(
                selectedHistoryId,
                overwriteButton,
                deleteButton
            );

            await loadHistory(
                historyList,
                () => "anima",
                () => selectedHistoryId,
                formatDate,
                selectHistory
            );

        } catch (error) {
            showError(`保存に失敗しました。\n${error.message}`);
        } finally {
            saveButton.disabled = false;
        }
    }

    // --------------------------------------------------
    // 上書き保存
    // --------------------------------------------------

    async function overwriteHistory() {
        if (selectedHistoryId === null) {
            return;
        }

        if (!confirm("選択中の履歴を上書き保存します。\nよろしいですか？")) {
            return;
        }

        overwriteButton.disabled = true;

        try {
            const settings = collectPromptHistorySettings();

            await AppStorage.overwriteHistory(
                selectedHistoryId,
                settings,
                "anima"
            );

            await loadHistory(
                historyList,
                () => "anima",
                () => selectedHistoryId,
                formatDate,
                selectHistory
            );

        } catch (error) {
            showError(`上書き保存に失敗しました。\n${error.message}`);
        } finally {
            overwriteButton.disabled = false;
        }
    }

    // --------------------------------------------------
    // 削除
    // --------------------------------------------------

    async function deleteHistory() {
        if (selectedHistoryId === null) {
            return;
        }

        if (!confirm("選択中の履歴を削除します。\nこの操作は取り消せません。\nよろしいですか？")) {
            return;
        }


        const recordId = selectedHistoryId;
        deleteButton.disabled = true;
        document.getElementById("generationSeed").value = -1;

        const seedModeToggle = document.getElementById("seedModeToggle");
        seedModeToggle.setAttribute("aria-pressed", "true");

        loraManager?.restoreSettings([]);

        try {
            await AppStorage.deleteHistory(
                recordId,
                "anima"
            );

            selectedHistoryId = null;

            inputText.value = "";
            translatedText.value = "";

            AnimaModel.restoreFixedTags([]);

            viewPosition.value = "";
            viewAngle.value = "";
            viewShot.value = "";
            viewSpecial.value = "";

            positiveTagsPrompt.value = "";
            positiveNaturalPrompt.value = "";
            negativePrompt.value = "";

            generationSize.value = "1:1";
            generationSteps.value = 30;
            generationSampler.value = "Euler";
            generationScheduler.value = "Normal";

            updateFinalPromptPreviewModule(
                finalPromptPreview,
                finalPromptContainer,
                positiveTagsPrompt,
                positiveNaturalPrompt,
                loraManager?.getTags() ?? []
            );

            metrics.replaceChildren();

            updateHistoryButtons(
                selectedHistoryId,
                overwriteButton,
                deleteButton
            );

            await loadHistory(
                historyList,
                () => "anima",
                () => selectedHistoryId,
                formatDate,
                selectHistory
            );

        } catch (error) {
            showError(`削除に失敗しました。\n${error.message}`);
        } finally {
            deleteButton.disabled = false;
        }
    }

    // --------------------------------------------------
    // イベント
    // --------------------------------------------------

    translateButton?.addEventListener("click", translate);

    // 固定タグ・視点指定・Positive Promptの変更を監視
    const finalPromptInputSelector = [
        ".fixed-tag",
        "#viewPosition",
        "#viewAngle",
        "#viewShot",
        "#viewSpecial",
        "#PositiveTags",
        "#PositiveNatural"
    ].join(", ");

    document.addEventListener("input", event => {
        if (event.target.matches(finalPromptInputSelector)) {
            updateFinalPromptPreviewModule(
                finalPromptPreview,
                finalPromptContainer,
                positiveTagsPrompt,
                positiveNaturalPrompt,
                loraManager?.getTags() ?? []
            );
        }
    });

    document.addEventListener("change", event => {
        if (event.target.matches(finalPromptInputSelector)) {
            updateFinalPromptPreviewModule(
                finalPromptPreview,
                finalPromptContainer,
                positiveTagsPrompt,
                positiveNaturalPrompt,
                loraManager?.getTags() ?? []
            );
        }
    });

    reloadHistory?.addEventListener("click", () => {
        loadHistory(
            historyList,
            () => "anima",
            () => selectedHistoryId,
            formatDate,
            selectHistory
        );
    });

    saveButton?.addEventListener("click", saveHistory);
    overwriteButton?.addEventListener("click", overwriteHistory);
    deleteButton?.addEventListener("click", deleteHistory);

    inputText?.addEventListener("keydown", event => {
        if (
            event.key === "Enter" &&
            (event.ctrlKey || event.metaKey)
        ) {
            translate();
        }
    });

    // --------------------------------------------------
    // 初期化
    // --------------------------------------------------

    negativePrompt.value = "worst quality, low quality, score_1, score_2, score_3, artist name";

    updateHistoryButtons(
        selectedHistoryId,
        overwriteButton,
        deleteButton
    );

    updateFinalPromptPreviewModule(
        finalPromptPreview,
        finalPromptContainer,
        positiveTagsPrompt,
        positiveNaturalPrompt,
        loraManager?.getTags() ?? []
    );

    loadHistory(
        historyList,
        () => "anima",
        () => selectedHistoryId,
        formatDate,
        selectHistory
    );

    function handleServerStatus(online) {
        serverOnline = online;

        promptTranslation.setServerOnline(online);

        updateTranslateButton();
    }

    checkServerStatus(
        serverStatus,
        fetchJson,
        handleServerStatus
    );

    setInterval(
        () => checkServerStatus(
            serverStatus,
            fetchJson,
            handleServerStatus
        ),
        10000
    );
});
