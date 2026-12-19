import { renderLayers } from './layers.js';
const $ = id => document.getElementById(id);
const src = p => `/api/muse/manga/page-images/${p.id}?v=${p.image.id}`;
function dimensions(p,w,h) {
    const k = Math.min(w/p.image.width,h/p.image.height)*p.scale;
    return [p.image.width*k,p.image.height*k];
}
export function pageImageEditor(api, action, getState, setState, canDrag, onSelection, beforeSelect = () => {}, beginDrag, endDrag) {
    let selected = null;
    let selectionBox = null;
    const page = $('page');
    const items = () => getState()?.page_images || [];
    const current = () => items().find(p => p.id === selected);
    const patch = (id, data) => action(async () => setState(await api('/page-images/'+id,'PATCH',{revision:getState().revision,...data})), true);
    function render() {
        selectionBox?.remove(); selectionBox = null;
        const all = items();
        if (!current()) selected = null;
        const p = current();
        for (const id of ['pageImageScale','pageImageScaleSlider','pageImageRotation','pageImageRotationSlider','pageImageUp','pageImageDown','pageImageDelete','pageImageVisibility','pageCrop','pageRemoveBackground']) $(id).disabled = !p;
        $('pageImageVisibility').textContent = p?.visible === false ? '👁̸' : '👁';
        $('pageImageVisibility').title = $('pageImageVisibility').ariaLabel = p?.visible === false ? '表示' : '非表示';
        $('pageImageScale').value = p?Math.round(p.scale*100):'';
        $('pageImageScaleSlider').value = Math.round((p?.scale ?? 1)*100);
        $('pageImageRotation').value = p?Math.round(p.rotation):''; $('pageImageRotationSlider').value=p?.rotation??0;
        const w=page.offsetWidth,h=page.offsetHeight;
        for (const el of page.querySelectorAll('.page-free-image')) if (!all.some(v=>v.id===el.dataset.imageId)) el.remove();
        all.forEach((v,i)=>{
            let el=[...page.querySelectorAll('.page-free-image')].find(e=>e.dataset.imageId===v.id);
            if (!el) { el=document.createElement('img'); el.className='page-free-image'; el.dataset.imageId=v.id; el.draggable=false; page.append(el); }
            if (el.getAttribute('src')!==src(v)) el.src=src(v);
            el.style.display = v.visible === false ? 'none' : '';
            const [dw,dh]=dimensions(v,w,h);
            Object.assign(el.style,{left:`${v.x*w-page.clientLeft}px`,top:`${v.y*h-page.clientTop}px`,width:`${dw}px`,height:`${dh}px`,transform:`translate(-50%,-50%) rotate(${v.rotation}deg)`,zIndex:10+getState().page_order.indexOf(v.id),outline:''});
            el.onpointerdown=e=>{
                if(e.button!==0||!canDrag()) return;
                e.preventDefault(); beforeSelect(); selected=v.id; onSelection();
                const sx=e.clientX,sy=e.clientY; let x=v.x,y=v.y;
                el.setPointerCapture(e.pointerId);
                beginDrag();
                el.onpointermove=ev=>{ x=Math.max(-10,Math.min(10,v.x+(ev.clientX-sx)/w)); y=Math.max(-10,Math.min(10,v.y+(ev.clientY-sy)/h)); el.style.left=`${x*w-page.clientLeft}px`; el.style.top=`${y*h-page.clientTop}px`; paintSelection({...v,x,y}); };
                const finish=cancel=>{el.onpointermove=el.onpointerup=el.onpointercancel=el.onlostpointercapture=null; if(!cancel&&(x!==v.x||y!==v.y)) patch(v.id,{x,y}); else render(); endDrag();};
                el.onpointerup=()=>finish(false); el.onpointercancel=el.onlostpointercapture=()=>finish(true);
            };
        });
        if(p && p.visible !== false) {
            selectionBox=document.createElement('div');
            selectionBox.className='layer-selection';
            selectionBox.style.transformOrigin='center';
            for(const [x,y] of [[0,0],[100,0],[0,100],[100,100]]) {
                const handle=document.createElement('span');handle.className='layer-handle';
                Object.assign(handle.style,{left:x+'%',top:y+'%',touchAction:'none',cursor:x===y?'nwse-resize':'nesw-resize'});
                handle.onpointerdown=e=>startTransform(e,'scale');selectionBox.append(handle);
            }
            const rotate=document.createElement('span');rotate.className='layer-handle';
            Object.assign(rotate.style,{left:'50%',top:'-24px',borderRadius:'50%',cursor:'url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%3E%3Cpath%20d%3D%22M20%2010a8%208%200%201%200-2%208M20%204v6h-6%22%20fill%3D%22none%22%20stroke%3D%22white%22%20stroke-width%3D%224%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%2F%3E%3Cpath%20d%3D%22M20%2010a8%208%200%201%200-2%208M20%204v6h-6%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%2F%3E%3C%2Fsvg%3E") 12 12, crosshair',touchAction:'none'});
            rotate.title='回転';rotate.onpointerdown=e=>startTransform(e,'rotation');selectionBox.append(rotate);
            page.append(selectionBox);paintSelection(p);
        }
    }
    function paintSelection(p) {
        if(!selectionBox)return;
        const w=page.offsetWidth,h=page.offsetHeight,[dw,dh]=dimensions(p,w,h);
        Object.assign(selectionBox.style,{left:`${p.x*w-page.clientLeft-dw/2}px`,top:`${p.y*h-page.clientTop-dh/2}px`,width:`${dw}px`,height:`${dh}px`,boxSizing:'border-box',transform:`rotate(${p.rotation}deg)`,zIndex:10+getState().page_order.length});
    }
    function startTransform(e,key) {
        const p=current();if(e.button!==0||!p||!canDrag())return;
        e.preventDefault();e.stopPropagation();
        const handle=e.currentTarget,rect=page.getBoundingClientRect(),cx=rect.left+p.x*rect.width,cy=rect.top+p.y*rect.height;
        const point=ev=>[ev.clientX-cx,ev.clientY-cy];
        const [sx,sy]=point(e),radius=Math.hypot(sx,sy),clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
        let value=p[key],lastAngle=Math.atan2(sy,sx),angle=p.rotation;
        handle.setPointerCapture(e.pointerId);
        beginDrag();
        handle.onpointermove=ev=>{
            const [x,y]=point(ev);
            if(key==='scale')value=clamp(Math.round(p.scale*Math.hypot(x,y)/Math.max(radius,1)*100)/100,.01,10);
            else {const a=Math.atan2(y,x);angle+=Math.atan2(Math.sin(a-lastAngle),Math.cos(a-lastAngle))*180/Math.PI;lastAngle=a;value=clamp(Math.round(angle),-360,360);}
            preview({[key]:value});
            const id=key==='scale'?'pageImageScale':'pageImageRotation',display=key==='scale'?Math.round(value*100):value;
            $(id).value=display;$(id+'Slider').value=display;
        };
        const finish=cancel=>{handle.onpointermove=handle.onpointerup=handle.onpointercancel=handle.onlostpointercapture=null;if(!cancel&&value!==p[key])patch(p.id,{[key]:value});else render();endDrag();};
        handle.onpointerup=()=>finish(false);handle.onpointercancel=handle.onlostpointercapture=()=>finish(true);
    }
    function preview(data){const p=current();if(!p)return;const v={...p,...data},el=[...page.querySelectorAll('.page-free-image')].find(e=>e.dataset.imageId===p.id);if(!el)return;const [w,h]=dimensions(v,page.offsetWidth,page.offsetHeight);Object.assign(el.style,{width:w+'px',height:h+'px',transform:`translate(-50%,-50%) rotate(${v.rotation}deg)`});paintSelection(v);}
    $('pageImageScaleSlider').oninput=()=>{ $('pageImageScale').value=$('pageImageScaleSlider').value;preview({scale:Number($('pageImageScale').value)/100}); };
    $('pageImageScaleSlider').onchange=()=>{if(current())patch(selected,{scale:Number($('pageImageScaleSlider').value)/100});};
    $('pageImageScale').oninput=()=>{if($('pageImageScale').validity.valid&&$('pageImageScale').value){$('pageImageScaleSlider').value=$('pageImageScale').value;preview({scale:Number($('pageImageScale').value)/100});}};
    $('pageImageRotation').oninput=()=>{if($('pageImageRotation').validity.valid)preview({rotation:Number($('pageImageRotation').value)});};
    $('pageImageRotationSlider').oninput=()=>{$('pageImageRotation').value=$('pageImageRotationSlider').value;$('pageImageRotation').oninput();};
    $('pageImageRotationSlider').onchange=()=> $('pageImageRotation').onchange();
    $('pageImageAdd').onclick=()=> $('pageImageFile').click();
    $('pageImageFile').onchange=()=>{const f=$('pageImageFile').files[0]; $('pageImageFile').value=''; if(!f)return; action(async()=>{const form=new FormData();form.append('revision',getState().revision);form.append('image',f);const r=await fetch('/api/muse/manga/page-images',{method:'POST',body:form});const d=await r.json();if(!r.ok)throw Error(d.error||r.status);setState(d);beforeSelect();selected=d.page_images.at(-1).id;});};
    for(const [id,k] of [['pageImageScale','scale'],['pageImageRotation','rotation']]) $(id).onchange=()=>{if(current()&&$(id).reportValidity())patch(selected,{[k]:Number($(id).value)/(k==='scale'?100:1)});};
    for(const [id,step] of [['pageImageUp',1],['pageImageDown',-1]]) $(id).onclick=()=>{const order=[...getState().page_order],i=order.indexOf(selected),j=i+step;if(current()&&j>=0&&j<order.length){[order[i],order[j]]=[order[j],order[i]];action(async()=>setState(await api('/page-order','PUT',{revision:getState().revision,order})));}};
    $('pageImageVisibility').onclick=()=>{if(current())patch(selected,{visible:current().visible===false});};
    $('pageImageDelete').onclick=()=>{if(current()&&confirm('この自由配置画像を削除しますか？'))action(async()=>setState(await api('/page-images/'+selected,'DELETE',{revision:getState().revision})));};
    return {render, current, select: id => { beforeSelect(); selected=id; }, hasSelection:()=>!!current(), clearSelection:()=>{selected=null;}};
}
export async function exportPageImages(ctx,state,w,h,imageSource=src) {
    for(const id of state.page_order||[]) {
        const p=state.page_images.find(v=>v.id===id);
        if(!p){const l=state.page_layers.find(v=>v.id===id);if(l)renderLayers(ctx,{layers:[l]},w,h);continue;}
        if(p.visible===false)continue;
        const img=new Image();img.src=imageSource(p);await img.decode();
        const [dw,dh]=dimensions(p,w,h);
        ctx.save();ctx.translate(p.x*w,p.y*h);ctx.rotate(p.rotation*Math.PI/180);ctx.drawImage(img,-dw/2,-dh/2,dw,dh);ctx.restore();
    }
}
