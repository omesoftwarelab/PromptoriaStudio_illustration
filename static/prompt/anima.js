
"use strict";

window.AnimaModel = (() => {

    // 固定プロンプトタグ
    function collectFixedTags() {
        const tags = [];

        document.querySelectorAll(".fixed-tag").forEach(element => {
            if (element.type === "checkbox") {
                if (element.checked && element.value) {
                    tags.push(element.value);
                }
            } else if (element.value) {
                tags.push(element.value);
            }
        });

        return [...new Set(tags)];
    }

    function restoreFixedTags(savedTags) {
        if (!Array.isArray(savedTags)) {
            return;
        }

        const savedTagSet = new Set(savedTags);

        document.querySelectorAll(".fixed-tag").forEach(element => {
            if (element.type === "checkbox") {
                element.checked = savedTagSet.has(element.value);
            } else if (element.tagName === "SELECT") {
                const matchingOption = Array.from(element.options).find(
                    option => savedTagSet.has(option.value)
                );

                element.value = matchingOption?.value ?? "";
            }
        });
    }


    function collectViewTags() {
        const viewPosition = document.getElementById("viewPosition");
        const viewAngle = document.getElementById("viewAngle");
        const viewShot = document.getElementById("viewShot");
        const viewSpecial = document.getElementById("viewSpecial");

        return [
            viewPosition?.value,
            viewAngle?.value,
            viewShot?.value,
            viewSpecial?.value
        ].filter(Boolean);
    }

    return {
        collectViewTags,
        collectFixedTags,
        restoreFixedTags
    };

})();
