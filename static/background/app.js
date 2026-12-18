'use strict';
const $ = id => document.getElementById(id), rows = [];
let busy = false, stopped = false;
const presets = [['original', '元画像サイズ'], ['512x512', '512 × 512'], ['256x256', '256 × 256'], ['370x320', '370 × 320（LINE）'], ['240x240', '240 × 240'], ['96x74', '96 × 74']];
for (const [value, label] of presets) {
    const l = document.createElement('label'), c = document.createElement('input');
    c.type = 'checkbox';
    c.value = value;
    c.checked = value === 'original';
    l.append(c, label);
    $('sizes').append(l);
}
for (const k of ['blur', 'shrink']) $(k).oninput = () => $(k + 'Value').value = $(k).value;
function options() {
    return { blur: $('blur').value, shrink: $('shrink').value, white: $('white').checked ? '1' : '0' };
}
function render() {
    $('rows').replaceChildren();
    for (const r of rows) {
        const el = document.createElement('article');
        el.className = 'pair';
        const head = document.createElement('header');
        const name = document.createElement('span');
        name.textContent = r.file.name + ' ' + r.status;
        const run = document.createElement('button');
        run.textContent = '背景除去';
        run.disabled = busy;
        run.onclick = () => execute([r]);
        const del = document.createElement('button');
        del.textContent = '削除';
        del.disabled = busy;
        del.onclick = () => {
            if (!confirm("この画像と編集履歴を削除しますか？")) return;
            rows.splice(rows.indexOf(r), 1);
            URL.revokeObjectURL(r.source);
            if (r.url) URL.revokeObjectURL(r.url);
            render();
        };
        head.append(name, run, del);
        el.append(head);
        for (const [label, url] of [['元画像', r.source], ['透過画像', r.url]]) {
            const fig = document.createElement('figure'), cap = document.createElement('figcaption');
            cap.textContent = label;
            fig.append(cap);
            if (url) {
                const img = document.createElement('img');
                img.src = url;
                img.onclick = () => openEditor(r);
                fig.append(img);
            }
            el.append(fig);
        }
        $('rows').append(el);
    }
}
function add(files) {
    if (busy) return;
    for (const file of files) {
        if (rows.length >= 100) {
            alert('最大100枚です。');
            break;
        }
        if (file.type.startsWith('image/')) rows.push({ file, source: URL.createObjectURL(file), status: '未処理' });
    }
    render();
}
$('add').onclick = () => $('files').click();
$('files').onchange = e => {
    add(e.target.files);
    e.target.value = '';
};
$('drop').ondragover = e => e.preventDefault();
$('drop').ondrop = e => {
    e.preventDefault();
    add(e.dataTransfer.files);
};
function setBusy(v) {
    busy = v;
    for (const k of ['add', 'run', 'save', 'clearAll', 'projectNew', 'projectOpen', 'projectSave']) $(k).disabled = v;
    $('stop').disabled = !v;
    render();
}
async function execute(target) {
    if (busy || !target.length) return;
    if (target.some(r => r.ed) && !confirm("編集履歴を破棄して再抽出しますか？")) return;
    const settings = options();
    stopped = false;
    setBusy(true);
    try {
        for (let i = 0; i < target.length && !stopped; i++) {
            const r = target[i];
            r.status = '処理中';
            render();
            $('status').textContent = `${i + 1} / ${target.length}`;
            try {
                const form = new FormData();
                form.append('image', r.file);
                for (const [k, v] of Object.entries(settings)) form.append(k, v);
                const res = await fetch('/background/api/remove', { method: 'POST', body: form });
                if (!res.ok) throw Error((await res.json()).error);
                const blob = await res.blob();
                if (r.url) URL.revokeObjectURL(r.url);
                r.ed = null;
                r.blob = blob;
                r.url = URL.createObjectURL(blob);
                r.status = '完了';
            } catch (e) {
                r.status = '失敗: ' + e.message;/* 失敗時は直前の結果を保持 */
            }
            render();
        }
    } finally {
        setBusy(false);
        $('status').textContent = stopped ? '停止しました' : '処理終了';
    }
}
$('run').onclick = () => execute([...rows]);
$('stop').onclick = () => {
    stopped = true;
};
$('save').onclick = async () => {
    if (busy) return;
    if (rows.some(r => r.ed && r.ed.current !== r.ed.applied) && !confirm('未反映の修正はZIPに含まれません。反映済みの画像を保存しますか？')) return;
    const ready = rows.filter(r => r.blob);
    if (!ready.length) return alert('透過画像がありません。');
    if (ready.length !== rows.length && !confirm('処理済み画像だけ保存しますか？')) return;
    const sizes = [...$('sizes').querySelectorAll('input:checked')].map(c => c.value).concat($('custom').value.split(/\n/).map(s => s.trim().replace(/[×X]/g, 'x')).filter(Boolean));
    if (!sizes.length) return alert('出力サイズを選択してください。');
    const f = new FormData();
    f.append('sizes', JSON.stringify([...new Set(sizes)]));
    f.append('trim', $('trim').checked ? '1' : '0');
    f.append('margin', $('margin').value);
    for (const r of ready) f.append('images', r.blob, r.file.name);
    setBusy(true);
    $('stop').disabled = true;
    try {
        const res = await fetch('/background/api/export', { method: 'POST', body: f });
        if (!res.ok) throw Error((await res.json()).error);
        const url = URL.createObjectURL(await res.blob());
        const a = document.createElement('a');
        a.href = url;
        a.download = (projectTitle || 'transparent_images').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') + '_transparent_' + localExportTimestamp_static_background_app_js() + '.zip';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
        alert(e.message);
    } finally {
        setBusy(false);
    }
};

const editor = BackgroundEditor.create({    
rows, options, isBusy: () => busy, onApply(r, b) {
        if (r.url) URL.revokeObjectURL(r.url);
        r.blob = b;
        r.url = URL.createObjectURL(b);
        r.status = '修正済み';
        render();
    }
});
const openEditor = r => editor.open(r);
$('clearAll').onclick = () => {
    if (busy || !rows.length || !confirm('すべての画像と編集履歴を削除しますか？')) return;
    for (const r of rows) {
        URL.revokeObjectURL(r.source);
        if (r.url) URL.revokeObjectURL(r.url);
    }
    rows.length = 0;
    render();
};
window.addEventListener('beforeunload', e => {
    if (rows.length) {
        e.preventDefault();
        e.returnValue = '';
    }
});

// Project persistence: binary assets and a small JSON manifest.
const projectAPI = '/background/api/projects';
let projectId = null, projectTitle = '', projectBusy = false;
let savedAssets = new WeakMap();
const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
async function projectRequest(path = '', method = 'GET', body) {
    const r = await fetch(projectAPI + path, { method, body, headers: typeof body === 'string' ? { 'Content-Type': 'application/json' } : {} });
    if (!r.ok) {
        let msg;
        try {
            msg = (await r.json()).error;
        } catch { }
        throw Error(msg || `HTTP ${r.status}`);
    }
    return r;
}
function projectSettings() {
    return { ...options(), sizes: [...$('sizes').querySelectorAll('input:checked')].map(x => x.value), custom: $('custom').value, trim: $('trim').checked, margin: $('margin').value };
}
function restoreSettings(s) {
    for (const k of ['blur', 'shrink']) {
        $(k).value = s[k];
        $(k).oninput();
    }
    $('white').checked = s.white === '1';
    for (const c of $('sizes').querySelectorAll('input')) c.checked = s.sizes.includes(c.value);
    $('custom').value = s.custom;
    $('trim').checked = s.trim;
    $('margin').value = s.margin;
}
const initialSettings = projectSettings();
function projectLabel() {
    $('projectName').textContent = projectTitle || '未保存';
}
function releaseRows() {
    for (const r of rows) {
        URL.revokeObjectURL(r.source);
        if (r.url) URL.revokeObjectURL(r.url);
    }
    rows.length = 0;
}
function allowReplace() {
    return !rows.length || confirm('現在の作業を閉じます。未保存の変更は失われます。続けますか？');
}
async function projectTask(fn) {
    if (busy || editor.busy || projectBusy) throw Error('処理中です。');
    projectBusy = true;
    setBusy(true);
    $('stop').disabled = true;
    const inputs = [...document.querySelectorAll('aside input, aside textarea')];
    inputs.forEach(x => x.disabled = true);
    try {
        return await fn();
    } finally {
        inputs.forEach(x => x.disabled = false);
        projectBusy = false;
        setBusy(false);
    }
}
async function persist(title, id) {
    return projectTask(async () => {
        const stage = (await (await projectRequest('/stage', 'POST')).json()).id;
        const cache = new Map();
        try {
            async function asset(blob) {
                if (cache.has(blob)) return cache.get(blob);
                let key = id === projectId ? savedAssets.get(blob) : null;
                if (!key) {
                    key = uid();
                    await projectRequest(`/stage/${stage}/${key}`, 'PUT', blob);
                }
                cache.set(blob, key);
                return key;
            }
            async function snapshot(s) {
                return { base: await asset(s.base), strokes: s.strokes, pending: s.pending };
            }
            const records = [];
            for (const r of rows) {
                $('status').textContent = `保存中 ${records.length + 1}/${rows.length}`;
                const record = { name: r.file.name, type: r.file.type, original: await asset(r.file), result: r.blob ? await asset(r.blob) : null, status: r.status };
                if (r.ed) record.edit = { current: await snapshot(r.ed.current), applied: await snapshot(r.ed.applied), dirty: r.ed.current !== r.ed.applied };
                records.push(record);
            }
            const d = await (await projectRequest(`/stage/${stage}/commit`, 'POST', JSON.stringify({ id, title, rows: records, settings: projectSettings() }))).json();
            projectId = d.id;
            projectTitle = d.title;
            savedAssets = new WeakMap();
            for (const [b, k] of cache) savedAssets.set(b, k);
            projectLabel();
            $('status').textContent = 'プロジェクトを保存しました。';
        } catch (e) {
            try {
                await projectRequest(`/stage/${stage}`, 'DELETE');
            } catch { }
            throw e;
        }
    });
}
async function restoreProject(id) {
    if (!allowReplace()) return false;
    return projectTask(async () => {
        const d = await (await projectRequest('/' + id)).json();
        const cache = new Map(), next = [], assets = new WeakMap();
        async function asset(key, name, type) {
            if (cache.has(key)) return cache.get(key);
            const raw = await (await projectRequest(`/${id}/assets/${key}`)).blob();
            const b = name !== undefined ? new File([raw], name, { type }) : new Blob([raw], { type: 'image/png' });
            cache.set(key, b);
            assets.set(b, key);
            return b;
        }
        async function snapshot(s) {
            return { base: await asset(s.base), strokes: s.strokes, pending: s.pending };
        }
        try {
            for (const r of d.rows) {
                $('status').textContent = `読み込み中 ${next.length + 1}/${d.rows.length}`;
                const file = await asset(r.original, r.name, r.type), blob = r.result ? await asset(r.result) : null;
                const row = { file, blob, status: r.status };
                if (r.edit) {
                    const current = await snapshot(r.edit.current), applied = r.edit.dirty ? await snapshot(r.edit.applied) : current;
                    row.ed = { current, applied, undo: [], redo: [] };
                }
                row.source = URL.createObjectURL(file);
                if (blob) row.url = URL.createObjectURL(blob);
                next.push(row);
            }
        } catch (e) {
            for (const r of next) {
                URL.revokeObjectURL(r.source);
                if (r.url) URL.revokeObjectURL(r.url);
            }
            throw e;
        }
        restoreSettings(d.settings);
        releaseRows();
        rows.push(...next);
        projectId = id;
        projectTitle = d.title;
        savedAssets = assets;
        projectLabel();
        $('status').textContent = 'プロジェクトを開きました。';
    });
}
const explorer = ProjectExplorer.create($('projectDialog'), {    
list: async () => await (await projectRequest()).json(), current: () => projectId, name: () => projectTitle, open: restoreProject, create: async name => {
        if (!allowReplace()) return false;
        await projectTask(async () => {
            const stage = (await (await projectRequest('/stage', 'POST')).json()).id;
            try {
                const d = await (await projectRequest(`/stage/${stage}/commit`, 'POST', JSON.stringify({ title: name, rows: [], settings: initialSettings }))).json();
                releaseRows();
                restoreSettings(initialSettings);
                projectId = d.id;
                projectTitle = d.title;
                savedAssets = new WeakMap();
                projectLabel();
                $('status').textContent = '新規プロジェクトを作成しました。';
            } catch (e) {
                try {
                    await projectRequest(`/stage/${stage}`, 'DELETE');
                } catch { }
                throw e;
            }
        });
    }, save: async name => {
        const items = await (await projectRequest()).json();
        const matches = items.filter(x => x.title === name);
        const current = matches.find(x => x.id === projectId);
        if (!current && matches.length > 1) throw Error("同名のプロジェクトが複数あります。別の名前を指定してください。");
        const target = current || matches[0];
        if (target && !confirm("同名のプロジェクトを上書きしますか？")) return false;
        await persist(name, target?.id || null);
    }, trash: async id => {
        if (id === projectId && !allowReplace()) return false;
        await projectTask(async () => {
            await projectRequest('/' + id, 'DELETE');
            if (id === projectId) {
                releaseRows();
                projectId = null;
                projectTitle = '';
                savedAssets = new WeakMap();
                restoreSettings(initialSettings);
                projectLabel();
            }
            $('status').textContent = 'ごみ箱に移動しました。';
        });
    }
});
$('projectNew').onclick = () => explorer.show('new');
$('projectOpen').onclick = () => explorer.show('open');
$('projectSave').onclick = () => explorer.show('save');

function localExportTimestamp_static_background_app_js() {
    const now = new Date();
    const pad = (value, width = 2) => String(value).padStart(width, '0');
    return `${pad(now.getFullYear(), 4)}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}_${pad(now.getMilliseconds(), 3)}`;
}
