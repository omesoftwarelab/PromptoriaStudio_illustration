'use strict';
window.BackgroundEditor={create({rows,options,isBusy=()=>false,onApply,single=false,rectangle=false,cleaner=false,dialogId="preview"}){
const dialog=document.getElementById(dialogId);
const $=id=>id==='preview'?dialog:dialog.querySelector('#'+(cleaner?'cleaner_':'')+id);
// Per-image history: immutable PNG bases and vector strokes, not full canvas snapshots.
let active=null, original=null, baseImage=null, editBusy=false, drag=null, zoom=1, panX=0, panY=0, marks=null, result=null;
const left=$('editLeft'), right=$('editRight');
const rectEnabled=rectangle&&!cleaner;
function rectOf(a,b){const x=Math.floor(Math.min(a[0],b[0])),y=Math.floor(Math.min(a[1],b[1]));return [x,y,Math.min(original.naturalWidth,Math.ceil(Math.max(a[0],b[0])+1))-x,Math.min(original.naturalHeight,Math.ceil(Math.max(a[1],b[1])+1))-y];}
function setRect(rect){const s=state();commit({...s,rect,pending:true});rebuild();updateControls();}
if(rectEnabled)$('clearRect').onclick=()=>{if(active&&!editBusy&&!drag&&state().rect)setRect(null);};
const canvas=(w,h)=>Object.assign(document.createElement('canvas'),{width:w,height:h});
async function loadImage(blob){const url=URL.createObjectURL(blob);try{const im=new Image();im.src=url;await im.decode();return im;}finally{URL.revokeObjectURL(url);}}
const png=c=>new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error('PNG変換に失敗しました。')),'image/png'));
function stroke(g,s,color){g.fillStyle=g.strokeStyle=color;g.lineWidth=s.size;g.lineCap=g.lineJoin='round';g.beginPath();g.arc(...s.points[0],s.size/2,0,Math.PI*2);g.fill();g.beginPath();s.points.forEach((p,i)=>i?g.lineTo(...p):g.moveTo(...p));g.stroke();}
function state(){return active.ed.current;}
function commit(next){const e=active.ed;e.undo.push(e.current);e.current=next;e.redo=[];}
function dirty(){return active&&active.ed.current!==active.ed.applied;}
function updateControls(){left.dataset.tool=$('pen').value;for(const c of [left,right])c.classList.toggle('panning',drag?.kind==='pan');if(!active)return;const e=active.ed;for(const id of ['editClose','pen','penSize','zoomIn','zoomOut','fit','reextract','applyEdit'])$(id).disabled=editBusy||!!drag;$('undo').disabled=editBusy||!!drag||!e.undo.length;$('redo').disabled=editBusy||!!drag||!e.redo.length;$('editPrev').disabled=editBusy||!!drag||rows.indexOf(active)===0;$('editNext').disabled=editBusy||!!drag||rows.indexOf(active)===rows.length-1;$('editCount').textContent=`${rows.indexOf(active)+1} / ${rows.length}`;if(rectEnabled)$('clearRect').disabled=editBusy||!!drag||!state().rect;if(cleaner){$('cleanerModel').disabled=editBusy||!!drag;$('clearMask').disabled=editBusy||!!drag||!state().strokes.length;} $('editStatus').textContent=dirty()?'未反映の修正あり':single?'ダウンロード可能':'反映済み';}
function blurPreview(g,d){
 const w=result.width,h=result.height,r=d.stroke.size;
 if(!d.blurred){d.blurred=canvas(w,h);const bg=d.blurred.getContext('2d');bg.filter=`blur(${Math.max(0.6,r/12)}px)`;bg.drawImage(baseImage,0,0);bg.filter='none';}
 const mask=canvas(w,h),mg=mask.getContext('2d');
 stroke(mg,d.stroke,'white');
 mg.globalCompositeOperation='destination-in';
 const soft=canvas(w,h),sg=soft.getContext('2d');
 sg.filter=`blur(${Math.max(.3,r/12)}px)`;stroke(sg,{...d.stroke,size:r*.8},'white');sg.filter='none';
 mg.drawImage(soft,0,0);
 const patch=canvas(w,h),pg=patch.getContext('2d');pg.drawImage(d.blurred,0,0);pg.globalCompositeOperation='destination-in';pg.drawImage(mask,0,0);
 g.globalCompositeOperation='source-atop';g.drawImage(patch,0,0);g.globalCompositeOperation='source-over';
}
async function commitBlur(d){
 editBusy=true;updateControls();
 try{const b=await png(result),im=await loadImage(b);commit({...state(),base:b});baseImage=im;}
 catch(e){alert(e.message);}finally{editBusy=false;rebuild();updateControls();}
}
function rebuild(){if(!original||!active)return;const w=original.naturalWidth,h=original.naturalHeight;marks=canvas(w,h);result=canvas(w,h);const mg=marks.getContext('2d'),g=result.getContext('2d');g.drawImage(baseImage,0,0);const all=[...state().strokes,...(drag?.kind==='pen'?[drag.stroke]:[])];for(const s of all){if(['fg','bg','erase'].includes(s.mode)){mg.globalCompositeOperation=s.mode==='erase'?'destination-out':'source-over';stroke(mg,s,s.mode==='fg'?'#00ff00':'#ff0000');}else if(s.mode==='sub'){g.globalCompositeOperation='destination-out';stroke(g,s,'white');}else if(s.mode==='add'){const patch=canvas(w,h),pg=patch.getContext('2d');stroke(pg,s,'white');pg.globalCompositeOperation='source-in';pg.drawImage(original,0,0);g.globalCompositeOperation='source-over';g.drawImage(patch,0,0);}}if(rectEnabled&&state().extractedRect){const [x,y,w,h]=state().extractedRect;g.globalCompositeOperation='destination-in';const clip=canvas(result.width,result.height);clip.getContext('2d').fillRect(x,y,w,h);g.drawImage(clip,0,0);g.globalCompositeOperation='source-over';}if(cleaner&&drag?.kind==='pen'&&drag.stroke.mode==='blur')blurPreview(g,drag);draw();}
function metrics(c){const s=Math.min(c.width/original.naturalWidth,c.height/original.naturalHeight)*zoom;return {s,x:(c.width-original.naturalWidth*s)/2+panX,y:(c.height-original.naturalHeight*s)/2+panY};}
function draw(){if(!original||!active||!result)return;for(const c of [left,right]){const b=c.getBoundingClientRect();c.width=Math.max(1,Math.round(b.width));c.height=Math.max(1,Math.round(b.height));const g=c.getContext('2d'),m=metrics(c);g.setTransform(m.s,0,0,m.s,m.x,m.y);const w=original.naturalWidth,h=original.naturalHeight;const tile=canvas(16,16),tg=tile.getContext('2d');tg.fillStyle='#ddd';tg.fillRect(0,0,16,16);tg.fillStyle='#aaa';tg.fillRect(0,0,8,8);tg.fillRect(8,8,8,8);g.fillStyle=g.createPattern(tile,'repeat');g.fillRect(0,0,w,h);g.drawImage(c===left?(cleaner?result:original):result,0,0);if(c===left){g.globalAlpha=.65;if(!cleaner||$('pen').value!=='blur')g.drawImage(marks,0,0);if(drag?.kind==='pen'&&['add','sub'].includes(drag.stroke.mode))stroke(g,drag.stroke,drag.stroke.mode==='add'?'#00ff00':'#ff0000');if(rectEnabled){const r=drag?.kind==='rect'?rectOf(drag.start,drag.end):state().rect;if(r){g.globalAlpha=1;g.strokeStyle='#111';g.lineWidth=3/m.s;g.strokeRect(...r);g.strokeStyle='#fff';g.lineWidth=1/m.s;g.setLineDash([6/m.s,4/m.s]);g.strokeRect(...r);g.setLineDash([]);}}if(brushPoint&&$('pen').value!=='rect'&&drag?.kind!=='pan'){const x=brushPoint.x-b.left,y=brushPoint.y-b.top;if(x>=m.x&&x<=m.x+w*m.s&&y>=m.y&&y<=m.y+h*m.s){g.setTransform(1,0,0,1,0,0);g.globalAlpha=1;g.beginPath();g.arc(x,y,+$('penSize').value*m.s/2,0,Math.PI*2);g.strokeStyle='#000';g.lineWidth=3;g.stroke();g.strokeStyle='#fff';g.lineWidth=1;g.stroke();}}}}}
async function openEditor(r){if(isBusy()||editBusy||drag)return;if(active&&dirty()&&!confirm('未反映の修正は画像ごとに保持します。移動しますか？'))return;editBusy=true;try{const im=await loadImage(r.file);if(im.naturalWidth*im.naturalHeight>16000000)throw Error('最大1600万画素です。');if(!r.ed){const initial={base:r.blob||r.file,strokes:[],pending:false};r.ed={current:initial,applied:initial,undo:[],redo:[]};}const bi=await loadImage(r.ed.current.base);brushPoint=null;active=r;original=im;baseImage=bi;zoom=1;panX=panY=0;$('editName').textContent=r.file.name;if(!$('preview').open)$('preview').showModal();rebuild();return true;}catch(e){alert(e.message);}finally{editBusy=false;updateControls();}}
function closeEditor(){if(editBusy||drag)return;if(dirty()&&!confirm(single?'未保存の修正があります。破棄して閉じますか？':'未反映の修正があります。編集履歴を保持して閉じますか？'))return;$('preview').close();active=original=baseImage=marks=result=null;brushPoint=null;}
$('editClose').onclick=closeEditor;$('preview').addEventListener('cancel',e=>e.preventDefault());$('editPrev').onclick=()=>openEditor(rows[rows.indexOf(active)-1]);$('editNext').onclick=()=>openEditor(rows[rows.indexOf(active)+1]);
$('pen').onchange=()=>{updateControls();draw();};
$('penSize').oninput=()=>{$('penValue').value=$('penSize').value;draw();};
let brushPoint=null;
left.addEventListener('pointermove',e=>{brushPoint={x:e.clientX,y:e.clientY};if(!drag)draw();});
left.addEventListener('pointerleave',()=>{brushPoint=null;draw();});
function changeZoom(f){if(editBusy||drag)return;zoom=Math.max(.2,Math.min(20,zoom*f));draw();} $('zoomIn').onclick=()=>changeZoom(1.25);$('zoomOut').onclick=()=>changeZoom(.8);$('fit').onclick=()=>{zoom=1;panX=panY=0;draw();};
function point(e,c){const b=c.getBoundingClientRect(),m=metrics(c);return [Math.max(0,Math.min(original.naturalWidth-1,(e.clientX-b.left-m.x)/m.s)),Math.max(0,Math.min(original.naturalHeight-1,(e.clientY-b.top-m.y)/m.s))];}
for(const c of [left,right]){c.oncontextmenu=e=>e.preventDefault();c.onwheel=e=>{e.preventDefault();changeZoom(Math.exp(-e.deltaY*.0015));};c.onpointerdown=e=>{if(!active||editBusy||drag)return;if(e.button===2)drag={kind:'pan',x:e.clientX,y:e.clientY};else if(c===left&&e.button===0&&rectEnabled&&$('pen').value==='rect'){const p=point(e,c);drag={kind:'rect',start:p,end:p};}else if(c===left&&e.button===0)drag={kind:'pen',stroke:{mode:$('pen').value,size:+$('penSize').value,points:[point(e,c)]}};else return;c.setPointerCapture(e.pointerId);updateControls();rebuild();};c.onpointermove=e=>{if(!drag||!c.hasPointerCapture(e.pointerId))return;if(drag.kind==='pan'){panX+=e.clientX-drag.x;panY+=e.clientY-drag.y;drag.x=e.clientX;drag.y=e.clientY;draw();}else if(drag.kind==='rect'){drag.end=point(e,c);draw();}else{drag.stroke.points.push(point(e,c));rebuild();}};c.onpointerup=e=>{if(!drag||!c.hasPointerCapture(e.pointerId))return;const d=drag;if(d.kind==='pen'&&d.stroke.mode==='blur'){d.stroke.points.push(point(e,c));rebuild();}drag=null;if(d.kind==='rect'){const r=rectOf(d.start,point(e,c));if(r[2]>=2&&r[3]>=2)setRect(r);else{rebuild();updateControls();}return;}if(d.kind==='pen'){if(d.stroke.mode==='blur'){commitBlur(d);return;}else{const s=state();commit({...s,strokes:[...s.strokes,d.stroke],pending:s.pending||['fg','bg','erase'].includes(d.stroke.mode)});}}rebuild();updateControls();};c.onpointercancel=()=>{drag=null;rebuild();updateControls();};}
async function history(from,to){if(editBusy||drag||!active.ed[from].length)return;editBusy=true;updateControls();try{const e=active.ed,n=e[from].at(-1),im=await loadImage(n.base);e[from].pop();e[to].push(e.current);e.current=n;baseImage=im;rebuild();}catch(e){alert(e.message);}finally{editBusy=false;updateControls();}}
$('undo').onclick=()=>history('undo','redo');$('redo').onclick=()=>history('redo','undo');
if(cleaner)$('clearMask').onclick=()=>{if(editBusy||drag||!active)return;commit({...state(),strokes:[],pending:false});rebuild();updateControls();};
$('reextract').onclick=async()=>{if(editBusy||drag)return;editBusy=true;updateControls();try{const s=state(),f=new FormData();if(cleaner){const mask=canvas(marks.width,marks.height),g=mask.getContext('2d');g.fillStyle='black';g.fillRect(0,0,mask.width,mask.height);g.drawImage(marks,0,0);const pixels=g.getImageData(0,0,mask.width,mask.height);let any=false;for(let i=0;i<pixels.data.length;i+=4){const v=pixels.data[i]>0?255:0;pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=v;any=any||v>0;}if(!any)throw Error('除去範囲を指定してください。');g.putImageData(pixels,0,0);f.append('image',s.base);const maskBlob=await png(mask);f.append('mask',maskBlob);f.append('model',$('cleanerModel').value);const res=await fetch('/cleaner/api/inpaint',{method:'POST',body:f});if(!res.ok)throw Error((await res.json()).error);const b=await res.blob(),im=await loadImage(b);
commit({base:b,strokes:s.strokes,pending:false});baseImage=im;rebuild();return;}if(rectEnabled){
 const r=s.rect||[0,0,original.naturalWidth,original.naturalHeight];
 const crop=async im=>{const c=canvas(r[2],r[3]);c.getContext('2d').drawImage(im,...r,0,0,r[2],r[3]);return png(c);};
 const image=await crop(original), opts=options();
 async function requestCrop(endpoint,fields){const form=new FormData();form.append('image',image,'image.png');for(const [k,v] of Object.entries(opts))form.append(k,v);for(const [k,v] of Object.entries(fields))form.append(k,v,k+'.png');const res=await fetch(endpoint,{method:'POST',body:form});if(!res.ok)throw Error((await res.json()).error);return res.blob();}
 const changed=JSON.stringify(s.rect||null)!==JSON.stringify(s.extractedRect||null);
 const hasMarks=s.strokes.some(x=>['fg','bg','erase'].includes(x.mode));
 let b=changed||s.base===active.file||!hasMarks?await requestCrop('/background/api/remove',{}):await crop(baseImage);
 if(hasMarks){const mark=await crop(marks);const mi=await loadImage(mark),mc=canvas(r[2],r[3]),mg=mc.getContext('2d');mg.drawImage(mi,0,0);if(mg.getImageData(0,0,mc.width,mc.height).data.some((v,i)=>i%4===3&&v>0))b=await requestCrop('/background/api/refine',{base:b,marks:mark});}
 const full=canvas(original.naturalWidth,original.naturalHeight);full.getContext('2d').drawImage(await loadImage(b),r[0],r[1]);const blob=await png(full),im=await loadImage(blob);commit({...s,base:blob,extractedRect:s.rect||null,pending:false});baseImage=im;rebuild();return;
 }f.append('image',active.file);let endpoint='/background/api/refine';if(s.base===active.file&&!s.strokes.some(x=>['fg','bg','erase'].includes(x.mode))){endpoint='/background/api/remove';}else{f.append('base',s.base);f.append('marks',await png(marks));}for(const [k,v] of Object.entries(options()))f.append(k,v);const res=await fetch(endpoint,{method:'POST',body:f});if(!res.ok)throw Error((await res.json()).error);const b=await res.blob(),im=await loadImage(b);commit({base:b,strokes:s.strokes,pending:false});baseImage=im;rebuild();}catch(e){alert(e.message);}finally{editBusy=false;updateControls();}};
$('applyEdit').onclick=async()=>{if(editBusy||drag)return;if(!cleaner&&state().pending){alert('抽出指定ペンの変更があります。先に再抽出してください。');return;}if(cleaner?state().base===active.file:(!active.blob&&state().base===active.file&&!state().strokes.some(s=>s.mode==='sub'))){alert(cleaner?'先に除去実行してください。':'先に背景除去または再抽出してください。');return;}editBusy=true;updateControls();try{const b=await png(result);await onApply(active,b);active.ed.applied=state();editBusy=false;closeEditor();}catch(e){alert(e.message);}finally{editBusy=false;updateControls();}};


window.addEventListener('resize',draw);
if(cleaner)new ResizeObserver(draw).observe(left.parentElement);
return {open:openEditor,get busy(){return editBusy;},get dirty(){return !!dirty();}};
}};
