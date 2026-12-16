(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const launch = $('forgeLaunch'), status = $('forgeLaunchStatus');
  const path = $('forgeBatPath'), browse = $('forgeBatBrowse'), save = $('forgeBatSave'), message = $('forgeBatMessage');
  let pending = false, settingsBusy = false;
  async function api(endpoint, body) {
    const r = await fetch('/lora-training/api/' + endpoint, body === undefined ? {cache:'no-store'} : {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const d = await r.json();
    if (!r.ok) throw Error(d.error || r.status);
    return d;
  }
  async function update() {
    try {
      const l = await api('launcher'), d = await api('system');
      launch.disabled = !l.path || pending || d.online || l.launching;
    } catch (e) { launch.disabled = true; }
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
      if (!section.hidden) settingsAction(async () => {
        path.value = (await api('launcher')).path;
      });
    });
  }
  browse.onclick = () => settingsAction(async () => {
    message.textContent = 'Windowsのファイル選択ダイアログを開いています。';
    const d = await api('launcher/browse', {path:path.value.trim()});
    if (d.path) path.value = d.path;
    message.textContent = '';
  });
  save.onclick = () => settingsAction(async () => {
    path.value = (await api('launcher', {path:path.value.trim()})).path;
    message.textContent = '起動BATを保存しました。';
    await update();
  });
  launch.onclick = async () => {
    pending = true; launch.disabled = true;
    try { await api('launch', {}); status.textContent = '起動要求を送信しました。'; }
    catch (e) { status.textContent = e.message; }
    finally { pending = false; await update(); }
  };
  update(); setInterval(update, 5000);
})();
