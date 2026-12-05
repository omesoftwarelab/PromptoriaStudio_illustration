
"use strict";

// --------------------------------------------------
// CSV読み込み
// --------------------------------------------------

async function loadCsv(filename) {
    const response = await fetch(
        `/static/data/tags/${filename}`
    );

    if (!response.ok) {
        throw new Error(`CSVを読み込めません: ${filename}`);
    }

    const text = (await response.text()).replace(/^\uFEFF/, "");
    const lines = text.trim().split(/\r?\n/);

    const headers = lines[0].split(",").map(value => value.trim());

    return lines.slice(1).filter(Boolean).map(line => {
        const values = line.split(",");

        return Object.fromEntries(
            headers.map((header, index) => [
                header,
                (values[index] ?? "").trim()
            ])
        );
    });
}


// --------------------------------------------------
// チェックボックス生成
// --------------------------------------------------

function renderCheckboxes(rows, containerId, category) {
    const container = document.getElementById(containerId);

    if (!container) {
        throw new Error(`HTML要素が見つかりません: ${containerId}`);
    }

    container.replaceChildren();

    rows.forEach(row => {
        const label = document.createElement("label");
        const input = document.createElement("input");

        input.type = "checkbox";
        input.className = "fixed-tag";
        input.dataset.category = category;
        input.value = row.value;
        input.checked = row.checked === "true";

        label.append(input, ` ${row.label}`);
        container.appendChild(label);
    });
}


// --------------------------------------------------
// セレクトボックス生成
// --------------------------------------------------

function renderSelect(rows, selectId, category = null) {
    const select = document.getElementById(selectId);

    if (!select) {
        throw new Error(`HTML要素が見つかりません: ${selectId}`);
    }

    select.replaceChildren();

    const emptyOption = document.createElement("option");
    emptyOption.value = "";
    emptyOption.textContent = "指定なし";
    select.appendChild(emptyOption);

    rows.forEach(row => {
        const option = document.createElement("option");

        option.value = row.value;
        option.textContent = row.label;
        option.selected = row.checked === "true";

        select.appendChild(option);
    });

    if (category) {
        select.classList.add("fixed-tag");
        select.dataset.category = category;
    }
}


// --------------------------------------------------
// 初期化
// --------------------------------------------------

export async function initializeTagOptions() {
    const files = [
        "quality.csv",
        "score.csv",
        "meta.csv",
        "year_era.csv",
        "year_number.csv",
        "safety.csv",
        "view_position.csv",
        "view_angle.csv",
        "view_shot.csv",
        "view_special.csv",
        "color.csv",
        "style.csv",
        "finish.csv",
        "atmosphere.csv",
        "optical_effects.csv"
    ];

    const data = {};

    await Promise.all(
        files.map(async filename => {
            const key = filename.replace(".csv", "");
            data[key] = await loadCsv(filename);
        })
    );

    renderCheckboxes(data.quality, "qualityTagsOptions", "quality");
    renderSelect(data.score, "fixedScore", "score");
    renderCheckboxes(data.meta, "metaTagsOptions", "meta");

    renderSelect(data.year_era, "fixedYearEra", "year");
    renderSelect(data.year_number, "fixedYearNumber", "year");
    renderSelect(data.safety, "fixedSafety", "safety");

    renderSelect(data.view_position, "viewPosition");
    renderSelect(data.view_angle, "viewAngle");
    renderSelect(data.view_shot, "viewShot");
    renderSelect(data.view_special, "viewSpecial");

    renderCheckboxes(data.color, "colorTagsOptions", "color");
    renderCheckboxes(data.style, "styleTagsOptions", "style");
    renderCheckboxes(data.finish, "finishTagsOptions", "finish");
    renderCheckboxes(data.atmosphere, "atmosphereTagsOptions", "atmosphere");
    renderCheckboxes(data.optical_effects, "opticalEffectsTagsOptions", "optical_effects");
}
