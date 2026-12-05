
"use strict";

window.AppStorage = (() => {
    async function request(url, options = {}) {
        const response = await fetch(url, {
            ...options,
            headers: {
                "Content-Type": "application/json",
                ...(options.headers || {})
            }
        });

        let data;

        try {
            data = await response.json();
        } catch {
            throw new Error(
                `サーバーから不正な応答が返されました (${response.status})`
            );
        }

        if (!response.ok) {
            throw new Error(data.error || `HTTPエラー: ${response.status}`);
        }

        return data;
    }


    // 履歴
    function loadHistory(model) {
        return request(`/api/history?model=${encodeURIComponent(model)}`);
    }

    function getHistory(id, model) {
        return request(`/api/history/${id}?model=${encodeURIComponent(model)}`);
    }

    function saveHistory(settings, model) {
        return request("/api/history", {
            method: "POST",
            body: JSON.stringify({ settings, model })
        });
    }

    function overwriteHistory(id, settings, model) {
        return request(`/api/history/${id}`, {
            method: "PUT",
            body: JSON.stringify({ settings, model })
        });
    }

    function deleteHistory(id, model) {
        return request(`/api/history/${id}?model=${encodeURIComponent(model)}`, {
            method: "DELETE"
        });
    }


    return {
        loadHistory,
        getHistory,
        saveHistory,
        overwriteHistory,
        deleteHistory
    };
})();
