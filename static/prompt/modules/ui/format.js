"use strict";

export function formatNumber(value, digits = 2) {
    if (value === null || value === undefined || value === "") {
        return "取得不可";
    }

    const number = Number(value);

    if (!Number.isFinite(number)) {
        return "取得不可";
    }

    return number.toFixed(digits);
}

export function formatDate(value) {
    if (!value) {
        return "";
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return value;
    }

    return date.toLocaleString("ja-JP", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
    });
}