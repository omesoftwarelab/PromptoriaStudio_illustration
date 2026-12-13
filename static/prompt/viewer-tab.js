"use strict";
let viewerTab = null;
function openViewerTab() {
    try {
        if (viewerTab && !viewerTab.closed &&
            viewerTab.location.origin === window.location.origin &&
            viewerTab.location.pathname === "/viewer/") {
            viewerTab.focus();
            return;
        }
    } catch (_) { /* The tab has navigated to another origin. */ }
    viewerTab = window.open("/viewer/", "_blank");
    if (viewerTab) viewerTab.focus();
}
