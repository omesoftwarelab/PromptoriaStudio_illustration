"use strict";

export async function loadHistory(
    historyList,
    getSelectedModel,
    getSelectedHistoryId,
    formatDate,
    selectHistory
) {
    if (!historyList) {
        return;
    }

    try {
        const records = await AppStorage.loadHistory(getSelectedModel());

        historyList.replaceChildren();

        if (!Array.isArray(records) || records.length === 0) {
            const empty = document.createElement("p");
            empty.className = "history-empty";
            empty.textContent = "保存履歴はありません。";
            historyList.appendChild(empty);
            return;
        }

        for (const record of records) {
            const item = document.createElement("button");
            item.type = "button";
            item.className = "history-item";

            if (record.id === getSelectedHistoryId()) {
                item.classList.add("selected");
            }

            const title = document.createElement("span");
            title.className = "history-title";
            title.textContent = record.title;

            const date = document.createElement("span");
            date.className = "history-date";
            date.textContent = formatDate(record.updated_at);

            item.append(title, date);

            item.addEventListener("click", () => {
                selectHistory(record.id);
            });

            historyList.appendChild(item);
        }

    } catch (error) {
        historyList.replaceChildren();

        const message = document.createElement("p");
        message.className = "history-empty";
        message.textContent = "履歴を取得できませんでした。";

        historyList.appendChild(message);

        window.AppStatus.error(
            `履歴を取得できませんでした。\n${error.message}`
        );
    }
}