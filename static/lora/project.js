const base = '/lora/api/';
export async function api(path, options) {
    const r = await fetch(base + path, options);
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || '通信エラー');
    return data;
}
export async function saveProject(state) {
    const form = new FormData();
    const data = structuredClone(state);
    for (const group of ['references','sources']) {
        for (const [i, item] of data[group].entries()) {
            const blob = await (await fetch(item.url)).blob();
            form.append(`${group}_${i}`, blob, 'image.png');
            delete item.url;
        }
    }
    form.append('project', JSON.stringify(data));
    return api('save', {method:'POST',body:form});
}
export async function downloadProject(title) {
    const r = await fetch(base+'download?title='+encodeURIComponent(title));
    if (!r.ok) throw new Error((await r.json()).error);
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement('a'); a.href=url; a.download=(title).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') + '_lora_' + localExportTimestamp_static_lora_project_js() + '.zip'; a.click();
    setTimeout(()=>URL.revokeObjectURL(url), 30000);
}
export function readFile(file) {
    return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file);});
}
export async function imageFrom(url) {
    const im=new Image(); im.src=url; await im.decode(); return im;
}

function localExportTimestamp_static_lora_project_js() {
    const now = new Date();
    const pad = (value, width = 2) => String(value).padStart(width, '0');
    return `${pad(now.getFullYear(), 4)}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}_${pad(now.getMilliseconds(), 3)}`;
}
