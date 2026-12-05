
"use strict";

document.addEventListener("DOMContentLoaded", async () => {
    const tabs = document.querySelectorAll("[data-settings-tab]");
    const panels = document.querySelectorAll("[data-settings-panel]");

    // タグ辞書ファイルの存在確認
    const dictionaryTab = document.querySelector(
        '[data-settings-tab="tag-dictionary"]'
    );

    if (dictionaryTab) {
        dictionaryTab.disabled = true;

        try {
            const response = await fetch("/api/tag-dictionary/status");
            if (!response.ok) {
                throw new Error("ファイル状態を取得できません");
            }

            const data = await response.json();
            dictionaryTab.disabled = !data.processed_available;

        } catch (error) {
            console.error("タグ辞書の状態確認に失敗:", error);
            dictionaryTab.disabled = true;
        }
    }

    // タブ切り替え
    tabs.forEach((tab) => {
        tab.addEventListener("click", () => {
            if (tab.disabled) return;

            const target = tab.dataset.settingsTab;

            tabs.forEach((item) => {
                const active = item === tab;
                item.classList.toggle("active", active);
                item.setAttribute("aria-selected", String(active));
            });

            panels.forEach((panel) => {
                panel.hidden = panel.dataset.settingsPanel !== target;
            });
        });
    });
});
