import { paintLayers, layerValue } from './layers.js';
import { place } from './layout.js';
export function position(img, t) {
    img.style.transform = `translate(${t.x * 100}%,${t.y * 100}%) scale(${t.scale})`;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export function bounds(l, w, h) {
    if (l.type === 'balloon') return [l.width * w, l.height * h];
    const c = document.createElement('canvas'), ctx = c.getContext('2d'), v = layerValue(l, w, h);
    ctx.font = `${v.fontSize}px ${v.fontFamily}`;
    const lines = l.text.split('\n');
    return l.writingMode === 'vertical' ? [v.fontSize * 1.3 * lines.length, v.fontSize * 1.2 * Math.max(1, ...lines.map(x => Array.from(x).length))] : [Math.max(v.fontSize, ...lines.map(x => ctx.measureText(x).width)), v.fontSize * 1.3 * lines.length];
}
export function overlay(b, p, l) {
    b.querySelector('.layer-selection')?.remove();
    if (!l || l.visible === false) return;
    const w = b.clientWidth, h = b.clientHeight, [bw, bh] = bounds(l, w, h);
    const o = document.createElement('div');
    o.className = 'layer-selection';
    Object.assign(o.style, { left: `${l.x * w - bw / 2}px`, top: `${l.y * h - bh / 2}px`, width: `${bw}px`, height: `${bh}px` });
    const handle = document.createElement('span');
    handle.className = 'layer-handle';
    handle.dataset.handle = 'resize';
    o.append(handle);
    if (l.type === 'balloon' && l.hasTail) {
        const t = document.createElement('span');
        t.className = 'tail-handle';
        t.dataset.handle = 'tail';
        Object.assign(t.style, { left: `${bw / 2 + l.tailX * w}px`, top: `${bh / 2 + l.tailY * h}px` });
        o.append(t);
    }
    b.append(o);
}
export function draw(el, state, selected, choose, drop, move, editor, canDrag) {
    const ids = new Set(state.panels.map(p => p.id));
    for (const b of [...el.children]) if (b.dataset.pid && !ids.has(b.dataset.pid)) {
        const c = b.querySelector('canvas');
        if (c) c.width = c.height = 0;
        b.remove();
    }
    state.panels.forEach((p, i) => {
        let b = [...el.children].find(x => x.dataset.pid === p.id);
        if (!b) {
            b = document.createElement('div');
            b.className = 'panel';
            b.tabIndex = 0;
            b.dataset.pid = p.id;
            el.append(b);
        }
        b.classList.toggle('selected', p.id === selected);
        place(b, p.rect);
        let img = b.querySelector('img');
        let label = b.querySelector('.panel-label');
        if (p.image) {
            if (!img) {
                img = document.createElement('img');
                img.className = 'panel-image';
                img.draggable = false;
                b.prepend(img);
            }
            const src = `/api/muse/manga/panels/${p.id}/image?v=${p.image.id}`;
            if (img.getAttribute('src') !== src) img.src = src;
            img.style.visibility = p.image.visible === false ? 'hidden' : '';
            position(img, p.transform || { scale: 1, x: 0, y: 0 });
            label?.remove();
        } else {
            img?.remove();
            img = null;
            if (!label) {
                label = document.createElement('span');
                label.className = 'panel-label';
                b.prepend(label);
            }
            label.textContent = `コマ ${i + 1}`;
        }
        let c = b.querySelector('canvas');
        if (p.layers?.length) {
            if (!c) {
                c = document.createElement('canvas');
                c.className = 'panel-layers';
                b.append(c);
            }
            const key = JSON.stringify([p.layers, b.clientWidth, b.clientHeight, devicePixelRatio]);
            if (c.dataset.key !== key) {
                paintLayers(c, p);
                c.dataset.key = key;
            }
        } else if (c) {
            c.width = c.height = 0;
            c.remove();
            c = null;
        }
        overlay(b, p, p.id === selected ? p.layers?.find(l => l.id === editor.selected()) : null);
        b.onclick = () => choose(p.id);
        b.onkeydown = e => {
            if (e.key === 'Enter') choose(p.id);
        };
        b.ondragover = e => {
            e.preventDefault();
            b.classList.add('drop-target');
        };
        b.ondragleave = () => b.classList.remove('drop-target');
        b.ondrop = e => {
            e.preventDefault();
            b.classList.remove('drop-target');
            const f = e.dataTransfer.files[0];
            if (f) drop(p.id, f);
        };
        b.onpointerdown = e => {
            if (e.button !== 0 || !canDrag()) return;
            if (p.id !== selected && !choose(p.id)) return;
            const r = b.getBoundingClientRect(), w = b.clientWidth, h = b.clientHeight, x = e.clientX - r.left - b.clientLeft, y = e.clientY - r.top - b.clientTop;
            const mode = e.target.dataset.handle;
            let l = mode ? p.layers?.find(l => l.id === editor.selected()) : [...(p.layers || [])].reverse().find(l => {
                if (l.visible === false) return false;
                const [bw, bh] = bounds(l, w, h);
                return Math.abs(x - l.x * w) <= bw / 2 && Math.abs(y - l.y * h) <= bh / 2;
            });
            if (l && !editor.select(l.id)) return;
            if (!l && (!img || p.image?.visible === false)) return;
            if (!l) editor.select(null);
            e.preventDefault();
            const t = p.transform || { scale: 1, x: 0, y: 0 };
            let next = {}, dragged = false;
            const sx = e.clientX, sy = e.clientY;
            b.setPointerCapture(e.pointerId);
            b.onpointermove = ev => {
                const dx = ev.clientX - sx, dy = ev.clientY - sy;
                if (Math.hypot(dx, dy) > 3) dragged = true;
                if (!dragged) return;
                if (l) {
                    if (mode === 'tail') next = { tailX: clamp(l.tailX + dx / w, -1, 1), tailY: clamp(l.tailY + dy / h, -1, 1) }; else if (mode === 'resize') next = l.type === 'balloon' ? { width: clamp(l.width + 2 * dx / w, .05, 1), height: clamp(l.height + 2 * dy / h, .05, 1) } : { fontSize: clamp(l.fontSize * (1 + dx / Math.max(1, bounds(l, w, h)[0]) * 2), .01, .25) }; else next = { x: clamp(l.x + dx / w, 0, 1), y: clamp(l.y + dy / h, 0, 1) };
                    const v = { ...l, ...next };
                    paintLayers(c, { ...p, layers: p.layers.map(a => a.id === l.id ? v : a) });
                    overlay(b, p, v);
                } else {
                    next = { x: clamp(t.x + dx / w, -10, 10), y: clamp(t.y + dy / h, -10, 10) };
                    position(img, { ...t, ...next });
                }
            };
            const finish = cancel => {
                b.onpointermove = b.onpointerup = b.onpointercancel = null;
                if (dragged && !cancel) {
                    if (l) editor.patch(l.id, next); else move(p.id, next);
                }
                if (l) {
                    paintLayers(c, p);
                    overlay(b, p, l);
                } else position(img, t);
            };
            b.onpointerup = () => finish(false);
            b.onpointercancel = () => finish(true);
        };
    });
}
