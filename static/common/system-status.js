(() => {
    'use strict';
    const bar = document.createElement('div');
    bar.id = 'studioSystemStatus';
    bar.setAttribute('role', 'status');
    bar.textContent = 'システム状態取得中';
    document.body.append(bar);
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = '/static/common/system-status.css';
    document.head.append(css);
    async function poll() {
        try {
            const r = await fetch('/lora-training/api/system', { cache: 'no-store' });
            if (!r.ok) throw Error();
            const d = await r.json();
            const gpu = d.gpu.map(g => `${g.name}: ${(g.used / 1024).toFixed(1)} / ${(g.total / 1024).toFixed(1)} GiB (${Math.round(g.used / g.total * 100)}%)`).join(' ｜ ') || 'VRAM取得不可';
            const active = ['submitting', 'queued', 'preparing', 'running', 'stopping', 'unknown'].includes(d.state);
            bar.textContent = `Forge Neo: ${d.online ? 'Online' : 'Offline'} ｜ ${gpu} ｜ ${active ? (({ unknown: 'LoRA学習状態不明', submitting: 'LoRA開始要求送信中', queued: 'LoRA実行開始待ち', preparing: 'LoRA学習準備中', stopping: 'LoRA停止要求中', running: 'LoRA学習中 ' + d.step + '/' + d.total })[d.state]) + '・画像生成注意' : 'LoRA学習なし（本アプリ）'}`;
            bar.classList.toggle('training', active);
        } catch (e) {
            bar.textContent = 'システム状態取得不可';
            bar.classList.remove('training');
        } finally {
            setTimeout(poll, 5000);
        }
    }
    poll();
})();
