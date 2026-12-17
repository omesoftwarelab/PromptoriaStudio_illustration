(() => {
    'use strict';
    const $ = id => document.getElementById(id), controls = new Map();
    let ready = false, active = false, loadedJob = null, requestPending = false, startError = false;
    const api = async (path, body) => {
        const r = await fetch('/lora-training/api/' + path, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const d = await r.json();
        if (!r.ok) throw Error(d.error || r.status);
        return d;
    };
    let connected = false, checkSequence = 0, datasetValid = false;

    // 接続状態・学習状態に応じて操作を制限する。
    function lock() {
        $('settings').disabled = !ready || active;
        $('refresh').disabled = active;
        $('defaults').disabled = active || !connected;
        $('start').disabled = !connected || !datasetValid || active;
    }
    function restore(d) {
        if (!d) return;
        for (const k of ['project', 'directory']) if (d[k] !== undefined) $(k).value = d[k];
        for (const [k, c] of controls) {
            if (d.settings[k] === undefined) continue;
            if (c.type === 'checkbox') c.checked = d.settings[k]; else c.value = d.settings[k];
        }
        validate();
    }
    async function connection() {
        try {
            const d = await api('connection');
            connected = d.online && d.traintrain;
            $('connectionStatus').textContent = d.message;
        } catch (e) {
            connected = false;
            $('connectionStatus').textContent = e.message;
        }
        lock();
        return connected;
    }

    // 学習データを検証し、古い検証結果は反映しない。
    async function validate() {
        const seq = ++checkSequence;
        datasetValid = false;
        lock();
        const box = $('datasetStatus');
        box.textContent = '';
        if (!$('project').value && !$('directory').value.trim()) return null;
        box.textContent = '学習データ確認中';
        try {
            const d = await api('dataset/check', { project: $('project').value, directory: $('directory').value.trim() });
            if (seq !== checkSequence) return null;
            datasetValid = !d.errors.length;
            box.dataset.level = d.errors.length ? 'error' : d.warnings.length ? 'warning' : 'ok';
            box.textContent = [`画像: ${d.images} / キャプション: ${d.captions} / ペア: ${d.pairs}`, ...d.errors.map(x => 'エラー: ' + x), ...d.warnings.map(x => '警告: ' + x)].join('\n');
            return d;
        } catch (e) {
            if (seq === checkSequence) {
                box.dataset.level = 'error';
                box.textContent = e.message;
            }
            return null;
        } finally {
            if (seq === checkSequence) lock();
        }
    }

    // 学習設定の取得と入力欄の構築。
    async function load(reset = false) {
        try {
            const d = await api('settings');
            if (!ready) {
                const old = $('project').value || new URLSearchParams(location.search).get('project') || '';
                $('project').replaceChildren(new Option('選択してください', ''), ...d.projects.map(x => new Option(x, x)));
                $('project').value = old;
                for (const f of d.fields) {
                    const l = document.createElement('div');
                    l.className = 'field';
                    l.textContent = f.title;
                    const c = document.createElement(f.type === 'dropdown' ? 'select' : 'input');
                    if (f.type === 'dropdown') {
                        for (const v of f.choices) {
                            if (String(v).startsWith('---')) continue;
                            c.add(new Option(v ?? '選択してください', v ?? ''));
                        }
                        c.value = f.value ?? '';
                        c.required = f.key === 'model';
                    } else if (f.type === 'checkbox') {
                        c.type = 'checkbox';
                        c.checked = !!f.value;
                    } else {
                        c.value = f.value ?? '';
                        c.required = true;
                        const numeric = { 'image size(height, width)': [64, 64], 'train iterations': [100, 100], 'train batch size': [1, 1], 'train learning rate': [0, 'any'] }[f.key];
                        if (numeric) {
                            c.type = 'number';
                            c.min = numeric[0];
                            c.step = numeric[1];
                            if (f.key === 'train iterations') {
                                c.min = 1;
                                c.step = 'any';
                            }
                            if (f.key === 'train learning rate') c.step = 'any';
                        }
                    }
                    if (f.key === 'save lora name') {
                        c.pattern = '[A-Za-z0-9_\\-]+';
                        c.title = '半角英数字・アンダースコア・ハイフンのみ使用できます。';
                    }
                    c.setAttribute('aria-label', f.title);
                    l.append(c);
                    if (['train iterations', 'train learning rate'].includes(f.key)) {
                        const row = document.createElement('span');
                        row.className = 'actions';
                        c.style.flex = '1';
                        row.append(c);
                        for (const sign of [-1, 1]) {
                            const b = document.createElement('button');
                            b.type = 'button';
                            b.textContent = sign < 0 ? '−' : '＋';
                            b.onclick = () => {
                                const v = Number(c.value) || 0;
                                const step = f.key === 'train iterations' ? 100 : 0.00001;
                                c.value = f.key === 'train iterations' ? String(Math.max(1, v + sign * step)) : String(Math.max(step, Number((v + sign * step).toPrecision(10))));
                            };
                            row.append(b);
                        }
                        l.append(row);
                    }
                    $('fields').append(l);
                    controls.set(f.key, c);
                }
                ready = true;
                if (loadedJob) restore(loadedJob); else if ($('project').value) controls.get('save lora name').value = $('project').value;
            } else if (reset) {
                for (const f of d.fields) {
                    const c = controls.get(f.key);
                    if (!c) continue;
                    if (c.type === 'checkbox') c.checked = !!f.value; else c.value = f.value ?? '';
                }
            }
            $('message').textContent = reset ? 'デフォルト設定を取得しました。' : '設定取得済み';
            validate();
        } catch (e) {
            $('message').textContent = e.message;
        }
        lock();
    }

    // Loss のグラフを描画する。
    function graph(p) {
        const c = $('loss'), g = c.getContext('2d'), w = c.width, h = c.height;
        g.clearRect(0, 0, w, h);
        if (!p.length) return;
        const lo = Math.min(...p.map(x => x[1])), hi = Math.max(...p.map(x => x[1])), end = Math.max(1, p[p.length - 1][0]);
        g.strokeStyle = '#586273';
        g.strokeRect(50, 15, w - 65, h - 45);
        g.fillStyle = '#c5cbd5';
        g.fillText(hi.toPrecision(4), 3, 20);
        g.fillText(lo.toPrecision(4), 3, h - 30);
        g.fillText(String(end), w - 45, h - 8);
        g.strokeStyle = '#9cc8ff';
        g.beginPath();
        p.forEach(([x, y], i) => {
            const a = 50 + x / end * (w - 65), b = h - 30 - (y - lo) / (hi - lo || 1) * (h - 45);
            i ? g.lineTo(a, b) : g.moveTo(a, b);
        });
        g.stroke();
    }

    // 学習状態を定期的に取得する。
    async function poll() {
        try {
            const d = await api('status');
            active = requestPending || ['submitting', 'queued', 'preparing', 'running', 'stopping', 'unknown'].includes(d.state);
            if (active && d.settings && !loadedJob) {
                loadedJob = d.settings;
                restore(loadedJob);
            }
            if (!active) loadedJob = null;
            lock();
            if (!requestPending && !(startError && d.state === 'idle')) $('state').textContent = ({ idle: '待機中', submitting: '開始要求送信中', queued: '実行開始待ち', preparing: '処理開始・学習ログ待ち', running: '学習中', stopping: '停止要求中', unknown: '状態不明（Forge Neoを確認）', completed: '完了', stopped: '停止', failed: '失敗' })[d.state] || d.state;
            $('notice').textContent = d.notice || '';
            $('progress').max = d.total || 1;
            $('progress').value = d.step;
            $('steps').textContent = `${d.step} / ${d.total} steps`;
            $('stop').disabled = $('saveStop').disabled = d.state !== 'running';
            $('elapsed').textContent = `経過時間: ${Math.floor(d.elapsed / 60)}分 ${d.elapsed % 60}秒`;
            if (d.state !== 'idle' && d.message && !requestPending) $('message').textContent = d.state === 'running' ? '学習ログ取得済み' : d.message;
            graph(d.points);
        } catch (e) {
            $('state').textContent = '状態取得不可';
            $('settings').disabled = true;
        } finally {
            setTimeout(poll, 2000);
        }
    }
    $('directoryBrowse').onclick = async () => {
        const b = $('directoryBrowse');
        b.disabled = true;
        try {
            const d = await api('directory/browse', { path: $('directory').value.trim() });
            if (d.path) {
                $('directory').value = d.path;
                validate();
            }
        } catch (e) {
            $('message').textContent = e.message;
        } finally {
            b.disabled = false;
        }
    };
    $('refresh').onclick = async () => {
        await connection();
    };
    $('defaults').onclick = async () => {
        if (confirm('現在の学習設定をデフォルト値に置き換えますか？')) await load(true);
    };
    $('directory').addEventListener('input', () => {
        datasetValid = false;
        ++checkSequence;
        lock();
        $('datasetStatus').textContent = 'フォルダ指定を確認してください。';
    });
    $('directory').addEventListener('change', validate);
    $('project').onchange = () => {
        if (controls.has('save lora name')) controls.get('save lora name').value = $('project').value;
        validate();
    };
    $('form').onsubmit = async e => {
        e.preventDefault();
        if (!/^[A-Za-z0-9_-]+$/.test(controls.get('save lora name').value)) {
            $('message').textContent = 'LoRA保存名は半角英数字・アンダースコア・ハイフンのみ使用できます。';
            return;
        }
        const check = await validate();
        if (!check || check.errors.length) return;
        if (check.warnings.length && !confirm('学習データに警告があります。続行しますか？\n' + check.warnings.join('\n'))) return;
        if (!confirm('Forge Neoで別の学習や画像生成を実行していないことを確認してください。学習を開始しますか？')) return;
        startError = false;
        requestPending = true;
        active = true;
        lock();
        $('state').textContent = '開始要求送信中';
        $('message').textContent = '学習設定を送信中';
        try {
            await api('start', { ...collect(), accept_warnings: !!check.warnings.length });
        } catch (e) {
            startError = true;
            active = false;
            lock();
            $('state').textContent = '開始要求失敗';
            $('message').textContent = e.message;
        } finally {
            requestPending = false;
        }
    };
    for (const [id, save] of [['stop', false], ['saveStop', true]]) $(id).onclick = async () => {
        try {
            await api('stop', { save });
        } catch (e) {
            $('message').textContent = e.message;
        }
    };

    // 現在の入力値を API に渡す形式にまとめる。
    function collect() {
        return { project: $('project').value, directory: $('directory').value.trim(), settings: Object.fromEntries([...controls].map(([k, c]) => [k, c.type === 'checkbox' ? c.checked : c.value])) };
    }
    let currentPreset = '';
    const presetExplorer = ProjectExplorer.create($('projectDialog'), {
        list: async () => (await api('presets')).names.map(name => ({ id: name, title: name })),
        current: () => currentPreset,
        name: () => currentPreset,
        error: message => {
            $('message').textContent = message;
        },
        save: async name => {
            if (active) return false;
            const names = (await api('presets')).names;
            const overwrite = names.some(n => n.toLowerCase() === name.toLowerCase());
            if (overwrite && !confirm('「' + name + '」を上書きしますか？')) return false;
            if (active) return false;
            await api('preset', { action: 'save', name, overwrite, data: collect() });
            currentPreset = name;
            $('message').textContent = '設定を保存しました。';
        },
        open: async name => {
            if (active) return false;
            const d = await api('preset', { action: 'open', name });
            if (active) return false;
            restore(d.data);
            currentPreset = name;
            $('message').textContent = '設定を読み込みました。';
        },
        trash: async name => {
            if (active) return false;
            await api('preset', { action: 'delete', name });
            if (currentPreset === name) currentPreset = '';
            $('message').textContent = '設定をごみ箱に移動しました。';
        }
    });
    function showPreset(mode) {
        if (active || !ready) return;
        const pending = presetExplorer.show(mode);
        const dialog = $('projectDialog');
        dialog.querySelector('[data-pe="title"]').textContent = mode === 'save' ? '設定を保存' : '設定を開く';
        dialog.querySelector('[data-pe="name"]').placeholder = '設定名';
        dialog.querySelector('[data-pe="search"]').placeholder = '設定を検索';
        dialog.querySelector('[data-pe="list"]').setAttribute('aria-label', '保存済み設定一覧');
        return pending;
    }
    $('presetSave').onclick = () => showPreset('save');
    $('presetOpen').onclick = () => showPreset('open');
    connection().then(ok => {
        if (ok) load();
    });
    poll();
})();
