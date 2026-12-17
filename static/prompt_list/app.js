'use strict';
const $ = id => document.getElementById(id), base = '/api/muse', fields = ['steps', 'cfg_scale', 'sampler_name', 'scheduler', 'checkpoint'];
const sizePresets = [['1:1（真四角）', 1024, 1024], ['4:3（横長）', 1152, 896], ['16:9（横長）', 1024, 576], ['11:6（横長）', 1408, 768], ['3:4（縦長）', 896, 1152], ['9:16（縦長）', 576, 1024], ['6:11（縦長）', 768, 1408]];
const sizeKey = (w, h) => `${w}x${h}`;
function renderSize() {
    const select = $('imageSize');
    select.replaceChildren();
    const key = sizeKey(p.settings.width, p.settings.height);
    for (const [label, w, h] of sizePresets) {
        const o = el('option', label);
        o.value = sizeKey(w, h);
        select.append(o);
    }
    select.value = key;
}
let p = null, job = null, dirty = false, polling = false, saving = false, starting = false, stopping = false, statusKnown = false, jobEpoch = 0;
const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
async function api(path, method = 'GET', data) {
    const r = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const j = await r.json();
    if (!r.ok) {
        const e = Error(j.error || r.status);
        e.status = r.status;
        throw e;
    }
    return j;
}
function syncButtons() {
    const running = job?.status === 'running';
    $('generate').disabled = !p || !statusKnown || starting || stopping || running;
    $('cancel').disabled = !statusKnown || starting || stopping || !running || !!job.cancel;
    for (const b of $('rows').querySelectorAll('button[data-generate]')) b.disabled = $('generate').disabled;
}
function msg(s) {
    $('message').textContent = s;
}
function action(id, fn) {
    $(id).onclick = async () => {
        try {
            await fn();
        } catch (e) {
            msg(e.message);
        }
    };
}
function el(tag, text) {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    return n;
}
function button(text, fn) {
    const b = el('button', text);
    b.onclick = async () => {
        try {
            await fn();
        } catch (e) {
            msg(e.message);
        }
    };
    return b;
}
function capture() {
    if (!p) return;
    for (const a of $('rows').children) {
        const row = p.prompts.find(x => x.id === a.dataset.id);
        if (row) for (const t of a.querySelectorAll('textarea[data-field]')) row[t.dataset.field] = t.value;
    }
    p.title = $('title').value;
    const size = $('imageSize').value.split('x').map(Number);
    if (size.length === 2) {
        [p.settings.width, p.settings.height] = size;
    }
    for (const k of fields) p.settings[k] = ['width', 'height', 'steps', 'cfg_scale'].includes(k) ? Number($(k).value) : $(k).value;
    p.settings.seeds = $('seeds').value.split(/\n/).filter(x => x.trim()).map(Number);
    p.settings.loras = $('loras').value;
}
function pictures() {
    if (!p) return;
    for (const a of $('rows').children) {
        const target = a.lastChild;
        target.replaceChildren();
        for (const im of p.images.filter(x => x.prompt_id === a.dataset.id)) {
            const f = el('figure'), img = el('img');
            img.loading = 'lazy';
            img.src = base + '/images/' + im.id + '.jpg';
            img.tabIndex = 0;
            img.onkeydown = e => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    img.click();
                }
            };
            img.onclick = () => {
                $('large').src = base + '/images/' + im.id + '.png';
                $('preview').showModal();
            };
            f.append(img, el('figcaption', 'Seed ' + im.seed));
            target.append(f);
        }
    }
}
function render() {
    renderSize();
    $('title').value = p.title;
    $('projectName').textContent = p.title;
    for (const k of fields) $(k).value = p.settings[k];
    $('seeds').value = p.settings.seeds.join('\n');
    $('loras').value = typeof p.settings.loras === 'string' ? p.settings.loras : p.settings.loras.map(x => `<lora:${x.name}:${x.weight}>`).join(',\n');
    $('rows').replaceChildren();
    p.prompts.forEach((row, i) => {
        const a = el('article'), left = el('div'), right = el('div');
        a.dataset.id = row.id;
        const gen = button('生成', () => generate(i + 1, i + 1));
        gen.dataset.generate = '';
        left.append(el('strong', 'No. ' + (i + 1)), gen, button('削除', () => {
            capture();
            p.prompts.splice(i, 1);
            dirty = true;
            render();
        }));
        for (const k of ['positive', 'negative']) {
            const l = el('label', k === 'positive' ? 'ポジティブプロンプト' : 'ネガティブプロンプト'), t = el('textarea');
            t.value = row[k];
            t.dataset.field = k;
            t.dataset.promptTranslate = "";
            t.maxLength = 10000;
            t.oninput = () => {
                const current = p.prompts.find(x => x.id === a.dataset.id);
                if (current) current[k] = t.value;
                dirty = true;
            };
            l.append(t);
            left.append(l);
        }
        a.append(left, right);
        $('rows').append(a);
    });
    pictures();
    $('end').value = Math.max(1, p.prompts.length);
    syncButtons();
}
async function openProject(id) {
    p = await api(base + '/projects/' + id);
    dirty = false;
    render();
}
async function save() {
    if (!p) throw Error('先に新規プロジェクトを作成してください');
    if (saving) throw Error('保存中です');
    capture();
    const target = p, data = { revision: p.revision, title: p.title, prompts: p.prompts, settings: p.settings }, sent = JSON.stringify(data);
    saving = true;
    try {
        const fresh = await api(base + '/projects/' + p.id, 'PATCH', data);
        if (p === target) {
            capture();
            const unchanged = JSON.stringify({ revision: p.revision, title: p.title, prompts: p.prompts, settings: p.settings }) === sent;
            p.revision = fresh.revision;
            p.images = fresh.images;
            dirty = !unchanged;
            pictures();
        }
        msg('保存済み');
    } finally {
        saving = false;
    }
}
async function generate(start, end) {
    if (!p) throw Error('先に新規プロジェクトを作成してください');
    if (!statusKnown || starting || stopping || job?.status === 'running') throw Error('生成中です');
    capture();
    if (!sizePresets.some(([, w, h]) => w === p.settings.width && h === p.settings.height)) throw Error('画像サイズはプリセットから選択してください。');
    const target = p;
    starting = true;
    jobEpoch++;
    syncButtons();
    try {
        job = await api(base + '/projects/' + p.id + '/generate', 'POST', { start, end, request_id: uid(), snapshot: { prompts: p.prompts, settings: p.settings } });
        if (p === target) {
            const ids = new Set(p.prompts.slice(start - 1, end).map(x => x.id));
            p.images = p.images.filter(x => !ids.has(x.prompt_id));
            pictures();
        }
        msg('生成開始');
    } finally {
        starting = false;
        syncButtons();
    }
    await poll();
}
const sizeLabel = el('label', '画像サイズ'), sizeSelect = el('select');
sizeSelect.id = 'imageSize';
sizeLabel.append(sizeSelect);
$('settings').append(sizeLabel);
for (const k of fields) {
    const l = el('label', k), i = el('input');
    i.id = k;
    if (['steps', 'cfg_scale'].includes(k)) {
        i.type = 'number';
        i.step = 'any';
    }
    l.append(i);
    $('settings').append(l);
}
for (const id of ['title', 'seeds', 'loras', 'imageSize', ...fields]) $(id).oninput = () => dirty = true;
function discard() {
    return !dirty || confirm('未保存の変更を破棄しますか？');
}
const explorer = ProjectExplorer.create($('projectDialog'), {
    list: () => api(base + '/projects'), current: () => p?.id,
    name: () => p?.title || '', error: msg,
    open: async id => {
        if (!discard()) return false;
        await openProject(id);
    },
    create: async name => {
        if (!discard()) return false;
        p = await api(base + '/projects', 'POST', { title: name, prompts: [{ id: uid(), positive: '', negative: '' }] });
        dirty = false;
        render();
    },
    save: async name => {
        if (!p) throw Error('先に新規プロジェクトを作成してください');
        if (!confirm('上書き保存しますか？')) return false;
        $('title').value = name;
        dirty = true;
        await save();
        $('projectName').textContent = p.title;
    },
    trash: async id => {
        if (p?.id === id && (saving || starting)) throw Error('処理中です');
        if (p?.id === id && !discard()) return false;
        await api('/api/prompt-list/projects/' + id, 'DELETE');
        if (p?.id === id) {
            p = null;
            dirty = false;
            $('rows').replaceChildren();
            $('title').value = '';
            $('projectName').textContent = '';
            for (const k of fields) $(k).value = '';
            $('imageSize').replaceChildren();
            $('seeds').value = '';
            $('loras').value = '';
            $('end').value = 1;
            syncButtons();
        }
        msg('ごみ箱に移動しました');
    }
});
action('new', () => explorer.show('new'));
action('open', () => explorer.show('open'));
action('save', () => explorer.show('save'));
action('reload', async () => {
    if (p && discard()) await openProject(p.id);
});
window.addEventListener('beforeunload', e => {
    if (dirty) {
        e.preventDefault();
        e.returnValue = '';
    }
});
action('add', () => {
    if (!p) throw Error('先に新規プロジェクトを作成してください');
    if (p.prompts.length >= 100) throw Error('最大100件');
    capture();
    p.prompts.push({ id: uid(), positive: '', negative: '' });
    dirty = true;
    render();
});
action('generate', () => generate(Number($('start').value), Number($('end').value)));
action('cancel', async () => {
    if (!job || $('cancel').disabled) return;
    stopping = true;
    jobEpoch++;
    syncButtons();
    try {
        await api(base + '/jobs/' + job.job_id + '/cancel', 'POST', {});
        job.cancel = true;
    } finally {
        stopping = false;
        syncButtons();
        await poll();
    }
});
$('preview').addEventListener('click', e => {
    if (e.target === $('preview')) $('preview').close();
});
$('preview').addEventListener('close', () => $('large').removeAttribute('src'));
action('catalog', async () => {
    const c = $('catalogs');
    c.replaceChildren();
    for (const [route, k] of [['samplers', 'sampler_name'], ['schedulers', 'scheduler'], ['loras', 'loras']]) {
        const data = await api('/api/forge/' + route);
        const select = el('select');
        for (const x of data) {
            const o = el('option', x.name || x.label);
            o.value = x.name || x.label;
            select.append(o);
        }
        c.append(el('div', route), select, button('適用', () => {
            if (k === 'loras') $('loras').value += ($('loras').value ? '\n' : '') + `<lora:${select.value}:0.8>`; else $(k).value = select.value;
            dirty = true;
        }));
    }
});
async function poll() {
    if (polling || starting || stopping) return;
    polling = true;
    const epoch = jobEpoch;
    try {
        try {
            const latest = await api(base + '/jobs/latest');
            if (epoch !== jobEpoch) return;
            job = latest;
            statusKnown = true;
            $('progress').textContent = `${job.cancel && job.status === 'running' ? '停止処理中' : job.status} ${job.completed}/${job.total} ${job.error || ''}`;
        } catch (e) {
            if (epoch !== jobEpoch) return;
            job = null;
            statusKnown = e.status === 404;
            $('progress').textContent = statusKnown ? '待機中' : '生成状態を取得できません';
        }
        syncButtons();
        if (p && !saving) {
            const target = p, revision = p.revision;
            const fresh = await api(base + '/projects/' + p.id);
            if (p !== target || saving || starting || p.revision !== revision) return;
            if (!dirty && !$('projectDialog').open && fresh.revision !== p.revision) {
                p = fresh;
                render();
            } else if (JSON.stringify(fresh.images) !== JSON.stringify(p.images)) {
                p.images = fresh.images;
                pictures();
            }
        }
    } catch (e) {
        msg(e.message);
    } finally {
        polling = false;
    }
}
setInterval(poll, 1000);
poll();

// Use the dedicated Muse endpoint and existing local-only control API.
action('museMessage', async () => {
    const c = await api('/api/prompt-list/control');
    if (!c.enabled) throw Error('設定画面でMuse APIを有効にしてください。');
    if (!c.url || !c.token) throw Error('Muse APIの接続先またはトークンを取得できません。');
    if (!c.permissions.includes('read')) throw Error('Muse APIの読み取り権限を有効にしてください。');
    const url = c.url.replace(/\/$/, '');
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(url)) throw Error('Museから接続できるよう、設定画面でTailscaleを有効にしてアプリを再起動してください。');
    const message = `Promptoria Studio illustrationの外部操作APIに接続してください。
接続先: ${url}
認証: Authorization: Bearer ${c.token}
許可された権限: ${c.permissions.join(', ')}

HTTPクライアントを使い、すべてのAPIリクエストに上記のAuthorizationヘッダーを付けてください。JSON送信時はContent-Type: application/jsonを指定してください。
最初にGET ${url}/api/muse/guide を実行し、返されたMarkdown仕様書を読んでください。次にGET ${url}/api/muse/projects で接続を確認してください。GET ${url}/api/muse/capabilities で利用可能な生成設定と画像サイズを取得してください。
接続確認の段階では読み取りのみ行い、プロジェクトの作成・変更・画像生成は行わないでください。接続結果と利用可能な操作を日本語で報告し、次の指示を待ってください。Forge Neoの一覧取得に失敗した場合はAPI接続の成否と区別して報告してください。
以後は仕様書に従い、ユーザーが指示した操作のみ実行してください。生成設定はcapabilitiesの選択肢から選び、更新前に最新revisionを取得し、生成には操作ごとに新しいrequest_idを使用してください。エラー時はHTTPステータスと内容を報告し、無断で再生成しないでください。認証トークンは報告やログに含めず、指定の接続先以外へ送信しないでください。`;
    let copied = false;
    if (navigator.clipboard && window.isSecureContext) {
        try {
            await navigator.clipboard.writeText(message);
            copied = true;
        } catch (_) { }
    }
    if (!copied) {
        const t = document.createElement('textarea');
        t.value = message;
        t.style.position = 'fixed';
        t.style.opacity = '0';
        document.body.append(t);
        try {
            t.select();
            copied = document.execCommand('copy');
        } finally {
            t.remove();
        }
    }
    if (!copied) throw Error('クリップボードへのコピーに失敗しました。');
    msg('Museとの連携メッセージをコピーしました。Museのチャットに貼り付けてください。');
});
