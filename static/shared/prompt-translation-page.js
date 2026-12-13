import { initializePromptTranslation } from './prompt-translation.js';
async function fetchJson(url, options = {}) {
    const response = await fetch(url, {...options, headers: {'Content-Type':'application/json', ...options.headers}});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
}
const translation = initializePromptTranslation({fetchJson, autoDiscover:true});
async function checkStatus() {
    try {
        const data = await fetchJson('/api/status', {signal:AbortSignal.timeout(8000)});
        translation.setServerOnline(data.llama_server === 'online');
    } catch { translation.setServerOnline(false); }
    finally { setTimeout(checkStatus, 5000); }
}
checkStatus();
