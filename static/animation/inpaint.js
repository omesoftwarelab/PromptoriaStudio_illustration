'use strict';
window.AnimationInpaint = (() => {
    const $ = id => document.getElementById('ain' + id), dialog = document.getElementById('animInpaintDialog'), form = $('Form'), fields = form.elements, canvas = $('Canvas'), ctx = canvas.getContext('2d'), mask = document.createElement('canvas'), mc = mask.getContext('2d');
    let source, original, adopt, history = [], selected = -1, undo = [], busy = false, ready = false, erase = false, gesture = null, zoom = 1, panX = 0, panY = 0;
    async function json(url, options) {
        const r = await fetch(url, options), d = await r.json();
        if (!r.ok) throw Error(d.error || r.statusText);
        return d;
    }
    function blob(c) {
        return new Promise((resolve, reject) => c.toBlob(b => b ? resolve(b) : reject(Error('PNG変換失敗')), 'image/png'));
    }
    function controls() {
        for (const e of dialog.querySelectorAll('button,input,select,textarea')) e.disabled = busy || !ready;
        $('Close').disabled = busy;
        $('Adopt').disabled = busy || selected < 0 || history[selected].adopted;
        $('Undo').disabled = busy || !ready || !undo.length;
    }
    function draw() {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(original, 0, 0);
        ctx.globalAlpha = .45;
        ctx.drawImage(mask, 0, 0);
        ctx.globalAlpha = 1;
    }
    function view() {
        const v = $('Viewport'), scale = Math.min(v.clientWidth / canvas.width, v.clientHeight / canvas.height) * zoom;
        canvas.style.width = canvas.width * scale + 'px';
        canvas.style.height = canvas.height * scale + 'px';
        canvas.style.transform = `translate(${panX}px,${panY}px)`;
    }
    function remember() {
        undo.push(mc.getImageData(0, 0, mask.width, mask.height));
        if (undo.length > 8) undo.shift();
        controls();
    }
    function point(e) {
        const r = canvas.getBoundingClientRect();
        return [(e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height];
    }
    function paint(a, b) {
        mc.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
        mc.strokeStyle = mc.fillStyle = '#ff3333';
        mc.lineWidth = +$('Brush').value;
        mc.lineCap = 'round';
        mc.beginPath();
        mc.moveTo(...a);
        mc.lineTo(...b);
        mc.stroke();
        mc.beginPath();
        mc.arc(...b, mc.lineWidth / 2, 0, Math.PI * 2);
        mc.fill();
        mc.globalCompositeOperation = 'source-over';
        draw();
    }
    const vp = $('Viewport');
    vp.oncontextmenu = e => e.preventDefault();
    vp.onpointerdown = e => {
        if (busy || !ready || gesture) return;
        if (e.button === 2) {
            gesture = { id: e.pointerId, pan: true, x: e.clientX, y: e.clientY };
        } else if (e.button === 0 && e.target === canvas) {
            remember();
            const p = point(e);
            gesture = { id: e.pointerId, p };
            paint(p, p);
        } else return;
        e.preventDefault();
        vp.setPointerCapture(e.pointerId);
    };
    vp.onpointermove = e => {
        if (gesture?.id !== e.pointerId) return;
        if (gesture.pan) {
            panX += e.clientX - gesture.x;
            panY += e.clientY - gesture.y;
            gesture.x = e.clientX;
            gesture.y = e.clientY;
            view();
        } else {
            const p = point(e);
            paint(gesture.p, p);
            gesture.p = p;
        }
    };
    vp.onpointerup = vp.onpointercancel = vp.onlostpointercapture = e => {
        if (gesture?.id === e.pointerId) gesture = null;
    };
    vp.addEventListener('wheel', e => {
        e.preventDefault();
        if (busy || gesture || !ready) return;
        zoom = Math.max(1, Math.min(8, zoom * Math.exp(-e.deltaY * .002)));
        if (zoom === 1) panX = panY = 0;
        view();
    }, { passive: false });
    new ResizeObserver(() => {
        if (dialog.open && original) view();
    }).observe(vp);
    function tool(value) {
        erase = value;
        $('Pen').setAttribute('aria-pressed', String(!erase));
        $('Erase').setAttribute('aria-pressed', String(erase));
    }
    $('Pen').onclick = () => tool(false);
    $('Erase').onclick = () => tool(true);
    $('Undo').onclick = () => {
        if (undo.length) {
            mc.putImageData(undo.pop(), 0, 0);
            draw();
            controls();
        }
    };
    $('Clear').onclick = () => {
        remember();
        mc.clearRect(0, 0, mask.width, mask.height);
        draw();
    };
    function select(name, items, wanted, fallback, label) {
        const el = fields[name];
        el.replaceChildren(...items.filter(x => x.name).map(x => new Option(label ? (x.label || x.name) : x.name, label ? (x.label || x.name) : x.name)));
        const match = items.find(x => [x.name, x.label, ...(Array.isArray(x.aliases) ? x.aliases : [])].some(a => typeof a === 'string' && a.toLowerCase() === String(wanted || fallback).toLowerCase()));
        if (match) el.value = label ? (match.label || match.name) : match.name; else {
            el.prepend(new Option('選択してください', ''));
            el.value = '';
        }
    }
    function show(index) {
        selected = index;
        const item = history[index];
        $('Result').hidden = !item;
        if (item) {
            $('Result').src = item.url;
            $('ActualSeed').textContent = `${index + 1} / ${history.length}　Seed: ${item.seed}`;
        } else {
            $('Result').removeAttribute('src');
            $('ActualSeed').textContent = '';
        }
        $('History').replaceChildren(...history.map((h, i) => {
            const b = document.createElement('button'), im = new Image();
            b.type = 'button';
            im.src = h.url;
            b.append(im, document.createTextNode(`${i + 1}枚目${h.adopted ? ' 採用済み' : ''}`));
            b.setAttribute('aria-pressed', String(i === index));
            b.onclick = () => show(i);
            return b;
        }));
        controls();
    }
    async function open(url, callback) {
        if (dialog.open) return;
        adopt = callback;
        history = [];
        selected = -1;
        undo = [];
        ready = false;
        busy = true;
        original = null;
        source = null;
        form.reset();
        show(-1);
        tool(false);
        zoom = 1;
        panX = panY = 0;
        $('Warning').textContent = '';
        $('Status').textContent = '設定取得中';
        $('Connection').textContent = 'Forge Neo: 確認中';
        $('Progress').value = 0;
        dialog.showModal();
        try {
            const response = await fetch(url);
            if (!response.ok) throw Error('元画像を取得できません。');
            const raw = await response.blob();
            original = await createImageBitmap(raw);
            const w = original.width, h = original.height;
            ForgeImageSize.plan(w, h);
            canvas.width = mask.width = w;
            canvas.height = mask.height = h;
            ctx.drawImage(original, 0, 0);
            source = await blob(canvas);
            draw();
            view();
            $('Size').textContent = `${w} × ${h}`;
            const fd = new FormData();
            fd.append('image', raw, 'source.png');
            const [meta, samplers, schedulers] = await Promise.all([json('/object-editor/api/metadata', { method: 'POST', body: fd }).catch(() => ({})), json('/api/forge/samplers'), json('/api/forge/schedulers')]);
            fields.prompt.value = meta.positive_prompt || '';
            fields.negative_prompt.value = meta.negative_prompt || '';
            for (const [k, v, d] of [['steps', meta.steps, 32], ['seed', meta.seed, -1], ['cfg_scale', meta.cfg_scale, 4], ['distilled_cfg_scale', meta.distilled_cfg_scale, 3]]) fields[k].value = v ?? d;
            fields.denoising_strength.value = '.75';
            $('Denoise').value = '0.75';
            select('sampler_name', samplers, meta.sampler, 'ER SDE', false);
            select('scheduler', schedulers, meta.schedule_type, 'Beta', true);
            if (!meta.positive_prompt) $('Warning').textContent = 'PNGの生成情報がない場合は手入力してください。';
            $('Connection').textContent = 'Forge Neo: 接続済み';
            $('Status').textContent = 'マスクを描いて生成してください。';
            ready = true;
        } catch (e) {
            $('Status').textContent = e.message;
            $('Connection').textContent = '設定取得エラー';
        } finally {
            busy = false;
            controls();
        }
    }
    function requestClose() {
        if (busy) return;
        if (!window.confirm('差分画像作成を閉じますか？\n生成履歴とマスクは破棄されます。採用済みの画像は素材一覧に残ります。')) return;
        dialog.close();
    }
    $('Close').onclick = requestClose;
    dialog.oncancel = e => {
        e.preventDefault();
        requestClose();
    };
    dialog.onclose = () => {
        for (const h of history) URL.revokeObjectURL(h.url);
        history = [];
        original?.close();
        original = null;
        source = null;
        adopt = null;
        undo = [];
        canvas.width = mask.width = 1;
        canvas.height = mask.height = 1;
        $('Result').removeAttribute('src');
        $('History').replaceChildren();
    };
    fields.denoising_strength.oninput = () => {
        $('Denoise').value = Number(fields.denoising_strength.value).toFixed(2);
    };
    $('Random').onclick = () => {
        fields.seed.value = -1;
    };
    form.onsubmit = async e => {
        e.preventDefault();
        if (busy || !ready || gesture) return;
        const settings = Object.fromEntries(new FormData(form));
        $('Denoise').value = Number(settings.denoising_strength).toFixed(2);
        busy = true;
        controls();
        let timer, stopped = false;
        async function poll() {
            try {
                const s = await json('/api/forge/status');
                if (!stopped && s.busy) {
                    $('Progress').value = Math.max(0, Math.min(1, +s.progress || 0));
                    $('Status').textContent = `生成中 ${Math.round($('Progress').value * 100)}%`;
                }
            } catch { } finally {
                if (!stopped) timer = setTimeout(poll, 1500);
            }
        }
        try {
            const m = document.createElement('canvas');
            m.width = mask.width;
            m.height = mask.height;
            const c = m.getContext('2d');
            c.fillStyle = 'black';
            c.fillRect(0, 0, m.width, m.height);
            c.drawImage(mask, 0, 0);
            const pixels = c.getImageData(0, 0, m.width, m.height);
            let any = false;
            for (let i = 0; i < pixels.data.length; i += 4) {
                const v = pixels.data[i] >= 128 ? 255 : 0;
                pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = v;
                if (v) any = true;
            }
            if (!any) throw Error('マスクを描いてください。');
            c.putImageData(pixels, 0, 0);
            if (!ForgeImageSize.approve(mask.width, mask.height)) return;
            settings.allow_padding = true;
            const fd = new FormData();
            fd.append('image', source, 'source.png');
            fd.append('mask', await blob(m), 'mask.png');
            fd.append('settings', JSON.stringify(settings));
            $('Progress').removeAttribute('value');
            $('Status').textContent = '生成要求中…';
            timer = setTimeout(poll, 1500);
            const result = await json('/api/forge/inpaint', { method: 'POST', body: fd });
            const b = await (await fetch(result.image.startsWith('data:') ? result.image : `data:image/png;base64,${result.image}`)).blob();
            const u = URL.createObjectURL(b);
            history.push({ blob: b, url: u, seed: result.seed, settings, adopted: false });
            show(history.length - 1);
            $('Progress').value = 1;
            $('Status').textContent = '生成完了';
        } catch (e) {
            $('Status').textContent = e.message;
            $('Progress').value = 0;
        } finally {
            stopped = true;
            clearTimeout(timer);
            busy = false;
            controls();
        }
    };
    $('Adopt').onclick = async () => {
        const h = history[selected];
        if (busy || !h || h.adopted) return;
        busy = true;
        controls();
        try {
            await adopt(h.blob, selected + 1);
            h.adopted = true;
            show(selected);
            $('Status').textContent = '画像素材に追加しました。';
        } catch (e) {
            $('Status').textContent = e.message;
        } finally {
            busy = false;
            controls();
        }
    };
    return { open };
})();
