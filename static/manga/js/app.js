import { pageImageEditor, exportPageImages } from './page_images.js';
import { layerEditor, paintLayers } from './layers.js';
import { api } from './api.js';
import { mini } from './layout.js';
import { draw, position, bounds, overlay } from './canvas.js';
const $ = id => document.getElementById(id);
let state, selected = null, dirty = false, busy = false;
const keys = ['positive', 'negative', 'size', 'steps', 'cfg_scale', 'seed', 'sampler_name', 'scheduler', 'checkpoint', 'loras'];
const settingsKeys = keys.slice(2);
const status = t => $('status').textContent = t;
$('museMessage').onclick = async () => {
    try {
        const c = await fetch('/api/prompt-list/control', { cache: 'no-store' }).then(async r => {
            const data = await r.json();
            if (!r.ok) throw Error(data.error || r.status);
            return data;
        });
        if (!c.enabled) throw Error('設定画面でMuse APIを有効にしてください。');
        if (!c.url || !c.token) throw Error('Muse APIの接続先またはトークンを取得できません。');
        if (!c.permissions.includes('read')) throw Error('Muse APIの読み取り権限を有効にしてください。');
        const url = c.url.replace(/\/$/, '');
        if (/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(url)) throw Error('Museから接続できるよう、設定画面でTailscaleを有効にしてアプリを再起動してください。');
        const message = `Promptoria Studio illustrationの漫画作成APIに接続してください。
接続先: ${url}
認証: Authorization: Bearer ${c.token}
許可された権限: ${c.permissions.join(', ')}

HTTPクライアントを使い、すべてのAPIリクエストに上記のAuthorizationヘッダーを付けてください。JSON送信時はContent-Type: application/jsonを指定してください。
最初にGET ${url}/api/muse/guide を実行し、返されたMarkdown仕様書を読んでください。次にGET ${url}/api/muse/manga/guide で漫画制作ガイドを読み、GET ${url}/api/muse/manga/state で接続を確認してください。GET ${url}/api/muse/manga/templates と GET ${url}/api/muse/manga/capabilities でコマ割りと利用可能な生成設定・画像サイズを取得してください。
接続確認の段階では読み取りのみ行い、漫画の作成・変更・画像生成は行わないでください。接続結果と利用可能な操作を日本語で報告し、次の指示を待ってください。Forge Neoの一覧取得に失敗した場合はAPI接続の成否と区別して報告してください。
以後は仕様書に従い、ユーザーが指示した操作のみ実行してください。生成設定はcapabilitiesの選択肢から選び、更新前に最新revisionを取得し、生成には操作ごとに新しいrequest_idを使用してください。エラー時はHTTPステータスと内容を報告し、無断で再生成しないでください。認証トークンは報告やログに含めず、指定の接続先以外へ送信しないでください。`;
        let copied = false;
        if (navigator.clipboard && window.isSecureContext) {
            try {
                await navigator.clipboard.writeText(message);
                copied = true;
            } catch (_) { }
        }
        if (!copied) {
            const t = document.createElement('textarea');
            t.value = message;
            t.style.position = 'fixed';
            t.style.opacity = '0';
            document.body.append(t);
            try {
                t.select();
                copied = document.execCommand('copy');
            } finally {
                t.remove();
            }
        }
        if (!copied) throw Error('クリップボードへのコピーに失敗しました。');
        status('Museとの連携メッセージをコピーしました。Museのチャットに貼り付けてください。');
    } catch (e) {
        status(e.message);
    }
};

const editor = layerEditor(api, action, () => state, () => state?.panels.find(p => p.id === selected), s => {
    state = s;
    render();
}, status, () => dirty);
let pageLayerActive = false;
const pageControls = $('layerControls').cloneNode(true);
pageControls.id = 'page_layerControls';
for (const el of pageControls.querySelectorAll('[id]')) el.id = 'page_' + el.id;
$('pageLayerEditor').append(pageControls);
const pageEditor = layerEditor(api, action, () => state, () => ({id:'page',layers:state?.page_layers || []}), s => {
    state=s; pageImages.clearSelection(); pageLayerActive=true; render();
}, status, () => dirty || editor.isDirty(), true);
const pageImages = pageImageEditor(api, imageAction, () => state, s => { state = s; }, () => !busy && !dirty && !(editor.isDirty() || pageEditor.isDirty()), renderImageOnly, () => { pageLayerActive=false; });
const backgroundRows = [];
const backgroundEditor = BackgroundEditor.create({rows:backgroundRows,single:true,rectangle:true,
    options:()=>({blur:'0',shrink:'0',white:'0'}),
    async onApply(row,blob) {
        const form=new FormData();
        form.append('revision',row.revision);
        form.append('image',blob,'foreground.png');
        const r=await fetch('/api/muse/manga/page-images',{method:'POST',body:form});
        const d=await r.json(); if(!r.ok)throw Error(d.error||r.status);
        state=d; pageImages.select(d.page_images.at(-1).id); render();
    }
});
$('applyEdit').textContent='自由配置画像に追加';
$('preview').addEventListener('close',()=>{backgroundRows.length=0;});
async function openBackground(source,url) {
    if(!source?.image || busy || dirty || editor.isDirty() || pageEditor.isDirty()) return;
    await action(async()=>{
        const revision=state.revision;
        const r=await fetch(url,{cache:'no-store'});
        if(!r.ok)throw Error('画像取得に失敗しました。');
        const row={file:new File([await r.blob()],'画像.png',{type:'image/png'}),revision};
        backgroundRows.splice(0,backgroundRows.length,row);
        await backgroundEditor.open(row);
    });
}
$('panelRemoveBackground').onclick=()=>openBackground(state.panels.find(p=>p.id===selected),`/api/muse/manga/panels/${selected}/image`);
$('pageRemoveBackground').onclick=()=>{const p=pageImages.current();if(p)openBackground(p,`/api/muse/manga/page-images/${p.id}`);};
const cropDialog=$('cropDialog'), cropCanvas=$('cropCanvas'), cropCtx=cropCanvas.getContext('2d');
let cropSource, cropImg, cropDrag;
const cropFields=['cropX','cropY','cropW','cropH'];
function cropBox(){return cropFields.map(k=>Number($(k).value));}
function setCropBox(box){cropFields.forEach((k,i)=>$(k).value=box[i]);paintCrop();}
function validCrop(){
    const [x,y,w,h]=cropBox();
    return cropImg && [x,y,w,h].every(Number.isInteger) && x>=0 && y>=0 && w>0 && h>0 && x+w<=cropImg.naturalWidth && y+h<=cropImg.naturalHeight && ($('cropShape').value!=='circle'||w===h);
}
function paintCrop(){
    if(!cropImg)return;
    const cw=cropCanvas.width,ch=cropCanvas.height;
    cropCtx.clearRect(0,0,cw,ch);cropCtx.drawImage(cropImg,0,0,cw,ch);
    $('cropApply').disabled=!validCrop();
    if(!validCrop())return;
    const [x,y,w,h]=cropBox().map((v,i)=>v*(i%2?ch/cropImg.naturalHeight:cw/cropImg.naturalWidth));
    cropCtx.save();cropCtx.beginPath();cropCtx.rect(0,0,cw,ch);
    if($('cropShape').value==='rectangle')cropCtx.rect(x,y,w,h);
    else {cropCtx.moveTo(x+w,y+h/2);cropCtx.ellipse(x+w/2,y+h/2,w/2,h/2,0,0,Math.PI*2);}
    cropCtx.fillStyle='rgba(0,0,0,.55)';cropCtx.fill('evenodd');cropCtx.restore();
}
async function openCrop(source,kind,url){
    if(!source?.image||busy||dirty||editor.isDirty()||pageEditor.isDirty())return;
    await action(async()=>{
        const revision=state.revision;
        const r=await fetch(url,{cache:'no-store'});if(!r.ok)throw Error('画像取得に失敗しました。');
        const objectUrl=URL.createObjectURL(await r.blob());
        const img=new Image();try{img.src=objectUrl;await img.decode();}finally{URL.revokeObjectURL(objectUrl);}
        cropImg=img;cropSource={revision,source:kind,id:source.id};
        const w=img.naturalWidth,h=img.naturalHeight,k=Math.min(1,800/Math.max(w,h));
        cropCanvas.width=Math.max(1,Math.round(w*k));cropCanvas.height=Math.max(1,Math.round(h*k));
        $('cropShape').value='circle';const size=Math.min(w,h);
        setCropBox([Math.floor((w-size)/2),Math.floor((h-size)/2),size,size]);cropDialog.showModal();
    });
}
function cropPoint(e){const r=cropCanvas.getBoundingClientRect();return [Math.max(0,Math.min(cropImg.naturalWidth,Math.round((e.clientX-r.left)/r.width*cropImg.naturalWidth))),Math.max(0,Math.min(cropImg.naturalHeight,Math.round((e.clientY-r.top)/r.height*cropImg.naturalHeight)))];}
cropCanvas.onpointerdown=e=>{if(e.button!==0)return;cropDrag=cropPoint(e);cropCanvas.setPointerCapture(e.pointerId);};
cropCanvas.onpointermove=e=>{if(!cropDrag)return;const [a,b]=cropDrag,[x,y]=cropPoint(e);let w=Math.abs(x-a),h=Math.abs(y-b);if($('cropShape').value==='circle')w=h=Math.min(w,h);if(w&&h)setCropBox([x<a?a-w:a,y<b?b-h:b,w,h]);};
cropCanvas.onpointerup=cropCanvas.onpointercancel=()=>{cropDrag=null;};
$('cropShape').onchange=()=>{const [x,y,w,h]=cropBox();if($('cropShape').value==='circle')setCropBox([x,y,Math.min(w,h),Math.min(w,h)]);else paintCrop();};
for(const k of cropFields)$(k).oninput=paintCrop;
$('cropClose').onclick=()=>cropDialog.close();
cropDialog.addEventListener('close',()=>{cropImg=null;cropDrag=null;});
$('cropApply').onclick=()=>{if(!validCrop())return;action(async()=>{
    state=await api('/crop','POST',{...cropSource,shape:$('cropShape').value,box:cropBox()});
    cropDialog.close();pageImages.select(state.page_images.at(-1).id);render();
});};
$('panelCrop').onclick=()=>openCrop(state.panels.find(p=>p.id===selected),'panel',`/api/muse/manga/panels/${selected}/image`);
$('pageCrop').onclick=()=>{const p=pageImages.current();if(p)openCrop(p,'page-image',`/api/muse/manga/page-images/${p.id}`);};
function render() {
    if (!state.panels.some(p => p.id === selected)) selected = state.panels[0]?.id;
    draw($('page'), state, selected, choose, upload, transform, editor, () => !busy && !dirty && !(editor.isDirty() || pageEditor.isDirty()));
    const p = state.panels.find(p => p.id === selected);
    $('fields').disabled = !p;
    $('panelTitle').textContent = p ? `コマ ${state.panels.indexOf(p) + 1} の設定` : 'コマ設定';
    for (const k of ['positive', 'negative']) $(k).value = p?.[k] || '';
    const g = p?.settings;
    if (g) {
        $('size').value = `${g.width}x${g.height}`;
        for (const k of ['steps', 'cfg_scale', 'sampler_name', 'scheduler', 'checkpoint']) $(k).value = g[k];
        $('seed').value = g.seeds[0];
        $('loras').value = g.loras.map(x => `<lora:${x.name}:${x.weight}>`).join(', ');
    }
    showPlan('pagePlan', state.plan, { theme: 'テーマ', title: 'タイトル', story: 'ストーリー', characters: '登場人物', style: '画風' });
    showPlan('panelPlan', p?.plan, { scene: '場面', role: '役割', composition: '構図', dialogue: 'セリフ', narration: 'ナレーション', balloon_notes: '吹き出し案' });
    dirty = false;
    $('projectTitle').textContent = (state.project_title || '未保存') + (state.saved_revision !== state.revision ? ' *' : '');
    const t = p?.transform || { scale: 1, x: 0, y: 0 };
    $('scale').value = Math.log10(t.scale);
    $('scaleValue').value = t.scale.toFixed(2);
    for (const k of ['scale', 'deleteImage', 'resetImage', 'panelRemoveBackground', 'panelCrop', 'panelImageVisibility']) $(k).disabled = !p?.image;
    const hidden = p?.image?.visible === false;
    $('panelImageVisibility').textContent = hidden ? '👁̸' : '👁';
    $('panelImageVisibility').title = $('panelImageVisibility').ariaLabel = hidden ? '表示' : '非表示';
    editor.render();
    pageEditor.render();
    renderImageOnly();
}
function discard() {
    return !(dirty || (editor.isDirty() || pageEditor.isDirty())) || confirm('未反映の変更を破棄しますか？');
}
function choose(id) {
    if (busy || !discard()) return false;
    if (id !== selected || pageImages.hasSelection() || pageLayerActive) {
        pageImages.clearSelection();
        pageLayerActive=false;
        selected = id;
        render();
    }
    return true;
}
async function action(fn) {
    if (busy) return;
    busy = true;
    try {
        await fn();
    } catch (e) {
        status(e.message);
    } finally {
        busy = false;
    }
}
for (const k of keys) $(k).oninput = () => {
    dirty = true;
    status('未反映の変更あり');
};
async function apply() {
    const [width, height] = $('size').value.split('x').map(Number);
    const settings = { width, height, steps: Number($('steps').value), cfg_scale: Number($('cfg_scale').value), seeds: [Number($('seed').value)], loras: $('loras').value };
    for (const k of ['sampler_name', 'scheduler', 'checkpoint']) settings[k] = $(k).value;
    state = await api('/panels/' + selected, 'PATCH', { revision: state.revision, positive: $('positive').value, negative: $('negative').value, settings });
    render();
}
$('apply').onclick = () => action(async () => {
    if ((editor.isDirty() || pageEditor.isDirty())) {
        status('先に文字設定を反映してください');
        return;
    }
    await apply();
    status('反映しました');
});
window.addEventListener('beforeunload', e => {
    if (backgroundEditor.dirty || dirty || (editor.isDirty() || pageEditor.isDirty()) || (state && state.saved_revision !== state.revision)) {
        e.preventDefault();
        e.returnValue = '';
    }
});
editor.onSelection(() => {
    if (state) renderImageOnly();
});
await action(async () => {
    const d = await api('/templates');
    const sizes = await api('/sizes');
    for (const x of sizes.size_presets) {
        const o = document.createElement('option');
        o.value = `${x.width}x${x.height}`;
        o.textContent = `${x.ratio} — ${x.width} × ${x.height}`;
        $('size').append(o);
    }
    state = await api('/state');
    await editor.loadFonts();
    await pageEditor.loadFonts();
    for (const l of d.templates) {
        const b = document.createElement('button');
        b.append(mini(l), document.createTextNode(l.label));
        b.onclick = () => action(async () => {
            if (l.id === state.layout || !confirm('コマ割りを変更すると現在のコマ設定が消えます。変更しますか？')) return;
            state = await api('/layout', 'PUT', { revision: state.revision, layout: l.id, replace: true });
            render();
            status('コマ割りを変更しました');
        });
        $('layouts').append(b);
    }
    render();
});
setInterval(() => {
    if (!state || dirty || (editor.isDirty() || pageEditor.isDirty()) || busy || $('preview').open || cropDialog.open || document.getElementById('projectDialog').open) return;
    action(async () => {
        const s = await api('/state');
        if (!dirty && s.revision !== state.revision) {
            state = s;
            render();
            status('編集状態を同期しました');
        }
        await processExports();
    });
}, 2000);

function imageAction(fn) {
    if ((editor.isDirty() || pageEditor.isDirty())) {
        status('先に文字設定を反映してください');
        return;
    }
    return action(async () => {
        await fn();
        const wasDirty = dirty, values = keys.map(k => $(k).value);
        render();
        if (wasDirty) {
            keys.forEach((k, i) => $(k).value = values[i]);
            dirty = true;
        }
        status('画像設定を反映しました');
    });
}
function renderImageOnly() {
    const free = pageImages.hasSelection();
    if (!state.page_layers?.length) pageLayerActive=false;
    $('panelEditor').hidden = free || pageLayerActive;
    $('pageLayerEditor').hidden = !pageLayerActive;
    $('pageImageEditor').hidden = !free;
    draw($('page'), state, free || pageLayerActive ? null : selected, choose, upload, transform, editor, () => !busy && !dirty && !(editor.isDirty() || pageEditor.isDirty()));
    pageImages.render();
    renderPageLayers();
    const t = state.panels.find(p => p.id === selected)?.transform || { scale: 1 };
    $('scale').value = Math.log10(t.scale);
    $('scaleValue').value = t.scale.toFixed(2);
}
function selectPageLayer(id) {
    if (busy || dirty || editor.isDirty() || pageEditor.isDirty()) return false;
    pageImages.clearSelection(); pageLayerActive=true;
    return pageEditor.select(id);
}
pageEditor.onSelection(() => { if(state) renderImageOnly(); });
for (const [id,type] of [['pageTextAdd','text'],['pageBalloonAdd','balloon']]) $(id).onclick=()=>{
    if (!busy && !dirty && !editor.isDirty() && !pageEditor.isDirty()) pageEditor.add(type);
};
$('pageLayerList').onchange=()=>{if(!selectPageLayer($('pageLayerList').value)) renderPageLayers();};
function renderPageLayers() {
    const page=$('page'), w=page.offsetWidth,h=page.offsetHeight;
    const all=state.page_layers || [], list=$('pageLayerList');
    list.replaceChildren(...all.map(l=>new Option(l.type==='text'?l.text||'文字':l.balloonType,l.id)));
    list.value=pageLayerActive?pageEditor.selected()||'':'';
    for(const el of page.querySelectorAll('.page-free-layer')) if(!all.some(l=>l.id===el.dataset.layerId)) el.remove();
    for(const l of all){
        let el=[...page.querySelectorAll('.page-free-layer')].find(e=>e.dataset.layerId===l.id);
        if(!el){el=document.createElement('div');el.className='page-free-layer';el.dataset.layerId=l.id;el.append(document.createElement('canvas'),document.createElement('div'));page.append(el);}
        el.style.display = l.visible === false ? 'none' : '';
        const [c,hit]=el.children;
        Object.assign(el.style,{left:`${-page.clientLeft}px`,top:`${-page.clientTop}px`,width:`${w}px`,height:`${h}px`,zIndex:10+state.page_order.indexOf(l.id)});
        const paint=v=>{paintLayers(c,{layers:[v]});const [bw,bh]=bounds(v,w,h);Object.assign(hit.style,{left:`${v.x*w-bw/2}px`,top:`${v.y*h-bh/2}px`,width:`${bw}px`,height:`${bh}px`});overlay(el,null,pageLayerActive&&pageEditor.selected()===v.id?v:null);};
        hit.className='page-layer-hit';paint(l);
        el.onpointerdown=e=>{
            if(e.button!==0 || !selectPageLayer(l.id))return;
            e.preventDefault();const sx=e.clientX,sy=e.clientY,mode=e.target.dataset.handle;let next=null;
            el.setPointerCapture(e.pointerId);
            const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
            el.onpointermove=ev=>{const dx=ev.clientX-sx,dy=ev.clientY-sy;if(Math.hypot(dx,dy)<3&&!next)return;
                next=mode==='tail'?{tailX:clamp(l.tailX+dx/w,-1,1),tailY:clamp(l.tailY+dy/h,-1,1)}:mode==='resize'?(l.type==='balloon'?{width:clamp(l.width+2*dx/w,.05,1),height:clamp(l.height+2*dy/h,.05,1)}:{fontSize:clamp(l.fontSize*(1+2*dx/Math.max(1,bounds(l,w,h)[0])),.01,.25)}):{x:clamp(l.x+dx/w,0,1),y:clamp(l.y+dy/h,0,1)};paint({...l,...next});};
            const finish=cancel=>{el.onpointermove=el.onpointerup=el.onpointercancel=null;if(next&&!cancel)pageEditor.patch(l.id,next);paint(l);};
            el.onpointerup=()=>finish(false);el.onpointercancel=()=>finish(true);
        };
    }
}

function upload(id, file) {
    if (id !== selected && !discard()) return;
    if (id !== selected) dirty = false;
    imageAction(async () => {
        const form = new FormData();
        form.append('revision', state.revision);
        form.append('image', file);
        const r = await fetch('/api/muse/manga/panels/' + id + '/image', { method: 'POST', body: form });
        const d = await r.json();
        if (!r.ok) throw Error(d.error || r.status);
        state = d;
        pageImages.clearSelection();
        pageLayerActive=false;
        selected = id;
    });
}
function transform(id, t) {
    imageAction(async () => {
        state = await api('/panels/' + id + '/transform', 'PATCH', { revision: state.revision, ...t });
    });
}
$('openImage').onclick = () => $('imageFile').click();
$('imageFile').onchange = () => {
    const f = $('imageFile').files[0];
    if (f && selected) upload(selected, f);
    $('imageFile').value = '';
};
$('deleteImage').onclick = () => {
    if (confirm('このコマの画像を削除しますか？')) imageAction(async () => {
        state = await api('/panels/' + selected + '/image', 'DELETE', { revision: state.revision });
    });
};
$('panelImageVisibility').onclick = () => { const p = state.panels.find(p => p.id === selected); if (p?.image) transform(p.id, {visible:p.image.visible === false}); };
$('resetImage').onclick = () => transform(selected, { scale: 1, x: 0, y: 0 });
$('scale').oninput = () => {
    $('scaleValue').value = Math.pow(10, Number($('scale').value)).toFixed(2);
    const img = $('page').querySelector('.selected img');
    const p = state.panels.find(p => p.id === selected);
    if (img && p) position(img, { ...p.transform, scale: Math.pow(10, Number($('scale').value)) });
};
$('scale').onchange = () => transform(selected, { scale: Math.pow(10, Number($('scale').value)) });

$('catalog').onclick = () => action(async () => {
    const d = await api('/capabilities');
    for (const [id, k] of [['samplers', 'sampler_name'], ['schedulers', 'scheduler'], ['models', 'checkpoint']]) {
        const list = $(id);
        list.replaceChildren();
        for (const name of d.settings[k].choices || []) {
            const o = document.createElement('option');
            o.value = name;
            list.append(o);
        }
    }
    status(d.catalogs_complete ? '生成設定一覧を取得しました' : '一部の生成設定一覧を取得できませんでした');
});
$('generate').onclick = () => action(async () => {
    if (!selected || (editor.isDirty() || pageEditor.isDirty())) return;
    if (dirty) await apply();
    const id = selected;
    const request_id = Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
    const job = await api('/panels/' + id + '/generate', 'POST', { revision: state.revision, request_id });
    $('fields').disabled = true;
    try {
        let j = job;
        while (j.status === 'running') {
            status('画像生成中…');
            await new Promise(r => setTimeout(r, 2500));
            j = await api('/jobs/' + job.job_id);
        }
        state = await api('/state');
        render();
        status(j.status === 'completed' ? '画像生成が完了しました' : j.error || '画像生成に失敗しました');
    } finally {
        $('fields').disabled = false;
    }
});

function showPlan(id, plan, labels) {
    const el = $(id);
    el.replaceChildren();
    for (const [k, label] of Object.entries(labels)) {
        if (!plan?.[k]) continue;
        const b = document.createElement('b');
        b.textContent = label;
        const p = document.createElement('p');
        p.textContent = plan[k];
        el.append(b, p);
    }
}
$('generateAll').onclick = () => action(async () => {
    if (!state || (editor.isDirty() || pageEditor.isDirty()) || !confirm('全コマの画像を生成しますか？成功したコマの画像は差し替わります。')) return;
    if (dirty) await apply();
    const request_id = Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
    let j = await api('/generate', 'POST', { revision: state.revision, request_id });
    $('fields').disabled = true;
    try {
        while (j.status === 'running') {
            status(`連続生成中 ${j.completed}/${j.total}`);
            await new Promise(r => setTimeout(r, 2500));
            j = await api('/jobs/' + j.job_id);
            state = await api('/state');
            render();
            $('fields').disabled = true;
        }
        state = await api('/state');
        render();
        status(j.status === 'completed' ? '全コマ生成完了' : j.error || '連続生成失敗');
    } finally {
        $('fields').disabled = false;
    }
});

let resizeFrame;
window.addEventListener('resize', () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
        if (state) renderImageOnly();
    });
});

function projectClean() {
    if (dirty || (editor.isDirty() || pageEditor.isDirty())) {
        status('先に未反映の設定を反映してください');
        return false;
    }
    return true;
}
function replaceOK() {
    return projectClean() && (state.saved_revision === state.revision || confirm('プロジェクトに未保存の変更があります。破棄しますか？'));
}
async function projectCall(path, method, data) {
    if (busy) throw Error('処理中です');
    busy = true;
    try {
        state = await api(path, method, { revision: state.revision, ...data });
        render();
    } finally {
        busy = false;
    }
}
const explorer = window.ProjectExplorer.create($('projectDialog'), {    
list: async () => (await api('/projects')).projects, current: () => state?.project_id, name: () => state?.project_title || '', save: async title => {
        if (!projectClean()) return false;
        await projectCall('/projects', 'POST', { title });
    }, open: async id => {
        if (!replaceOK()) return false;
        await projectCall('/projects/' + id + '/open', 'POST', { replace: true });
    }, trash: async id => {
        await projectCall('/projects/' + id, 'DELETE', {});
    }, error: status
});
$('saveAs').onclick = () => {
    if (!busy && projectClean()) explorer.show('save');
};
$('saveProject').onclick = () => {
    if (busy || !projectClean()) return;
    if (!state.project_id) {
        explorer.show('save');
        return;
    }
    if (confirm('現在のプロジェクトを上書き保存しますか？')) projectCall('/projects', 'POST', { id: state.project_id, title: state.project_title, overwrite: true }).catch(e => status(e.message));
};
$('openProject').onclick = () => {
    if (!busy) explorer.show('open');
};
$('newProject').onclick = () => {
    if (!busy && replaceOK()) projectCall('/projects/new', 'POST', { replace: true }).catch(e => status(e.message));
};
async function exportBlob(width, height) {
    const { renderLayers } = await import('./layers.js');
    await document.fonts.ready;
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const ctx = out.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, width, height);
    const page = $('page'), factor = width / page.offsetWidth, margin = 8 * factor, pw = width - 2 * margin, ph = height - 2 * margin;
    try {
        for (const p of state.panels) {
            const [x, y, w, h] = p.rect.map((v, i) => v * (i % 2 ? ph : pw));
            const border = 2 * factor;
            ctx.save();
            ctx.translate(margin + x, margin + y);
            ctx.fillStyle = '#222';
            ctx.fillRect(0, 0, w, h);
            ctx.translate(border, border);
            const iw = w - 2 * border, ih = h - 2 * border;
            ctx.beginPath();
            ctx.rect(0, 0, iw, ih);
            ctx.clip();
            ctx.fillStyle = '#eee';
            ctx.fillRect(0, 0, iw, ih);
            if (p.image && p.image.visible !== false) {
                const img = [...page.children].find(b => b.dataset.pid === p.id)?.querySelector('img');
                if (!img) throw Error('画像が見つかりません');
                await img.decode();
                const t = p.transform || { scale: 1, x: 0, y: 0 }, scale = Math.max(iw / img.naturalWidth, ih / img.naturalHeight) * t.scale, dw = img.naturalWidth * scale, dh = img.naturalHeight * scale;
                ctx.drawImage(img, (iw - dw) / 2 + t.x * iw, (ih - dh) / 2 + t.y * ih, dw, dh);
            }
            renderLayers(ctx, p, iw, ih);
            ctx.restore();
        }
        await exportPageImages(ctx, state, width, height);
        return await new Promise((resolve, reject) => out.toBlob(b => b ? resolve(b) : reject(Error('PNG出力失敗')), 'image/png'));
    } finally {
        out.width = out.height = 0;
    }
}
$('exportPng').onclick = () => action(async () => {
    if (!projectClean()) return;
    const value = prompt('出力画像の横幅 (px)', '2100');
    if (value === null) return;
    const w = Number(value), h = Math.round(w * 297 / 210);
    if (!Number.isInteger(w) || w < 100 || w * h > 32000000) throw Error('出力サイズが範囲外です');
    const blob = await exportBlob(w, h), url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url;
    a.download = (state.project_title || 'manga').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') + '_manga_' + localExportTimestamp_static_manga_js_app_js() + '.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
});
async function processExports() {
    const d = await api('/exports/pending');
    for (const job of d.exports) {
        if (job.revision !== state.revision) continue;
        const blob = await exportBlob(job.width, job.height), form = new FormData();
        form.append('image', blob, 'manga.png');
        const r = await fetch('/api/muse/manga/exports/' + job.id, { method: 'POST', body: form });
        if (!r.ok) throw Error('PNG出力の保存に失敗しました');
    }
}

function localExportTimestamp_static_manga_js_app_js() {
    const now = new Date();
    const pad = (value, width = 2) => String(value).padStart(width, '0');
    return `${pad(now.getFullYear(), 4)}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}_${pad(now.getMilliseconds(), 3)}`;
}
