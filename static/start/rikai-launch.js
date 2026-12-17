(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const launch = $('rikaiLaunch'), status = $('rikaiLaunchStatus');
    const path = $('rikaiExePath'), browse = $('rikaiExeBrowse'), save = $('rikaiExeSave'), message = $('rikaiExeMessage');
    let pending = false, settingsBusy = false, statusBusy = false;
    let savedPath = null;
    let loadError = false;
    const section = $('rikaiLauncherSettings');
    function showSettings() {
        path.value = savedPath ?? '';
        path.disabled = browse.disabled = save.disabled = savedPath === null && !loadError;
        message.textContent = loadError ? '起動設定を取得できませんでした。' : '';
    }
    async function api(endpoint, body) {
        const r = await fetch('/api/start/' + endpoint, body === undefined ? {cache:'no-store'} : {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
        const d = await r.json();
        if (!r.ok) throw Error(d.error || '通信に失敗しました。');
        return d;
    }
    async function update() {
        if (statusBusy) return;
        statusBusy = true;
        try {
            const d = await api('rikai-launcher/status');
            launch.disabled = pending || d.launching || d.occupied || !d.local_url;
        } catch (e) { launch.disabled = true; console.error(e); }
        finally { statusBusy = false; }
    }
    async function settingsAction(fn) {
        if (settingsBusy) return;
        settingsBusy = true; browse.disabled = save.disabled = path.disabled = true;
        message.textContent = '';
        try { await fn(); } catch (e) { message.textContent = e.message; }
        finally { settingsBusy = false; browse.disabled = save.disabled = path.disabled = false; }
    }
    for (const button of document.querySelectorAll('[data-guide]')) {
        button.addEventListener('click', () => {
            section.hidden = button.dataset.guide !== 'rikai';
            if (!section.hidden && !settingsBusy) showSettings();
        });
    }
    browse.onclick = () => settingsAction(async () => {
        const d = await api('rikai-launcher/browse', {path:path.value.trim()});
        if (d.path) path.value = d.path;
    });
    save.onclick = () => settingsAction(async () => {
        savedPath = (await api('rikai-launcher', {path:path.value.trim()})).path;
        loadError = false;
        path.value = savedPath;
        message.textContent = '起動設定を保存しました。';
        await update();
    });
    launch.onclick = async () => {
        pending = true; launch.disabled = true;
        try { await api('rikai-launch', {}); status.textContent = '起動要求を送信しました。'; }
        catch (e) { status.textContent = e.message; }
        finally { pending = false; await update(); }
    };
    // 自動検出・設定取得は初期化時だけ。定期確認では状態だけ取得する。
    api('rikai-launcher').then(d => {
        savedPath = d.path;
        if (!section.hidden && !settingsBusy) showSettings();
    }).catch(e => {
        loadError = true;
        console.error(e);
        if (!section.hidden && !settingsBusy) showSettings();
    }).finally(update);
    setInterval(update, 5000);
})();
