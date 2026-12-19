import { pngArchive, rasterPdf } from './document_export.js';
import { pageImageEditor, exportPageImages } from './page_images.js';
import { layerEditor, paintLayers } from './layers.js';
import { api } from './api.js';
import { mini } from './layout.js';
import { draw, position, bounds, overlay, layerDrag } from './canvas.js';
const $ = id => document.getElementById(id);
let state, selected = null, dirty = false, busy = false;
let dragging = false;
const editQueue = [];
function beginDrag() { dragging = true; }
function endDrag() { dragging = false; drainEdits(); }
function drainEdits() {
    if (busy || dragging || !editQueue.length) return;
    const {fn, resolve} = editQueue.shift();
    action(fn, false, true).then(resolve);
}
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
pageControls.hidden = false;
pageControls.id = 'page_layerControls';
for (const el of pageControls.querySelectorAll('[id]')) el.id = 'page_' + el.id;
$('pageLayerEditor').append(pageControls);
const pageVisibilityActions = $('pageVisibilityActions');
const expandedPanels = new Set();
const collapsedPanels = new Set();
const actionGroups = {
    panel: ['panelImageVisibility','deleteImage'],
    layer: ['layerVisibility','layerUp','layerDown','layerDelete'],
    pageLayer: ['page_layerVisibility','page_layerUp','page_layerDown','page_layerDelete'],
    image: ['pageImageVisibility','pageImageUp','pageImageDown','pageImageDelete']
};
for (const id of Object.values(actionGroups).flat()) pageVisibilityActions.append($(id));
for (const id of ['addText','addBalloon']) $('panelLayerAdd').append($(id));
$('addText').textContent = 'コマに文字を追加';
$('addBalloon').textContent = 'コマに吹き出しを追加';
for (const id of ['layerList','page_layerList']) $(id).closest('label').style.display = 'none';
for (const id of ['page_addText','page_addBalloon']) $(id).hidden = true;
const pageEditor = layerEditor(api, action, () => state, () => ({id:'page',layers:state?.page_layers || []}), s => {
    state=s; pageImages.clearSelection(); pageLayerActive=true; render();
}, status, () => dirty || editor.isDirty(), true);
const pageImages = pageImageEditor(api, imageAction, () => state, s => { state = s; }, () => !busy && !dragging && !dirty && !(editor.isDirty() || pageEditor.isDirty()), renderImageOnly, () => { pageLayerActive=false; }, beginDrag, endDrag);
const tabSections = {generation:'generationControls', image:'imageControls', layers:'layerControls'};
function showEditorTab(tab) {
    for (const [key,id] of Object.entries(tabSections)) $(id).hidden = key !== tab;
    for (const b of document.querySelectorAll('[data-editor-tab]')) b.setAttribute('aria-pressed', String(b.dataset.editorTab === tab));
}
for (const b of document.querySelectorAll('[data-editor-tab]')) b.onclick = () => showEditorTab(b.dataset.editorTab);
showEditorTab('generation');
editor.onSelection(() => { if (editor.selected()) showEditorTab('layers'); if (state) renderPageItemList(); });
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
    cropCtx.fillStyle='rgba(0,0,0,.55)';cropCtx.fill('evenodd');cropCtx.restore();cropCtx.strokeStyle='white';cropCtx.strokeRect(x,y,w,h);cropCtx.fillStyle='white';for(const a of [0,.5,1])for(const b of [0,.5,1])if(a!==.5||b!==.5)cropCtx.fillRect(x+a*w-3,y+b*h-3,6,6);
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
cropCanvas.onpointerdown=e=>{if(e.button!==0)return;const point=cropPoint(e),box=cropBox(),[x,y,w,h]=box,[px,py]=point,r=cropCanvas.getBoundingClientRect(),tx=10*cropImg.naturalWidth/r.width,ty=10*cropImg.naturalHeight/r.height;let sx=Math.abs(px-x)<tx?-1:Math.abs(px-x-w)<tx?1:0,sy=Math.abs(py-y)<ty?-1:Math.abs(py-y-h)<ty?1:0;const inside=px>=x-tx&&px<=x+w+tx&&py>=y-ty&&py<=y+h+ty;cropDrag={point,box,sx,sy,inside};cropCanvas.setPointerCapture(e.pointerId);};
cropCanvas.onpointermove=e=>{if(!cropDrag)return;const {point:[a,b],box:[x,y,w,h],sx,sy,inside}=cropDrag,[px,py]=cropPoint(e),W=cropImg.naturalWidth,H=cropImg.naturalHeight,dx=px-a,dy=py-b,cl=(v,l,u)=>Math.max(l,Math.min(u,v));
 if(!inside){let nw=Math.abs(dx),nh=Math.abs(dy);if($('cropShape').value==='circle')nw=nh=Math.min(nw,nh);if(nw&&nh)setCropBox([dx<0?a-nw:a,dy<0?b-nh:b,nw,nh]);return;}
 if(!sx&&!sy){setCropBox([cl(x+dx,0,W-w),cl(y+dy,0,H-h),w,h]);return;}
 let nw=sx?cl(w+sx*dx,1,sx<0?x+w:W-x):w,nh=sy?cl(h+sy*dy,1,sy<0?y+h:H-y):h;
 if((sx&&sy)||$('cropShape').value==='circle'){const k=cl(sx&&sy?(nw/w+nh/h)/2:sx?nw/w:nh/h,Math.max(1/w,1/h),Math.min((sx<0?x+w:W-x)/w,(sy<0?y+h:H-y)/h));nw=Math.max(1,Math.round(w*k));nh=Math.max(1,Math.round(h*k));if($('cropShape').value==='circle')nh=nw;}
 setCropBox([sx<0?x+w-nw:x,sy<0?y+h-nh:y,nw,nh]);};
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
    draw($('page'), state, selected, choose, upload, transform, editor, () => !busy && !dragging && !dirty && !(editor.isDirty() || pageEditor.isDirty()), beginDrag, endDrag);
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
    $('scale').value = Math.round(t.scale*100);
    $('scaleValue').value = Math.round(t.scale*100);
    for (const k of ['scale', 'scaleValue', 'deleteImage', 'resetImage', 'panelRemoveBackground', 'panelCrop', 'panelImageVisibility']) $(k).disabled = !p?.image;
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
    if (busy || dragging || !discard()) return false;
    if (id !== selected || pageImages.hasSelection() || pageLayerActive) {
        pageImages.clearSelection();
        pageLayerActive=false;
        selected = id;
        render();
    }
    return true;
}
async function action(fn, edit = false, queued = false) {
    if (edit) return new Promise(resolve => { editQueue.push({fn, resolve}); drainEdits(); });
    if (busy || dragging) return;
    busy = true;
    try {
        await fn();
    } catch (e) {
        if (queued) render();
        status(e.message);
    } finally {
        busy = false;
        drainEdits();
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
const thumbnailSource = p => '/api/muse/manga/editor-pages/image/' + p.image.id;
const pageThumbs = new Map();
let pageDragId = null;
function pageData(p) {
    return Object.fromEntries(['page_id','layout','plan','panels','page_images','page_layers','page_order'].map(k=>[k,p[k]]));
}
function pageOperation(operation, data={}) {
    if (!state || busy || dragging || editQueue.length || !projectClean()) return;
    action(async()=>{
        const old=state.page_id;
        state=await api('/editor-pages','POST',{revision:state.revision,operation,...data});
        if(old!==state.page_id){selected=null;pageImages.clearSelection();pageLayerActive=false;expandedPanels.clear();collapsedPanels.clear();}
        render();
    });
}
$('documentPageAdd').onclick=()=>pageOperation('add');
$('documentPageDuplicate').onclick=()=>pageOperation('duplicate',{page_id:state.page_id});
$('documentPageDelete').onclick=()=>{if(confirm('現在のページを削除しますか？'))pageOperation('delete',{page_id:state.page_id,confirm:true});};
function renderDocumentPages(){
    const list=$('documentPageList'), pages=new Map([state,...state.inactive_pages].map(p=>[p.page_id,p]));
    $('documentPageDelete').disabled=state.page_sequence.length===1;
    for(const id of pageThumbs.keys())if(!pages.has(id))pageThumbs.delete(id);
    const buttons=state.page_sequence.map((id,i)=>{
        const snapshot=pageData(pages.get(id)), key=JSON.stringify(snapshot);
        let entry=pageThumbs.get(id);
        if(!entry){
            const button=document.createElement('button'), canvas=document.createElement('canvas'), label=document.createElement('span');
            canvas.width=100;canvas.height=141;button.append(canvas,label);button.draggable=true;
            button.onclick=()=>pageOperation('select',{page_id:id});
            button.ondragstart=e=>{pageDragId=id;e.dataTransfer.setData('text/plain',id);};
            button.ondragend=()=>{pageDragId=null;};
            button.ondragover=e=>{if(pageDragId)e.preventDefault();};
            button.ondrop=e=>{e.preventDefault();const from=pageDragId;pageDragId=null;if(!from||from===id)return;const order=[...state.page_sequence], index=order.indexOf(id);order.splice(order.indexOf(from),1);order.splice(index,0,from);pageOperation('reorder',{order});};
            entry={button,canvas,label,key:null};pageThumbs.set(id,entry);
        }
        entry.label.textContent=String(i+1);entry.button.setAttribute('aria-current',String(id===state.page_id));
        if(entry.key!==key){entry.key=key;const target=entry;
            exportBlob(100,141,snapshot,true).then(async blob=>{const url=URL.createObjectURL(blob);try{const img=new Image();img.src=url;await img.decode();if(target.key===key)target.canvas.getContext('2d').drawImage(img,0,0);}finally{URL.revokeObjectURL(url);}}).catch(()=>{if(target.key===key)target.key=null;});
        }
        return entry.button;
    });
    if(buttons.some((b,i)=>list.children[i]!==b)||list.children.length!==buttons.length)list.replaceChildren(...buttons);
}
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
    const showLayouts = category => {
    $('layouts').replaceChildren();
    $('layoutManga').setAttribute('aria-pressed', String(category === 'manga'));
    $('layoutMagazine').setAttribute('aria-pressed', String(category === 'magazine'));
    for (const l of d.templates.filter(l => (l.category || 'manga') === category)) {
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
    };
    $('layoutManga').onclick = () => showLayouts('manga');
    $('layoutMagazine').onclick = () => showLayouts('magazine');
    showLayouts(d.templates.find(l => l.id === state.layout)?.category || 'manga');
    render();
});
setInterval(() => {
    if (!state || dirty || (editor.isDirty() || pageEditor.isDirty()) || busy || dragging || editQueue.length || $('preview').open || cropDialog.open || document.getElementById('projectDialog').open) return;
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

function imageAction(fn, edit = false) {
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
    }, edit);
}
function renderImageOnly() {
    const free = pageImages.hasSelection();
    if (!state.page_layers?.length) pageLayerActive=false;
    $('panelEditor').hidden = free || pageLayerActive;
    $('pageLayerEditor').hidden = !pageLayerActive;
    $('pageImageEditor').hidden = !free;
    draw($('page'), state, free || pageLayerActive ? null : selected, choose, upload, transform, editor, () => !busy && !dragging && !dirty && !(editor.isDirty() || pageEditor.isDirty()), beginDrag, endDrag);
    pageImages.render();
    renderPageLayers();
    renderPageItemList();
    renderDocumentPages();
    const t = state.panels.find(p => p.id === selected)?.transform || { scale: 1 };
    $('scale').value = Math.round(t.scale*100);
    $('scaleValue').value = Math.round(t.scale*100);
}
function selectPageLayer(id) {
    if (busy || dragging || dirty || editor.isDirty() || pageEditor.isDirty()) return false;
    pageImages.clearSelection(); pageLayerActive=true;
    return pageEditor.select(id);
}
pageEditor.onSelection(() => { if(state) renderImageOnly(); });
pageEditor.onPreview(v=>renderPageLayers(v));
editor.onPreview(v=>{const p=state.panels.find(p=>p.id===selected), b=[...$('page').children].find(e=>e.dataset.pid===selected), c=b?.querySelector('canvas');if(c&&p){paintLayers(c,{...p,layers:p.layers.map(l=>l.id===v.id?v:l)});overlay(b,p,v);delete c.dataset.key;}});
for (const [id,type] of [['pageTextAdd','text'],['pageBalloonAdd','balloon']]) $(id).onclick=()=>{
    if (!busy && !dirty && !editor.isDirty() && !pageEditor.isDirty()) pageEditor.add(type);
};
function renderPageItemList() {
    const list = $('pageItemList');
    const images = state.page_images || [], layers = state.page_layers || [];
    const free = pageImages.hasSelection(), panelActive = !free && !pageLayerActive;
    const activePanel = state.panels.find(p => p.id === selected);
    const activeLayer = activePanel?.layers?.find(l => l.id === editor.selected());
    const group = free ? 'image' : pageLayerActive ? 'pageLayer' : activeLayer ? 'layer' : 'panel';
    for (const [key, ids] of Object.entries(actionGroups)) for (const id of ids) $(id).hidden = key !== group || id.endsWith('Visibility');
    $('panelLayerAdd').hidden = !panelActive || !activePanel;
    list.replaceChildren();
    function row(name, active, select, parent, item, kind, visibility, toggle) {
        const r = document.createElement('div'); r.className = 'manga-tree-row';
        r.classList.toggle('selected', active);
        const eye = document.createElement('button'); eye.type = 'button'; eye.className = 'manga-tree-eye';
        const hidden = item?.visible === false;
        eye.setAttribute('aria-label', hidden ? '表示' : '非表示'); eye.title = eye.getAttribute('aria-label');
        eye.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>${hidden ? '<path d="M3 3l18 18"/>' : ''}</svg>`;
        eye.disabled = !item; eye.onclick = visibility; r.append(eye);
        const t = document.createElement(toggle ? 'button' : 'span'); t.className = 'manga-tree-toggle';
        if (toggle) {
            t.type = 'button'; t.textContent = toggle.open ? '▾' : '▸'; t.setAttribute('aria-expanded', String(toggle.open));
            t.setAttribute('aria-label', toggle.open ? '折りたたむ' : '展開する'); t.onclick = toggle.click;
        }
        r.append(t);
        const button = document.createElement('button'); button.type = 'button'; button.className = 'manga-tree-item';
        const symbol = document.createElement('span'); symbol.className = 'manga-tree-kind'; symbol.setAttribute('aria-hidden','true');
        const paths = {image:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="m3 17 5-5 4 4 4-6 5 7"/>',text:'<path d="M5 5h14M12 5v14M8 19h8"/>',balloon:'<path d="M4 4h16v12H10l-5 4v-4H4Z"/>',panel:'<rect x="4" y="3" width="16" height="18"/>'};
        symbol.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">${paths[kind]}</svg>`;
        const label = document.createElement('span'); label.textContent = name; label.className = 'manga-tree-name';
        button.append(symbol,label); button.title = name; button.setAttribute('aria-pressed', String(active)); button.onclick = select;
        r.append(button); parent.append(r);
    }
    function toggleVisibility(select, id) {
        if (busy || dragging || dirty || editor.isDirty() || pageEditor.isDirty()) return;
        if (select() !== false) $(id).click();
    }
    const nameOf = l => l.type === 'text' ? l.text || '文字' : '吹き出し';
    for (const id of [...(state.page_order || [])].reverse()) {
        const image = images.find(v => v.id === id), layer = layers.find(v => v.id === id);
        if (!image && !layer) continue;
        const selectItem = () => {
            if (busy || dragging || dirty || editor.isDirty() || pageEditor.isDirty()) return false;
            if (image) { pageImages.select(id); renderImageOnly(); return true; }
            return selectPageLayer(id);
        };
        row(image ? `画像 ${images.indexOf(image)+1}` : nameOf(layer),
            image ? free && pageImages.current()?.id === id : pageLayerActive && pageEditor.selected() === id,
            selectItem, list, image || layer, image ? 'image' : layer.type,
            () => toggleVisibility(selectItem, image ? 'pageImageVisibility' : 'page_layerVisibility'));
    }
    for (const [i,p] of state.panels.entries()) {
        if (panelActive && p.id === selected && !collapsedPanels.has(p.id)) expandedPanels.add(p.id);
        const open = expandedPanels.has(p.id);
        const choosePanel = layerId => {
            if (!choose(p.id)) return false;
            if (!editor.select(layerId)) return false;
            if (!layerId && !$('layerControls').hidden) showEditorTab('image');
            renderImageOnly(); return true;
        };
        row(`コマ ${i+1}`, panelActive && p.id === selected && !activeLayer,
            () => choosePanel(null), list, p.image, 'panel', () => { if (!busy && !dirty && !editor.isDirty() && !pageEditor.isDirty() && p.image) transform(p.id, {visible:p.image.visible === false}); }, {open, click: () => {
                if (open) { expandedPanels.delete(p.id); collapsedPanels.add(p.id); }
                else { expandedPanels.add(p.id); collapsedPanels.delete(p.id); }
                renderPageItemList();
            }});
        if (!open) continue;
        const children = document.createElement('div'); children.className = 'manga-tree-children'; list.append(children);
        for (const l of [...(p.layers || [])].reverse()) row(nameOf(l),
            panelActive && p.id === selected && editor.selected() === l.id, () => choosePanel(l.id), children, l, l.type, () => toggleVisibility(() => choosePanel(l.id), 'layerVisibility'));
    }
}
function renderPageLayers(preview) {
    const page=$('page'), w=page.offsetWidth,h=page.offsetHeight;
    const all=(state.page_layers || []).map(l=>preview?.id===l.id?preview:l);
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
            beginDrag();
            const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
            el.onpointermove=ev=>{const dx=ev.clientX-sx,dy=ev.clientY-sy;if(Math.hypot(dx,dy)<3&&!next)return;
                next=layerDrag(l,mode,dx,dy,w,h);paint({...l,...next});pageEditor.syncFields({...l,...next});};
            const finish=cancel=>{el.onpointermove=el.onpointerup=el.onpointercancel=el.onlostpointercapture=null;if(next&&!cancel)pageEditor.patch(l.id,next);else {paint(l);pageEditor.syncFields(l);}endDrag();};
            el.onpointerup=()=>finish(false);el.onpointercancel=el.onlostpointercapture=()=>finish(true);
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
    }, true);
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
    $('scaleValue').value = $('scale').value;
    const img = $('page').querySelector('.selected img');
    const p = state.panels.find(p => p.id === selected);
    if (img && p) position(img, { ...p.transform, scale: Number($('scale').value)/100 });
};
$('scale').onchange = () => transform(selected, { scale: Number($('scale').value)/100 });
$('scaleValue').oninput=()=>{if($('scaleValue').validity.valid && $('scaleValue').value){$('scale').value=$('scaleValue').value;$('scale').oninput();}};
$('scaleValue').onchange = () => { if ($('scaleValue').reportValidity()) transform(selected, {scale:Number($('scaleValue').value)/100}); };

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
    if (busy || dragging || editQueue.length) throw Error('処理中です');
    busy = true;
    try {
        state = await api(path, method, { revision: state.revision, ...data });
        render();
    } finally {
        busy = false;
        drainEdits();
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
async function exportBlob(width, height, snapshot=state, thumbnail=false, mime='image/png') {
    const { renderLayers } = await import('./layers.js');
    await document.fonts.ready;
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const ctx = out.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, width, height);
    const page = $('page'), factor = width / Math.max(1,page.offsetWidth), margin = 8 * factor, pw = width - 2 * margin, ph = height - 2 * margin;
    try {
        for (const p of snapshot.panels) {
            const [x, y, w, h] = p.rect.map((v, i) => v * (i % 2 ? ph : pw));
            const border = snapshot.layout.startsWith('mag_') ? 0 : 2 * factor;
            ctx.save();
            ctx.translate(margin + x, margin + y);
            ctx.fillStyle = '#222';
            ctx.fillRect(0, 0, w, h);
            ctx.translate(border, border);
            const iw = w - 2 * border, ih = h - 2 * border;
            ctx.beginPath();
            ctx.rect(0, 0, iw, ih);
            ctx.clip();
            ctx.fillStyle = border ? '#eee' : 'white';
            ctx.fillRect(0, 0, iw, ih);
            if (p.image && p.image.visible !== false) {
                const img = thumbnail ? new Image() : [...page.children].find(b => b.dataset.pid === p.id)?.querySelector('img');
                if (thumbnail) img.src = thumbnailSource(p);
                if (!img) throw Error('画像が見つかりません');
                await img.decode();
                const t = p.transform || { scale: 1, x: 0, y: 0 }, scale = Math.max(iw / img.naturalWidth, ih / img.naturalHeight) * t.scale, dw = img.naturalWidth * scale, dh = img.naturalHeight * scale;
                ctx.drawImage(img, (iw - dw) / 2 + t.x * iw, (ih - dh) / 2 + t.y * ih, dw, dh);
            }
            renderLayers(ctx, p, iw, ih);
            ctx.restore();
        }
        await exportPageImages(ctx, snapshot, width, height, thumbnail ? thumbnailSource : undefined);
        return await new Promise((resolve, reject) => out.toBlob(b => b ? resolve(b) : reject(Error('画像出力失敗')), mime, 0.95));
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
async function exportDocument(format) {
    if (!projectClean()) return;
    const value = prompt('出力画像の横幅 (px)', '2100');
    if (value === null) return;
    const w = Number(value), h = Math.round(w * 297 / 210);
    if (!Number.isInteger(w) || w < 100 || w * h > 32000000) throw Error('出力サイズが範囲外です');
    const snapshot = structuredClone(state);
    const pages = new Map([snapshot,...snapshot.inactive_pages].map(p=>[p.page_id,p]));
    const images=[];
    for (const id of snapshot.page_sequence) {
        const p=pages.get(id);
        if (!p) throw Error('ページが見つかりません');
        images.push(await exportBlob(w,h,p,true,format==='pdf'?'image/jpeg':'image/png'));
    }
    const latest=await api('/state');
    if (latest.revision!==snapshot.revision) throw Error('出力中に編集状態が変更されました');
    const blob=format==='pdf'?rasterPdf(images,w,h):await pngArchive(images);
    const url=URL.createObjectURL(blob), a=document.createElement('a');
    a.href=url;
    a.download=(snapshot.project_title || 'manga').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'')+'_manga_'+localExportTimestamp_static_manga_js_app_js()+'.'+format;
    a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('exportAllPng').onclick=()=>action(()=>exportDocument('zip'));
$('exportPdf').onclick=()=>action(()=>exportDocument('pdf'));
async function processExports() {
    const d = await api('/exports/pending');
    const snapshot = structuredClone(state);
    const pages = new Map([snapshot, ...snapshot.inactive_pages].map(p => [p.page_id, p]));
    for (const job of d.exports) {
        if (job.revision !== snapshot.revision) continue;
        const endpoint = '/api/muse/manga/exports/' + job.id;
        try {
            const format = job.format || 'png';
            const images = [];
            for (const id of job.page_ids) {
                const p = pages.get(id);
                if (!p) throw Error('ページが見つかりません');
                images.push(await exportBlob(job.width, job.height, p, true, format === 'pdf' ? 'image/jpeg' : 'image/png'));
            }
            const blob = format === 'pdf' ? rasterPdf(images, job.width, job.height) : format === 'zip' ? await pngArchive(images) : images[0];
            const form = new FormData();
            form.append('image', blob, 'manga.' + format);
            const r = await fetch(endpoint, { method: 'POST', body: form });
            if (!r.ok) {
                const data = await r.json().catch(() => ({}));
                throw Error(format.toUpperCase() + '出力の保存に失敗しました: ' + (data.error || r.status));
            }
        } catch (e) {
            const form = new FormData();
            form.append('error', String(e.message || e).slice(0, 500));
            try {
                const r = await fetch(endpoint, { method: 'POST', body: form });
                if (!r.ok) throw Error(String(r.status));
                status(e.message);
            } catch (reportError) {
                status(e.message + ' / ' + reportError.message);
            }
        }
    }
}

function localExportTimestamp_static_manga_js_app_js() {
    const now = new Date();
    const pad = (value, width = 2) => String(value).padStart(width, '0');
    return `${pad(now.getFullYear(), 4)}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}_${pad(now.getMilliseconds(), 3)}`;
}
