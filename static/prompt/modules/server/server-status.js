
"use strict";

export async function checkServerStatus(
    serverStatus,
    fetchJson,
    onStatusChange = null
) {
    try {
        const data = await fetchJson("/api/status");
        const online = data.llama_server === "online";

        serverStatus.textContent = online
            ? "LLM Server: Online"
            : "LLM Server: Offline";

        serverStatus.classList.toggle("online", online);
        serverStatus.classList.toggle("offline", !online);
        serverStatus.title = data.detail || "";

        onStatusChange?.(online);

    } catch (error) {
        serverStatus.textContent = "LLM Server: Unknown";
        serverStatus.classList.remove("online");
        serverStatus.classList.add("offline");
        serverStatus.title = error.message;

        onStatusChange?.(false);
    }
}
