(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const launch = $('rikaiLaunch'), status = $('rikaiLaunchStatus');
    const path = $('rikaiExePath'), browse = $('rikaiExeBrowse'), save = $('rikaiExeSave'), message = $('rikaiExeMessage');
    const port = $('rikaiPort'), url = $('rikaiExternalUrl');
    const modes = [...document.querySelectorAll('[name=rikaiMode]')];
    const section = $('rikaiLauncherSettings');
    let pending = false, settingsBusy = false, statusBusy = false, saved = null;
    const mode = () => modes.find(r => r.checked).value;
    function renderMode() {
        $('rikaiLocalSettings').hidden = mode() !== 'local';
        $('rikaiExternalSettings').hidden = mode() !== 'external';
        $('rikaiLocalUrl').textContent = 'http://127.0.0.1:' + port.value;
    }
    function controls() {
        for (const el of [path, browse, save, port, url, ...modes]) el.disabled = settingsBusy || !saved;
    }
    function showSettings() {
        if (saved) {
            modes.forEach(r => r.checked = r.value === saved.mode);
            path.value = saved.path; port.value = saved.port; url.value = saved.external_url;
            message.textContent = '';
        }
        renderMode(); controls();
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
            launch.hidden = status.hidden = !d.local_url;
            launch.disabled = pending || d.launching || d.occupied || !d.local_url;
            if (d.local_url && d.occupied && !d.launching) status.textContent = '起動済み、またはポートが使用中です。';
            else if (!pending && !d.launching) status.textContent = '';
        } catch (e) { launch.disabled = true; console.error(e); }
        finally { statusBusy = false; }
    }
    async function settingsAction(fn) {
        if (settingsBusy || !saved) return;
        settingsBusy = true; controls(); message.textContent = '';
        try { await fn(); } catch (e) { message.textContent = e.message; }
        finally { settingsBusy = false; controls(); }
    }
    modes.forEach(r => r.addEventListener('change', renderMode));
    port.addEventListener('input', renderMode);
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
        if (mode() === 'local' && (!port.value || !port.checkValidity())) throw Error('ポート番号は1～65535の整数を指定してください。');
        if (mode() === 'external' && (!url.value || !url.checkValidity())) throw Error('接続先URLを指定してください。');
        saved = await api('rikai-launcher', mode() === 'local' ? {mode:mode(), path:path.value.trim(), port:Number(port.value)} : {mode:mode(), external_url:url.value.trim()});
        showSettings(); message.textContent = '保存しました。';
        launch.hidden = status.hidden = saved.mode !== 'local';
        await update();
        document.dispatchEvent(new Event('rikai-settings-saved'));
    });
    launch.onclick = async () => {
        pending = true; launch.disabled = true;
        try { await api('rikai-launch', {}); status.textContent = '起動要求を送信しました。'; }
        catch (e) { status.textContent = e.message; }
        finally { await update(); pending = false; await update(); }
    };
    controls();
    api('rikai-launcher').then(d => {
        saved = d;
        if (!section.hidden && !settingsBusy) showSettings();
    }).catch(e => {
        message.textContent = '起動設定を取得できませんでした。ページを再読み込みしてください。';
        console.error(e);
    }).finally(update);
    setInterval(update, 5000);
})();
