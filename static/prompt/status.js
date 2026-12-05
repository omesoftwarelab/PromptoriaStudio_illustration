"use strict";

window.AppStatus = (() => {
    let statusBar = null;
    let messageElement = null;
    let closeButton = null;

    function initialize() {
        statusBar = document.getElementById("appStatusBar");
        messageElement = document.getElementById("appStatusMessage");
        closeButton = document.getElementById("appStatusClose");

        if (closeButton) {
            closeButton.addEventListener("click", clear);
        }
    }

    function show(message, type = "info") {
        if (!statusBar || !messageElement || !message) return;

        messageElement.textContent = message;
        statusBar.className = `app-status-bar ${type}`;
        statusBar.hidden = false;
    }

    function clear() {
        if (!statusBar) return;

        if (messageElement) {
            messageElement.textContent = "";
        }

        statusBar.className = "app-status-bar";
        statusBar.hidden = true;
    }

    function info(message) {
        show(message, "info");
    }

    function success(message) {
        show(message, "success");
    }

    function error(message) {
        show(message, "error");
    }

    function busy(message) {
        show(message, "info");
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initialize);
    } else {
        initialize();
    }

    return {
        show,
        info,
        success,
        error,
        busy,
        clear
    };
})();