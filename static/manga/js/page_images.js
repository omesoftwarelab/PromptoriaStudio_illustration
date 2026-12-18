import { renderLayers } from './layers.js';
const $ = id => document.getElementById(id);
const src = p => `/api/muse/manga/page-images/${p.id}?v=${p.image.id}`;
function dimensions(p,w,h) {
    const k = Math.min(w/p.image.width,h/p.image.height)*p.scale;
    return [p.image.width*k,p.image.height*k];
}
export function pageImageEditor(api, action, getState, setState, canDrag, onSelection, beforeSelect = () => {}) {
    let selected = null;
    const list = $('pageImageList'), page = $('page');
    const items = () => getState()?.page_images || [];
    const current = () => items().find(p => p.id === selected);
    const patch = (id, data) => action(async () => setState(await api('/page-images/'+id,'PATCH',{revision:getState().revision,...data})));
    function render() {
        const all = items();
        if (!current()) selected = null;
        list.replaceChildren(...all.map((p,i)=>new Option(`画像 ${i+1}`,p.id)));
        list.value = selected || '';
        const p = current();
        for (const id of ['pageImageScale','pageImageRotation','pageImageUp','pageImageDown','pageImageDelete','pageImageVisibility','pageCrop']) $(id).disabled = !p;
        $('pageImageVisibility').textContent = p?.visible === false ? '👁̸' : '👁';
        $('pageImageVisibility').title = $('pageImageVisibility').ariaLabel = p?.visible === false ? '表示' : '非表示';
        $('pageImageScale').value = p?.scale ?? '';
        $('pageImageRotation').value = p?.rotation ?? '';
        const w=page.offsetWidth,h=page.offsetHeight;
        for (const el of page.querySelectorAll('.page-free-image')) if (!all.some(v=>v.id===el.dataset.imageId)) el.remove();
        all.forEach((v,i)=>{
            let el=[...page.querySelectorAll('.page-free-image')].find(e=>e.dataset.imageId===v.id);
            if (!el) { el=document.createElement('img'); el.className='page-free-image'; el.dataset.imageId=v.id; el.draggable=false; page.append(el); }
            if (el.getAttribute('src')!==src(v)) el.src=src(v);
            el.style.display = v.visible === false ? 'none' : '';
            const [dw,dh]=dimensions(v,w,h);
            Object.assign(el.style,{left:`${v.x*w-page.clientLeft}px`,top:`${v.y*h-page.clientTop}px`,width:`${dw}px`,height:`${dh}px`,transform:`translate(-50%,-50%) rotate(${v.rotation}deg)`,zIndex:10+getState().page_order.indexOf(v.id),outline:v.id===selected?'2px solid #479cff':''});
            el.onpointerdown=e=>{
                if(e.button!==0||!canDrag()) return;
                e.preventDefault(); beforeSelect(); selected=v.id; onSelection();
                const sx=e.clientX,sy=e.clientY; let x=v.x,y=v.y;
                el.setPointerCapture(e.pointerId);
                el.onpointermove=ev=>{ x=Math.max(-10,Math.min(10,v.x+(ev.clientX-sx)/w)); y=Math.max(-10,Math.min(10,v.y+(ev.clientY-sy)/h)); el.style.left=`${x*w-page.clientLeft}px`; el.style.top=`${y*h-page.clientTop}px`; };
                const finish=cancel=>{el.onpointermove=el.onpointerup=el.onpointercancel=null; if(!cancel&&(x!==v.x||y!==v.y)) patch(v.id,{x,y}); render();};
                el.onpointerup=()=>finish(false); el.onpointercancel=()=>finish(true);
            };
        });
    }
    list.onchange=()=>{if(!canDrag()){list.value=selected||'';return;}beforeSelect();selected=list.value;onSelection();};
    $('pageImageAdd').onclick=()=> $('pageImageFile').click();
    $('pageImageFile').onchange=()=>{const f=$('pageImageFile').files[0]; $('pageImageFile').value=''; if(!f)return; action(async()=>{const form=new FormData();form.append('revision',getState().revision);form.append('image',f);const r=await fetch('/api/muse/manga/page-images',{method:'POST',body:form});const d=await r.json();if(!r.ok)throw Error(d.error||r.status);setState(d);beforeSelect();selected=d.page_images.at(-1).id;});};
    for(const [id,k] of [['pageImageScale','scale'],['pageImageRotation','rotation']]) $(id).onchange=()=>{if(current()&&$(id).reportValidity())patch(selected,{[k]:Number($(id).value)});};
    for(const [id,step] of [['pageImageUp',1],['pageImageDown',-1]]) $(id).onclick=()=>{const order=[...getState().page_order],i=order.indexOf(selected),j=i+step;if(current()&&j>=0&&j<order.length){[order[i],order[j]]=[order[j],order[i]];action(async()=>setState(await api('/page-order','PUT',{revision:getState().revision,order})));}};
    $('pageImageVisibility').onclick=()=>{if(current())patch(selected,{visible:current().visible===false});};
    $('pageImageDelete').onclick=()=>{if(current()&&confirm('この自由配置画像を削除しますか？'))action(async()=>setState(await api('/page-images/'+selected,'DELETE',{revision:getState().revision})));};
    return {render, current, select: id => { beforeSelect(); selected=id; }, hasSelection:()=>!!current(), clearSelection:()=>{selected=null;}};
}
export async function exportPageImages(ctx,state,w,h) {
    for(const id of state.page_order||[]) {
        const p=state.page_images.find(v=>v.id===id);
        if(!p){const l=state.page_layers.find(v=>v.id===id);if(l)renderLayers(ctx,{layers:[l]},w,h);continue;}
        if(p.visible===false)continue;
        const img=new Image();img.src=src(p);await img.decode();
        const [dw,dh]=dimensions(p,w,h);
        ctx.save();ctx.translate(p.x*w,p.y*h);ctx.rotate(p.rotation*Math.PI/180);ctx.drawImage(img,-dw/2,-dh/2,dw,dh);ctx.restore();
    }
}
