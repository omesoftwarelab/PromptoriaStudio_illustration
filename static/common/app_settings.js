(() => {
  const get = id => document.getElementById(id);
  const dialog = get('guide'), form = get('appSettingsForm');
  const save = get('saveAppSettings'), message = get('appSettingsMessage');
  let busy = false;
  async function api(options) {
    const response = await fetch('/api/app-settings', {cache:'no-store', ...options});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '設定の取得・保存に失敗しました。');
    return data;
  }
  function render(data) {
    get('settingTailscale').checked = data.tailscale;
    get('settingPort').value = data.port;
    get('settingMusePort').value = data.muse_port;
    get('settingMobilePort').value = data.mobile_port;
    get('settingMobileUsername').value = data.mobile_username;
    get('settingMobilePassword').value = '';
    get('mobileConnection').hidden = !data.mobile_url;
    get('mobileConnectionUrl').value = data.mobile_url || '';
    const qr = get('mobileConnectionQr');
    const qrUrl = data.mobile_url ? '/api/app-settings/mobile-qr?url=' + encodeURIComponent(data.mobile_url) : '';
    if (qrUrl && qr.getAttribute('src') !== qrUrl) qr.src = qrUrl;
    else if (!qrUrl) qr.removeAttribute('src');
    get('settingMobilePassword').placeholder = data.mobile_password_set ? '設定済み' : '未設定';
  }
  dialog.addEventListener('network-settings-open', async e => {
    if (e.detail !== 'tailscale') return; save.disabled = true; busy = true; message.textContent = '';
    try {
      const data = await api();
      render(data);
      save.disabled = false;
    } catch (e) { message.textContent = e.message; }
    finally { busy = false; }
  });
  get('closeGuide').addEventListener('click', e => { if (busy) e.stopImmediatePropagation(); }, true);
  dialog.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
  get('mobileConnectionCopy').onclick = async () => {
    const field = get('mobileConnectionUrl');
    if (navigator.clipboard) {
      try { await navigator.clipboard.writeText(field.value); return; } catch (_) {}
    }
    field.select(); document.execCommand('copy');
  };
  form.addEventListener('submit', async e => {
    e.preventDefault(); if (busy || save.disabled) return;
    busy = true; save.disabled = true;
    try {
      message.textContent = '設定中… 管理者権限の確認が表示される場合があります。';
      const data = await api({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tailscale:get('settingTailscale').checked,port:get('settingPort').valueAsNumber,muse_port:get('settingMusePort').valueAsNumber,mobile_port:get('settingMobilePort').valueAsNumber,mobile_username:get('settingMobileUsername').value,mobile_password:get('settingMobilePassword').value})});
      render(data);
      message.textContent = '設定を保存しました。';
    } catch (e) { message.textContent = e.message; }
    finally { busy = false; save.disabled = false; }
  });
})();
(() => {
  const $ = id => document.getElementById(id);
  const path = '/api/prompt-list/control';
  const labels = {read:'読み取り',edit:'編集',delete:'削除',settings:'生成設定変更',generate:'画像生成',create:'プロジェクト作成',overwrite:'プロジェクト上書き',images:'画像取得',project_delete:'プロジェクト削除'};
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
    $('externalUrl').value=c.url||'未起動';
    for(const i of $('externalPermissions').querySelectorAll('input')) i.checked=c.permissions.includes(i.value);
  }
  async function run(fn) {
    if(busy)return; busy=true; fields.disabled=true; message.textContent='処理中…';
    try { await fn(); } catch(e) { message.textContent='失敗：'+e.message; }
    finally {busy=false; fields.disabled=!saved;}
  }
  $('guide').addEventListener('network-settings-open', e => {
    if (e.detail !== 'muse') return;
    run(async()=>{saved=null; $('externalToken').value=''; render(await api()); message.textContent='';});
  });
  $('closeGuide').addEventListener('click', e => { if (busy) e.stopImmediatePropagation(); }, true);
  $('guide').addEventListener('cancel', e => { if (busy) e.preventDefault(); });
  $('externalSave').onclick=()=>run(async()=>{render(await api(path,'PUT',{enabled:$('externalEnabled').checked,permissions:[...$('externalPermissions').querySelectorAll('input:checked')].map(i=>i.value)}));message.textContent='API設定を保存しました。すぐに反映されます。';});
  $('externalRotate').onclick=()=>{if(confirm('トークンを再発行しますか？ 古いトークンは無効になります。'))run(async()=>{render(await api(path,'PUT',{enabled:saved.enabled,permissions:saved.permissions,rotate:true}));message.textContent='トークンを再発行しました。';});};
  $('externalStop').onclick=()=>{if(confirm('APIを無効にし、外部からの生成を中断しますか？'))run(async()=>{render(await api(path,'PUT',{enabled:false,permissions:saved.permissions}));message.textContent='APIを無効にしました。実行中の外部生成には中断を要求しました。';});};
  $('externalTest').onclick=()=>run(async()=>{await api(path+'/test','POST',{});message.textContent='接続成功：認証と読み取りAPIの応答を確認しました。';});
  $('externalShow').onclick=()=>{const t=$('externalToken');t.type=t.type==='password'?'text':'password';$('externalShow').textContent=t.type==='password'?'表示':'非表示';};
  $('externalCopy').onclick=()=>run(async()=>{const t=$('externalToken');if(navigator.clipboard)await navigator.clipboard.writeText(t.value);else {t.type='text';t.select();if(!document.execCommand('copy'))throw Error('コピーできません。');t.type='password';}message.textContent='トークンをコピーしました。';});
})();
