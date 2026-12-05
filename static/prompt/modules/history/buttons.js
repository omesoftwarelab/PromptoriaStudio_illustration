"use strict";

export function updateHistoryButtons(
    selectedHistoryId,
    overwriteButton,
    deleteButton
) {
    const hasSelection = selectedHistoryId !== null;

    if (overwriteButton) {
        overwriteButton.disabled = !hasSelection;
    }

    if (deleteButton) {
        deleteButton.disabled = !hasSelection;
    }
}