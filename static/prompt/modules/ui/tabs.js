"use strict";

export function initializeTabs() {

    const mainTabButtons = document.querySelectorAll(".main-tab");
    const mainTabPanels = document.querySelectorAll(".tab-panel");

    const promptTabButtons = document.querySelectorAll(".prompt-tab");
    const promptPanels = document.querySelectorAll(".prompt-panel");

    function switchMainTab(tabName) {
        mainTabButtons.forEach(button => {
            const isActive = button.dataset.tab === tabName;
            button.classList.toggle("active", isActive);
            button.setAttribute("aria-selected", String(isActive));
        });

        mainTabPanels.forEach(panel => {
            const isActive = panel.dataset.tabPanel === tabName;
            panel.classList.toggle("active", isActive);
            panel.hidden = !isActive;
        });

        promptTabButtons.forEach(button => {
            button.classList.remove("active");
        });

        promptPanels.forEach(panel => {
            panel.classList.remove("active");
            panel.hidden = true;
        });
    }

    function switchPromptTab(category) {
        mainTabButtons.forEach(button => {
            button.classList.remove("active");
            button.setAttribute("aria-selected", "false");
        });

        mainTabPanels.forEach(panel => {
            panel.classList.remove("active");
            panel.hidden = true;
        });

        promptTabButtons.forEach(button => {
            const isActive = button.dataset.promptCategory === category;
            button.classList.toggle("active", isActive);
        });

        promptPanels.forEach(panel => {
            const isActive = panel.id === `${category}Panel`;
            panel.classList.toggle("active", isActive);
            panel.hidden = !isActive;
        });
    }

    mainTabButtons.forEach(button => {
        button.addEventListener("click", () => {
            switchMainTab(button.dataset.tab);
        });
    });

    promptTabButtons.forEach(button => {
        button.addEventListener("click", () => {
            switchPromptTab(button.dataset.promptCategory);
        });
    });

    // プロンプト作成支援タブ
    const supportTabButtons =
        document.querySelectorAll(".support-tab");

    const supportTabPanels =
        document.querySelectorAll(".support-tab-panel");

    function switchSupportTab(tabName) {
        supportTabButtons.forEach(button => {
            const isActive = button.dataset.supportTab === tabName;

            button.classList.toggle("active", isActive);
            button.setAttribute("aria-selected", String(isActive));
        });

        supportTabPanels.forEach(panel => {
            const isActive = panel.dataset.supportPanel === tabName;

            panel.hidden = !isActive;
        });
    }

    supportTabButtons.forEach(button => {
        button.addEventListener("click", () => {
            switchSupportTab(button.dataset.supportTab);
        });
    });

    switchMainTab("generation");
    switchSupportTab("tag-dictionary");
}