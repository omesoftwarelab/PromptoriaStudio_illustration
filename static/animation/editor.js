'use strict';
const $ = id => document.getElementById(id), base = new URL('./', location.href);
let assets = [], clips = [], selected = -1, audio = null, busy = false, dirty = true, viewerMode = "still", videoSnapshot = null;
const url = (path) => new URL(path, base).href, src = id => url('assets/' + encodeURIComponent(id));
let timingSeed = crypto.getRandomValues(new Uint32Array(1))[0];
let effects = { replace: false, drift: false, speed: 1, strength: 2, feather: 1, strokes: [] };
function common() {
    return { effects, timingSeed, fps: +$('fps').value, cycles: Math.max(1, Math.min(1000, Math.round(+$('cycles').value || 1))), interpolate: $('interpolate').checked, blend: +$('blend').value, blur: $('blur').checked, blurStrength: +$('blurStrength').value };
}
function seconds(c) {
    return Math.max(1, Math.floor(c.duration * common().fps + 0.5)) / common().fps;
}
function schedule() {
    const { fps, cycles } = common();
    let seed = timingSeed >>> 0, t = 0;
    const ends = [], starts = [0];
    for (let j = 0; j < cycles; j++) {
        for (const c of clips) {
            let d = c.duration;
            if (c.randomDuration) {
                seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
                d *= 1 + (seed / 4294967296 * 2 - 1) * (c.randomRange ?? 30) / 100;
            }
            t += Math.max(1, Math.floor(d * fps + 0.5));
            ends.push(t / fps);
        }
        starts.push(t / fps);
    }
    return { ends, starts, total: t / fps };
}
function randomControls() {
    const c = clips[selected];
    $('randomDuration').disabled = !c;
    $('randomDuration').checked = !!c?.randomDuration;
    $('randomRange').disabled = !c?.randomDuration;
    $('randomRange').value = c?.randomRange ?? 30;
    randomLabels();
}
function randomLabels() {
    const c = clips[selected], r = +$('randomRange').value / 100;
    $('randomRangeValue').textContent = '±' + $('randomRange').value + '%';
    $('randomBounds').textContent = c?.randomDuration ? `表示時間の範囲：${Math.max(1 / common().fps, c.duration * (1 - r)).toFixed(3)} ～ ${Math.max(1 / common().fps, c.duration * (1 + r)).toFixed(3)} 秒（フレーム単位に丸め）` : '';
}
$('randomDuration').onchange = () => {
    if (clips[selected]) {
        clips[selected].randomDuration = $('randomDuration').checked;
        invalidate();
        draw();
    }
};
$('randomRange').oninput = () => {
    if (clips[selected]) {
        clips[selected].randomRange = +$('randomRange').value;
        randomLabels();
        invalidate();
    }
};
$('randomRange').onchange = draw;
function labels() {
    $('blendValue').textContent = $('blend').value + '%';
    $('blurValue').textContent = $('blurStrength').value + '%';
}
for (const k of ['fps', 'cycles', 'interpolate', 'blend', 'blur', 'blurStrength']) $(k).onchange = () => {
    $('cycles').value = common().cycles;
    labels();
    invalidate();
    draw();
};
for (const k of ['blend', 'blurStrength']) $(k).oninput = labels;
async function api(path, options) {
    const r = await fetch(url(path), options);
    const d = await r.json();
    if (!r.ok) throw Error(d.error || r.statusText);
    return d;
}
function renderState() {
    return JSON.stringify({ ratio: $('ratio').value, clips, ...common(), audio: audio?.id, volume: +$('volume').value, audio_start: +$('audio_start').value, fade_in: +$('fade_in').value, fade_out: +$('fade_out').value });
}
let driftPreview = null;
let playback = null, raf = 0, generation = 0, position = 0, playing = false, clock = 0;
const pictures = new Map(), surfaces = new Map(), canvas = $('previewCanvas'), ctx = canvas.getContext('2d', { alpha: false }), bgm = $('previewAudio');
function stopPreview() {
    generation++;
    cancelAnimationFrame(raf);
    playing = false;
    bgm.pause();
    $('previewPlay').textContent = '再生';
}
function gcd(a, b) {
    while (b) {
        [a, b] = [b, a % b];
    }
    return a;
}
function ratioKey(w, h) {
    const g = gcd(w, h);
    return `${w / g}:${h / g}`;
}
function outputSize() {
    return $('ratio').value.split('x').map(Number).filter(Boolean).length === 2 ? $('ratio').value.split('x').map(Number) : [640, 360];
}
function refreshSizes(preferred = $('ratio').value) {
    const groups = new Map();
    for (const a of assets) {
        const w = a.width, h = a.height;
        if (!w || !h) continue;
        const key = ratioKey(w, h), old = groups.get(key);
        if (!old || w * h > old[0] * old[1]) groups.set(key, [w, h]);
    }
    const select = $('ratio');
    const previous = /^\d+x\d+$/.test(preferred) ? ratioKey(...preferred.split('x').map(Number)) : preferred.split('_')[0];
    select.replaceChildren();
    for (const [key, [w, h]] of groups) {
        const x = w + w % 2, y = h + h % 2;
        const opt = new Option(`${key} (${x}×${y})`, `${x}x${y}`);
        opt.dataset.ratio = key;
        select.add(opt);
    }
    const match = [...select.options].find(o => o.value === preferred || o.dataset.ratio === previous);
    if (match) select.value = match.value;
    if (!groups.size) select.add(new Option('画像を追加してください', ''));
    select.disabled = !groups.size;
}
async function measureAsset(a) {
    const im = await imageFor(a.id);
    a.width = im.naturalWidth;
    a.height = im.naturalHeight;
}
function updateViewer() {
    const showing = viewerMode === 'video';
    const [rw, rh] = outputSize();
    for (const el of [$('still'), canvas]) {
        el.style.aspectRatio = `${rw} / ${rh}`;
        el.style.setProperty('--frame-ratio', rw / rh);
    }
    $('still').style.objectFit = clips[selected]?.fit === 'fill' ? 'cover' : 'contain';
    $('still').hidden = showing;
    canvas.hidden = !showing;
    $('previewControls').hidden = !showing;
    $('showStill').setAttribute('aria-pressed', String(!showing));
    $('showVideo').setAttribute('aria-pressed', String(showing));
    $('showVideo').disabled = !clips.length;
}
function invalidate() {
    const was = viewerMode === 'video';
    stopPreview();
    playback = null;
    driftPreview?.dispose();
    driftPreview = null;
    position = 0;
    $('head').style.left = (pixelLayout()[selected]?.start || 0) + 'px';
    surfaces.clear();
    if (was) {
        viewerMode = 'still';
        $('status').textContent = '設定変更：プレビューで再生できます。';
    }
    updateViewer();
}
function imageFor(id) {
    if (!pictures.has(id)) {
        const im = new Image();
        const promise = new Promise((resolve, reject) => {
            im.onload = () => resolve(im);
            im.onerror = () => {
                pictures.delete(id);
                reject(Error('画像を読み込めません：' + id));
            };
        });
        pictures.set(id, promise);
        im.src = src(id);
    }
    return pictures.get(id);
}
function fitted(i) {
    if (surfaces.has(i)) return surfaces.get(i);
    const c = playback.clips[i], im = playback.images[i], w = canvas.width, h = canvas.height, layer = document.createElement('canvas');
    layer.width = w;
    layer.height = h;
    const g = layer.getContext('2d', { alpha: false });
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    function paint(cover) {
        const scale = (cover ? Math.max : Math.min)(w / im.width, h / im.height), iw = im.width * scale, ih = im.height * scale;
        g.drawImage(im, (w - iw) / 2, (h - ih) / 2, iw, ih);
    }
    if (c.fit === 'blur') {
        g.filter = `blur(${18 * playback.scale}px)`;
        paint(true);
        g.filter = 'none';
    }
    paint(c.fit === 'fill');
    if (surfaces.size >= 8) surfaces.delete(surfaces.keys().next().value);
    surfaces.set(i, layer);
    return layer;
}
function indexAt(t) {
    const a = playback.ends;
    let lo = 0, hi = a.length;
    while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (a[m] <= t) lo = m + 1; else hi = m;
    }
    return Math.min(lo, a.length - 1);
}
function evenRound(x) {
    const f = Math.floor(x);
    return x - f === .5 ? f + (f % 2) : Math.round(x);
}
function weights(t) {
    const p = playback;
    t = Math.max(0, Math.min(p.frames - 1, t));
    const k = indexAt(t), i = k % p.clips.length, start = k ? p.ends[k - 1] : 0, n = p.ends[k] - start, local = t - start, span = Math.min(n, Math.max(1, evenRound(p.fps * .12 * p.blend / 100)));
    const alpha = p.interpolate && local >= n - span && t < p.frames - 1 && k < p.ends.length - 1 ? (local - (n - span) + 1) / (span + 1) * p.blend / 100 : 0;
    return alpha && p.clips.length > 1 ? [[i, 1 - alpha], [(i + 1) % p.clips.length, alpha]] : [[i, 1]];
}
function paintFrame() {
    if (!playback) return;
    const p = playback, t = Math.min(p.frames - 1, Math.floor(position * p.fps)), mix = new Map(), b = p.blur ? p.blurStrength / 200 : 0;
    for (const [offset, factor] of [[0, 1 - b], [-1, b / 2], [1, b / 2]]) if (factor) for (const [i, v] of weights(t + offset)) mix.set(i, (mix.get(i) || 0) + v * factor);
    let mass = 0;
    for (const [i, v] of [...mix].sort((a, b) => a[0] - b[0])) {
        mass += v;
        ctx.globalAlpha = v / mass;
        ctx.drawImage(fitted(i), 0, 0);
    }
    ctx.globalAlpha = 1;
    if (driftPreview) {
        const result = driftPreview.draw(fitted(0), canvas, t / p.fps, p.effects);
        ctx.drawImage(result, 0, 0);
    }
    const k = indexAt(t), i = k % p.clips.length, pl = pixelLayout()[i], start = k ? p.ends[k - 1] : 0, f = Math.min(1, Math.max(0, (position * p.fps - start) / (p.ends[k] - start)));
    $('head').style.left = (pl.start + pl.width * f) + 'px';
    $('previewSeek').value = position;
    $('previewTime').textContent = position.toFixed(2) + ' / ' + p.total.toFixed(2) + ' 秒';
}
function syncBgm(force = false) {
    if (!playback || !audio || !Number.isFinite(bgm.duration) || !bgm.duration) return;
    const p = playback, target = (p.audio_start + position) % bgm.duration;
    let fi = Math.min(p.total, p.fade_in), fo = Math.min(p.total, p.fade_out);
    if (fi + fo > p.total) {
        const sum = fi + fo;
        fi *= p.total / sum;
        fo *= p.total / sum;
    }
    bgm.volume = Math.max(0, Math.min(1, p.volume * (fi ? Math.min(1, position / fi) : 1) * (fo ? Math.min(1, (p.total - position) / fo) : 1)));
    if (force || Math.abs(bgm.currentTime - target) > .18) bgm.currentTime = target;
}
function tick(now) {
    if (!playing || !playback) return;
    position = Math.min(playback.total, (now - clock) / 1000);
    paintFrame();
    syncBgm();
    if (position >= playback.total) {
        stopPreview();
        return;
    }
    raf = requestAnimationFrame(tick);
}
function playPreview() {
    if (!playback) return;
    if (position >= playback.total) position = 0;
    $('audioPlayer').pause();
    playing = true;
    clock = performance.now() - position * 1000;
    $('previewPlay').textContent = '一時停止';
    syncBgm(true);
    if (audio) bgm.play().catch(() => {
        $('status').textContent = 'BGMを再生できませんでした。';
    });
    raf = requestAnimationFrame(tick);
}
async function startPreview() {
    if (!clips.length) return;
    stopPreview();
    const token = generation;
    const state = JSON.parse(renderState()), sc = schedule();
    $('status').textContent = '画像読み込み中…';
    try {
        const images = await Promise.all(state.clips.map(c => imageFor(c.id)));
        if (token !== generation) return;
        const [rw, rh] = outputSize(), scale = 640 / Math.max(rw, rh);
        canvas.width = Math.round(rw * scale);
        canvas.height = Math.round(rh * scale);
        surfaces.clear();
        driftPreview?.dispose();
        driftPreview = null;
        if (state.effects.replace || state.effects.drift) {
            const r = await fetch(url("effect-map"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ size: [rw, rh], effects: state.effects }) });
            if (!r.ok) throw Error("マスク生成に失敗しました。");
            const map = new Uint8Array(await r.arrayBuffer());
            if (token !== generation) return;
            driftPreview = new DriftPreview(canvas.width, canvas.height, map, +r.headers.get("X-Map-Width"), +r.headers.get("X-Map-Height"));
        }
        playback = { ...state, images, ends: sc.ends.map(t => Math.round(t * state.fps)), frames: Math.round(sc.total * state.fps), total: sc.total, scale: canvas.width / rw };
        position = 0;
        viewerMode = 'video';
        $('previewSeek').max = sc.total;
        $('previewSeek').step = 1 / state.fps;
        if (audio) {
            if (bgm.src !== src(audio.id)) bgm.src = src(audio.id);
            bgm.loop = true;
        } else bgm.removeAttribute('src');
        updateViewer();
        paintFrame();
        $('status').textContent = 'リアルタイムプレビュー';
        playPreview();
    } catch (e) {
        if (token === generation) $('status').textContent = e.message;
    }
}
function seekVideo(t) {
    if (!playback || viewerMode !== 'video') return;
    position = Math.max(0, Math.min(playback.total, t));
    clock = performance.now() - position * 1000;
    paintFrame();
    syncBgm(true);
}
$('showStill').onclick = () => {
    stopPreview();
    viewerMode = 'still';
    updateViewer();
};
$('showVideo').onclick = startPreview;
$('previewPlay').onclick = () => playing ? stopPreview() : playPreview();
$('previewSeek').oninput = () => seekVideo(+$('previewSeek').value);
bgm.onloadedmetadata = () => syncBgm(true);
function overlap(i) {
    return 0;
}
function layout() {
    let t = 0;
    return clips.map((c, i) => {
        const start = t;
        t += seconds(c);
        return { start, end: start + seconds(c) };
    });
}
function pixelLayout() {
    let x = 0;
    const px = +$('zoom').value;
    return clips.map(c => {
        const width = Math.max(40, seconds(c) * px), start = x;
        x += width;
        return { start, width, end: x };
    });
}
function timeToX(t) {
    const l = layout(), p = pixelLayout();
    if (!l.length) return 0;
    const i = l.findIndex(a => t < a.end);
    if (i < 0) return p.at(-1).end;
    return p[i].start + p[i].width * Math.max(0, (t - l[i].start) / (l[i].end - l[i].start));
}
function seekTimeline(x) {
    const p = pixelLayout();
    if (!p.length) return;
    const i = Math.max(0, p.findIndex(a => x < a.end));
    const j = x >= p.at(-1).end ? p.length - 1 : i;
    const f = Math.max(0, Math.min(1, (x - p[j].start) / p[j].width));
    const sc = schedule(), cycle = playback ? Math.min(common().cycles - 1, Math.floor(indexAt(Math.min(playback.frames - 1, Math.floor(position * playback.fps))) / clips.length)) : 0, k = cycle * clips.length + j, start = k ? sc.ends[k - 1] : 0;
    seekVideo(start + (sc.ends[k] - start) * f);
    if (!playback) $('head').style.left = (p[j].start + p[j].width * f) + 'px';
}
function add(a) {
    clips.push({ id: a.id, name: a.name, duration: 0.1, fit: 'fit' });
    selected = clips.length - 1;
    invalidate();
    draw();
}
function refreshTransitionCards() {
    refreshTransitionCards.update?.();
}
function draw() {
    $('zoomValue').textContent = (+$('zoom').value / 45).toFixed(2) + '×';
    const times = layout(), pixels = pixelLayout(), total = times.at(-1)?.end || 0, px = +$('zoom').value;
    $('total').textContent = schedule().total.toFixed(2) + ' 秒（基準1周 ' + total.toFixed(2) + ' 秒）';
    $('track').style.width = Math.max($('scroll').clientWidth, (pixels.at(-1)?.end || 0) + 20) + 'px';
    $('ruler').replaceChildren();
    let lastTick = -Infinity;
    function tickLabel(t, x) {
        if (x - lastTick < 45) return;
        const s = document.createElement('span');
        s.style.left = x + 'px';
        s.textContent = Number(t.toFixed(3)) + 's';
        $('ruler').append(s);
        lastTick = x;
    }
    for (let i = 0; i < times.length; i++) {
        const a = times[i], b = pixels[i];
        tickLabel(a.start, b.start);
        const step = Math.max(.1, Math.ceil(60 / px * 10) / 10);
        for (let t = Math.ceil((a.start + 1e-8) / step) * step; t < a.end - 1e-8; t += step)tickLabel(t, b.start + b.width * (t - a.start) / (a.end - a.start));
    }
    if (pixels.length) tickLabel(total, pixels.at(-1).end);
    $('clips').replaceChildren();
    clips.forEach((c, i) => {
        const el = document.createElement('div');
        el.className = 'clip' + (i === selected ? ' active' : '');
        el.style.left = pixels[i].start + 'px';
        el.style.width = pixels[i].width + 'px';
        el.draggable = true;
        const im = new Image();
        im.src = src(c.id);
        const text = document.createElement('span');
        text.textContent = c.name + ' · ' + seconds(c).toFixed(3) + 's';
        el.append(im, text);
        if (overlap(i)) {
            const tr = document.createElement('div');
            tr.className = 'transition';
            tr.textContent = overlap(i).toFixed(1) + 's';
            el.append(tr)
        }
        const handle = document.createElement('div');
        handle.className = 'handle';
        el.append(handle);
        handle.onpointerdown = e => {
            e.stopPropagation();
            e.preventDefault();
            el.draggable = false;
            const x = e.clientX, old = c.duration;
            handle.setPointerCapture(e.pointerId);
            handle.onpointermove = ev => {
                c.duration = Math.max(1 / common().fps, Math.min(60, Math.round((old + (ev.clientX - x) / (Math.max(40, old * px) / old)) * common().fps) / common().fps));
                el.style.width = Math.max(40, seconds(c) * px) + 'px';
            };
            handle.onpointerup = () => {
                invalidate();
                draw()
            };
            handle.onpointercancel = () => {
                invalidate();
                draw()
            }
        };
        el.onclick = () => {
            selected = i;
            draw();
            seekVideo(i ? schedule().ends[i - 1] : 0);
            $('head').style.left = pixelLayout()[i].start + 'px'
        };
        el.ondragstart = e => e.dataTransfer.setData('text/plain', String(i));
        el.ondragover = e => e.preventDefault();
        el.ondrop = e => {
            e.preventDefault();
            const s = Number(e.dataTransfer.getData('text/plain'));
            if (Number.isInteger(s) && s >= 0 && s < clips.length) {
                clips.splice(i, 0, clips.splice(s, 1)[0]);
                selected = i;
                invalidate();
                draw()
            }
        };
        el.oncontextmenu = e => {
            e.preventDefault();
            openClipMenu(e, c);
        };
        $('clips').append(el)
    });
    $('music').textContent = audio ? '♫ ' + audio.name : 'BGMなし';
    const c = clips[selected];
    for (const k of ['duration', 'fit']) {
        $(k).disabled = !c;
        if (c) $(k).value = c[k]
    }
    randomControls();
    if (c) $('still').src = src(c.id); else $('still').removeAttribute('src');
    updateViewer();
}
async function upload(files) {
    const form = new FormData();
    for (const f of files) form.append('files', f);
    return api('upload', { method: 'POST', body: form });
}
let uploading = false;
async function importFiles(files, isAudio) {
    if (uploading) return;
    const valid = Array.from(files).filter(f => (isAudio ? /\.(mp3|wav|m4a|ogg|flac)$/i : /\.(png|jpe?g|webp|bmp)$/i).test(f.name));
    if (!valid.length) {
        $('status').textContent = '対応する素材ファイルを指定してください。';
        return;
    }
    if (isAudio && valid.length !== 1) {
        $('status').textContent = 'BGMは1ファイルずつ指定してください。';
        return;
    }
    uploading = true;
    try {
        const result = await upload(valid);
        if (isAudio) {
            const next = result.find(a => a.audio);
            if (!next) throw Error('BGMを読み込めませんでした。');
            audio = next;
            $('audio_start').value = 0;
            syncAudioPlayer();
            $('audioName').textContent = audio.name;
            invalidate();
            draw();
        } else {
            for (const a of result) {
                if (a.audio) continue;
                await measureAsset(a);
                assets.push(a);
                refreshSizes();
                appendAsset(a);
                add(a);
            }
        }
    } catch (e) {
        $('status').textContent = e.message;
    } finally {
        uploading = false;
    }
}
for (const [id, zone, isAudio] of [['files', 'imageDrop', false], ['audio', 'audioDrop', true]]) {
    const input = $(id), target = $(zone);
    input.onchange = () => {
        const files = Array.from(input.files);
        input.value = '';
        importFiles(files, isAudio);
    };
    target.ondragover = e => {
        if (!Array.from(e.dataTransfer.types).includes('Files')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        target.classList.add('dragOver');
    };
    target.ondragleave = e => {
        if (!target.contains(e.relatedTarget)) target.classList.remove('dragOver');
    };
    target.ondrop = e => {
        e.preventDefault();
        target.classList.remove('dragOver');
        importFiles(e.dataTransfer.files, isAudio);
    };
}
$('clearAudio').onclick = () => {
    audio = null;
    $('audio_start').value = 0;
    syncAudioPlayer();
    $('audioName').textContent = '';
    $('audio').value = '';
    invalidate();
    draw()
};
for (const k of ['duration', 'fit']) $(k).onchange = () => {
    if (!clips[selected]) return;
    let v = $(k).value;
    if (k === 'duration') v = Math.max(1 / common().fps, Math.min(60, +v || 0.1));
    if (k === 'transition_duration') v = Math.max(.1, Math.min(3, +v || .8));
    clips[selected][k] = v;
    invalidate();
    draw()
};
for (const [id, n] of [['left', -1], ['right', 1]]) $(id).onclick = () => {
    let j = selected + n;
    if (j >= 0 && j < clips.length) {
        [clips[j], clips[selected]] = [clips[selected], clips[j]];
        selected = j;
        invalidate();
        draw()
    }
};
$('remove').onclick = () => removeClip(clips[selected]);
$('zoom').oninput = () => {
    const offset = parseFloat($('head').style.left) || 0, relative = offset - $('scroll').scrollLeft;
    draw();
    if (playback) paintFrame(); else $('head').style.left = (pixelLayout()[selected]?.start || 0) + 'px';
    $('scroll').scrollLeft = Math.max(0, (parseFloat($('head').style.left) || 0) - relative);
    $('zoomValue').textContent = (+$('zoom').value / 45).toFixed(2) + '×';
};
for (const id of ['ratio', 'volume', 'encoder']) $(id).onchange = invalidate;
for (const id of ['fade_in', 'fade_out']) $(id).onchange = () => {
    $(id).value = Math.min(60, Math.max(0, Math.round((+$(id).value || 0) * 10) / 10));
    invalidate();
};
$('ruler').onpointerdown = e => {
    if (e.button !== 0) return;
    e.preventDefault();
    $('ruler').setPointerCapture(e.pointerId);
    seekTimeline(e.clientX - $('ruler').getBoundingClientRect().left);
};
$('ruler').onpointermove = e => {
    if ($('ruler').hasPointerCapture(e.pointerId)) seekTimeline(e.clientX - $('ruler').getBoundingClientRect().left);
};

async function render(preview = false) {
    if (busy || !clips.length) return;
    busy = true;
    $('preview').disabled = $('export').disabled = true;
    try {
        const snapshot = JSON.stringify({ ratio: $('ratio').value, encoder: $('encoder').value, preview, clips, assets, ...common(), audio: audio?.id, volume: +$('volume').value, audio_start: +$('audio_start').value, fade_in: +$('fade_in').value, fade_out: +$('fade_out').value });
        const generatedState = renderState();
        const { job } = await api('render', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: snapshot });
        while (true) {
            const s = await api('jobs/' + job);
            $('status').textContent = s.state + ' ' + (s.progress || 0) + '%';
            if (s.state === 'error' || s.state === 'missing') throw Error(s.error || 'ジョブが見つかりません');
            if (s.state === 'done') break;
            await new Promise(r => setTimeout(r, 500))
        }
        if (preview) {
            $('effectVideo').src = url('video/' + job);
            $('effectPreviewDialog').showModal();
            $('status').textContent = 'プレビュー生成完了';
            return;
        }
        if (!preview) {
            const a = document.createElement('a');
            a.download = (projectName || 'animation').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').slice(0, 100) + '_animation_' + localExportTimestamp_static_animation_editor_js() + '.mp4';
            a.href = url('download/' + job) + '?filename=' + encodeURIComponent(a.download);
            document.body.append(a);
            a.click();
            a.remove();
            $('status').textContent = 'MP4生成完了・ダウンロード開始';
            return;
        }
    } catch (e) {
        $('status').textContent = e.message
    } finally {
        busy = false;
        $('preview').disabled = $('export').disabled = false
    }
}
let menuClip = null, menuAsset = null;
function appendAsset(a) {
    const b = document.createElement('button'), im = new Image();
    im.src = src(a.id);
    b.append(im, document.createTextNode(a.name));
    b.onclick = () => add(a);
    b.oncontextmenu = e => {
        e.preventDefault();
        openClipMenu(e, null, a);
    };
    $('assets').append(b);
}
function removeAsset(a) {
    if (!a) return;
    const count = clips.filter(c => c.id === a.id).length;
    if (count && !confirm(`使用中のクリップ ${count} 件も削除しますか？`)) return;
    const previous = clips[selected], index = selected;
    clips = clips.filter(c => c.id !== a.id);
    assets = assets.filter(x => x.id !== a.id);
    selected = clips.includes(previous) ? clips.indexOf(previous) : Math.min(index, clips.length - 1);
    pictures.delete(a.id);
    $('assets').replaceChildren();
    assets.forEach(appendAsset);
    refreshSizes();
    closeClipMenu();
    invalidate();
    draw();
}

function closeClipMenu() {
    $('clipMenu').hidden = true;
    menuClip = null;
    menuAsset = null;
}
function removeClip(c) {
    const i = clips.indexOf(c);
    if (i < 0) return;
    clips.splice(i, 1);
    if (selected > i) selected--; else if (selected === i) selected = Math.min(i, clips.length - 1);
    closeClipMenu();
    invalidate();
    draw();
}
function openClipMenu(e, c, a = null) {
    menuClip = c;
    menuAsset = a;
    $('contextInpaint').hidden = !a;
    $('contextRemove').textContent = a ? '素材を削除' : 'クリップを削除';
    const m = $('clipMenu');
    m.hidden = false;
    m.style.left = Math.max(0, Math.min(e.clientX, innerWidth - m.offsetWidth)) + 'px';
    m.style.top = Math.max(0, Math.min(e.clientY, innerHeight - m.offsetHeight)) + 'px';
}
$('contextRemove').onclick = () => menuAsset ? removeAsset(menuAsset) : removeClip(menuClip);
document.addEventListener('pointerdown', e => {
    if (!$('clipMenu').contains(e.target)) closeClipMenu();
});
document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeClipMenu();
});
window.addEventListener('resize', closeClipMenu);
document.addEventListener('scroll', closeClipMenu, true);
$('duplicate').onclick = () => {
    if (clips[selected]) {
        clips.splice(selected + 1, 0, { ...clips[selected] });
        selected++;
        invalidate();
        draw();
    }
};
$('preview').onclick = startPreview;
$('export').onclick = () => render(false);
refreshSizes();
draw();

// Project management
let projectMode = 'save', projectName = '', projectNames = [];
const postProject = (action, data) => api('projects/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
function snapshotProject() {
    return { version: 1, ...common(), assets, clips, audio, ratio: $('ratio').value, encoder: $('encoder').value, volume: +$('volume').value, audio_start: +$('audio_start').value, fade_in: +$('fade_in').value, fade_out: +$('fade_out').value, zoom: +$('zoom').value };
}
async function restoreProject(s) {
    await Promise.all(s.assets.map(measureAsset));
    effects = { replace: false, drift: false, speed: 1, strength: 2, feather: 1, strokes: [], ...s.effects };
    syncEffects();
    invalidate();
    viewerMode = 'still';
    pictures.clear();
    updateViewer();
    for (const k of ['fps', 'cycles', 'blend', 'blurStrength']) $(k).value = s[k] ?? ({ fps: 30, cycles: 1, blend: 50, blurStrength: 25 })[k];
    for (const k of ['interpolate', 'blur']) $(k).checked = !!s[k];
    labels();
    assets = s.assets;
    timingSeed = s.timingSeed ?? crypto.getRandomValues(new Uint32Array(1))[0];
    clips = s.clips.map(c => ({ ...c, randomDuration: !!c.randomDuration, randomRange: c.randomRange ?? 30 }));
    audio = s.audio || null;
    selected = clips.length ? 0 : -1;
    refreshSizes(s.ratio || '');
    for (const k of ['encoder', 'volume', 'zoom']) $(k).value = s[k];
    $('audio_start').max = '86400';
    for (const k of ['fade_in', 'fade_out', 'audio_start']) $(k).value = s[k] ?? 0;
    syncAudioPlayer();
    $('assets').replaceChildren();
    for (const a of assets) {
        appendAsset(a);
    }
    $('audioName').textContent = audio?.name || '';
    $('audio').value = '';
    $('files').value = '';
    $('head').style.left = '0px';
    draw();
}
async function showProjects(mode) {
    if (busy) {
        $('status').textContent = '動画生成中はプロジェクト操作できません。';
        return;
    }
    try {
        projectMode = mode;
        projectNames = (await api('projects')).projects;
        $('projectTitle').textContent = { save: 'プロジェクトを保存', open: 'プロジェクトを開く', delete: 'プロジェクトを削除' }[mode];
        $('projectName').hidden = mode !== 'save';
        $('projectName').value = projectName;
        $('projectList').replaceChildren(...projectNames.map(n => new Option(n, n)));
        $('projectList').selectedIndex = -1;
        $('projectError').textContent = '';
        $('projectConfirm').textContent = { save: '保存', open: '開く', delete: '削除' }[mode];
        $('projectDialog').showModal();
    } catch (e) {
        $('status').textContent = e.message;
    }
}
$('saveProject').onclick = () => showProjects('save');
$('openProject').onclick = () => showProjects('open');
$('deleteProject').onclick = () => showProjects('delete');
$('projectList').onchange = () => {
    if (projectMode === 'save') $('projectName').value = $('projectList').value;
};
$('projectCancel').onclick = () => $('projectDialog').close();
$('projectConfirm').onclick = async () => {
    const name = projectMode === 'save' ? $('projectName').value.trim() : $('projectList').value;
    if (!name) {
        $('projectError').textContent = 'プロジェクト名を指定してください。';
        return;
    }
    $('projectConfirm').disabled = $('projectCancel').disabled = true;
    try {
        if (projectMode === 'save') {
            const overwrite = projectNames.includes(name);
            if (overwrite && !confirm('上書き保存しますか？')) return;
            await postProject('save', { name, state: snapshotProject(), overwrite });
            projectName = name;
        } else if (projectMode === 'open') {
            if ((clips.length || assets.length || audio) && !confirm('現在の編集内容を置き換えますか？ 未保存の変更は失われます。')) return;
            const { state } = await postProject('open', { name });
            await restoreProject(state);
            projectName = name;
        } else {
            if (!confirm('「' + name + '」をごみ箱に移動しますか？')) return;
            await postProject('delete', { name });
            if (projectName === name) projectName = '';
        }
        $('status').textContent = name + '：' + { save: '保存完了', open: '読み込み完了', delete: '削除完了' }[projectMode];
        $('projectDialog').close();
    } catch (e) {
        $('projectError').textContent = e.message;
    } finally {
        $('projectConfirm').disabled = $('projectCancel').disabled = false;
    }
};
$('projectDialog').addEventListener('cancel', e => {
    if ($('projectConfirm').disabled) e.preventDefault();
});

const audioPlayer = $('audioPlayer'), audioStart = $('audio_start');
function normalizeAudioStart() {
    const max = Number.isFinite(audioPlayer.duration) ? Math.max(0, Math.ceil(audioPlayer.duration * 10) / 10 - .1) : 86400;
    const value = Number(audioStart.value) || 0;
    audioStart.max = String(max);
    audioStart.value = Math.min(max, Math.max(0, Math.round(value * 10) / 10)).toFixed(1);
    updateAudioTimeLabels();
}
function syncAudioPlayer() {
    audioPlayer.pause();
    audioStart.max = '86400';
    $('audioPreview').hidden = !audio;
    audioStart.disabled = true;
    updateAudioTimeLabels();
    if (audio) audioPlayer.src = src(audio.id); else audioPlayer.removeAttribute('src');
    audioPlayer.volume = Math.min(1, Math.max(0, +$('volume').value));
    audioPlayer.load();
}
audioPlayer.addEventListener('loadedmetadata', () => {
    normalizeAudioStart();
    audioStart.disabled = !audio;
    invalidate();
});
audioStart.addEventListener('change', () => {
    normalizeAudioStart();
    if (Number.isFinite(audioPlayer.duration)) audioPlayer.currentTime = +audioStart.value;
    invalidate();
});
$('audioFromStart').onclick = () => {
    if (!audio || !Number.isFinite(audioPlayer.duration)) return;
    normalizeAudioStart();
    invalidate();
    audioPlayer.currentTime = +audioStart.value;
    audioPlayer.play().catch(e => {
        $('status').textContent = e.message;
    });
};
$('audioUsePosition').onclick = () => {
    if (!audio || !Number.isFinite(audioPlayer.duration)) return;
    audioStart.value = audioPlayer.currentTime;
    normalizeAudioStart();
    invalidate();
};
$('volume').addEventListener('input', () => {
    audioPlayer.volume = Math.min(1, Math.max(0, +$('volume').value));
});
audioPlayer.addEventListener('play', stopPreview);

function updateAudioTimeLabels() {
    for (const k of ['audio_start', 'fade_in', 'fade_out']) $(k + '_value').textContent = (+$(k).value).toFixed(1) + ' 秒';
}
for (const k of ['audio_start', 'fade_in', 'fade_out']) $(k).addEventListener('input', updateAudioTimeLabels);
updateAudioTimeLabels();

function effectLabels() {
    for (const id of ['effectRadius', 'effectSpeed', 'effectStrength', 'effectFeather']) $(id + 'Value').textContent = Number($(id).value).toFixed(id === 'effectRadius' ? 0 : 1);
}
$('effectRadius').oninput = effectLabels;
const ec = $('effectCanvas'), eg = ec.getContext('2d');
let effectBase = null, stroke = null;
function syncEffects() {
    effects.strokes = effects.strokes.flatMap(s => s.mode === 'erase' ? [{ ...s, mode: 'erase_replace' }, { ...s, mode: 'erase_drift' }] : [s]);
    for (const s of effects.strokes) if (s.mode === 'motion') {
        s.speed ??= effects.speed;
        s.strength ??= effects.strength;
    }
    $('replaceEnabled').checked = effects.replace;
    $('driftEnabled').checked = effects.drift;
    for (const [id, k] of [['effectSpeed', 'speed'], ['effectStrength', 'strength'], ['effectFeather', 'feather']]) $(id).value = effects[k];
    effectLabels();
}
let editKind = 'replace', toolMode = 'replace';
function relevant(s) {
    return editKind === 'replace' ? ['replace', 'erase', 'erase_replace'].includes(s.mode) : ['motion', 'freeze', 'erase', 'erase_drift'].includes(s.mode);
}
function setTool(mode) {
    toolMode = mode;
    for (const b of document.querySelectorAll('[data-effect-tool]')) {
        b.hidden = !(b.dataset.effectTool === 'erase' || (editKind === 'replace' ? b.dataset.effectTool === 'replace' : b.dataset.effectTool !== 'replace'));
        b.setAttribute('aria-pressed', String(b.dataset.effectTool === mode));
    }
    for (const id of ['effectSpeed', 'effectStrength']) $(id).closest('label').hidden = mode !== 'motion';
    $('effectFeather').closest('label').hidden = editKind !== 'replace';
}
function redrawEffects() {
    if (!effectBase) return;
    const w = ec.width, h = ec.height;
    eg.clearRect(0, 0, w, h);
    eg.drawImage(effectBase, 0, 0, w, h);
    const overlay = document.createElement('canvas');
    overlay.width = w;
    overlay.height = h;
    const g = overlay.getContext('2d');
    const vectors = document.createElement('canvas');
    vectors.width = w;
    vectors.height = h;
    const vg = vectors.getContext('2d', { willReadFrequently: true });
    function paint(g, s, color, erase = false) {
        const pts = s.points.map(([x, y]) => [x * w, y * h]);
        g.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
        g.strokeStyle = g.fillStyle = color;
        g.lineWidth = s.radius * Math.min(w, h) * 2;
        g.lineCap = g.lineJoin = 'round';
        g.beginPath();
        g.moveTo(...pts[0]);
        for (const p of pts) g.lineTo(...p);
        g.stroke();
        g.beginPath();
        g.arc(...pts[0], g.lineWidth / 2, 0, Math.PI * 2);
        g.fill();
    }
    for (const s of effects.strokes) {
        if (!relevant(s)) continue;
        const erase = s.mode.startsWith('erase');
        if (s.mode === 'motion') {
            const [x, y] = s.points[0], [a, b] = s.points.at(-1), angle = Math.atan2((b - y) * h, (a - x) * w);
            if (x === a && y === b) continue;
            paint(vg, s, `rgb(${Math.round(128 + 127 * Math.cos(angle))},${Math.round(128 + 127 * Math.sin(angle))},0)`);
        } else if (erase) paint(vg, s, '#000', true);
        paint(g, s, { replace: '#ff5555', motion: '#ffcf40', freeze: '#40aaff' }[s.mode] || '#000', erase);
    }
    eg.globalAlpha = .45;
    eg.drawImage(overlay, 0, 0);
    eg.globalAlpha = 1;
    if (editKind === 'replace') return;
    // Draw complete direction glyphs from surviving motion pixels, never erase arrowheads as raster art.
    const data = vg.getImageData(0, 0, w, h).data;
    eg.strokeStyle = '#fff';
    eg.lineWidth = 1.8;
    eg.lineCap = 'round';
    const step = 24;
    for (let y = 0; y < h; y += step)for (let x = 0; x < w; x += step) {
        let best = -1, bx = 0, by = 0, dist = Infinity;
        for (let yy = y; yy < Math.min(h, y + step); yy++)for (let xx = x; xx < Math.min(w, x + step); xx++) {
            const i = (yy * w + xx) * 4;
            if (data[i + 3] < 128) continue;
            const d = (xx - x - step / 2) ** 2 + (yy - y - step / 2) ** 2;
            if (d < dist) {
                best = i;
                bx = xx;
                by = yy;
                dist = d;
            }
        }
        if (best < 0) continue;
        const angle = Math.atan2(data[best + 1] - 128, data[best] - 128), a = bx + 6 * Math.cos(angle), b = by + 6 * Math.sin(angle);
        eg.beginPath();
        eg.moveTo(bx - 6 * Math.cos(angle), by - 6 * Math.sin(angle));
        eg.lineTo(a, b);
        for (const d of [-.6, .6]) {
            eg.moveTo(a, b);
            eg.lineTo(a - 5 * Math.cos(angle + d), b - 5 * Math.sin(angle + d));
        }
        eg.stroke();
    }
}
async function openEffects(kind) {
    if (!clips.length) return;
    try {
        const im = await imageFor(clips[0].id), [w, h] = outputSize(), scale = Math.min(1, 800 / Math.max(w, h));
        ec.width = Math.round(w * scale);
        ec.height = Math.round(h * scale);
        effectBase = document.createElement('canvas');
        effectBase.width = ec.width;
        effectBase.height = ec.height;
        const g = effectBase.getContext('2d');
        g.fillStyle = '#000';
        g.fillRect(0, 0, ec.width, ec.height);
        function paint(cover) {
            const z = (cover ? Math.max : Math.min)(ec.width / im.width, ec.height / im.height);
            g.drawImage(im, (ec.width - im.width * z) / 2, (ec.height - im.height * z) / 2, im.width * z, im.height * z);
        }
        if (clips[0].fit === 'blur') {
            g.filter = `blur(${18 * scale}px)`;
            paint(true);
            g.filter = 'none';
        }
        paint(clips[0].fit === 'fill');
        editKind = kind;
        $('effectTitle').textContent = kind === 'replace' ? '差し替えマスク編集' : 'ドリフト編集';
        setTool(kind === 'replace' ? 'replace' : 'motion');
        syncEffects();
        redrawEffects();
        $('effectsDialog').showModal();
        resetEffectView();
    } catch (e) {
        $('status').textContent = e.message;
    }
}
;
$('editMask').onclick = () => openEffects('replace');
$('editDrift').onclick = () => openEffects('drift');
for (const b of document.querySelectorAll('[data-effect-tool]')) b.onclick = () => setTool(b.dataset.effectTool);
function effectPoint(e) {
    const r = ec.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))];
}
const effectViewport = $('effectViewport'), brushCursor = $('effectBrushCursor');
let effectZoom = 1, effectX = 0, effectY = 0, effectGesture = null;
function effectViewSize() {
    const w = effectViewport.clientWidth, h = effectViewport.clientHeight;
    const fit = Math.min(w / ec.width, h / ec.height, 1);
    return { w, h, bw: ec.width * fit, bh: ec.height * fit };
}
function applyEffectView() {
    const { w, h, bw, bh } = effectViewSize(), dw = bw * effectZoom, dh = bh * effectZoom;
    const limitX = Math.max(0, (dw - w) / 2), limitY = Math.max(0, (dh - h) / 2);
    effectX = Math.max(-limitX, Math.min(limitX, effectX));
    effectY = Math.max(-limitY, Math.min(limitY, effectY));
    ec.style.width = dw + 'px';
    ec.style.height = dh + 'px';
    ec.style.left = ((w - dw) / 2 + effectX) + 'px';
    ec.style.top = ((h - dh) / 2 + effectY) + 'px';
    $('effectZoomValue').textContent = Math.round(effectZoom * 100) + '%';
}
function resetEffectView() {
    effectZoom = 1;
    effectX = effectY = 0;
    brushCursor.hidden = true;
    applyEffectView();
}
$('effectZoomReset').onclick = resetEffectView;
function showEffectBrush(e) {
    const r = ec.getBoundingClientRect(), v = effectViewport.getBoundingClientRect();
    if (effectGesture?.pan || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
        brushCursor.hidden = true;
        return;
    }
    const d = 2 * (+$('effectRadius').value / 100) * Math.min(r.width, r.height);
    brushCursor.style.width = brushCursor.style.height = d + 'px';
    brushCursor.style.left = (e.clientX - v.left - effectViewport.clientLeft) + 'px';
    brushCursor.style.top = (e.clientY - v.top - effectViewport.clientTop) + 'px';
    brushCursor.hidden = false;
}
effectViewport.addEventListener('wheel', e => {
    e.preventDefault();
    if (effectGesture) return;
    const r = effectViewport.getBoundingClientRect(), { w, h } = effectViewSize(), x = e.clientX - r.left - effectViewport.clientLeft - w / 2, y = e.clientY - r.top - effectViewport.clientTop - h / 2;
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? h : 1), next = Math.max(1, Math.min(8, effectZoom * Math.exp(-delta * .002)));
    const k = next / effectZoom;
    effectX = x - (x - effectX) * k;
    effectY = y - (y - effectY) * k;
    effectZoom = next;
    applyEffectView();
    showEffectBrush(e);
}, { passive: false });
effectViewport.oncontextmenu = e => e.preventDefault();
effectViewport.onpointerdown = e => {
    if (effectGesture) return;
    if (e.button === 2) {
        e.preventDefault();
        effectGesture = { id: e.pointerId, pan: true, x: e.clientX, y: e.clientY };
        effectViewport.setPointerCapture(e.pointerId);
        effectViewport.classList.add('panning');
        brushCursor.hidden = true;
        return;
    }
    if (e.button !== 0 || e.target !== ec || effects.strokes.length >= 3000) return;
    e.preventDefault();
    effectGesture = { id: e.pointerId, pan: false };
    effectViewport.setPointerCapture(e.pointerId);
    stroke = { mode: toolMode === 'erase' ? (editKind === 'replace' ? 'erase_replace' : 'erase_drift') : toolMode, radius: +$('effectRadius').value / 100, points: [effectPoint(e)] };
    if (stroke.mode === 'motion') {
        stroke.speed = effects.speed;
        stroke.strength = effects.strength;
    }
    effects.strokes.push(stroke);
    redrawEffects();
    showEffectBrush(e);
};
effectViewport.onpointermove = e => {
    if (effectGesture && effectGesture.id !== e.pointerId) return;
    if (effectGesture?.pan) {
        effectX += e.clientX - effectGesture.x;
        effectY += e.clientY - effectGesture.y;
        effectGesture.x = e.clientX;
        effectGesture.y = e.clientY;
        applyEffectView();
        return;
    }
    if (stroke) {
        if (stroke.points.length < 4000) stroke.points.push(effectPoint(e));
        redrawEffects();
    }
    showEffectBrush(e);
};
function finishEffectGesture(e) {
    if (!effectGesture || effectGesture.id !== e.pointerId) return;
    effectGesture = null;
    effectViewport.classList.remove('panning');
    if (stroke) {
        stroke = null;
        invalidate();
    }
    if (effectViewport.hasPointerCapture(e.pointerId)) effectViewport.releasePointerCapture(e.pointerId);
    brushCursor.hidden = true;
}
effectViewport.onpointerup = effectViewport.onpointercancel = effectViewport.onlostpointercapture = finishEffectGesture;
effectViewport.onpointerleave = () => {
    brushCursor.hidden = true;
};
new ResizeObserver(() => {
    if ($('effectsDialog').open) {
        applyEffectView();
        brushCursor.hidden = true;
    }
}).observe(effectViewport);
$('effectsDialog').addEventListener('close', () => {
    if (effectGesture) finishEffectGesture({ pointerId: effectGesture.id });
    brushCursor.hidden = true;
});
$('effectUndo').onclick = () => {
    const i = effects.strokes.findLastIndex(s => relevant(s) && s.mode !== 'erase');
    if (i >= 0) effects.strokes.splice(i, 1);
    redrawEffects();
    invalidate();
};
$('effectClear').onclick = () => {
    effects.strokes = effects.strokes.filter(s => !relevant(s) || s.mode === 'erase');
    redrawEffects();
    invalidate();
};
$('effectDone').onclick = () => $('effectsDialog').close();
for (const [id, k] of [['replaceEnabled', 'replace'], ['driftEnabled', 'drift']]) $(id).onchange = () => {
    effects[k] = $(id).checked;
    invalidate();
};
for (const [id, k] of [['effectSpeed', 'speed'], ['effectStrength', 'strength'], ['effectFeather', 'feather']]) $(id).oninput = () => {
    effects[k] = +$(id).value;
    effectLabels();
    if (k === 'feather') invalidate();
};
$('effectPreviewClose').onclick = () => $('effectPreviewDialog').close();
$('effectPreviewDialog').onclose = () => {
    $('effectVideo').pause();
    $('effectVideo').removeAttribute('src');
    $('effectVideo').load();
};
syncEffects();

// ページ離脱時の確認ダイアログ（文字入れと同じ動作）
window.addEventListener("beforeunload", event => {
    event.preventDefault();
    event.returnValue = true;
});

$('contextInpaint').onclick = async () => {
    const a = menuAsset;
    closeClipMenu();
    if (!a || busy || uploading) return;
    try {
        await AnimationInpaint.open(src(a.id), async (blob, index) => {
            const name = `${a.name.replace(/\.[^.]+$/, '')}_差分${String(index).padStart(2, '0')}.png`;
            const result = await upload([new File([blob], name, { type: 'image/png' })]);
            const next = result[0];
            if (!next) throw Error('素材の登録に失敗しました。');
            await measureAsset(next);
            assets.push(next);
            appendAsset(next);
            refreshSizes();
            draw();
            $('status').textContent = '差分画像を追加しました。';
        });
    } catch (e) {
        $('status').textContent = e.message;
    }
};

function localExportTimestamp_static_animation_editor_js() {
    const now = new Date();
    const pad = (value, width = 2) => String(value).padStart(width, '0');
    return `${pad(now.getFullYear(), 4)}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}_${pad(now.getMilliseconds(), 3)}`;
}
