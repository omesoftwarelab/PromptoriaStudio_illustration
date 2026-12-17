'use strict';
window.ProjectExplorer = {    
create(dialog, adapter) {
        const get = k => dialog.querySelector(`[data-pe="${k}"]`), list = get('list'), search = get('search'), status = get('status'), confirmButton = get('confirm'), trash = get('trash');
        let items = [], mode = 'open', busy = false;
        function update() {
            confirmButton.disabled = busy || (mode === 'open' && !list.value);
            trash.disabled = busy || !list.value || !adapter.trash;
            get('refresh').disabled = busy;
            get('close').disabled = busy;
            list.disabled = busy;
            search.disabled = busy;
            get('name').disabled = busy;
        }
        function render(selected = list.value) {
            const filtered = items.filter(x => x.title.toLocaleLowerCase().includes(search.value.toLocaleLowerCase()));
            list.replaceChildren(...filtered.map(x => new Option(x.title, x.id)));
            list.value = selected;
            status.textContent = `${filtered.length} 件`;
            update();
        }
        async function refresh() {
            items = await adapter.list();
            render(list.value || adapter.current());
        }
        async function run(fn) {
            if (busy) return;
            busy = true;
            update();
            try {
                await fn();
            } catch (e) {
                status.textContent = e.message;
                adapter.error?.(e.message);
            } finally {
                busy = false;
                update();
            }
        }
        async function accept() {
            await run(async () => {
                let result;
                if (mode === 'open') {
                    if (!list.value) return;
                    result = await adapter.open(list.value);
                } else {
                    const name = get('name').value.trim();
                    if (!name) throw Error('プロジェクト名を入力してください');
                    result = await adapter[mode === 'new' ? 'create' : 'save'](name);
                }
                if (result !== false) dialog.close();
            });
        }
        get('close').onclick = () => dialog.close();
        get('refresh').onclick = () => run(refresh);
        search.oninput = () => render();
        list.onchange = update;
        list.ondblclick = accept;
        confirmButton.onclick = accept;
        trash.hidden = !adapter.trash;
        trash.onclick = () => run(async () => {
            const item = items.find(x => x.id === list.value);
            if (!item || !window.confirm(`「${item.title}」をOSのごみ箱に移動しますか？`)) return;
            if (await adapter.trash(item.id) !== false) await refresh();
        });
        dialog.addEventListener('cancel', e => {
            if (busy) e.preventDefault();
        });
        return {            
async show(next = 'open') {
                if (busy) return;
                mode = next;
                get('title').textContent = next === 'open' ? 'プロジェクトを開く' : next === 'new' ? '新規プロジェクト' : 'プロジェクトを保存';
                get('name').hidden = next === 'open';
                get('name').value = next === 'new' ? '' : adapter.name();
                get('browse').hidden = next !== 'open';
                confirmButton.textContent = next === 'open' ? '開く' : next === 'new' ? '作成' : '保存';
                search.value = '';
                status.textContent = '';
                list.replaceChildren();
                dialog.showModal();
                update();
                if (next === 'open') await run(refresh);
            }        
};
    }
};
