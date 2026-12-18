const $ = id => document.getElementById(id), view = $('view'), preview = $('preview');
const api = './api/';
let documentState = null, failed = null, tool = 'rect', mode = 'selection', drag = null, busy = false;
const d = () => documentState, status = s => $('status').textContent = s;
const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const load = src => new Promise((ok, no) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = () => no(Error('画像読み込み失敗'));
    i.src = src;
});
const data = c => c.toDataURL('image/png');
const clone = c => {
    if (!c) return null;
    const n = canvas(c.width, c.height);
    n.getContext('2d').drawImage(c, 0, 0);
    return n;
};
const fileURL = f => new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = no;
    r.readAsDataURL(f);
});
function blank(a = d()) {
    return canvas(a.image.width, a.image.height);
}
function state(a = d()) {
    return { layers: a.layers.map(l => ({ ...l, color: { ...l.color } })), selected: a.selected };
}
function checkpoint() {
    const a = d();
    a.undo.push(state());
    if (a.undo.length > 20) a.undo.shift();
    a.redo = [];
}
function restore(s) {
    Object.assign(d(), s);
    d().id = null;
    failed = null;
    refresh();
}
function history(from, to) {
    if (!d() || busy || !d()[from].length) return;
    d()[to].push(state());
    restore(d()[from].pop());
}
function editDefaults() {
    return { color: { hue: 0, sat: 0, red: 0, green: 0, blue: 0, light: 0, contrast: 0 }, id: null, mask: null, base: null, manual: null, rect: null, lasso: null, strokes: [], operation: 'add' };
}
function baseLayer(image, name) {
    return { ...editDefaults(), image, name, x: image.width / 2, y: image.height / 2, sx: 1, sy: 1, angle: 0, alpha: 1, visible: true, flip: false, feather: 0, shrink: 0 };
}
function dimensions(a = d(), layers = a.layers) {
    const l = layers[0];
    return l ? [l.sourceWidth || l.image.width, l.sourceHeight || l.image.height] : [1, 1];
}
function approveLayers(a, next) {
    const old = dimensions(a), n = dimensions(a, next);
    return old[0] === n[0] && old[1] === n[1] || confirm(`キャンバスサイズを ${old.join(' × ')} px から ${n.join(' × ')} px に変更しますか？\nレイヤーの位置・倍率・回転は維持されます。`);
}
function makeDoc() {
    const a = { layers: [], selected: -1, undo: [], redo: [], zoom: 1, x: 0, y: 0 };
    for (const k of ['image', 'name', ...Object.keys(editDefaults())]) Object.defineProperty(a, k, {        
get() {
            return a.layers[a.selected]?.[k] ?? null;
        }, set(v) {
            if (a.layers[a.selected]) a.layers[a.selected][k] = v;
        }    
});
    return a;
}
async function readFile(f) {
    const i = await load(await fileURL(f));
    if (i.width * i.height > 16000000) throw Error('最大1600万画素です');
    const c = canvas(i.width, i.height);
    c.getContext('2d').drawImage(i, 0, 0);
    return c;
}
async function addFiles(files) {
    return addLayerFiles(files);
}
async function task(fn) {
    if (busy) return;
    busy = true;
    document.querySelectorAll('button,input,select').forEach(e => e.disabled = true);
    try {
        await fn();
    } catch (e) {
        status(e.message);
    } finally {
        busy = false;
        document.querySelectorAll('button,input,select').forEach(e => e.disabled = false);
        syncProjectButtons();
        syncHistory();
    }
}
function combine(a, b, op) {
    const c = clone(a) || blank(), g = c.getContext('2d');
    if (op === 'new') {
        g.clearRect(0, 0, c.width, c.height);
        g.drawImage(b, 0, 0);
    } else {
        g.globalCompositeOperation = op === 'sub' ? 'destination-out' : op === 'and' ? 'destination-in' : 'source-over';
        g.drawImage(b, 0, 0);
    }
    return c;
}
function effective(a = d()) {
    if (!a.mask) return null;
    return a.mask;
}
const renderCache = new WeakMap();
function processed(l) {
    if (!l) return null;
    const key = JSON.stringify(l.color), old = renderCache.get(l.image);
    if (old && old.mask === l.mask && old.key === key) return old.result;
    const c = clone(colorPreview(l));
    if (l.mask) {
        const g = c.getContext('2d');
        g.globalCompositeOperation = 'destination-in';
        g.drawImage(l.mask, 0, 0);
    }
    renderCache.set(l.image, { mask: l.mask, key, result: c });
    return c;
}
function cut() {
    const l = d()?.layers[d().selected];
    return l ? edgeImage(l) : null;
}
function rightImage() {
    const l = d()?.layers[d().selected];
    if (!l) return null;
    const c = cut();
    if (!$('overlayPreview').checked) return c;
    if (!l.mask) return c;
    const result = clone(l.image), g = result.getContext('2d');
    // Replace pixels within the effective mask, rather than stacking alpha twice.
    // For opaque source images this is equivalent to drawing the cutout over the source.
    const original = g.getImageData(0, 0, result.width, result.height), edited = c.getContext('2d').getImageData(0, 0, result.width, result.height);
    for (let i = 0; i < original.data.length; i += 4) {
        const a = original.data[i + 3];
        if (!a) continue;
        const t = Math.min(1, edited.data[i + 3] / a);
        for (let j = 0; j < 3; j++)original.data[i + j] = original.data[i + j] * (1 - t) + edited.data[i + j] * t;
    }
    g.putImageData(original, 0, 0);
    return result;
}
function syncHistory() {
    for (const id of ['undo', 'redo']) $(id).disabled = busy || !d()?.[id].length;
}
function stroke(g, s, color) {
    g.fillStyle = g.strokeStyle = color;
    g.lineWidth = s.size;
    g.lineCap = g.lineJoin = 'round';
    g.beginPath();
    g.arc(...s.points[0], s.size / 2, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    s.points.forEach((p, i) => i ? g.lineTo(...p) : g.moveTo(...p));
    g.stroke();
}
function rect(a, b) {
    return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]) + 1, Math.abs(a[1] - b[1]) + 1];
}
async function register(a) {
    const form = new FormData();
    form.append('image', await new Promise(ok => a.image.toBlob(ok)), 'image.png');
    const r = await fetch(api + 'image', { method: 'POST', body: form }), j = await r.json();
    if (!r.ok) throw Error(j.error);
    a.id = j.id;
}
async function calculate(a) {
    if (!a.rect) throw Error('先に抽出範囲を指定してください');
    if (!a.id) await register(a);
    const send = () => fetch(api + 'segment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: a.id, rect: a.rect, lasso: a.lasso, strokes: a.strokes }) });
    let r = await send();
    if (r.status === 410) {
        await register(a);
        r = await send();
    }
    if (!r.ok) throw Error((await r.json()).error);
    const u = URL.createObjectURL(await r.blob());
    try {
        const i = await load(u), c = blank(a), g = c.getContext('2d');
        g.drawImage(i, 0, 0);
        const p = g.getImageData(0, 0, c.width, c.height);
        for (let j = 0; j < p.data.length; j += 4) {
            p.data[j + 3] = p.data[j];
            p.data[j] = p.data[j + 1] = p.data[j + 2] = 255;
        }
        g.putImageData(p, 0, 0);
        a.mask = combine(a.base, c, a.operation);
        if (a.manual) {
            a.mask = combine(a.mask, a.manual.add, 'add');
            a.mask = combine(a.mask, a.manual.sub, 'sub');
        }
    } finally {
        URL.revokeObjectURL(u);
    }
}
function showFailure() {
    $('grabError').hidden = !failed;
    $('grabErrorText').textContent = failed ? '自動抽出に失敗しました：' + failed.message : '';
}
function sameMask(a, b) {
    if (!a || !b) return a === b;
    const x = a.getContext('2d').getImageData(0, 0, a.width, a.height).data, y = b.getContext('2d').getImageData(0, 0, b.width, b.height).data;
    return x.length === y.length && x.every((v, i) => v === y[i]);
}
async function editGrab(fn) {
    if (busy || !d()?.image) return;
    await task(async () => {
        const a = d(), old = state(), oldMask = a.mask;
        try {
            fn(a);
            status('自動抽出 計算中…');
            draw();
            await calculate(a);
            commitBefore(old);
            failed = null;
            status(sameMask(oldMask, a.mask) ? '自動抽出は完了しましたが、抽出結果に変化はありませんでした' : '抽出結果を更新しました');
        } catch (e) {
            const { rect, lasso, strokes, base, operation } = a;
            Object.assign(a, old);
            failed = { message: e.message, rect, lasso, strokes, base, operation };
            console.error('自動抽出失敗', e);
            status('自動抽出に失敗しました');
        } finally {
            refresh();
        }
    });
}
$('retryGrab').onclick = () => {
    if (failed) {
        const { rect, lasso, strokes, base, operation } = failed;
        editGrab(a => Object.assign(a, { rect, lasso, strokes, base, operation }));
    }
};
$('resetGrab').onclick = () => {
    if (!d()?.image || busy) return;
    checkpoint();
    Object.assign(d(), { rect: null, lasso: null, strokes: [], base: null, manual: null, operation: 'add' });
    failed = null;
    setTool('rect');
    refresh();
    status('抽出範囲を再指定してください。直前のマスクは保持されています');
};
function direct(c, op) {
    failed = null;
    const a = d();
    checkpoint();
    if (!a.mask && op === 'sub') {
        a.mask = blank();
        const g = a.mask.getContext('2d');
        g.fillStyle = 'white';
        g.fillRect(0, 0, a.mask.width, a.mask.height);
    }
    a.mask = combine(a.mask, c, op); // preserve exact edits on later recalculation
    if (!a.manual) a.manual = { add: blank(), sub: blank() };
    let add = clone(a.manual.add), sub = clone(a.manual.sub);
    if (op === 'add') {
        add = combine(add, c, 'add');
        sub = combine(sub, c, 'sub');
    } else if (op === 'sub') {
        sub = combine(sub, c, 'add');
        add = combine(add, c, 'sub');
    } else {
        add = clone(a.mask);
        const g = blank().getContext('2d');
        g.fillStyle = 'white';
        g.fillRect(0, 0, a.image.width, a.image.height);
        sub = combine(g.canvas, a.mask, 'sub');
    }
    a.manual = { add, sub };
    refresh();
}
const edgeCache = new WeakMap();
function edgeImage(l) {
    l = { ...l, image: processed(l) };
    const f = Math.max(0, Math.min(20, Number(l.feather) || 0)), r = Math.max(0, Math.min(10, Number(l.shrink) || 0));
    if (!f && !r) return l.image;
    let cache = edgeCache.get(l.image);
    const w = l.image.width, h = l.image.height, n = w * h;
    if (!cache) {
        const p = l.image.getContext('2d').getImageData(0, 0, w, h).data, dist = new Float32Array(n), diag = Math.SQRT2;
        for (let y = 0; y < h; y++)for (let x = 0; x < w; x++) {
            const i = y * w + x;
            dist[i] = p[i * 4 + 3] === 0 ? 0 : Math.min(x + 1, y + 1, w - x, h - y, 32);
            if (x) dist[i] = Math.min(dist[i], dist[i - 1] + 1);
            if (y) {
                dist[i] = Math.min(dist[i], dist[i - w] + 1);
                if (x) dist[i] = Math.min(dist[i], dist[i - w - 1] + diag);
                if (x + 1 < w) dist[i] = Math.min(dist[i], dist[i - w + 1] + diag);
            }
        }
        for (let y = h - 1; y >= 0; y--)for (let x = w - 1; x >= 0; x--) {
            const i = y * w + x;
            if (x + 1 < w) dist[i] = Math.min(dist[i], dist[i + 1] + 1);
            if (y + 1 < h) {
                dist[i] = Math.min(dist[i], dist[i + w] + 1);
                if (x) dist[i] = Math.min(dist[i], dist[i + w - 1] + diag);
                if (x + 1 < w) dist[i] = Math.min(dist[i], dist[i + w + 1] + diag);
            }
        }
        cache = { dist };
        edgeCache.set(l.image, cache);
    }
    if (cache.f === f && cache.r === r) return cache.result;
    const c = clone(l.image), g = c.getContext('2d'), p = g.getImageData(0, 0, w, h);
    for (let i = 0; i < n; i++) {
        const t = cache.dist[i] - r;
        const a = f ? Math.max(0, Math.min(1, t / f)) : Number(t > 0);
        p.data[i * 4 + 3] *= a;
    }
    g.putImageData(p, 0, 0);
    Object.assign(cache, { f, r, result: c });
    return c;
}
function renderComposite(a = d(), base = null) {
    const c = canvas(...dimensions(a)), g = c.getContext('2d');
    for (const l of a.layers) {
        if (!l.visible) continue;
        g.save();
        g.translate(l.x, l.y);
        g.rotate(l.angle * Math.PI / 180);
        g.scale(l.sx * (l.flip ? -1 : 1), l.sy);
        g.globalAlpha = l.alpha;
        g.drawImage(edgeImage(l), -l.image.width / 2, -l.image.height / 2);
        g.restore();
    }
    return c;
}
function channelAdjust(v, percent) {
    const t = Math.max(-1, Math.min(1, Number(percent) / 100 || 0));
    return t >= 0 ? v + (1 - v) * t : v * (1 + t);
}
function colorPreview(a = d()) {
    if (!a?.image) return null;
    const { hue: h = 0, sat: s = 0, light: b = 0, contrast: k = 0, red = 0, green = 0, blue = 0 } = a.color || {};
    if (!h && !s && !b && !k && !red && !green && !blue) return a.image;
    const c = clone(a.image), g = c.getContext('2d'), p = g.getImageData(0, 0, c.width, c.height), m = a.mask?.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < p.data.length; i += 4) {
        if (m && !m[i + 3]) continue;
        let r = p.data[i] / 255, gg = p.data[i + 1] / 255, bl = p.data[i + 2] / 255, max = Math.max(r, gg, bl), min = Math.min(r, gg, bl), delta = max - min, H = 0, S = max ? delta / max : 0;
        if (delta) H = (max === r ? (gg - bl) / delta : max === gg ? 2 + (bl - r) / delta : 4 + (r - gg) / delta) * 60;
        H = ((H + h) % 360 + 360) % 360;
        S = Math.max(0, Math.min(1, S * (1 + s / 100)));
        let V = max, C = V * S, X = C * (1 - Math.abs(H / 60 % 2 - 1)), z = V - C;
        let rgb = [[C, X, 0], [X, C, 0], [0, C, X], [0, X, C], [X, 0, C], [C, 0, X]][Math.floor(H / 60)];
        const offsets = [red, green, blue];
        rgb = rgb.map((v, j) => channelAdjust(v + z, offsets[j]));
        const peak = Math.max(...rgb), target = Math.max(0, Math.min(1, peak + b / 100));
        for (let j = 0; j < 3; j++) {
            const v = b ? (peak ? rgb[j] * target / peak : target) : rgb[j];
            p.data[i + j] = (v * 255 - 128) * (1 + k / 100) + 128;
        }
    }
    g.putImageData(p, 0, 0);
    return c;
}
function clearColor() {
    syncColor();
}
function syncColor() {
    for (const id of ['hue', 'sat', 'red', 'green', 'blue', 'light', 'contrast']) $(id).value = $(id + 'Num').value = d()?.color?.[id] || 0;
}
function metrics(c) {
    const a = d(), r = c.getBoundingClientRect(), [w, h] = mode === 'compose' ? dimensions(a) : [a.image.width, a.image.height], scale = Math.min(r.width / w, r.height / h, ...(mode === 'selection' ? [preview.getBoundingClientRect().width / w, preview.getBoundingClientRect().height / h, view.getBoundingClientRect().width / w, view.getBoundingClientRect().height / h] : [])) * a.zoom;
    return { s: scale, x: (r.width - w * scale) / 2 + a.x, y: (r.height - h * scale) / 2 + a.y };
}
function point(e, c = view, clamp = true) {
    const r = c.getBoundingClientRect(), m = metrics(c), a = d();
    let x = (e.clientX - r.left - m.x) / m.s, y = (e.clientY - r.top - m.y) / m.s;
    return clamp ? [Math.max(0, Math.min(a.image.width - 1, Math.round(x))), Math.max(0, Math.min(a.image.height - 1, Math.round(y)))] : [x, y];
}
let brushPoint = null;
function draw() {
    view.dataset.cursorTool = mode === 'selection' && d()?.image ? tool : '';
    for (const c of [view, preview]) {
        if (c.parentElement.hidden) continue;
        const r = c.getBoundingClientRect();
        c.width = Math.max(1, Math.round(r.width));
        c.height = Math.max(1, Math.round(r.height));
        if (!d() || (mode === 'selection' && !d().image) || (mode === 'compose' && !d().layers.length)) continue;
        const a = d(), g = c.getContext('2d'), m = metrics(c);
        g.setTransform(m.s, 0, 0, m.s, m.x, m.y);
        if (c === preview) {
            checker(g, a.image.width, a.image.height, m.s);
            const p = rightImage();
            if (p) g.drawImage(p, 0, 0);
            continue;
        }
        checker(g, ...(mode === 'compose' ? dimensions(a) : [a.image.width, a.image.height]), m.s);
        g.drawImage(mode === 'compose' ? renderComposite() : a.image, 0, 0);
        if (mode === 'selection') {
            if (a.mask) {
                const overlay = clone(a.mask), og = overlay.getContext('2d');
                og.globalCompositeOperation = 'source-in';
                og.fillStyle = '#00e75b';
                og.fillRect(0, 0, overlay.width, overlay.height);
                g.globalAlpha = +$('opacity').value / 100;
                g.drawImage(overlay, 0, 0);
                g.globalAlpha = 1;
            }
            const polygon = drag?.kind === 'lasso' ? drag.points : drag?.kind === 'rect' ? null : a.lasso;
            const rr = drag?.kind === 'rect' ? rect(drag.start, drag.end) : a.rect;
            if (polygon?.length || rr) {
                g.save();
                g.fillStyle = 'rgba(101,170,255,0.28)';
                g.strokeStyle = '#65aaff';
                g.lineWidth = 1 / m.s;
                g.setLineDash([5 / m.s, 4 / m.s]);
                g.beginPath();
                if (polygon?.length) {
                    polygon.forEach((p, i) => i ? g.lineTo(...p) : g.moveTo(...p));
                    g.closePath();
                } else g.rect(...rr);
                g.fill('evenodd');
                g.stroke();
                g.restore();
            }
            if ($('marks').checked) {
                const marks = blank(), mg = marks.getContext('2d');
                for (const s of [...a.strokes, ...(drag?.kind === 'pen' && ['fg', 'bg', 'erase'].includes(drag.mode) ? [drag] : [])]) {
                    mg.globalCompositeOperation = s.mode === 'erase' ? 'destination-out' : 'source-over';
                    stroke(mg, s, s.mode === 'fg' ? '#00e75b' : '#ff4040');
                }
                g.drawImage(marks, 0, 0);
            }
            if (drag?.kind === 'pen' && ['add', 'sub'].includes(drag.mode)) stroke(g, drag, drag.mode === 'add' ? '#00e75b' : '#ff4040');
            if (brushPoint && !['rect', 'lasso'].includes(tool) && drag?.kind !== 'pan') {
                const x = brushPoint.x - r.left, y = brushPoint.y - r.top;
                if (x >= m.x && x <= m.x + a.image.width * m.s && y >= m.y && y <= m.y + a.image.height * m.s) {
                    g.setTransform(1, 0, 0, 1, 0, 0);
                    g.globalAlpha = 1;
                    g.beginPath();
                    g.arc(x, y, +$('size').value * m.s / 2, 0, Math.PI * 2);
                    g.strokeStyle = '#000';
                    g.lineWidth = 3;
                    g.stroke();
                    g.strokeStyle = '#fff';
                    g.lineWidth = 1;
                    g.stroke();
                }
            }
        } else {
            const l = a.layers[a.selected];
            if (l && l.visible) drawHandles(g, l, m.s);
        }
    }
}
let thumbnailSource = null;
const thumbnails = new WeakMap();
function thumbnail(c) {
    if (!thumbnails.has(c)) {
        const f = Math.min(1, 80 / Math.max(c.width, c.height)), t = canvas(Math.max(1, Math.round(c.width * f)), Math.max(1, Math.round(c.height * f)));
        t.getContext("2d").drawImage(c, 0, 0, t.width, t.height);
        thumbnails.set(c, data(t));
    }
    return thumbnails.get(c);
}
function refresh() {
    syncHistory();
    const a = d();
    syncColor();
    showFailure();
    $('layers').replaceChildren();
    if (a) {
        [...a.layers].reverse().forEach((l, j) => {
            const i = a.layers.length - 1 - j, el = document.createElement('div');
            el.className = 'item' + (i === a.selected ? ' active' : '');
            const b = document.createElement('button');
            b.textContent = l.visible ? '表示' : '非表示';
            b.onclick = e => {
                e.stopPropagation();
                if (busy) return;
                checkpoint();
                l.visible = !l.visible;
                refresh();
            };
            const t = document.createElement('span');
            t.textContent = l.name;
            const img = document.createElement('img');
            img.src = thumbnail(edgeImage(l));
            img.alt = "";
            el.append(img, b, t);
            el.onclick = () => {
                if (busy) return;
                a.selected = i;
                failed = null;
                Object.assign(a, { zoom: 1, x: 0, y: 0 });
                refresh();
            };
            $('layers').append(el);
        });
    }
    $('canvasSize').textContent = a && mode === 'compose' ? 'キャンバス：' + dimensions(a).join(' × ') + ' px' : '';
    const l = a?.layers[a.selected];
    $('transform').hidden = !l || mode !== 'compose';
    if (l) syncTransform(l);
    draw();
}
function setMode(m) {
    view.style.cursor = '';
    brushPoint = null;
    if (mode !== m && d()) Object.assign(d(), { zoom: 1, x: 0, y: 0 });
    mode = m;
    $('previewPane').hidden = m === 'compose';
    $('selectionTools').hidden = m === 'compose';
    $('colorTools').hidden = false;
    $('viewTitle').textContent = m === 'compose' ? '合成キャンバス' : '元イラスト';
    $('selectMode').classList.toggle('active', m === 'selection');
    $('composeMode').classList.toggle('active', m === 'compose');
    for (const id of ['exportCut', 'overlayControl']) $(id).hidden = m === 'compose';
    $('exportAll').hidden = m !== 'compose';
    $('layerPanel').hidden = false;
    document.querySelector('main').classList.toggle('selection-mode', m === 'selection');
    refresh();
}
function updateToolHint() {
    $('toolHint').textContent = ({ rect: 'ドラッグで自動抽出範囲を指定・更新します。手動編集は維持されます。', lasso: 'ドラッグで対象を囲むと自動抽出します。', fg: '残したい部分をなぞると自動抽出を更新します。', bg: '不要な部分をなぞると自動抽出を更新します。', erase: '前景・背景の指定ペンを消します。', add: 'なぞった部分を抽出結果に追加します。', sub: 'なぞった部分を抽出結果から削ります。' })[tool] || '';
}
function setTool(t) {
    tool = t;
    document.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
    updateToolHint();
    draw();
}
for (const b of document.querySelectorAll('[data-tool]')) b.onclick = () => setTool(b.dataset.tool);
view.addEventListener('pointermove', e => {
    brushPoint = { x: e.clientX, y: e.clientY };
});
view.addEventListener('pointerleave', () => {
    brushPoint = null;
    if (mode === 'selection') draw();
});
for (const c of [view, preview]) {
    c.oncontextmenu = e => e.preventDefault();
    c.onwheel = e => {
        e.preventDefault();
        if (!d() || busy || (mode === 'selection' && !d().image) || (mode === 'compose' && !d().layers.length)) return;
        const a = d(), p = point(e, c, false), old = metrics(c);
        a.zoom = Math.max(.1, Math.min(30, a.zoom * Math.exp(-e.deltaY * .0015)));
        const n = metrics(c);
        a.x += old.x + p[0] * old.s - n.x - p[0] * n.s;
        a.y += old.y + p[1] * old.s - n.y - p[1] * n.s;
        draw();
    };
    c.onpointerdown = e => {
        if (!d() || busy || (mode === 'selection' && !d().image) || (mode === 'compose' && !d().layers.length)) return;
        if (e.button === 2) {
            drag = { kind: 'pan', x: e.clientX, y: e.clientY };
            c.setPointerCapture(e.pointerId);
            return;
        }
        if (c !== view || e.button !== 0) return;
        const p = point(e, view, mode !== 'compose');
        if (mode === 'compose') {
            let l = d().layers[d().selected], hit = l?.visible && hitHandle(l, p, metrics(view).s);
            if (!hit || hit.move) {
                const i = d().layers.findLastIndex(v => hitPixel(v, p));
                if (i < 0) return;
                d().selected = i;
                l = d().layers[i];
                hit = { move: true };
                refresh();
            }
            drag = { kind: 'transform', p, initial: { ...l }, hit, before: state() };
        } else if (tool === 'rect') drag = { kind: 'rect', start: p, end: p }; else if (tool === 'lasso') drag = { kind: 'lasso', points: [p] }; else drag = { kind: 'pen', mode: tool, size: +$('size').value, points: [p] };
        c.setPointerCapture(e.pointerId);
        draw();
    };
    c.onpointermove = e => {
        if (!d() || (mode === 'selection' && !d().image)) return;
        if (!drag) {
            if (c === view && mode === 'compose') {
                const l = d().layers[d().selected], k = l?.visible && hitHandle(l, point(e, view, false), metrics(view).s);
                c.style.cursor = !k ? 'default' : k.rotate ? 'grab' : k.move ? 'move' : (['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][((Math.round((Math.atan2(k.v, k.u) * 180 / Math.PI + l.angle) / 45) % 4) + 4) % 4]);
            } else {
                c.style.cursor = '';
                if (c === view && mode === 'selection' && !['rect', 'lasso'].includes(tool)) draw();
            }
            return;
        }
        if (drag.kind === 'pan') {
            d().x += e.clientX - drag.x;
            d().y += e.clientY - drag.y;
            drag.x = e.clientX;
            drag.y = e.clientY;
        } else if (drag.kind === 'rect') drag.end = point(e); else if (drag.kind === 'pen' || drag.kind === 'lasso') {
            const p = point(e), last = drag.points.at(-1);
            if (p[0] !== last[0] || p[1] !== last[1]) drag.points.push(p);
        } else {
            const l = d().layers[d().selected];
            transformDrag(l, drag, point(e, view, false));
            syncTransform(l);
        }
        draw();
    };
    c.onpointercancel = () => {
        if (drag?.kind === 'transform') Object.assign(d().layers[d().selected], drag.initial);
        drag = null;
        refresh();
    };
    c.onpointerup = e => {
        if (!drag) return;
        const x = drag;
        drag = null;
        if (x.kind === 'rect') {
            const r = rect(x.start, x.end);
            if (r[2] < 3 || r[3] < 3) {
                draw();
                return;
            }
            editGrab(a => {
                a.base = a.rect ? a.base : null;
                a.operation = 'add';
                a.rect = r;
                a.lasso = null;
                a.strokes = [];
            });
        } else if (x.kind === 'lasso') {
            const points = [...x.points, point(e)];
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const [px, py] of points) {
                minX = Math.min(minX, px);
                minY = Math.min(minY, py);
                maxX = Math.max(maxX, px);
                maxY = Math.max(maxY, py);
            }
            if (points.length < 3 || maxX - minX < 2 || maxY - minY < 2) {
                draw();
                return;
            }
            editGrab(a => {
                a.base = a.rect ? a.base : null;
                a.operation = 'add';
                a.rect = rect([minX, minY], [maxX, maxY]);
                a.lasso = points;
                a.strokes = [];
            });
        } else if (x.kind === 'pen') {
            if (['fg', 'bg', 'erase'].includes(x.mode)) editGrab(a => {
                a.strokes = [...a.strokes, x];
            }); else {
                const b = blank();
                stroke(b.getContext('2d'), x, 'white');
                direct(b, x.mode);
            }
        } else {
            if (x.kind === 'transform') commitBefore(x.before);
            refresh();
        }
    };
}
$('invert').onclick = () => {
    if (!d()?.image) return;
    const b = blank(), g = b.getContext('2d');
    g.fillStyle = 'white';
    g.fillRect(0, 0, b.width, b.height);
    direct(combine(b, d().mask || blank(), 'sub'), 'new');
};
$('clearMask').onclick = () => {
    if (!d()?.image || !confirm('選択範囲をリセットしますか？')) return;
    checkpoint();
    Object.assign(d(), { mask: null, base: null, manual: null, rect: null, lasso: null, strokes: [] });
    failed = null;
    refresh();
};
$('fit').onclick = () => {
    if (d()) {
        Object.assign(d(), { zoom: 1, x: 0, y: 0 });
        draw();
    }
};
$('undo').onclick = () => history('undo', 'redo');
$('redo').onclick = () => history('redo', 'undo');
$('open').onclick = () => {
    if (busy || !confirm('新規作成しますか？\n現在の編集内容と操作履歴は失われます。保存済みのプロジェクトは削除されません。')) return;
    documentState = null;
    failed = null;
    drag = null;
    projectName = '';
    $('projectName').value = '';
    $('overlayPreview').checked = false;
    $('previewTitle').textContent = '抽出結果';
    setTool('rect');
    setMode('selection');
    status('新規作成しました。画像を追加してください。');
};
for (const [el, handler] of [[view, e => addFiles([...e.dataTransfer.files])], [$('layerDrop'), e => addLayerFiles([...e.dataTransfer.files])]]) {
    el.ondragover = e => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        el.classList.add('drop-active');
    };
    el.ondragleave = e => {
        if (!el.contains(e.relatedTarget)) el.classList.remove('drop-active');
    };
    el.ondrop = e => {
        e.preventDefault();
        e.stopPropagation();
        el.classList.remove('drop-active');
        handler(e);
    };
}
$('addLayer').onclick = () => $('layerFile').click();
$('layerFile').onchange = e => {
    addLayerFiles([...e.target.files]);
    e.target.value = '';
};
const transformFields = { lx: 'x', ly: 'y', sx: 'sx', sy: 'sy', angle: 'angle', alpha: 'alpha', feather: 'feather', shrink: 'shrink' };
function syncTransform(l) {
    for (const [id, k] of Object.entries(transformFields)) $(id).value = Number(((l[k] ?? 0) * (id === 'alpha' ? 100 : 1)).toFixed(4));
    for (const k of ['feather', 'shrink']) $(k + 'Value').value = l[k] ?? 0;
}
function commitBefore(before) {
    if (!d()) return;
    d().undo.push(before);
    if (d().undo.length > 20) d().undo.shift();
    d().redo = [];
}
function bindLive(el, apply) {
    let before = null, owner = null;
    el.oninput = () => {
        if (!d() || busy || el.value === '') return;
        const v = Number(el.value);
        if (!Number.isFinite(v)) return;
        const old = state();
        if (apply(v) && !before) {
            before = old;
            owner = d();
        }
    };
    const finish = () => {
        if (before && owner === d()) commitBefore(before);
        before = null;
        owner = null;
        refresh();
    };
    el.onchange = finish;
    el.onblur = finish;
}
function checker(g, w, h, s) {
    const tile = canvas(20, 20), t = tile.getContext('2d');
    t.fillStyle = '#555';
    t.fillRect(0, 0, 20, 20);
    t.fillStyle = '#777';
    t.fillRect(0, 0, 10, 10);
    t.fillRect(10, 10, 10, 10);
    g.save();
    g.fillStyle = g.createPattern(tile, 'repeat');
    g.fillRect(0, 0, w, h);
    g.restore();
}
function rotate(p, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return [p[0] * c - p[1] * s, p[0] * s + p[1] * c];
}
const boundsCache = new WeakMap();
function bounds(l) {
    const c = edgeImage(l);
    if (boundsCache.has(c)) return boundsCache.get(c);
    const p = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y++)for (let x = 0; x < c.width; x++)if (p[(y * c.width + x) * 4 + 3]) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
    }
    const b = x1 < 0 ? null : [x0 - c.width / 2, y0 - c.height / 2, x1 + 1 - c.width / 2, y1 + 1 - c.height / 2];
    boundsCache.set(c, b);
    return b;
}
function box(l) {
    const b = bounds(l);
    if (!b) return null;
    const x = b[0] * l.sx * (l.flip ? -1 : 1), X = b[2] * l.sx * (l.flip ? -1 : 1);
    return [Math.min(x, X), b[1] * l.sy, Math.max(x, X), b[3] * l.sy];
}
function handles(l, s) {
    const b = box(l);
    if (!b) return [];
    const [x, y, X, Y] = b, cx = (x + X) / 2, cy = (y + Y) / 2;
    return [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]].map(([u, v]) => ({ u, v, p: [u < 0 ? x : u > 0 ? X : cx, v < 0 ? y : v > 0 ? Y : cy] })).concat([{ rotate: true, p: [cx, y - 26 / s] }]);
}
function drawHandles(g, l, s) {
    const b = box(l);
    if (!b) return;
    const [x, y, X, Y] = b;
    g.save();
    g.translate(l.x, l.y);
    g.rotate(l.angle * Math.PI / 180);
    g.strokeStyle = '#65aaff';
    g.lineWidth = 1.5 / s;
    g.strokeRect(x, y, X - x, Y - y);
    for (const k of handles(l, s)) {
        g.fillStyle = 'white';
        if (k.rotate) {
            g.beginPath();
            g.moveTo(k.p[0], y);
            g.lineTo(...k.p);
            g.stroke();
            g.beginPath();
            g.arc(...k.p, 7 / s, 0, Math.PI * 2);
            g.fill();
            g.stroke();
        } else {
            g.fillRect(k.p[0] - 4 / s, k.p[1] - 4 / s, 8 / s, 8 / s);
            g.strokeRect(k.p[0] - 4 / s, k.p[1] - 4 / s, 8 / s, 8 / s);
        }
    }
    g.restore();
}
function hitPixel(l, p) {
    if (!l.visible || !l.alpha) return false;
    const q = rotate([p[0] - l.x, p[1] - l.y], -l.angle * Math.PI / 180), c = edgeImage(l), x = Math.floor(q[0] / l.sx * (l.flip ? -1 : 1) + c.width / 2), y = Math.floor(q[1] / l.sy + c.height / 2);
    return x >= 0 && y >= 0 && x < c.width && y < c.height && c.getContext('2d').getImageData(x, y, 1, 1).data[3] > 0;
}
function hitHandle(l, p, s) {
    const q = rotate([p[0] - l.x, p[1] - l.y], -l.angle * Math.PI / 180);
    for (const k of handles(l, s)) if (Math.hypot(q[0] - k.p[0], q[1] - k.p[1]) < 10 / s) return k;
    return hitPixel(l, p) ? { move: true } : null;
}
function transformDrag(l, dg, p) {
    const o = dg.initial, k = dg.hit, a = o.angle * Math.PI / 180;
    if (k.move) {
        l.x = o.x + p[0] - dg.p[0];
        l.y = o.y + p[1] - dg.p[1];
        return;
    }
    const b = box(o);
    if (!b) return;
    const [x, y, X, Y] = b, w = X - x, h = Y - y;
    if (k.rotate) {
        const center = rotate([(x + X) / 2, (y + Y) / 2], a).map((v, i) => v + [o.x, o.y][i]);
        const delta = Math.atan2(p[1] - center[1], p[0] - center[0]) - Math.atan2(dg.p[1] - center[1], dg.p[0] - center[0]);
        l.angle = o.angle + delta * 180 / Math.PI;
        const q = rotate([(x + X) / 2, (y + Y) / 2], a + delta);
        l.x = center[0] - q[0];
        l.y = center[1] - q[1];
        return;
    }
    const q = rotate([p[0] - dg.p[0], p[1] - dg.p[1]], -a);
    let fx = k.u ? 1 + k.u * q[0] / w : 1, fy = k.v ? 1 + k.v * q[1] / h : 1;
    if (k.u && k.v) fx = fy = 1 + (k.u * w * q[0] + k.v * h * q[1]) / (w * w + h * h);
    fx = Math.max(.01 / o.sx, fx);
    fy = Math.max(.01 / o.sy, fy);
    if (k.u && k.v) fx = fy = Math.max(fx, fy);
    l.sx = o.sx * fx;
    l.sy = o.sy * fy;
    const shift = rotate([(k.u > 0 ? x : X) * (1 - fx), (k.v > 0 ? y : Y) * (1 - fy)], a);
    l.x = o.x + shift[0];
    l.y = o.y + shift[1];
}
function addLayer(image, name, metadata = {}) {
    if (!d()) documentState = makeDoc();
    checkpoint();
    const a = d();
    const l = baseLayer(image, name);
    l.metadata = metadata;
    if (a.layers.length) {
        const [w, h] = dimensions(a);
        l.x = w / 2;
        l.y = h / 2;
    }
    a.layers.push(l);
    a.selected = a.layers.length - 1;
    failed = null;
    Object.assign(a, { zoom: 1, x: 0, y: 0 });
    refresh();
}
async function addLayerFiles(files) {
    if (busy || !files.length) return;
    await task(async () => {
        for (const f of files) {
            const image = await readFile(f);
            let metadata = {};
            if (/\.png$/i.test(f.name)) {
                try {
                    const body = new FormData();
                    body.append('image', f);
                    const res = await fetch(api + 'metadata', { method: 'POST', body });
                    if (!res.ok) throw Error('メタデータ取得失敗');
                    metadata = await res.json();
                } catch (e) {
                    console.warn(e);
                }
            }
            addLayer(image, f.name, metadata);
        }
    });
}
$('overlayPreview').onchange = () => {
    $('previewTitle').textContent = $('overlayPreview').checked ? '合成結果' : '抽出結果';
    draw();
};
$('selectMode').onclick = () => setMode('selection');
$('composeMode').onclick = () => setMode('compose');
$('size').oninput = () => {
    $('diam').value = $('size').value;
    draw();
};
for (const id of ['opacity', 'marks']) $(id).oninput = draw;
for (const id of ['hue', 'sat', 'red', 'green', 'blue', 'light', 'contrast']) {
    for (const el of [$(id), $(id + 'Num')]) bindLive(el, v => {
        if (!d()?.image) return false;
        v = Math.max(+$(id).min, Math.min(+$(id).max, v));
        d().color = { ...d().color, [id]: v };
        const other = el === $(id) ? $(id + 'Num') : $(id);
        other.value = v;
        draw();
        return true;
    });
}
$('cancelColor').onclick = () => {
    if (!d()?.image) return;
    checkpoint();
    d().color = { hue: 0, sat: 0, red: 0, green: 0, blue: 0, light: 0, contrast: 0 };
    refresh();
};
function cropped(c) {
    const g = c.getContext('2d'), p = g.getImageData(0, 0, c.width, c.height).data;
    let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y++)for (let x = 0; x < c.width; x++)if (p[(y * c.width + x) * 4 + 3]) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
    }
    if (x1 < 0) return null;
    const b = canvas(x1 - x0 + 1, y1 - y0 + 1);
    b.getContext('2d').drawImage(c, x0, y0, b.width, b.height, 0, 0, b.width, b.height);
    return b;
}
$('duplicateLayer').onclick = () => {
    if (busy || !d()?.image) return;
    const a = d(), l = a.layers[a.selected];
    checkpoint();
    a.layers.splice(a.selected + 1, 0, { ...l, image: clone(l.image), color: { ...l.color }, name: l.name + '（コピー）', id: null });
    a.selected++;
    failed = null;
    refresh();
};

for (const [id, k] of Object.entries(transformFields)) bindLive($(id), v => {
    const l = d()?.layers[d().selected];
    if (!l) return false;
    if (['sx', 'sy'].includes(id) && v <= 0) return false;
    l[k] = id === 'alpha' ? Math.max(0, Math.min(100, v)) / 100 : v;
    if (['feather', 'shrink'].includes(id)) $(id + 'Value').value = v;
    draw();
    return true;
});
$('resetEdge').onclick = () => {
    const l = d()?.layers[d().selected];
    if (!l) return;
    checkpoint();
    l.feather = l.shrink = 0;
    refresh();
};
$('flip').onclick = () => {
    const l = d()?.layers[d().selected];
    if (l) {
        checkpoint();
        l.flip = !l.flip;
        refresh();
    }
};
for (const [id, delta] of [['up', 1], ['down', -1]]) $(id).onclick = () => {
    const a = d();
    if (!a) return;
    const i = a.selected, j = i + delta;
    if (i < 0 || j < 0 || j >= a.layers.length) return;
    const next = [...a.layers];
    [next[i], next[j]] = [next[j], next[i]];
    if (!approveLayers(a, next)) return;
    checkpoint();
    a.layers = next;
    a.selected = j;
    refresh();
};
$('deleteLayer').onclick = () => {
    const a = d();
    if (!a || a.selected < 0) return;
    const next = a.layers.filter((_, i) => i !== a.selected);
    if (next.length && !approveLayers(a, next)) return;
    checkpoint();
    a.layers = next;
    a.selected = Math.min(a.selected, a.layers.length - 1);
    failed = null;
    Object.assign(a, { zoom: 1, x: 0, y: 0 });
    refresh();
};
function download(blob, name) {
    const u = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = u;
    a.download = (projectName || d()?.layers[d().selected]?.name?.replace(/\.[^.]+$/, '') || 'image').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') + '_' + localExportTimestamp_static_object_editor_app_js() + '_' + name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(u), 1000);
}
function save(c, name) {
    if (c) c.toBlob(b => download(b, name));
}
$('exportCut').onclick = () => {
    const c = rightImage();
    if (c) save(c, $('overlayPreview').checked ? 'recolored.png' : 'extracted.png');
};
$('exportAll').onclick = () => {
    if (d()?.layers.length) save(renderComposite(), 'composite.png');
};
let projectName = '', projectItems = [], selectedProject = null;
function serializeProject() {
    const a = d(), enc = c => c ? data(c) : null;
    return { version: 1, layerModel: 4, items: [{ layers: a.layers.map(l => ({ ...l, id: null, image: enc(l.image), mask: enc(l.mask), base: enc(l.base), manual: l.manual ? { add: enc(l.manual.add), sub: enc(l.manual.sub) } : null })), selected: a.selected, zoom: a.zoom, x: a.x, y: a.y }], mode };
}
async function restoreProject(p) {
    if (p.version !== 1 || p.layerModel !== 4 || p.items?.length !== 1) throw Error('旧形式のプロジェクトは開けません。新規作成してください。');
    const dec = async s => {
        if (!s) return null;
        const i = await load(s);
        if (i.width * i.height > 16000000) throw Error('画像が大きすぎます');
        const c = canvas(i.width, i.height);
        c.getContext('2d').drawImage(i, 0, 0);
        return c;
    };
    const a = p.items[0], n = makeDoc();
    n.layers = await Promise.all(a.layers.map(async l => ({ ...editDefaults(), ...l, color: { ...editDefaults().color, ...l.color }, id: null, image: await dec(l.image), mask: await dec(l.mask), base: await dec(l.base), manual: l.manual ? { add: await dec(l.manual.add), sub: await dec(l.manual.sub) } : null })));
    n.selected = n.layers.length ? Math.max(0, Math.min(a.selected, n.layers.length - 1)) : -1;
    Object.assign(n, { zoom: a.zoom || 1, x: a.x || 0, y: a.y || 0 });
    documentState = n;
    failed = null;
    clearColor();
    setMode(p.mode === 'compose' ? 'compose' : 'selection');
    refresh();
}
async function projectRequest(path = '', options = {}) {
    const r = await fetch(api + 'projects' + path, options);
    const j = await r.json();
    if (!r.ok) {
        const e = Error(j.error || '通信に失敗しました');
        e.status = r.status;
        throw e;
    }
    return j;
}
const projectDialog = $('projectDialog');
function syncProjectButtons() {
    for (const id of ['projectOpenConfirm', 'projectDelete']) $(id).disabled = busy || !selectedProject;
}
function projectMessage(s) {
    $('projectMessage').textContent = s;
}
function showProjectDialog(saving) {
    projectDialog.classList.toggle('explorer-open', !saving);
    $('projectTitle').textContent = saving ? 'プロジェクトを保存' : 'プロジェクトを開く';
    $('projectSavePanel').hidden = !saving;
    $('projectOpenPanel').hidden = saving;
    projectMessage('');
    if (!projectDialog.open) projectDialog.showModal();
}
$('saveProject').onclick = () => {
    if (!d() || busy) return;
    $('projectName').value = projectName;
    showProjectDialog(true);
    $('projectName').focus();
};
$('projectSaveConfirm').onclick = () => task(async () => {
    try {
        const name = $('projectName').value.trim();
        if (!name) throw Error('プロジェクト名を入力してください');
        const project = serializeProject();
        const send = overwrite => projectRequest('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, project, overwrite }) });
        let result;
        try {
            result = await send(false);
        } catch (e) {
            if (e.status !== 409) throw e;
            if (!confirm('同名のプロジェクトを上書きしますか？')) return;
            result = await send(true);
        }
        projectName = result.name;
        projectDialog.close();
        status('プロジェクトを保存しました：' + projectName);
    } catch (e) {
        projectMessage(e.message);
    }
});
function renderProjects() {
    const list = $('projectList');
    list.replaceChildren();
    const q = $('projectSearch').value.toLocaleLowerCase(), [key, dir] = $('projectSort').value.split('_');
    const items = projectItems.filter(p => p.name.toLocaleLowerCase().includes(q)).sort((a, b) => (dir === 'asc' ? 1 : -1) * (key === 'name' ? a.name.localeCompare(b.name, 'ja') : key === 'size' ? a.size_bytes - b.size_bytes : new Date(a.updated_at) - new Date(b.updated_at)));
    for (const p of items) {
        const tr = document.createElement('tr');
        tr.className = selectedProject === p.name ? 'selected' : '';
        for (const v of [p.name, new Date(p.updated_at).toLocaleString('ja-JP'), (p.size_bytes / 1048576).toFixed(2) + ' MB']) {
            const td = document.createElement('td');
            td.textContent = v;
            tr.append(td);
        }
        tr.onclick = () => {
            selectedProject = p.name;
            for (const row of list.rows) row.classList.toggle('selected', row === tr);
            syncProjectButtons();
        };
        tr.ondblclick = openSelected;
        list.append(tr);
    }
    if (!items.length) {
        const tr = list.insertRow();
        const td = tr.insertCell();
        td.colSpan = 3;
        td.textContent = 'プロジェクトがありません';
    }
    syncProjectButtons();
}
$('projectSort').onchange = renderProjects;
$('projectRefresh').onclick = () => task(reloadProjects);
async function reloadProjects() {
    projectItems = (await projectRequest()).projects;
    selectedProject = null;
    renderProjects();
}
$('loadProject').onclick = () => {
    if (busy) return;
    $('projectSearch').value = '';
    projectItems = [];
    selectedProject = null;
    renderProjects();
    showProjectDialog(false);
    task(async () => {
        try {
            await reloadProjects();
        } catch (e) {
            projectMessage(e.message);
        }
    });
};
$('projectSearch').oninput = () => {
    selectedProject = null;
    renderProjects();
};
function openSelected() {
    if (busy || !selectedProject) return;
    if (d() && !confirm('現在のプロジェクトを置き換えますか？')) return;
    task(async () => {
        try {
            const name = selectedProject;
            const result = await projectRequest('/' + encodeURIComponent(name));
            await restoreProject(result.project);
            projectName = name;
            projectDialog.close();
            status('プロジェクトを開きました：' + name);
        } catch (e) {
            projectMessage(e.message);
        }
    });
}
$('projectOpenConfirm').onclick = openSelected;
$('projectDelete').onclick = () => {
    if (busy || !selectedProject || !confirm('「' + selectedProject + '」をごみ箱へ移動しますか？')) return;
    task(async () => {
        try {
            await projectRequest('/' + encodeURIComponent(selectedProject), { method: 'DELETE' });
            if (projectName === selectedProject) projectName = '';
            await reloadProjects();
        } catch (e) {
            projectMessage(e.message);
        }
    });
};
$('projectCancel').onclick = () => projectDialog.close();
$('projectImport').onclick = () => $('projectFile').click();
$('projectFile').onchange = e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f || d() && !confirm('現在のプロジェクトを置き換えますか？')) return;
    task(async () => {
        try {
            await restoreProject(JSON.parse(await f.text()));
            projectName = f.name.replace(/\.objproj$/i, '');
            projectDialog.close();
            status('プロジェクトファイルを読み込みました');
        } catch (e) {
            projectMessage(e.message);
        }
    });
};
const separationRows = [];
const asPNG = c => new Promise((resolve, reject) => c.toBlob(b => b ? resolve(b) : reject(Error('PNG変換失敗')), 'image/png'));
const separationEditor = BackgroundEditor.create({    
rows: separationRows, single: true, cleaner: true, separation: true, dialogId: 'cleanerPreview', onRegenerate: (...args) => ViewerImg2Img.open(...args), async onApply(row, blob) {
        const a = d(), index = a.layers.indexOf(row.layer);
        if (index < 0) throw Error('元レイヤーがありません');
        const im = await load(await fileURL(blob)), bg = canvas(im.width, im.height);
        bg.getContext('2d').drawImage(im, 0, 0);
        const transform = Object.fromEntries(['x', 'y', 'sx', 'sy', 'angle', 'flip', 'alpha'].map(k => [k, row.layer[k]]));
        const background = { ...baseLayer(bg, row.layer.name + '（背景）'), ...transform, metadata: row.layer.metadata };
        const foreground = { ...baseLayer(row.foreground, row.layer.name + '（前景）'), ...transform, metadata: row.layer.metadata };
        checkpoint();
        a.layers[index] = { ...row.layer, visible: false };
        a.layers.splice(index + 1, 0, background, foreground);
        a.selected = index + 2;
        setMode('compose');
        status('前景・背景を登録しました');
    }
});
$('cleanerPreview').addEventListener('close', () => {
    separationRows.length = 0;
});
window.addEventListener('beforeunload', e => {
    if (separationEditor.dirty) {
        e.preventDefault();
        e.returnValue = '';
    }
});
$('separate').onclick = async () => {
    if (busy || !d()?.mask || !d()?.image) {
        status('先に前景を抽出してください');
        return;
    }
    busy = true;
    $('separate').disabled = true;
    try {
        const layer = d().layers[d().selected], foreground = clone(cut()), mask = clone(layer.mask), maskBlob = await asPNG(mask);
        const makeMask = async radius => {
            const body = new FormData();
            body.append('mask', maskBlob, 'mask.png');
            body.append('radius', radius);
            const res = await fetch(api + 'dilate-mask', { method: 'POST', body });
            if (!res.ok) throw Error((await res.json()).error);
            return load(await fileURL(await res.blob()));
        };
        const res = await fetch('/cleaner/api/models');
        if (!res.ok) throw Error('モデル一覧取得失敗');
        const models = (await res.json()).models;
        if (!models.length) throw Error('LaMaモデルを配置してください');
        $('cleaner_cleanerModel').replaceChildren(...models.map(n => new Option(n, n)));
        const file = new File([await asPNG(layer.image)], layer.name, { type: 'image/png' }), autoMask = await makeMask(10);
        const row = { file, layer, foreground, metadata: layer.metadata || {}, autoMask, makeMask, radius: 10 };
        separationRows.splice(0, separationRows.length, row);
        await separationEditor.open(row);
    } catch (e) {
        status(e.message);
    } finally {
        busy = false;
        $('separate').disabled = false;
    }
};
new ResizeObserver(draw).observe($('workspace'));
setTool('rect');
setMode('selection');
refresh();

// ページ離脱時の確認ダイアログ（文字入れと同じ動作）
window.addEventListener("beforeunload", event => {
    event.preventDefault();
    event.returnValue = true;
});

function localExportTimestamp_static_object_editor_app_js() {
    const now = new Date();
    const pad = (value, width = 2) => String(value).padStart(width, '0');
    return `${pad(now.getFullYear(), 4)}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}_${pad(now.getMilliseconds(), 3)}`;
}
