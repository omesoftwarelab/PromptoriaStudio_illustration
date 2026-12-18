// Reuse the image editor renderer; keep manga coordinates independent of preview size.
export function layerValue(l, w, h) {
    const m = Math.min(w, h);
    const v = { ...l, x: l.x * w, y: l.y * h, strokeWidth: l.strokeWidth * m };
    if (l.type === 'balloon') Object.assign(v, { width: l.width * w, height: l.height * h, tailTip: { x: l.tailX * w, y: l.tailY * h }, tailBaseWidth: m * .08, cornerRadius: m * .05 }); else Object.assign(v, { fontSize: l.fontSize * m, fontFamily: ['sans-serif', 'serif', 'monospace'].includes(l.fontFamily) ? l.fontFamily : JSON.stringify(l.fontFamily) });
    return v;
}
export function renderLayers(ctx, p, w, h) {
    for (const l of p.layers || []) if (l.visible !== false) window.EditorCanvas.drawLayer(ctx, layerValue(l, w, h));
}
export function paintLayers(canvas, p) {
    const r = canvas.parentElement.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const ratio = Math.min(devicePixelRatio || 1, 2), w = Math.round(canvas.clientWidth * ratio), h = Math.round(canvas.clientHeight * ratio);
    if (!w || !h) return;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    renderLayers(ctx, p, w, h);
}
export function layerEditor(api, action, getState, getPanel, update, status, isDirty, pageMode = false) {
    const $ = id => document.getElementById(pageMode ? "page_" + id : id);
    let onSelection = null, selected = null, fonts = [], panelId = null, edited = false;
    const list = $('layerList'), props = $('layerProperties');
    function current() {
        return getPanel()?.layers?.find(l => l.id === selected);
    }
    function render() {
        const p = getPanel();
        if (panelId !== p?.id) {
            selected = null;
            panelId = p?.id;
            edited = false;
        }
        const layers = p?.layers || [];
        if (!layers.some(l => l.id === selected)) selected = layers.at(-1)?.id;
        list.replaceChildren();
        for (const l of layers) {
            const o = new Option(l.type === 'text' ? l.text || '文字' : l.balloonType, l.id);
            list.append(o);
        }
        list.value = selected || '';
        fields();
    }
    function fields() {
        props.replaceChildren();
        const l = current();
        edited = false;
        for (const id of ['layerApply', 'layerDelete', 'layerUp', 'layerDown', 'layerVisibility']) $(id).disabled = !l;
        $('layerVisibility').textContent = l?.visible === false ? '👁̸' : '👁';
        $('layerVisibility').title = $('layerVisibility').ariaLabel = l?.visible === false ? '表示' : '非表示';
        if (!l) return;
        const labels = { text: '文字', x: '中心 X (0–1)', y: '中心 Y (0–1)', fontFamily: 'フォント', fontSize: '文字サイズ (短辺比)', writingMode: '文字方向', color: '文字色', strokeColor: '縁・枠線色', strokeWidth: '縁・枠線幅 (短辺比)', balloonType: '形状', width: '幅 (コマ比)', height: '高さ (コマ比)', fillColor: '背景色', hasTail: 'しっぽ', tailX: 'しっぽ X (中心から)', tailY: 'しっぽ Y (中心から)' };
        const choices = { fontFamily: ['sans-serif', 'serif', 'monospace', ...fonts], writingMode: ['horizontal', 'vertical'], balloonType: ['ellipse', 'roundRect', 'rect', 'cloud', 'thought', 'burst'] };
        for (const [k, v] of Object.entries(l)) {
            if (!labels[k]) continue;
            const label = document.createElement('label');
            label.textContent = pageMode ? labels[k].replace('コマ比','ページ比') : labels[k];
            let input;
            if (choices[k]) {
                input = document.createElement('select');
                for (const c of new Set([...choices[k], v])) input.append(new Option(c, c));
            } else if (k === 'text') {
                input = document.createElement('textarea');
                input.maxLength = 200;
            } else {
                input = document.createElement('input');
                input.type = typeof v === 'boolean' ? 'checkbox' : typeof v === 'number' ? 'number' : 'color';
                if (typeof v === 'number') input.step = '0.005';
            }
            input.dataset.key = k;
            if (typeof v === 'boolean') input.checked = v; else input.value = v;
            input.oninput = () => {
                edited = true;
                status('文字・吹き出しに未反映の変更あり');
            };
            label.append(input);
            props.append(label);
        }
    }
    function safe() {
        return !isDirty() || (status('先に生成設定を反映してください'), false);
    }
    function mutate(method, suffix, data) {
        if (!safe()) return;
        action(async () => {
            const p = getPanel();
            if (!p) return;
            const s = await api((pageMode ? '/page-layers' : '/panels/' + p.id + '/layers') + suffix, method, { revision: getState().revision, ...data });
            edited = false;
            if (method === 'POST') selected = pageMode ? s.page_layers.at(-1)?.id : s.panels.find(x => x.id === p.id)?.layers.at(-1)?.id;
            update(s);
            status('文字・吹き出しを反映しました');
        });
    }
    list.onchange = () => {
        if (edited && !confirm('未反映の文字設定を破棄しますか？')) {
            list.value = selected;
            return;
        }
        selected = list.value;
        fields();
        onSelection?.();
    };
    $('addText').onclick = () => mutate('POST', '', { layer: { type: 'text', text: 'セリフ', strokeWidth: 0 } });
    $('addBalloon').onclick = () => mutate('POST', '', { layer: { type: 'balloon' } });
    $('layerApply').onclick = () => {
        const l = current();
        if (!l) return;
        const patch = {};
        for (const input of props.querySelectorAll('[data-key]')) patch[input.dataset.key] = input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : input.value;
        mutate('PATCH', '/' + l.id, { layer: patch });
    };
    $('layerVisibility').onclick = () => { const l = current(); if (l && (!edited || confirm('未反映の文字設定を破棄しますか？'))) mutate('PATCH', '/' + l.id, {layer:{visible:l.visible === false}}); };
    $('layerDelete').onclick = () => {
        if (current() && confirm('このレイヤーを削除しますか？')) mutate('DELETE', '/' + selected, {});
    };
    function reorder(delta) {
        if (pageMode) {
            if (!safe() || edited) return;
            const order = [...getState().page_order], i = order.indexOf(selected), j = i + delta;
            if (i < 0 || j < 0 || j >= order.length) return;
            [order[i], order[j]] = [order[j], order[i]];
            action(async () => update(await api('/page-order', 'PUT', {revision:getState().revision, order})));
            return;
        }
        const layers = [...(getPanel()?.layers || [])], i = layers.findIndex(l => l.id === selected), j = i + delta;
        if (i < 0 || j < 0 || j >= layers.length) return;
        [layers[i], layers[j]] = [layers[j], layers[i]];
        mutate('PUT', '', { layers });
    }
    $('layerUp').onclick = () => reorder(1);
    $('layerDown').onclick = () => reorder(-1);
    async function loadFonts() {
        const d = await api('/fonts');
        for (const f of d.fonts) {
            try {
                const face = new FontFace(f.name, `url(${JSON.stringify(f.url)})`);
                await face.load();
                document.fonts.add(face);
                fonts.push(f.name);
            } catch (e) {
                console.warn(e);
            }
        }
    }
    return {        
render, loadFonts, add: type => mutate('POST', '', {layer:type === 'text' ? {type,text:'セリフ',strokeWidth:0} : {type}}), isDirty: () => edited, selected: () => selected, onSelection: fn => onSelection = fn, select(id) {
            if (edited || !safe()) return false;
            selected = id;
            list.value = id || '';
            fields();
            onSelection?.();
            return true;
        }, patch(id, layer) {
            mutate('PATCH', '/' + id, { layer });
        }    
};
}
