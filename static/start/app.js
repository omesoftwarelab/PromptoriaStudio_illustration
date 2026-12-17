'use strict';
const $ = id => document.getElementById(id);
const guides = {
    tailscale: { title: 'Tailscale', html: `<p>Tailscaleは離れた端末をプライベートネットワークで接続するソフトウェアです。このアプリではMuse専用APIの外部接続に使用します。通常の制作画面はローカル専用です。</p><ol><li><a href="https://tailscale.com/download" target="_blank" rel="noopener noreferrer">公式サイト</a>からWindows版をインストールします。</li><li>Tailscaleを起動してログインします。Muse側も同じネットワークに参加できる必要があります。</li><li>スタート画面でIPアドレスが取得できることを確認します。</li><li>下の設定欄でTailscale接続を有効にして保存し、Promptoria Studio illustrationを再起動します。</li></ol><p>ローカルで制作するだけなら設定は不要です。</p>` },
    rikai: { title: 'RikAI', html: `<p>プロンプトの日本語・英語翻訳には、RikAIモデルをロードしたllama.cppのLLMサーバーを利用できます。</p><ol><li>PowerShellで <code>winget install llama.cpp</code> を実行します。インストール後、Promptoria Studioを再起動してください。</li><li>通常は実行ファイルのパス設定は不要です。手動インストールなどでPATHが通っていない場合のみ、下の起動設定で llama-server.exe を登録します。</li><li>スタート画面の「RikAIを起動」を押します。初回はモデルが自動ダウンロードされます。RikAIを使用しない場合は、互換性のあるllama.cppサーバーでも利用できます。</li><li>サーバーの接続先URLを入力します。初期値は http://127.0.0.1:8080 です。</li><li>保存して接続確認を行います。</li></ol><p>翻訳を使用しない場合は設定不要です。</p>` },
    forge: { title: 'Forge Neo', html: `<p>イラスト生成や再生成に使用します。Forge Neo本体とモデルは同梱されていません。</p><ol><li>Forge Neoと使用する画像生成モデルを用意します。</li><li>起動オプションに <code>--api</code> を指定して起動します。</li><li>接続先URLを入力します。初期値は http://127.0.0.1:7860 です。</li><li>保存して接続確認を行います。</li></ol>` },
    muse: { title: 'Muse', html: `<p>MuseからPromptoria Studio illustrationの制作機能を操作するためのAPIです。</p><ol><li>外部から接続する場合は先にTailscaleを設定します。</li><li>下の設定欄で外部操作APIを有効にし、必要な操作権限を選択して保存します。</li><li>接続テストを実行します。このテストはこのPCからの確認です。</li><li>プロンプトリストまたは漫画作成画面で「Museとの連携メッセージ」をコピーし、Museのチャットに貼り付けます。</li></ol>` }
};
let service = null, refreshing = false, saving = false;
let serviceUrls = null;
let serviceUrlsError = '';
function showServiceUrl() {
    const input = $('serviceUrl');
    input.value = serviceUrls ? serviceUrls[service] : '';
    input.disabled = !serviceUrls;
    $('urlForm').querySelector('button').disabled = !serviceUrls || saving;
    if (serviceUrlsError) $('guideStatus').textContent = serviceUrlsError;
}
async function api(url, options = {}) {
    const r = await fetch(url, { cache: 'no-store', ...options });
    const d = await r.json();
    if (!r.ok) throw Error(d.error || `HTTP ${r.status}`);
    return d;
}
function state(key, label, ok, detail = '') {
    const el = $(key + 'State');
    el.textContent = label;
    el.dataset.ok = String(ok);
    $(key + 'Detail').textContent = detail;
}
async function refresh() {
    if (refreshing) return;
    refreshing = true;
    $('refresh').disabled = true;
    try {
        await Promise.allSettled([
            (async () => {
                try {
                    const d = await api('/api/start/network');
                    if (!d.tailscale.ip && d.tailscale.detail) console.error('Tailscale IP取得:', d.tailscale.detail);
                    state('tailscale', d.tailscale.ip ? 'IP取得済み' : '未接続', !!d.tailscale.ip, [d.tailscale.ip || 'Tailscaleの起動状態を確認してください。', d.tailscale.active ? '外部API用設定：有効（起動時）' : '外部API用設定：無効（起動時）'].join(' / '));
                    state('muse', d.muse.enabled && d.muse.url ? 'API有効' : d.muse.enabled ? 'API未起動' : 'API無効', !!(d.muse.enabled && d.muse.url), d.muse.url ? 'APIサーバー：起動済み' : 'APIサーバー：未起動');
                    $('museDetail').append(document.createElement('br'), '最終APIアクセス：' + (d.muse.last_api_access ? d.muse.last_api_access.slice(0, 16) : '記録なし'));
                } catch (e) {
                    console.error('ネットワーク状態確認:', e);
                    state('tailscale', '確認失敗', false, 'Tailscaleの状態を確認できませんでした。');
                    state('muse', '確認失敗', false, 'MuseのAPI状態を確認できませんでした。');
                }
            })(),
            (async () => {
                try {
                    const d = await api('/api/status');
                    state('rikai', d.llama_server === 'online' ? '接続済み' : '未接続', d.llama_server === 'online');
                } catch (e) {
                    console.error('RikAI状態確認:', e);
                    state('rikai', '確認失敗', false, 'RikAIの接続状態を確認できませんでした。');
                }
            })(),
            (async () => {
                try {
                    const d = await api('/api/forge/status');
                    if (!d.online && (d.detail || d.error)) console.error('Forge Neo状態確認:', d.detail || d.error);
                    state('forge', d.online ? '接続済み' : '未接続', d.online, d.online ? (d.busy ? '画像生成中' : '') : 'Forge Neoに接続できません。起動状態と接続設定を確認してください。');
                } catch (e) {
                    console.error('Forge Neo状態確認:', e);
                    state('forge', '未接続', false, 'Forge Neoに接続できません。起動状態と接続設定を確認してください。');
                }
            })()
            , (async () => {
                try {
                    const [d, p] = await Promise.all([api('/api/tag-dictionary/status'), api('/api/tag-dictionary/progress')]);
                    state('tags', p.running ? '構築中' : d.processed_available ? '構築済み' : d.source_available ? '未構築' : '元データなし', d.processed_available && !p.running, p.running ? (p.progress || 0) + '%' : 'usr-data/tags/tags.json');
                } catch (e) {
                    console.error('タグ辞書状態確認:', e);
                    state('tags', '確認失敗', false, 'タグ辞書の状態を確認できませんでした。');
                }
            })()
        ]);
        $('checkedAt').textContent = '最終確認：' + new Date().toLocaleTimeString();
    } finally {
        refreshing = false;
        $('refresh').disabled = false;
    }
}
// 接続設定はページ初期化時に一度だけ取得する。
api('/api/start/settings').then(d => {
    serviceUrls = d;
    if ($('guide').open && !$('urlForm').hidden) showServiceUrl();
}).catch(e => {
    serviceUrlsError = '接続設定を取得できませんでした。ページを再読み込みしてください。';
    console.error(e);
    if ($('guide').open && !$('urlForm').hidden) showServiceUrl();
});
$('refresh').onclick = refresh;
for (const button of document.querySelectorAll('[data-guide]')) button.onclick = () => {
    service = button.dataset.guide;
    const g = guides[service];
    $('guideTitle').textContent = g.title + ' の使い方・設定';
    $('guideText').innerHTML = g.html;
    $('guideStatus').textContent = '';
    $('urlForm').hidden = !['rikai', 'forge'].includes(service);
    $('networkSettingsPanel').hidden = !['tailscale', 'muse'].includes(service);
    $('appSettingsForm').hidden = service !== 'tailscale';
    $('museSettingsPanel').hidden = service !== 'muse';
    $('guide').showModal();
    $('guide').dispatchEvent(new CustomEvent('network-settings-open', { detail: service }));
    if (!$('urlForm').hidden) showServiceUrl();
};
$('urlForm').onsubmit = async e => {
    e.preventDefault();
    if (saving || !serviceUrls) return;
    const key = service;
    const url = $('serviceUrl').value;
    saving = true;
    const button = e.currentTarget.querySelector('button');
    button.disabled = true;
    try {
        await api('/api/start/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ service: key, url }) });
        serviceUrls[key] = url.replace(/\/$/, '');
        $('serviceUrl').value = serviceUrls[key];
        await refresh();
        $('guideStatus').textContent = '保存しました。接続状況：' + $(service + 'State').textContent;
    } catch (e) {
        $('guideStatus').textContent = e.message;
    } finally {
        saving = false;
        button.disabled = false;
    }
};
$('closeGuide').onclick = () => {
    if (!saving) $('guide').close();
};
$('guide').addEventListener('cancel', e => {
    if (saving) e.preventDefault();
});
$('guide').addEventListener('close', refresh);
refresh();
setInterval(() => {
    if (!document.hidden && !$('guide').open) refresh();
}, 30000);

document.addEventListener("tag-dictionary-built", refresh);
document.getElementById("closeTagBuildModal").addEventListener("click", refresh);

// Release information is independent of service connection checks.
let checkingUpdate = false, updateTarget = null;
async function checkUpdate(force = false) {
    if (checkingUpdate) return;
    checkingUpdate = true;
    const button = $('checkUpdate'), status = $('updateStatus'), notes = $('updateNotes');
    button.disabled = true;
    $('applyUpdate').hidden = true;
    updateTarget = null;
    status.textContent = '確認中…';
    status.dataset.available = 'false';
    try {
        const d = await api('/api/start/update-status', { method: force ? 'POST' : 'GET' });
        $('updateVersion').textContent = 'Version ' + (d.current || '不明（開発版など）');
        status.textContent = d.status === 'available' ? `新しいバージョン v${d.latest} が利用可能です` : d.status === 'current' ? '最新版を使用しています' : d.status === 'unknown' ? `公開最新版：v${d.latest}（現在のバージョン不明）` : '更新情報を取得できませんでした';
        status.dataset.available = String(d.status === 'available');
        updateTarget = d.status === 'available' ? d.latest : null;
        $('applyUpdate').hidden = !updateTarget;
        notes.hidden = !d.release_url || !['available', 'unknown'].includes(d.status);
        if (d.release_url) notes.href = d.release_url;
        $('updateCheckedAt').textContent = d.checked_at ? '最終確認：' + new Date(d.checked_at * 1000).toLocaleString() : '';
    } catch (e) {
        status.textContent = '更新情報を取得できませんでした';
        notes.hidden = true;
    }
    finally {
        checkingUpdate = false;
        button.disabled = false;
    }
}
$('checkUpdate').onclick = () => checkUpdate(true);
checkUpdate();

$('applyUpdate').onclick = async () => {
    if (!updateTarget || !confirm(`v${updateTarget} に更新します。\n他のタブの編集中のプロジェクトを保存し、Museの作業および生成・出力処理を終了してから実行してください。\nアップデートしますか？`)) return;
    $('applyUpdate').disabled = true;
    $('checkUpdate').disabled = true;
    try {
        await api('/api/start/apply-update', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Studio-Instance': document.querySelector('meta[name=studio-instance]').content }, body: JSON.stringify({ target: updateTarget }) });
        window.StudioUpdate.waiting();
    } catch (e) {
        $('updateStatus').textContent = e.message;
        $('applyUpdate').disabled = false;
        $('checkUpdate').disabled = false;
    }
};
api('/api/update/runtime').then(d => {
    const r = d.result;
    if (r && r.instance && r.instance !== d.instance) {
        const key = 'studio-update-result-' + r.instance;
        if (sessionStorage.getItem(key)) return;
        sessionStorage.setItem(key, '1');
        $('updateResult').hidden = false;
        $('updateResult').textContent = r.success ? 'アップデート処理が完了しました。' : 'アップデートに失敗しました。更新コンソールを確認してください。';
    }
}).catch(() => { });
