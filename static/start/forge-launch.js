(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const launch = $('forgeLaunch'), status = $('forgeLaunchStatus');
  const path = $('forgeBatPath'), browse = $('forgeBatBrowse'), save = $('forgeBatSave'), message = $('forgeBatMessage');
  let pending = false, settingsBusy = false, statusBusy = false;
  let savedPath = null;
  let loadError = false;
  function showSettings() {
    path.value = savedPath ?? '';
    path.disabled = browse.disabled = save.disabled = savedPath === null && !loadError;
    message.textContent = loadError ? '起動設定を取得できませんでした。' : '';
  }
  async function api(endpoint, body) {
    const r = await fetch('/lora-training/api/' + endpoint, body === undefined ? {cache:'no-store'} : {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const d = await r.json();
    if (!r.ok) throw Error(d.error || r.status);
    return d;
  }
  async function update() {
    if (statusBusy) return;
    statusBusy = true;
    try {
      const [l, r] = await Promise.all([fetch('/api/start/forge-launcher/status', {cache:'no-store'}), fetch('/api/forge/status', {cache:'no-store'})]);
      // Forge Neoの未起動時は状態APIが503を返す。正常な未接続状態として扱う。
      if (!l.ok || (!r.ok && r.status !== 503)) throw Error('状態確認に失敗しました。');
      const [launcher, d] = await Promise.all([l.json(), r.json()]);
      if (r.status === 503 && d.online !== false) throw Error('状態確認に失敗しました。');
      launch.disabled = !savedPath || pending || d.online || launcher.launching;
    } catch (e) { launch.disabled = true; }
    finally { statusBusy = false; }
  }
  async function settingsAction(fn) {
    if (settingsBusy) return;
    settingsBusy = true; browse.disabled = save.disabled = path.disabled = true;
    message.textContent = '';
    try { await fn(); } catch (e) { message.textContent = e.message; }
    finally { settingsBusy = false; browse.disabled = save.disabled = path.disabled = false; }
  }
  const section = $('forgeLauncherSettings');
  for (const button of document.querySelectorAll('[data-guide]')) {
    button.addEventListener('click', () => {
      section.hidden = button.dataset.guide !== 'forge';
      if (!section.hidden && !settingsBusy) showSettings();
    });
  }
  browse.onclick = () => settingsAction(async () => {
    message.textContent = 'Windowsのファイル選択ダイアログを開いています。';
    const d = await api('launcher/browse', {path:path.value.trim()});
    if (d.path) path.value = d.path;
    message.textContent = '';
  });
  save.onclick = () => settingsAction(async () => {
    savedPath = (await api('launcher', {path:path.value.trim()})).path;
    loadError = false;
    path.value = savedPath;
    message.textContent = '起動BATを保存しました。';
    await update();
  });
  launch.onclick = async () => {
    pending = true; launch.disabled = true;
    try { await api('launch', {}); status.textContent = '起動要求を送信しました。'; }
    catch (e) { status.textContent = e.message; }
    finally { pending = false; await update(); }
  };
  // 起動BATの設定取得は初期化時だけ。
  api('launcher').then(d => {
    savedPath = d.path;
    if (!section.hidden && !settingsBusy) showSettings();
  }).catch(e => {
    loadError = true;
    console.error(e);
    if (!section.hidden && !settingsBusy) showSettings();
  }).finally(update);
  setInterval(update, 5000);
})();
