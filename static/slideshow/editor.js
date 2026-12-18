'use strict';
const $ = id => document.getElementById(id), base = new URL('./', location.href);
let assets = [], clips = [], selected = -1, audio = null, busy = false, dirty = true, viewerMode = "still", videoSnapshot = null;
const url = (path) => new URL(path, base).href, src = id => url('assets/' + encodeURIComponent(id));
const thumb = id => src(/\.mp4$/i.test(id) ? id + '.jpg' : id);
const motionGroups = { "基本カメラワーク": { "none": "なし", "zoom_in": "ズームイン", "zoom_out": "ズームアウト", "pan_left": "左へパン", "pan_right": "右へパン", "pan_up": "上へパン", "pan_down": "下へパン", "pan_ul": "左上へパン", "pan_ur": "右上へパン", "pan_dl": "左下へパン", "pan_dr": "右下へパン", "ken_burns": "ケン・バーンズ" }, "動きのある演出": { "float": "フローティング", "swing": "スイング", "rotation": "ローテーション", "pulse": "パルス", "shake": "シェイク", "bounce": "バウンド", "sway": "スウェイ", "orbit": "円運動", "handheld": "手持ちカメラ", "breathe": "呼吸" }, "インパクト演出": { "fast_in": "急速ズームイン", "fast_out": "急速ズームアウト", "zoom_bounce": "ズームバウンス", "spin_zoom": "回転ズーム", "slide_in": "スライドイン", "slide_out": "スライドアウト", "impact": "衝撃", "dolly": "ドリー風ズーム" } }, transitions = { none: 'なし', fade: 'フェード', slideleft: '左スライド', slideright: '右スライド', wipeleft: '左ワイプ', wiperight: '右ワイプ', circleopen: '円形', dissolve: 'ディゾルブ', pixelize: 'ピクセル' };
for (const [label, items] of Object.entries(motionGroups)) {
    const group = document.createElement("optgroup");
    group.label = label;
    for (const [v, name] of Object.entries(items)) group.append(new Option(name, v));
    $("motion").append(group);
}
for (const [v, label] of Object.entries(transitions)) $("transition").add(new Option(label, v));
const motionDefaults = { strength: 30, motion_duration: 5, ease: "linear", repeat: false };
// Physical amount controls; normalized strength is retained for project compatibility.
const motionUI = {
    zoom_in: ['最終拡大率', a => 100 + 200 * a / 3],
    zoom_out: ['開始拡大率', a => 100 + 200 * a / 3],
    ken_burns: ['最終拡大率', a => 100 + 100 * a],
    float: ['上下移動幅', a => 100 * (1 - 1 / (1 + 2 * a / 3))],
    sway: ['左右移動幅', a => 100 * (1 - 1 / (1 + 2 * a / 3))],
    orbit: ['移動範囲（直径）', a => 100 * (1 - 1 / (1 + 2 * a / 3))],
    bounce: ['上下移動幅', a => 100 * (1 - 1 / (1 + 2 * a / 3))],
    shake: ['最大振動幅（片側）', a => 45 * (1 - 1 / (1 + 2 * a / 3))],
    handheld: ['最大振動幅（片側）', a => 45 * (1 - 1 / (1 + 2 * a / 3))],
    impact: ['初期振動幅の上限（片側）', a => 45 * (1 - 1 / (1 + 2 * a / 3))],
    swing: ['最大傾斜角度', a => a * .35 * 180 / Math.PI, '°'],
    rotation: ['回転角度', a => 360 * a, '°'],
    pulse: ['最大拡大率', a => 100 + 200 * a / 3],
    breathe: ['最大拡大率', a => 100 + 50 * a / 3],
    fast_in: ['最終拡大率', a => 100 + 200 * a / 3],
    fast_out: ['開始拡大率', a => 100 + 200 * a / 3],
    zoom_bounce: ['停止時の拡大率', a => 100 + 200 * a / 3],
    spin_zoom: ['最終拡大率', a => 100 + 200 * a / 3],
    slide_in: ['開始位置の移動距離', a => 100 * a],
    slide_out: ['終了位置の移動距離', a => 100 * a],
    dolly: ['最終拡大率', a => 100 + 200 * a / 3]
};
for (const m of Object.keys(motionGroups['基本カメラワーク'])) {
    if (m.startsWith('pan_')) motionUI[m] = ['移動幅（各軸）', a => 100 * (1 - 1 / (1 + 2 * a / 3))];
}
const cyclic = new Set(['float', 'sway', 'orbit', 'bounce', 'shake', 'handheld', 'swing', 'pulse', 'breathe']);
function amountToStrength(spec, value) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (spec[1](mid) < value) lo = mid; else hi = mid;
    }
    return (lo + hi) * 50;
}
function configureAmount(c) {
    const spec = motionUI[c?.motion];
    if (!spec) return;
    const el = $('strength');
    el.min = Math.ceil(spec[1](0));
    el.max = Math.round(spec[1](1));
    el.step = 1;
    el.value = Math.round(spec[1](c.strength / 100));
}
function migrateClip(c) {
    const old = { ...motionDefaults, ...c };
    if (c.motion_duration == null) {
        const fast = ['fast_in', 'fast_out'].includes(c.motion);
        old.motion_duration = Math.max(.1, Math.round(Math.max(1, Math.round(c.duration * 30) - 1) / 30 * 50 / (c.speed || 50) / (fast ? 4 : 1) * 10) / 10);
    }
    delete old.speed;
    return old;
}
function updateMotionUI() {
    const c = clips[selected], m = c?.motion, spec = motionUI[m];
    for (const id of ['strengthRow', 'speedRow', 'easeRow', 'repeatRow', 'motionHint']) $(id).hidden = !spec;
    if (!spec) return;
    const a = amountToStrength(spec, +$('strength').value) / 100;
    const period = +$('motion_duration').value, time = period;
    const format = n => n.toFixed(1);
    $('strengthLabel').textContent = spec[0];
    $('strengthValue').textContent = $('strength').value + (spec[2] || '%');
    $('speedLabel').textContent = cyclic.has(m) ? '周期' : '動作時間';
    $('speedValue').textContent = format(time) + ' 秒';
    const hints = [];
    if (m === 'rotation') hints.push('設定角度まで ' + format(period) + ' 秒（時計回り）。');
    if (m === 'spin_zoom') hints.push('回転角度 ' + Math.round(a * .35 * 180 / Math.PI) + '°（拡大率と連動）。');
    if (m === 'handheld') hints.push('傾斜角度の上限 ' + Math.round(a * .06 * 180 / Math.PI) + '°（移動幅と連動）。');
    if (m === 'ken_burns') hints.push('開始拡大率 ' + Math.round(100 + 100 * a / 3) + '%。');
    if (m === 'zoom_bounce') hints.push('途中で停止時の拡大率を超えてから戻ります。');
    if (m.startsWith('pan_') || ['float', 'sway', 'orbit', 'bounce', 'shake', 'handheld', 'impact'].includes(m)) hints.push('移動幅は拡大後の画像寸法に対する割合。');
    if (m.startsWith('slide_')) hints.push('画面幅に対する移動距離。');
    if (m === 'bounce') hints.push('1周期に2回バウンドします。');
    if (['shake', 'handheld', 'impact'].includes(m)) hints.push('周期内に複数回振動します。');
    if (time > c.duration) hints.push('クリップ終了までに動作が完了しません。');
    if (!$('repeat').checked && time < c.duration) hints.push('動作完了後、' + format(c.duration - time) + ' 秒間静止します。');
    $('motionHint').textContent = hints.join(' ');
}
async function api(path, options) {
    const r = await fetch(url(path), options);
    const d = await r.json();
    if (!r.ok) throw Error(d.error || r.statusText);
    return d;
}
function renderState() {
    return JSON.stringify({ ratio: $('ratio').value, clips: clips.map((c, i) => ({ ...c, transition_duration: overlap(i) || .1 })), audio: audio?.id, volume: +$('volume').value, audio_start: +$('audio_start').value, fade_in: +$('fade_in').value, fade_out: +$('fade_out').value });
}
function updateViewer() {
    const hasVideo = videoSnapshot !== null;
    dirty = !hasVideo || videoSnapshot !== renderState();
    if (!hasVideo) viewerMode = 'still';
    const showing = viewerMode === 'video';
    const [rw, rh] = $('ratio').value.split('_')[0].split(':').map(Number);
    $('still').style.aspectRatio = `${rw} / ${rh}`;
    $('still').style.setProperty('--frame-ratio', rw / rh);
    $('still').style.objectFit = clips[selected]?.fit === 'fill' ? 'cover' : 'contain';
    if (!showing) $('video').pause();
    $('video').hidden = !showing;
    $('still').hidden = showing;
    $('showStill').setAttribute('aria-pressed', String(!showing));
    $('showVideo').setAttribute('aria-pressed', String(showing));
    $('showVideo').disabled = !hasVideo;
    $('previewWarning').hidden = !(showing && dirty);
}
function invalidate() {
    updateViewer();
}
$('showStill').onclick = () => {
    viewerMode = 'still';
    updateViewer();
};
$('showVideo').onclick = () => {
    if (videoSnapshot !== null) {
        viewerMode = 'video';
        updateViewer();
    }
};
function seekVideo(t) {
    const v = $('video');
    if (!v.hidden && !dirty && Number.isFinite(v.duration)) v.currentTime = Math.min(v.duration, Math.max(0, t));
}

function overlap(i) {
    const c = clips[i];
    return i < clips.length - 1 && c.transition !== 'none' ? Math.min(c.transition_duration, c.duration / 2, clips[i + 1].duration / 2) : 0;
}
function layout() {
    let t = 0;
    return clips.map((c, i) => {
        const start = t;
        t += c.duration - overlap(i);
        return { start, end: start + c.duration };
    });
}
function add(a) {
    clips.push({ ...motionDefaults, id: a.id, name: a.name, duration: a.video ? Math.max(1, Math.min(60, a.video_duration)) : 5, ...(a.video ? { video: true, video_duration: a.video_duration, video_start: 0, video_end: a.video_duration } : {}), fit: 'blur', motion: 'zoom_in', transition: 'fade', transition_duration: .8 });
    selected = clips.length - 1;
    invalidate();
    draw();
}
function refreshTransitionCards() {
    refreshTransitionCards.update?.();
}
function draw() {
    $('zoomValue').textContent = (+$('zoom').value / 45).toFixed(2) + '×';
    const times = layout(), total = times.at(-1)?.end || 0, px = +$('zoom').value;
    $('total').textContent = total.toFixed(2) + ' 秒';
    $('track').style.width = Math.max($('scroll').clientWidth, total * px + 20) + 'px';
    $('ruler').replaceChildren();
    for (let t = 0; t <= total; t += Math.max(.1, Math.ceil(60 / px * 10) / 10)) {
        const s = document.createElement('span');
        s.style.left = t * px + 'px';
        s.textContent = Number(t.toFixed(2)) + 's';
        $('ruler').append(s)
    }
    $('clips').replaceChildren();
    clips.forEach((c, i) => {
        const el = document.createElement('div');
        el.className = 'clip' + (i === selected ? ' active' : '');
        el.style.left = times[i].start * px + 'px';
        el.style.width = c.duration * px + 'px';
        el.draggable = true;
        const im = new Image();
        im.src = thumb(c.id);
        const text = document.createElement('span');
        text.textContent = c.name + ' · ' + c.duration.toFixed(1) + 's';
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
                c.duration = Math.max(1, Math.min(60, Math.round((old + (ev.clientX - x) / px) * 10) / 10));
                el.style.width = c.duration * px + 'px';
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
            seekVideo(times[i].start);
            $('head').style.left = times[i].start * px + 'px'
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
    for (const k of ['duration', 'fit', 'motion', 'transition', 'transition_duration']) {
        $(k).disabled = !c;
        if (c) $(k).value = c[k]
    }
    for (const k of Object.keys(motionDefaults)) {
        const el = $(k);
        el.disabled = !c || c.motion === 'none';
        const v = c?.[k] ?? motionDefaults[k];
        if (k === 'motion_duration') el.max = Math.max(60, v);
        if (k === 'repeat') el.checked = v; else el.value = v;
    }
    configureAmount(c);
    updateMotionUI();
    if (c) $('still').src = thumb(c.id); else $('still').removeAttribute('src');
    updateViewer();
    refreshTransitionCards();
    updateVideoSettings();
}
async function upload(files) {
    const form = new FormData();
    for (const f of files) form.append('files', f);
    return api('upload', { method: 'POST', body: form });
}
let uploading = false;
async function importFiles(files, isAudio) {
    if (uploading) return;
    const valid = Array.from(files).filter(f => (isAudio ? /\.(mp3|wav|m4a|ogg|flac)$/i : /\.(png|jpe?g|webp|bmp|mp4)$/i).test(f.name));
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
                assets.push(a);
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
for (const k of ['duration', 'fit', 'motion', 'transition', 'transition_duration']) $(k).onchange = () => {
    if (!clips[selected]) return;
    let v = $(k).value;
    if (k === 'duration') v = Math.max(1, Math.min(60, +v || 5));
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
    const v = $('video'), old = parseFloat($('head').style.left) || 0, relative = old - $('scroll').scrollLeft;
    draw();
    const t = !v.hidden && !dirty ? v.currentTime : (layout()[selected]?.start || 0);
    $('head').style.left = t * +$('zoom').value + 'px';
    $('scroll').scrollLeft = Math.max(0, t * +$('zoom').value - relative);
};
for (const id of ['ratio', 'volume', 'encoder']) $(id).onchange = invalidate;
for (const id of ['fade_in', 'fade_out']) $(id).onchange = () => {
    $(id).value = Math.min(60, Math.max(0, Math.round((+$(id).value || 0) * 10) / 10));
    invalidate();
};
$('video').ontimeupdate = () => {
    if (!$('video').hidden && !dirty) $('head').style.left = $('video').currentTime * +$('zoom').value + 'px'
};
$('ruler').onclick = e => {
    seekVideo((e.clientX - $('ruler').getBoundingClientRect().left) / +$('zoom').value)
};
async function render(preview) {
    if (busy || !clips.length) return;
    busy = true;
    $('preview').disabled = $('export').disabled = true;
    try {
        const snapshot = JSON.stringify({ ratio: $('ratio').value, encoder: $('encoder').value, preview, clips: clips.map((c, i) => ({ ...c, transition_duration: overlap(i) || .1 })), audio: audio?.id, volume: +$('volume').value, audio_start: +$('audio_start').value, fade_in: +$('fade_in').value, fade_out: +$('fade_out').value });
        const generatedState = renderState();
        const { job } = await api('render', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: snapshot });
        while (true) {
            const s = await api('jobs/' + job);
            $('status').textContent = s.state + ' ' + (s.progress || 0) + '%';
            if (s.state === 'error' || s.state === 'missing') throw Error(s.error || 'ジョブが見つかりません');
            if (s.state === 'done') break;
            await new Promise(r => setTimeout(r, 500))
        }
        if (!preview) {
            const a = document.createElement('a');
            a.download = (projectName || 'slideshow').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').slice(0, 100) + '_slideshow_' + localExportTimestamp_static_slideshow_editor_js() + '.mp4';
            a.href = url('download/' + job) + '?filename=' + encodeURIComponent(a.download);
            document.body.append(a);
            a.click();
            a.remove();
            $('status').textContent = 'MP4生成完了・ダウンロード開始';
            return;
        }
        const v = url('video/' + job);
        videoSnapshot = generatedState;
        $('video').src = v;
        viewerMode = 'video';
        updateViewer();
        $('audioPlayer').pause();
        $('video').play().catch(() => { });
        $('status').textContent = dirty ? '生成完了（編集中に設定が変更されました）' : '生成完了';
    } catch (e) {
        $('status').textContent = e.message
    } finally {
        busy = false;
        $('preview').disabled = $('export').disabled = false
    }
}
for (const k of Object.keys(motionDefaults)) {
    const el = $(k);
    el.onchange = () => {
        if (!clips[selected]) return;
        clips[selected][k] = k === 'repeat' ? el.checked : k === 'ease' ? el.value : k === 'strength' ? amountToStrength(motionUI[clips[selected].motion], +el.value) : +el.value;
        invalidate();
        draw();
    };
    if (k === 'strength' || k === 'motion_duration') el.oninput = updateMotionUI;
}
let menuClip = null, menuAsset = null;
function appendAsset(a) {
    const b = document.createElement('button'), im = new Image();
    im.src = thumb(a.id);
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
    $('assets').replaceChildren();
    assets.forEach(appendAsset);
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
    $('contextRemove').textContent = a ? '素材を削除' : 'クリップを削除';
    $('contextAdd').hidden = !a;
    const m = $('clipMenu');
    m.hidden = false;
    m.style.left = Math.max(0, Math.min(e.clientX, innerWidth - m.offsetWidth)) + 'px';
    m.style.top = Math.max(0, Math.min(e.clientY, innerHeight - m.offsetHeight)) + 'px';
}
$('contextAdd').onclick = () => {
    const a = menuAsset;
    closeClipMenu();
    if (a) add(a);
};
$('contextRemove').onclick = () => menuAsset ? removeAsset(menuAsset) : removeClip(menuClip);
document.addEventListener('pointerdown', e => {
    if (!$('clipMenu').contains(e.target)) closeClipMenu();
});
document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeClipMenu();
});
window.addEventListener('resize', closeClipMenu);
document.addEventListener('scroll', closeClipMenu, true);
$('preview').onclick = () => render(true);
$('export').onclick = () => render(false);
draw();

// Project management
let projectMode = 'save', projectName = '', projectNames = [];
const postProject = (action, data) => api('projects/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
function snapshotProject() {
    return { version: 1, assets, clips, audio, ratio: $('ratio').value, encoder: $('encoder').value, volume: +$('volume').value, audio_start: +$('audio_start').value, fade_in: +$('fade_in').value, fade_out: +$('fade_out').value, zoom: +$('zoom').value };
}
function restoreProject(s) {
    videoSnapshot = null;
    viewerMode = 'still';
    $('video').pause();
    $('video').removeAttribute('src');
    $('video').load();
    updateViewer();
    assets = s.assets;
    clips = s.clips.map(migrateClip);
    audio = s.audio || null;
    selected = clips.length ? 0 : -1;
    for (const k of ['ratio', 'encoder', 'volume', 'zoom']) $(k).value = s[k];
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
            restoreProject(state);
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

// Browser-only motion preview. The FFmpeg render path is unchanged.
(() => {
    const descriptions = { none: '静止画を表示します。', zoom_in: '中心へ徐々に接近します。', zoom_out: '拡大した状態から全体へ引きます。', ken_burns: '右下へ視点を移しながら拡大します。', float: '上下にゆっくり浮遊します。', swing: '振り子のように左右に傾きます。', rotation: '中心を軸に時計回りに回転します。', pulse: '拡大と縮小を繰り返します。', shake: '細かく振動します。', bounce: '上下に弾みます。', sway: '左右にゆっくり揺れます。', orbit: '円を描くように視点が移動します。', handheld: '手持ちカメラ風の振動と傾きです。', breathe: '小さく穏やかに拡大・縮小します。', fast_in: '短時間で接近します。', fast_out: '短時間で全体へ引きます。', zoom_bounce: '拡大しすぎた位置から少し戻ります。', spin_zoom: '回転しながら拡大します。', slide_in: '左から画面内へ移動します。', slide_out: '左へ画面外に移動します。', impact: '強い振動から徐々に静止します。', dolly: '滑らかに加減速しながら接近します。' };
    for (const [key, name] of Object.entries(motionGroups['基本カメラワーク'])) if (key.startsWith('pan_')) descriptions[key] = name.replace('パン', '視点を移動') + 'します。';
    const canvas = $('motionCanvas'), gallery = $('motionGallery'), cards = $('motionCards');
    let image = null, imageId = null, baseCanvas = document.createElement('canvas'), baseKey = '', start = performance.now(), elapsed = 0, playing = true, signature = '', hover = null, hoverStart = 0;
    function picture(ctx, im, w, h, cover) {
        const iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height;
        if (!iw || !ih) return;
        const k = (cover ? Math.max : Math.min)(w / iw, h / ih);
        ctx.drawImage(im, (w - iw * k) / 2, (h - ih * k) / 2, iw * k, ih * k);
    }
    function compose(target, im, fit, w, h) {
        target.width = w;
        target.height = h;
        const ctx = target.getContext('2d');
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, w, h);
        if (fit === 'blur') {
            ctx.save();
            ctx.filter = 'blur(8px)';
            picture(ctx, im, w, h, true);
            ctx.restore();
        }
        picture(ctx, im, w, h, fit === 'fill');
    }
    function paint(target, source, c, t) {
        const w = target.width, h = target.height, ctx = target.getContext('2d');
        const a = +c.strength / 100, amp = 2 * a / 3, n = Math.max(1, Math.round(c.duration * 30) - 1);
        let p = Math.min(n, Math.floor(t * 30)) / (30 * c.motion_duration);
        p = c.repeat ? p % 1 : Math.min(1, p);
        if (c.ease === 'in') p *= p; else if (c.ease === 'out') p = 1 - (1 - p) ** 2; else if (c.ease === 'in_out') p = (1 - Math.cos(Math.PI * p)) / 2;
        const m = c.motion, pi = Math.PI, wave = Math.sin(2 * pi * p), cos = Math.cos(2 * pi * p);
        let z = 1, fx = .5, fy = .5, angle = 0, shift = 0, factor = 1;
        if (m === 'zoom_in') z = 1 + amp * p; else if (m === 'zoom_out') z = 1 + amp * (1 - p);
        else if (m.startsWith('pan_') || m === 'ken_burns') {
            z = 1 + amp * (m === 'ken_burns' ? .5 + p : 1);
            if (['pan_left', 'pan_ul', 'pan_dl'].includes(m)) fx = 1 - p;
            if (['pan_right', 'pan_ur', 'pan_dr', 'ken_burns'].includes(m)) fx = p;
            if (['pan_up', 'pan_ul', 'pan_ur'].includes(m)) fy = 1 - p;
            if (['pan_down', 'pan_dl', 'pan_dr', 'ken_burns'].includes(m)) fy = p;
        }
        else if (['float', 'sway', 'orbit', 'shake', 'bounce', 'handheld', 'impact'].includes(m)) {
            z = 1 + amp;
            if (['float', 'orbit'].includes(m)) fy = .5 + .5 * wave;
            if (m === 'sway') fx = .5 + .5 * wave;
            if (m === 'orbit') fx = .5 + .5 * cos;
            if (m === 'bounce') fy = 1 - Math.abs(wave);
            if (['shake', 'handheld', 'impact'].includes(m)) {
                const d = m === 'impact' ? 1 - p : 1;
                fx = .5 + .45 * Math.sin(pi * (m === 'shake' ? 18 : 11) * p) * d;
                fy = .5 + .45 * Math.sin(pi * 15 * p) * d;
            }
            if (m === 'handheld') angle = a * .06 * Math.sin(pi * 7 * p);
        }
        else if (['pulse', 'breathe'].includes(m)) z = 1 + amp * (m === 'breathe' ? .25 : 1) * (1 - cos) / 2;
        else if (['fast_in', 'fast_out', 'dolly', 'zoom_bounce', 'spin_zoom'].includes(m)) {
            let q = m.startsWith('fast') ? p : m === 'dolly' ? (1 - Math.cos(pi * p)) / 2 : p;
            if (m === 'fast_out') q = 1 - q;
            if (m === 'zoom_bounce') q = p + .45 * Math.sin(pi * p);
            z = 1 + amp * q;
            if (m === 'spin_zoom') angle = a * .35 * p;
        }
        else if (m === 'swing') angle = a * .35 * wave; else if (m === 'rotation') angle = a * 2 * pi * p;
        if (m === 'rotation' && a) factor = Math.hypot(w, h) / Math.min(w, h); else if (['swing', 'handheld', 'spin_zoom'].includes(m)) factor = 1 + .35 * Math.max(w / h, h / w) * a;
        if (m === 'slide_in') shift = w * (1 - p) * a; else if (m === 'slide_out') shift = -w * p * a;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, w, h);
        ctx.save();
        ctx.translate(w / 2 + shift, h / 2);
        ctx.rotate(angle);
        ctx.scale(factor, factor);
        const sw = source.width / z, sh = source.height / z;
        ctx.drawImage(source, (source.width - sw) * fx, (source.height - sh) * fy, sw, sh, -w / 2, -h / 2, w, h);
        ctx.restore();
    }
    function settings() {
        const c = clips[selected];
        return c ? { ...c, strength: motionUI[c.motion] && Math.round(motionUI[c.motion][1](c.strength / 100)) !== +$('strength').value ? amountToStrength(motionUI[c.motion], +$('strength').value) : c.strength, motion_duration: +$('motion_duration').value, ease: $('ease').value, repeat: $('repeat').checked } : null;
    }
    function sync() {
        const c = settings();
        $('motionGalleryOpen').disabled = !c;
        $('motionPreview').hidden = !c;
        if (!c) return null;
        const sig = JSON.stringify([selected, c.id, c.motion, c.duration, c.fit, c.strength, c.motion_duration, c.ease, c.repeat, $('ratio').value]);
        if (sig !== signature) {
            signature = sig;
            start = performance.now();
            elapsed = 0;
            $('motionDescription').textContent = descriptions[c.motion] || '';
        }
        if (c.id !== imageId) {
            imageId = c.id;
            image = new Image();
            image.src = thumb(c.id);
            baseKey = '';
        }
        return c;
    }
    function frame(now) {
        const c = sync();
        if (c && !document.hidden && image?.complete && image.naturalWidth) {
            const [rw, rh] = $('ratio').value.split('_')[0].split(':').map(Number), w = Math.round(256 * Math.min(1, rw / rh)), h = Math.round(256 * Math.min(1, rh / rw));
            const key = [c.id, c.fit, w, h].join('|');
            if (key !== baseKey) {
                compose(baseCanvas, image, c.fit, w, h);
                canvas.width = w;
                canvas.height = h;
                baseKey = key;
            }
            const t = playing ? now - start : elapsed;
            paint(canvas, baseCanvas, c, (Math.max(0, t) / 1000) % (c.duration + .5));
        }
        if (hover && gallery.open) paint(hover.canvas, sample, hover.c, ((now - hoverStart) / 1000) % 3.5);
        requestAnimationFrame(frame);
    }
    $('motionPlay').onclick = () => {
        if (playing) elapsed = performance.now() - start; else start = performance.now() - elapsed;
        playing = !playing;
        $('motionPlay').textContent = playing ? '一時停止' : '再生';
    };
    $('motionRestart').onclick = () => {
        start = performance.now();
        elapsed = 0;
        playing = true;
        $('motionPlay').textContent = '一時停止';
    };
    const sample = document.createElement('canvas');
    sample.width = 192;
    sample.height = 108;
    const sc = sample.getContext('2d');
    sc.fillStyle = '#7693ad';
    sc.fillRect(0, 0, 192, 108);
    sc.fillStyle = '#ffe0a0';
    sc.beginPath();
    sc.arc(145, 25, 12, 0, Math.PI * 2);
    sc.fill();
    sc.fillStyle = '#425e70';
    sc.beginPath();
    sc.moveTo(0, 100);
    sc.lineTo(52, 20);
    sc.lineTo(108, 90);
    sc.lineTo(155, 48);
    sc.lineTo(192, 100);
    sc.lineTo(192, 108);
    sc.lineTo(0, 108);
    sc.fill();
    sc.fillStyle = '#557e79';
    sc.fillRect(0, 96, 192, 12);
    function showGroup(group) {
        hover = null;
        cards.replaceChildren();
        for (const [g, items] of Object.entries(motionGroups)) {
            if (group && g !== group) continue;
            for (const [m, name] of Object.entries(items)) {
                const b = document.createElement('button'), cv = document.createElement('canvas'), title = document.createElement('span'), desc = document.createElement('small');
                cv.width = 192;
                cv.height = 108;
                title.textContent = name;
                desc.textContent = descriptions[m];
                b.append(cv, title, desc);
                const c = { ...motionDefaults, motion: m, duration: 3, motion_duration: 3, strength: 55 };
                const reset = () => paint(cv, sample, c, 1.1);
                reset();
                const enter = () => {
                    hover = { canvas: cv, c };
                    hoverStart = performance.now();
                };
                const leave = () => {
                    if (hover?.canvas === cv) hover = null;
                    reset();
                };
                b.onpointerenter = enter;
                b.onpointerleave = leave;
                b.onfocus = enter;
                b.onblur = leave;
                b.onclick = () => {
                    if (clips[selected]) {
                        $('motion').value = m;
                        $('motion').onchange();
                    }
                    gallery.close();
                };
                cards.append(b);
            }
        }
    }
    for (const g of ['', ...Object.keys(motionGroups)]) {
        const b = document.createElement('button');
        b.textContent = g || 'すべて';
        b.onclick = () => showGroup(g);
        $('motionCategories').append(b);
    }
    $('motionGalleryOpen').onclick = () => {
        showGroup('');
        gallery.showModal();
    };
    $('motionGalleryClose').onclick = () => gallery.close();
    gallery.addEventListener('close', () => {
        hover = null;
    });
    requestAnimationFrame(frame);
})();

// Lightweight transition gallery, independent of the generated video.
(() => {
    const cards = $('transitionCards');
    let raf = 0, lastKey = '';
    const W = 192, H = 108;
    function source(c, label, color, ready) {
        const cv = document.createElement('canvas');
        cv.width = W;
        cv.height = H;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 32px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(label, W / 2, H / 2 + 10);
        if (c) {
            const im = new Image();
            im.onload = () => {
                const draw = cover => {
                    const k = (cover ? Math.max : Math.min)(W / im.width, H / im.height);
                    ctx.drawImage(im, (W - im.width * k) / 2, (H - im.height * k) / 2, im.width * k, im.height * k);
                };
                ctx.fillStyle = '#000';
                ctx.fillRect(0, 0, W, H);
                if (c.fit === 'blur') {
                    ctx.save();
                    ctx.filter = 'blur(7px)';
                    draw(true);
                    ctx.restore();
                }
                draw(c.fit === 'fill');
                ready?.();
            };
            im.src = thumb(c.id);
        }
        return cv;
    }
    function paint(cv, a, b, k, p) {
        const x = cv.getContext('2d');
        x.clearRect(0, 0, W, H);
        x.drawImage(a, 0, 0);
        x.save();
        if (k === 'none') {
            if (p >= .5) x.drawImage(b, 0, 0);
        } else if (k === 'fade') {
            x.globalAlpha = p;
            x.drawImage(b, 0, 0);
        } else if (k.startsWith('slide')) {
            const d = k === 'slideleft' ? -1 : 1;
            x.drawImage(a, d * p * W, 0);
            x.drawImage(b, -d * (1 - p) * W, 0);
        } else if (k.startsWith('wipe')) {
            x.beginPath();
            x.rect(k === 'wipeleft' ? W * (1 - p) : 0, 0, W * p, H);
            x.clip();
            x.drawImage(b, 0, 0);
        } else if (k === 'circleopen') {
            x.beginPath();
            x.arc(W / 2, H / 2, Math.hypot(W, H) * p / 2, 0, 2 * Math.PI);
            x.clip();
            x.drawImage(b, 0, 0);
        } else if (k === 'dissolve') {
            for (let j = 0; j < H; j += 3)for (let i = 0; i < W; i += 3) {
                const r = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453;
                if (r - Math.floor(r) < p) x.drawImage(b, i, j, 3, 3, i, j, 3, 3);
            }
        } else if (k === 'pixelize') {
            const size = Math.max(1, Math.round(18 * Math.sin(Math.PI * p))), tmp = document.createElement('canvas');
            tmp.width = Math.ceil(W / size);
            tmp.height = Math.ceil(H / size);
            tmp.getContext('2d').drawImage(p < .5 ? a : b, 0, 0, tmp.width, tmp.height);
            x.imageSmoothingEnabled = false;
            x.drawImage(tmp, 0, 0, W, H);
        }
        x.restore();
    }
    function stop() {
        cancelAnimationFrame(raf);
        raf = 0;
    }
    refreshTransitionCards.update = () => {
        const c = clips[selected], next = clips[selected + 1];
        const key = JSON.stringify([c?.id, c?.fit, c?.duration, c?.transition_duration, next?.id, next?.fit, next?.duration]);
        if (key === lastKey) {
            for (const btn of cards.children) {
                btn.disabled = !c;
                btn.setAttribute('aria-pressed', String(c?.transition === btn.dataset.effect));
            }
            return;
        }
        lastKey = key;
        stop();
        cards.replaceChildren();
        const resets = [];
        const ready = () => resets.forEach(fn => fn());
        const a = source(c, 'A', '#426889', ready), b = source(next, 'B', '#a76d43', ready);
        const seconds = Math.max(.1, Math.min(+ $('transition_duration').value || .8, (c?.duration ?? 6) / 2, next?.duration / 2 || 3));
        for (const [k, name] of Object.entries(transitions)) {
            const btn = document.createElement('button'), cv = document.createElement('canvas');
            cv.width = W;
            cv.height = H;
            btn.type = 'button';
            btn.dataset.effect = k;
            btn.disabled = !c;
            btn.append(cv, document.createTextNode(name));
            btn.setAttribute('aria-pressed', String(c?.transition === k));
            const reset = () => paint(cv, a, b, k, 0);
            resets.push(reset);
            reset();
            const enter = () => {
                stop();
                const start = performance.now();
                function tick(now) {
                    const t = ((now - start) / 1000) % (seconds + .8);
                    paint(cv, a, b, k, Math.max(0, Math.min(1, (t - .4) / seconds)));
                    raf = requestAnimationFrame(tick);
                }
                raf = requestAnimationFrame(tick);
            };
            const leave = () => {
                stop();
                reset();
            };
            btn.onpointerenter = enter;
            btn.onpointerleave = leave;
            btn.onfocus = enter;
            btn.onblur = leave;
            btn.onclick = () => {
                $('transition').value = k;
                $('transition').onchange();
            };
            cards.append(btn);
        }
    };
    refreshTransitionCards();
})();

// BGM audition and source offset (independent of the video timeline).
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
audioPlayer.addEventListener('play', () => $('video').pause());
$('video').addEventListener('play', () => audioPlayer.pause());

function updateAudioTimeLabels() {
    for (const k of ['audio_start', 'fade_in', 'fade_out']) $(k + '_value').textContent = (+$(k).value).toFixed(1) + ' 秒';
}
for (const k of ['audio_start', 'fade_in', 'fade_out']) $(k).addEventListener('input', updateAudioTimeLabels);
updateAudioTimeLabels();

function updateVideoSettings() {
    const c = clips[selected];
    $('videoSettings').hidden = !c?.video;
    if (!c?.video) return;
    const length = c.video_duration;
    $('videoLength').textContent = '元動画：' + length.toFixed(2) + ' 秒';
    for (const k of ['video_start', 'video_end']) {
        $(k).max = length;
        $(k).value = c[k];
    }
    const play = Math.min(c.duration, c.video_end - c.video_start);
    $('videoHold').textContent = `再生 ${play.toFixed(2)} 秒 / 最終フレーム固定 ${Math.max(0, c.duration - play).toFixed(2)} 秒`;
}
for (const k of ['video_start', 'video_end']) $(k).onchange = () => {
    const c = clips[selected];
    if (!c?.video) return;
    const v = Number($(k).value), gap = Math.min(c.video_duration, 1 / 30);
    if (Number.isFinite(v) && $(k).value !== '') c[k] = k === 'video_start' ? Math.max(0, Math.min(c.video_end - gap, v)) : Math.min(c.video_duration, Math.max(c.video_start + gap, v));
    invalidate();
    draw();
};

// ページ離脱時の確認ダイアログ（文字入れと同じ動作）
window.addEventListener("beforeunload", event => {
    event.preventDefault();
    event.returnValue = true;
});

function localExportTimestamp_static_slideshow_editor_js() {
    const now = new Date();
    const pad = (value, width = 2) => String(value).padStart(width, '0');
    return `${pad(now.getFullYear(), 4)}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}_${pad(now.getMilliseconds(), 3)}`;
}
