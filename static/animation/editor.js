'use strict';
const $=id=>document.getElementById(id), base=new URL('./',location.href);let assets=[],clips=[],selected=-1,audio=null,busy=false,dirty=true,viewerMode="still",videoSnapshot=null;
const url=(path)=>new URL(path,base).href, src=id=>url('assets/'+encodeURIComponent(id));
let timingSeed=crypto.getRandomValues(new Uint32Array(1))[0];
function common(){return {timingSeed,fps:+$('fps').value,cycles:Math.max(1,Math.min(1000,Math.round(+$('cycles').value||1))),interpolate:$('interpolate').checked,blend:+$('blend').value,blur:$('blur').checked,blurStrength:+$('blurStrength').value};}
function seconds(c){return Math.max(1,Math.floor(c.duration*common().fps+0.5))/common().fps;}
function schedule(){const {fps,cycles}=common();let seed=timingSeed>>>0,t=0;const ends=[],starts=[0];for(let j=0;j<cycles;j++){for(const c of clips){let d=c.duration;if(c.randomDuration){seed=(Math.imul(seed,1664525)+1013904223)>>>0;d*=1+(seed/4294967296*2-1)*(c.randomRange??30)/100;}t+=Math.max(1,Math.floor(d*fps+0.5));ends.push(t/fps);}starts.push(t/fps);}return {ends,starts,total:t/fps};}
function randomControls(){const c=clips[selected];$('randomDuration').disabled=!c;$('randomDuration').checked=!!c?.randomDuration;$('randomRange').disabled=!c?.randomDuration;$('randomRange').value=c?.randomRange??30;randomLabels();}
function randomLabels(){const c=clips[selected],r=+$('randomRange').value/100;$('randomRangeValue').textContent='±'+$('randomRange').value+'%';$('randomBounds').textContent=c?.randomDuration?`表示時間の範囲：${Math.max(1/common().fps,c.duration*(1-r)).toFixed(3)} ～ ${Math.max(1/common().fps,c.duration*(1+r)).toFixed(3)} 秒（フレーム単位に丸め）`:'';}
$('randomDuration').onchange=()=>{if(clips[selected]){clips[selected].randomDuration=$('randomDuration').checked;invalidate();draw();}};
$('randomRange').oninput=()=>{if(clips[selected]){clips[selected].randomRange=+$('randomRange').value;randomLabels();invalidate();}};
$('randomRange').onchange=draw;
function labels(){ $('blendValue').textContent=$('blend').value+'%'; $('blurValue').textContent=$('blurStrength').value+'%'; }
for(const k of ['fps','cycles','interpolate','blend','blur','blurStrength']) $(k).onchange=()=>{ $('cycles').value=common().cycles;labels();invalidate();draw();};
for(const k of ['blend','blurStrength']) $(k).oninput=labels;
async function api(path,options){const r=await fetch(url(path),options);const d=await r.json();if(!r.ok)throw Error(d.error||r.statusText);return d;}
function renderState(){return JSON.stringify({ratio:$('ratio').value,clips, ...common(),audio:audio?.id,volume:+$('volume').value,audio_start:+$('audio_start').value,fade_in:+$('fade_in').value,fade_out:+$('fade_out').value});}
let playback=null, raf=0, generation=0, position=0, playing=false, clock=0;
const pictures=new Map(), surfaces=new Map(), canvas=$('previewCanvas'), ctx=canvas.getContext('2d',{alpha:false}), bgm=$('previewAudio');
function stopPreview(){generation++;cancelAnimationFrame(raf);playing=false;bgm.pause();$('previewPlay').textContent='再生';}
function gcd(a,b){while(b){[a,b]=[b,a%b];}return a;}
function ratioKey(w,h){const g=gcd(w,h);return `${w/g}:${h/g}`;}
function outputSize(){return $('ratio').value.split('x').map(Number).filter(Boolean).length===2?$('ratio').value.split('x').map(Number):[640,360];}
function refreshSizes(preferred=$('ratio').value){const groups=new Map();for(const a of assets){const w=a.width,h=a.height;if(!w||!h)continue;const key=ratioKey(w,h),old=groups.get(key);if(!old||w*h>old[0]*old[1])groups.set(key,[w,h]);}const select=$('ratio');const previous=/^\d+x\d+$/.test(preferred)?ratioKey(...preferred.split('x').map(Number)):preferred.split('_')[0];select.replaceChildren();for(const [key,[w,h]] of groups){const x=w+w%2,y=h+h%2;const opt=new Option(`${key} (${x}×${y})`,`${x}x${y}`);opt.dataset.ratio=key;select.add(opt);}const match=[...select.options].find(o=>o.value===preferred||o.dataset.ratio===previous);if(match)select.value=match.value;if(!groups.size)select.add(new Option('画像を追加してください',''));select.disabled=!groups.size;}
async function measureAsset(a){const im=await imageFor(a.id);a.width=im.naturalWidth;a.height=im.naturalHeight;}
function updateViewer(){
    const showing=viewerMode==='video';
    const [rw,rh]=outputSize();
    for(const el of [$('still'),canvas]){el.style.aspectRatio=`${rw} / ${rh}`;el.style.setProperty('--frame-ratio',rw/rh);}
    $('still').style.objectFit=clips[selected]?.fit==='fill'?'cover':'contain';
    $('still').hidden=showing;canvas.hidden=!showing;$('previewControls').hidden=!showing;
    $('showStill').setAttribute('aria-pressed',String(!showing));$('showVideo').setAttribute('aria-pressed',String(showing));$('showVideo').disabled=!clips.length;
}
function invalidate(){const was=viewerMode==='video';stopPreview();playback=null;position=0;surfaces.clear();if(was){viewerMode='still';$('status').textContent='設定変更：プレビューで再生できます。';}updateViewer();}
function imageFor(id){if(!pictures.has(id)){const im=new Image();const promise=new Promise((resolve,reject)=>{im.onload=()=>resolve(im);im.onerror=()=>{pictures.delete(id);reject(Error('画像を読み込めません：'+id));};});pictures.set(id,promise);im.src=src(id);}return pictures.get(id);}
function fitted(i){if(surfaces.has(i))return surfaces.get(i);const c=playback.clips[i],im=playback.images[i],w=canvas.width,h=canvas.height,layer=document.createElement('canvas');layer.width=w;layer.height=h;const g=layer.getContext('2d',{alpha:false});g.fillStyle='#000';g.fillRect(0,0,w,h);function paint(cover){const scale=(cover?Math.max:Math.min)(w/im.width,h/im.height),iw=im.width*scale,ih=im.height*scale;g.drawImage(im,(w-iw)/2,(h-ih)/2,iw,ih);}if(c.fit==='blur'){g.filter=`blur(${18*playback.scale}px)`;paint(true);g.filter='none';}paint(c.fit==='fill');if(surfaces.size>=8)surfaces.delete(surfaces.keys().next().value);surfaces.set(i,layer);return layer;}
function indexAt(t){const a=playback.ends;let lo=0,hi=a.length;while(lo<hi){const m=(lo+hi)>>1;if(a[m]<=t)lo=m+1;else hi=m;}return Math.min(lo,a.length-1);}
function evenRound(x){const f=Math.floor(x);return x-f===.5?f+(f%2):Math.round(x);}
function weights(t){const p=playback;t=Math.max(0,Math.min(p.frames-1,t));const k=indexAt(t),i=k%p.clips.length,start=k?p.ends[k-1]:0,n=p.ends[k]-start,local=t-start,span=Math.min(n,Math.max(1,evenRound(p.fps*.12*p.blend/100)));const alpha=p.interpolate&&local>=n-span&&t<p.frames-1&&k<p.ends.length-1?(local-(n-span)+1)/(span+1)*p.blend/100:0;return alpha&&p.clips.length>1?[[i,1-alpha],[(i+1)%p.clips.length,alpha]]:[[i,1]];}
function paintFrame(){if(!playback)return;const p=playback,t=Math.min(p.frames-1,Math.floor(position*p.fps)),mix=new Map(),b=p.blur?p.blurStrength/200:0;for(const [offset,factor] of [[0,1-b],[-1,b/2],[1,b/2]])if(factor)for(const [i,v] of weights(t+offset))mix.set(i,(mix.get(i)||0)+v*factor);let mass=0;for(const [i,v] of [...mix].sort((a,b)=>a[0]-b[0])){mass+=v;ctx.globalAlpha=v/mass;ctx.drawImage(fitted(i),0,0);}ctx.globalAlpha=1;const k=indexAt(t),i=k%p.clips.length,start=k?p.ends[k-1]:0,f=Math.min(1,Math.max(0,(position*p.fps-start)/(p.ends[k]-start)));$('head').style.left=(layout()[i].start+seconds(clips[i])*f)*+$('zoom').value+'px';$('previewSeek').value=position;$('previewTime').textContent=position.toFixed(2)+' / '+p.total.toFixed(2)+' 秒';}
function syncBgm(force=false){if(!playback||!audio||!Number.isFinite(bgm.duration)||!bgm.duration)return;const p=playback,target=(p.audio_start+position)%bgm.duration;let fi=Math.min(p.total,p.fade_in),fo=Math.min(p.total,p.fade_out);if(fi+fo>p.total){const sum=fi+fo;fi*=p.total/sum;fo*=p.total/sum;}bgm.volume=Math.max(0,Math.min(1,p.volume*(fi?Math.min(1,position/fi):1)*(fo?Math.min(1,(p.total-position)/fo):1)));if(force||Math.abs(bgm.currentTime-target)>.18)bgm.currentTime=target;}
function tick(now){if(!playing||!playback)return;position=Math.min(playback.total,(now-clock)/1000);paintFrame();syncBgm();if(position>=playback.total){stopPreview();return;}raf=requestAnimationFrame(tick);}
function playPreview(){if(!playback)return;if(position>=playback.total)position=0; $('audioPlayer').pause();playing=true;clock=performance.now()-position*1000;$('previewPlay').textContent='一時停止';syncBgm(true);if(audio)bgm.play().catch(()=>{$('status').textContent='BGMを再生できませんでした。';});raf=requestAnimationFrame(tick);}
async function startPreview(){if(!clips.length)return;stopPreview();const token=generation;const state=JSON.parse(renderState()),sc=schedule();$('status').textContent='画像読み込み中…';try{const images=await Promise.all(state.clips.map(c=>imageFor(c.id)));if(token!==generation)return;const [rw,rh]=outputSize(),scale=640/Math.max(rw,rh);canvas.width=Math.round(rw*scale);canvas.height=Math.round(rh*scale);surfaces.clear();playback={...state,images,ends:sc.ends.map(t=>Math.round(t*state.fps)),frames:Math.round(sc.total*state.fps),total:sc.total,scale:canvas.width/rw};position=0;viewerMode='video';$('previewSeek').max=sc.total;$('previewSeek').step=1/state.fps;if(audio){if(bgm.src!==src(audio.id))bgm.src=src(audio.id);bgm.loop=true;}else bgm.removeAttribute('src');updateViewer();paintFrame();$('status').textContent='リアルタイムプレビュー';playPreview();}catch(e){if(token===generation)$('status').textContent=e.message;}}
function seekVideo(t){if(!playback||viewerMode!=='video')return;position=Math.max(0,Math.min(playback.total,t));clock=performance.now()-position*1000;paintFrame();syncBgm(true);}
$('showStill').onclick=()=>{stopPreview();viewerMode='still';updateViewer();};$('showVideo').onclick=startPreview;
$('previewPlay').onclick=()=>playing?stopPreview():playPreview();$('previewSeek').oninput=()=>seekVideo(+$('previewSeek').value);bgm.onloadedmetadata=()=>syncBgm(true);
function overlap(i){return 0;}
function layout(){let t=0;return clips.map((c,i)=>{const start=t;t+=seconds(c);return {start,end:start+seconds(c)};});}
function add(a){clips.push({id:a.id,name:a.name,duration:0.1,fit:'fit'});selected=clips.length-1;invalidate();draw();}
function refreshTransitionCards(){refreshTransitionCards.update?.();}
function draw(){const times=layout(), total=times.at(-1)?.end||0, px=+$('zoom').value; $('total').textContent=schedule().total.toFixed(2)+' 秒（基準1周 '+total.toFixed(2)+' 秒）';$('track').style.width=Math.max($('scroll').clientWidth,total*px+20)+'px';$('ruler').replaceChildren();for(let t=0;t<=total;t+=Math.max(.1,Math.ceil(60/px*10)/10)){const s=document.createElement('span');s.style.left=t*px+'px';s.textContent=t.toFixed(1)+'s';$('ruler').append(s)}$('clips').replaceChildren();clips.forEach((c,i)=>{const el=document.createElement('div');el.className='clip'+(i===selected?' active':'');el.style.left=times[i].start*px+'px';el.style.width=seconds(c)*px+'px';el.draggable=true;const im=new Image();im.src=src(c.id);const text=document.createElement('span');text.textContent=c.name+' · '+seconds(c).toFixed(3)+'s';el.append(im,text);if(overlap(i)){const tr=document.createElement('div');tr.className='transition';tr.textContent=overlap(i).toFixed(1)+'s';el.append(tr)}const handle=document.createElement('div');handle.className='handle';el.append(handle);handle.onpointerdown=e=>{e.stopPropagation();e.preventDefault();el.draggable=false;const x=e.clientX,old=c.duration;handle.setPointerCapture(e.pointerId);handle.onpointermove=ev=>{c.duration=Math.max(1/common().fps,Math.min(60,Math.round((old+(ev.clientX-x)/px)*common().fps)/common().fps));el.style.width=seconds(c)*px+'px';};handle.onpointerup=()=>{invalidate();draw()};handle.onpointercancel=()=>{invalidate();draw()}};el.onclick=()=>{selected=i;draw();seekVideo(i?schedule().ends[i-1]:0);$('head').style.left=times[i].start*px+'px'};el.ondragstart=e=>e.dataTransfer.setData('text/plain',String(i));el.ondragover=e=>e.preventDefault();el.ondrop=e=>{e.preventDefault();const s=Number(e.dataTransfer.getData('text/plain'));if(Number.isInteger(s)&&s>=0&&s<clips.length){clips.splice(i,0,clips.splice(s,1)[0]);selected=i;invalidate();draw()}};el.oncontextmenu=e=>{e.preventDefault();openClipMenu(e,c);};$('clips').append(el)});$('music').textContent=audio?'♫ '+audio.name:'BGMなし';const c=clips[selected];for(const k of ['duration','fit']){$(k).disabled=!c;if(c)$(k).value=c[k]}randomControls();if(c)$('still').src=src(c.id);else $('still').removeAttribute('src');updateViewer();}
async function upload(files){const form=new FormData();for(const f of files)form.append('files',f);return api('upload',{method:'POST',body:form});}
let uploading=false;
async function importFiles(files,isAudio){if(uploading)return;const valid=Array.from(files).filter(f=>(isAudio?/\.(mp3|wav|m4a|ogg|flac)$/i:/\.(png|jpe?g|webp|bmp)$/i).test(f.name));if(!valid.length){$('status').textContent='対応する素材ファイルを指定してください。';return;}if(isAudio&&valid.length!==1){$('status').textContent='BGMは1ファイルずつ指定してください。';return;}uploading=true;try{const result=await upload(valid);if(isAudio){const next=result.find(a=>a.audio);if(!next)throw Error('BGMを読み込めませんでした。');audio=next;$('audio_start').value=0;syncAudioPlayer();$('audioName').textContent=audio.name;invalidate();draw();}else{for(const a of result){if(a.audio)continue;await measureAsset(a);assets.push(a);refreshSizes();appendAsset(a);add(a);}}}catch(e){$('status').textContent=e.message;}finally{uploading=false;}}
for(const [id,zone,isAudio] of [['files','imageDrop',false],['audio','audioDrop',true]]){const input=$(id),target=$(zone);input.onchange=()=>{const files=Array.from(input.files);input.value='';importFiles(files,isAudio);};target.ondragover=e=>{if(!Array.from(e.dataTransfer.types).includes('Files'))return;e.preventDefault();e.dataTransfer.dropEffect='copy';target.classList.add('dragOver');};target.ondragleave=e=>{if(!target.contains(e.relatedTarget))target.classList.remove('dragOver');};target.ondrop=e=>{e.preventDefault();target.classList.remove('dragOver');importFiles(e.dataTransfer.files,isAudio);};}
$('clearAudio').onclick=()=>{audio=null;$('audio_start').value=0;syncAudioPlayer();$('audioName').textContent='';$('audio').value='';invalidate();draw()};
for(const k of ['duration','fit'])$(k).onchange=()=>{if(!clips[selected])return;let v=$(k).value;if(k==='duration')v=Math.max(1/common().fps,Math.min(60,+v||0.1));if(k==='transition_duration')v=Math.max(.1,Math.min(3,+v||.8));clips[selected][k]=v;invalidate();draw()};
for(const [id,n] of [['left',-1],['right',1]])$(id).onclick=()=>{let j=selected+n;if(j>=0&&j<clips.length){[clips[j],clips[selected]]=[clips[selected],clips[j]];selected=j;invalidate();draw()}};$('remove').onclick=()=>removeClip(clips[selected]);$('zoom').oninput=draw;for(const id of ['ratio','volume','encoder'])$(id).onchange=invalidate;for(const id of ['fade_in','fade_out'])$(id).onchange=()=>{$(id).value=Math.min(60,Math.max(0,Math.round((+$(id).value||0)*10)/10));invalidate();};
$('ruler').onclick=e=>{{const t=(e.clientX-$('ruler').getBoundingClientRect().left)/+$('zoom').value,l=layout(),i=l.findIndex(x=>t<x.end);if(i>=0){const a=schedule().ends,start=i?a[i-1]:0;seekVideo(start+(a[i]-start)*Math.max(0,(t-l[i].start)/(l[i].end-l[i].start)));}}};
async function render(){const preview=false;if(busy||!clips.length)return;busy=true;$('preview').disabled=$('export').disabled=true;try{const snapshot=JSON.stringify({ratio:$('ratio').value,encoder:$('encoder').value,preview,clips,assets, ...common(),audio:audio?.id,volume:+$('volume').value,audio_start:+$('audio_start').value,fade_in:+$('fade_in').value,fade_out:+$('fade_out').value});const generatedState=renderState();const {job}=await api('render',{method:'POST',headers:{'Content-Type':'application/json'},body:snapshot});while(true){const s=await api('jobs/'+job);$('status').textContent=s.state+' '+(s.progress||0)+'%';if(s.state==='error'||s.state==='missing')throw Error(s.error||'ジョブが見つかりません');if(s.state==='done')break;await new Promise(r=>setTimeout(r,500))}if(!preview){const a=document.createElement('a');a.href=url('download/'+job);a.download='animation.mp4';document.body.append(a);a.click();a.remove();$('status').textContent='MP4生成完了・ダウンロード開始';return;}}catch(e){$('status').textContent=e.message}finally{busy=false;$('preview').disabled=$('export').disabled=false}}
let menuClip=null,menuAsset=null;
function appendAsset(a){const b=document.createElement('button'),im=new Image();im.src=src(a.id);b.append(im,document.createTextNode(a.name));b.onclick=()=>add(a);b.oncontextmenu=e=>{e.preventDefault();openClipMenu(e,null,a);};$('assets').append(b);}
function removeAsset(a){if(!a)return;const count=clips.filter(c=>c.id===a.id).length;if(count&&!confirm(`使用中のクリップ ${count} 件も削除しますか？`))return;const previous=clips[selected],index=selected;clips=clips.filter(c=>c.id!==a.id);assets=assets.filter(x=>x.id!==a.id);selected=clips.includes(previous)?clips.indexOf(previous):Math.min(index,clips.length-1);pictures.delete(a.id);$('assets').replaceChildren();assets.forEach(appendAsset);refreshSizes();closeClipMenu();invalidate();draw();}

function closeClipMenu(){$('clipMenu').hidden=true;menuClip=null;menuAsset=null;}
function removeClip(c){const i=clips.indexOf(c);if(i<0)return;clips.splice(i,1);if(selected>i)selected--;else if(selected===i)selected=Math.min(i,clips.length-1);closeClipMenu();invalidate();draw();}
function openClipMenu(e,c,a=null){menuClip=c;menuAsset=a;$('contextRemove').textContent=a?'素材を削除':'クリップを削除';const m=$('clipMenu');m.hidden=false;m.style.left=Math.max(0,Math.min(e.clientX,innerWidth-m.offsetWidth))+'px';m.style.top=Math.max(0,Math.min(e.clientY,innerHeight-m.offsetHeight))+'px';}
$('contextRemove').onclick=()=>menuAsset?removeAsset(menuAsset):removeClip(menuClip);document.addEventListener('pointerdown',e=>{if(!$('clipMenu').contains(e.target))closeClipMenu();});document.addEventListener('keydown',e=>{if(e.key==='Escape')closeClipMenu();});window.addEventListener('resize',closeClipMenu);document.addEventListener('scroll',closeClipMenu,true);
$('duplicate').onclick=()=>{if(clips[selected]){clips.splice(selected+1,0,{...clips[selected]});selected++;invalidate();draw();}}; $('preview').onclick=startPreview;$('export').onclick=render;refreshSizes();draw();

// Project management
let projectMode='save', projectName='', projectNames=[];
const postProject=(action,data)=>api('projects/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
function snapshotProject(){return {version:1,...common(),assets,clips,audio,ratio:$('ratio').value,encoder:$('encoder').value,volume:+$('volume').value,audio_start:+$('audio_start').value,fade_in:+$('fade_in').value,fade_out:+$('fade_out').value,zoom:+$('zoom').value};}
async function restoreProject(s){
    await Promise.all(s.assets.map(measureAsset));
    invalidate();viewerMode='still';pictures.clear();updateViewer();
    for(const k of ['fps','cycles','blend','blurStrength']) $(k).value=s[k]??({fps:30,cycles:1,blend:50,blurStrength:25})[k]; for(const k of ['interpolate','blur']) $(k).checked=!!s[k]; labels(); assets=s.assets; timingSeed=s.timingSeed??crypto.getRandomValues(new Uint32Array(1))[0]; clips=s.clips.map(c=>({...c,randomDuration:!!c.randomDuration,randomRange:c.randomRange??30})); audio=s.audio||null; selected=clips.length?0:-1;
    refreshSizes(s.ratio||'');for(const k of ['encoder','volume','zoom']) $(k).value=s[k];$('audio_start').max='86400';for(const k of ['fade_in','fade_out','audio_start'])$(k).value=s[k]??0;syncAudioPlayer();
    $('assets').replaceChildren();
    for(const a of assets){appendAsset(a);}
    $('audioName').textContent=audio?.name||''; $('audio').value=''; $('files').value=''; $('head').style.left='0px'; draw();
}
async function showProjects(mode){
    if(busy){$('status').textContent='動画生成中はプロジェクト操作できません。';return;}
    try{
        projectMode=mode; projectNames=(await api('projects')).projects;
        $('projectTitle').textContent={save:'プロジェクトを保存',open:'プロジェクトを開く',delete:'プロジェクトを削除'}[mode];
        $('projectName').hidden=mode!=='save'; $('projectName').value=projectName;
        $('projectList').replaceChildren(...projectNames.map(n=>new Option(n,n)));
        $('projectList').selectedIndex=-1; $('projectError').textContent=''; $('projectConfirm').textContent={save:'保存',open:'開く',delete:'削除'}[mode];
        $('projectDialog').showModal();
    }catch(e){$('status').textContent=e.message;}
}
$('saveProject').onclick=()=>showProjects('save'); $('openProject').onclick=()=>showProjects('open'); $('deleteProject').onclick=()=>showProjects('delete');
$('projectList').onchange=()=>{if(projectMode==='save')$('projectName').value=$('projectList').value;};
$('projectCancel').onclick=()=>$('projectDialog').close();
$('projectConfirm').onclick=async()=>{
    const name=projectMode==='save'?$('projectName').value.trim():$('projectList').value;
    if(!name){$('projectError').textContent='プロジェクト名を指定してください。';return;}
    $('projectConfirm').disabled=$('projectCancel').disabled=true;
    try{
        if(projectMode==='save'){
            const overwrite=projectNames.includes(name);
            if(overwrite&&!confirm('上書き保存しますか？'))return;
            await postProject('save',{name,state:snapshotProject(),overwrite}); projectName=name;
        }else if(projectMode==='open'){
            if((clips.length||assets.length||audio)&&!confirm('現在の編集内容を置き換えますか？ 未保存の変更は失われます。'))return;
            const {state}=await postProject('open',{name}); await restoreProject(state); projectName=name;
        }else{
            if(!confirm('「'+name+'」を削除しますか？'))return;
            await postProject('delete',{name}); if(projectName===name)projectName='';
        }
        $('status').textContent=name+'：'+{save:'保存完了',open:'読み込み完了',delete:'削除完了'}[projectMode]; $('projectDialog').close();
    }catch(e){$('projectError').textContent=e.message;}finally{$('projectConfirm').disabled=$('projectCancel').disabled=false;}
};
$('projectDialog').addEventListener('cancel',e=>{if($('projectConfirm').disabled)e.preventDefault();});

const audioPlayer=$('audioPlayer'), audioStart=$('audio_start');
function normalizeAudioStart(){
    const max=Number.isFinite(audioPlayer.duration)?Math.max(0,Math.ceil(audioPlayer.duration*10)/10-.1):86400;
    const value=Number(audioStart.value)||0;
    audioStart.max=String(max);
    audioStart.value=Math.min(max,Math.max(0,Math.round(value*10)/10)).toFixed(1);
    updateAudioTimeLabels();
}
function syncAudioPlayer(){
    audioPlayer.pause(); audioStart.max='86400';
    $('audioPreview').hidden=!audio; audioStart.disabled=true;updateAudioTimeLabels();
    if(audio)audioPlayer.src=src(audio.id);else audioPlayer.removeAttribute('src');
    audioPlayer.volume=Math.min(1,Math.max(0,+$('volume').value));audioPlayer.load();
}
audioPlayer.addEventListener('loadedmetadata',()=>{normalizeAudioStart();audioStart.disabled=!audio;invalidate();});
audioStart.addEventListener('change',()=>{normalizeAudioStart();if(Number.isFinite(audioPlayer.duration))audioPlayer.currentTime=+audioStart.value;invalidate();});
$('audioFromStart').onclick=()=>{if(!audio||!Number.isFinite(audioPlayer.duration))return;normalizeAudioStart();invalidate();audioPlayer.currentTime=+audioStart.value;audioPlayer.play().catch(e=>{$('status').textContent=e.message;});};
$('audioUsePosition').onclick=()=>{if(!audio||!Number.isFinite(audioPlayer.duration))return;audioStart.value=audioPlayer.currentTime;normalizeAudioStart();invalidate();};
$('volume').addEventListener('input',()=>{audioPlayer.volume=Math.min(1,Math.max(0,+$('volume').value));});
audioPlayer.addEventListener('play',stopPreview);

function updateAudioTimeLabels(){for(const k of ['audio_start','fade_in','fade_out'])$(k+'_value').textContent=(+$(k).value).toFixed(1)+' 秒';}
for(const k of ['audio_start','fade_in','fade_out'])$(k).addEventListener('input',updateAudioTimeLabels);
updateAudioTimeLabels();
