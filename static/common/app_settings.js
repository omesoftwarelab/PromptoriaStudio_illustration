(() => {
  const get = id => document.getElementById(id);
  const dialog = get('appSettingsDialog'), form = get('appSettingsForm');
  const save = get('saveAppSettings'), message = get('appSettingsMessage');
  let busy = false;
  async function api(options) {
    const response = await fetch('/api/app-settings', {cache:'no-store', ...options});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '設定の取得・保存に失敗しました。');
    return data;
  }
  get('openAppSettings').addEventListener('click', async () => {
    get('hamburgerMenu').hidden = true;
    get('hamburgerButton').setAttribute('aria-expanded','false');
    dialog.showModal(); save.disabled = true; busy = true; message.textContent = '';
    try {
      const data = await api();
      get('settingTailscale').checked = data.tailscale;
      get('settingPort').value = data.port;
      get('settingMusePort').value = data.muse_port;
      save.disabled = false;
    } catch (e) { message.textContent = e.message; }
    finally { busy = false; }
  });
  get('closeAppSettings').onclick = () => { if (!busy) dialog.close(); };
  dialog.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
  dialog.addEventListener('click', e => { if (e.target === dialog && !busy) { const r = dialog.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close(); } });
  form.addEventListener('submit', async e => {
    e.preventDefault(); if (busy || save.disabled) return;
    busy = true; save.disabled = true;
    try {
      await api({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tailscale:get('settingTailscale').checked,port:get('settingPort').valueAsNumber,muse_port:get('settingMusePort').valueAsNumber})});
      message.textContent = '設定を保存しました。次回起動時に反映されます。';
    } catch (e) { message.textContent = e.message; }
    finally { busy = false; save.disabled = false; }
  });
})();
(() => {
  const $ = id => document.getElementById(id);
  const path = '/api/prompt-list/control';
  const labels = {read:'読み取り',edit:'プロンプト編集',delete:'プロンプト削除',settings:'生成設定変更',generate:'画像生成',create:'プロジェクト作成',overwrite:'上書き',images:'画像取得'};
  const fields = $('externalFields'), message = $('externalMessage');
  let saved = null, busy = false;
  for (const [key,label] of Object.entries(labels)) {
    const l=document.createElement('label'), i=document.createElement('input');
    i.type='checkbox'; i.value=key; l.append(i,document.createTextNode(label)); $('externalPermissions').append(l);
  }
  async function api(url=path, method='GET', data) {
    const r=await fetch(url,{method,cache:'no-store',headers:{'Content-Type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});
    const j=await r.json(); if(!r.ok) throw Error(j.error||`HTTP ${r.status}`); return j;
  }
  function render(c) {
    saved=c; $('externalEnabled').checked=c.enabled; $('externalToken').value=c.token; $('externalToken').type='password'; $('externalShow').textContent='表示';
    $('externalUrl').value=c.url||'未起動'; $('externalState').textContent=`保存済み状態：${c.enabled?'有効':'無効'} / サーバー：${c.url?'起動済み':'未起動'}`;
    for(const i of $('externalPermissions').querySelectorAll('input')) i.checked=c.permissions.includes(i.value);
  }
  async function run(fn) {
    if(busy)return; busy=true; fields.disabled=true; message.textContent='処理中…';
    try { await fn(); } catch(e) { message.textContent='失敗：'+e.message; }
    finally {busy=false; fields.disabled=!saved;}
  }
  $('openAppSettings').addEventListener('click',()=>run(async()=>{saved=null; $('externalState').textContent='取得中'; $('externalToken').value=''; render(await api()); message.textContent='';}));
  $('externalSave').onclick=()=>run(async()=>{render(await api(path,'PUT',{enabled:$('externalEnabled').checked,permissions:[...$('externalPermissions').querySelectorAll('input:checked')].map(i=>i.value)}));message.textContent='API設定を保存しました。すぐに反映されます。';});
  $('externalRotate').onclick=()=>{if(confirm('トークンを再発行しますか？ 古いトークンは無効になります。'))run(async()=>{render(await api(path,'PUT',{enabled:saved.enabled,permissions:saved.permissions,rotate:true}));message.textContent='トークンを再発行しました。';});};
  $('externalStop').onclick=()=>{if(confirm('APIを無効にし、外部からの生成を中断しますか？'))run(async()=>{render(await api(path,'PUT',{enabled:false,permissions:saved.permissions}));message.textContent='APIを無効にしました。実行中の外部生成には中断を要求しました。';});};
  $('externalTest').onclick=()=>run(async()=>{await api(path+'/test','POST',{});message.textContent='接続成功：認証と読み取りAPIの応答を確認しました。';});
  $('externalShow').onclick=()=>{const t=$('externalToken');t.type=t.type==='password'?'text':'password';$('externalShow').textContent=t.type==='password'?'表示':'非表示';};
  $('externalCopy').onclick=()=>run(async()=>{const t=$('externalToken');if(navigator.clipboard)await navigator.clipboard.writeText(t.value);else {t.type='text';t.select();if(!document.execCommand('copy'))throw Error('コピーできません。');t.type='password';}message.textContent='トークンをコピーしました。';});
})();
