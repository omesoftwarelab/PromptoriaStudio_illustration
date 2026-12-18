(() => {
  'use strict';
  const instanceMeta = document.querySelector('meta[name="studio-instance"]');
  const revision = document.querySelector('meta[name="studio-revision"]').content;
  let instance = instanceMeta.content;
  const original = window.fetch.bind(window);
  const runtime = '/api/update/runtime';
  let stale = false, checking = false;
  function show(message, reload) {
    if (!document.body) { document.addEventListener('DOMContentLoaded', () => show(message, reload), {once:true}); return; }
    let dialog = document.getElementById('studioUpdateNotice');
    if (!dialog) {
      dialog = document.createElement('dialog'); dialog.id = 'studioUpdateNotice';
      dialog.style.cssText = 'background:#242831;color:#eee;border:1px solid #555;border-radius:8px;padding:24px;max-width:min(460px,85vw)';
      dialog.addEventListener('cancel', e => e.preventDefault());
      document.body.append(dialog);
    }
    dialog.replaceChildren();
    const p = document.createElement('p'); p.textContent = message; dialog.append(p);
    if (reload) {
      const b = document.createElement('button'); b.textContent = '再読み込み';
      b.onclick = () => location.reload(); dialog.append(b);
      const close = document.createElement('button'); close.textContent = '閉じる';
      close.onclick = () => dialog.close(); dialog.append(close);
    }
    if (!dialog.open) dialog.showModal();
  }
  function changed() {
    stale = true;
    if (location.pathname === '/') { location.reload(); return; }
    show('アプリケーションのコードが更新されました。最新の画面を使用するには再読み込みしてください。未保存の編集内容は失われます。', true);
  }
  async function poll() {
    if (checking || stale) return;
    checking = true;
    try {
      const r = await original(runtime, {cache:'no-store', signal:AbortSignal.timeout(3000)});
      if (!r.ok) return;
      const d = await r.json();
      // A different process alone does not invalidate the browser's editing state.
      if (d.revision !== revision) {
        changed();
        return;
      }
      if (d.instance !== instance) {
        instance = d.instance;
        instanceMeta.content = instance;
        const dialog = document.getElementById('studioUpdateNotice');
        if (dialog?.open && !d.stopping) {
          dialog.close();
          // Only the start screen needs to reset its update controls/result.
          if (location.pathname === '/') {
            location.reload();
            return;
          }
        }
      }
      if (d.stopping) show('アップデート中です。再起動を待っています。', false);
    } catch (_) { /* server may be temporarily offline */ }
    finally { checking = false; }
  }
  window.StudioUpdate = {poll, waiting: () => show('アップデート中です。再起動を待っています。', false)};
  setInterval(poll, 3000);
  window.addEventListener('focus', poll);
  window.addEventListener('pageshow', poll);
})();
