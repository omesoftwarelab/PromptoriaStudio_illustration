'use strict';
window.ViewerImg2Img = (() => {
    const $ = id => document.getElementById(id);
    const dialog = $('img2imgDialog'), form = $('i2iForm'), fields = form.elements;
    let onResult = null, onPhase = null, sourceWidth, sourceHeight;
    let busy = false, ready = false, source = null, sourceUrl = null, resolveClose = null, resultUrl = null, resultName = null;
    async function json(url, options) {
        const res = await fetch(url, options);
        const data = await res.json();
        if (!res.ok) throw Error(data.error || `HTTP ${res.status}`);
        return data;
    }
    function controls() {
        for (const el of form.querySelectorAll('input, textarea, select, button')) if (!el.classList.contains('prompt-translation-toggle')) el.disabled = busy || !ready;
        $('i2iClose').disabled = busy;
        $('i2iDownload').disabled = busy || !resultUrl;
    }
    function select(name, items, wanted, fallback, useLabel, warnings) {
        const el = fields[name];
        const entries = items.filter(x => x.name).map(x => ({value:useLabel ? (x.label || x.name) : x.name, aliases:[x.name,x.label,...(Array.isArray(x.aliases)?x.aliases:[])]}));
        el.replaceChildren(...entries.map(x=>new Option(x.value,x.value)));
        const match = value => entries.find(x=>[x.value,...x.aliases].some(a=>typeof a==='string' && a.toLowerCase()===String(value).toLowerCase()));
        const found = match(wanted || fallback);
        if (wanted && !found) { el.prepend(new Option(`未対応: ${wanted}（選び直してください）`,'')); el.value=''; warnings.push(`${name}: PNGの設定が利用できません。`); }
        else if(found) el.value=found.value;
        else { el.prepend(new Option('選択してください','')); el.value=''; }
    }
    async function open(row, blob, width, height, commitResult, phaseCallback) {
        if(dialog.open) return;
        ForgeImageSize.plan(width,height); sourceWidth=width; sourceHeight=height;
        onResult=commitResult; onPhase=phaseCallback; resultUrl=null; resultName=null;
        source=blob; sourceUrl=URL.createObjectURL(blob); $('i2iSource').src=sourceUrl;
        $('i2iResult').hidden=true; $('i2iResult').removeAttribute('src'); $('i2iActualSeed').textContent='';
        $('i2iSize').textContent=`${width} × ${height}`; $('i2iWarning').textContent=''; $('i2iStatus').textContent='設定取得中'; $('i2iProgress').value=0;
        $('i2iConnection').textContent='Forge Neo: 確認中'; ready=false; busy=true; controls();
        const closed=new Promise(resolve=>{resolveClose=resolve;});
        dialog.showModal();
        try {
            const warnings=[];
            const [meta,samplers,schedulers]=await Promise.all([
                (row.metadata !== undefined ? Promise.resolve(row.metadata) : json(`/viewer/api/metadata?path=${encodeURIComponent(row.path)}`)).catch(e=>{warnings.push(`メタデータ取得失敗: ${e.message}`);return {}; }),
                json('/api/forge/samplers'),json('/api/forge/schedulers')]);
            fields.prompt.value=meta.positive_prompt || ''; fields.negative_prompt.value=meta.negative_prompt || '';
            for(const [key,value,fallback] of [['steps',meta.steps,32],['seed',meta.seed,-1],['cfg_scale',meta.cfg_scale,4],['distilled_cfg_scale',meta.distilled_cfg_scale,3]]) fields[key].value=value ?? fallback;
            fields.denoising_strength.value='0.5'; $('i2iDenoise').value='0.50';
            select('sampler_name',samplers,meta.sampler,'ER SDE',false,warnings);
            select('scheduler',schedulers,meta.schedule_type,'Beta',true,warnings);
            if(!meta.positive_prompt) warnings.push('PNGにプロンプトがない場合は手入力してください。');
            if([meta.steps,meta.seed,meta.cfg_scale,meta.distilled_cfg_scale,meta.sampler,meta.schedule_type].some(v=>v==null)) warnings.push('欠落した設定にはAnimaのテスト時の初期値を使用します。');
            $('i2iWarning').textContent=warnings.join('\n'); $('i2iConnection').textContent='Forge Neo: 接続済み'; $('i2iStatus').textContent='生成待機中'; ready=true;
        } catch(e) { $('i2iStatus').textContent=e.message; $('i2iConnection').textContent='Forge Neo: 接続エラー'; }
        finally { busy=false; controls(); }
        return closed;
    }
    $('i2iClose').onclick=()=>{if(!busy)dialog.close();};
    dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
    dialog.addEventListener('close',()=>{URL.revokeObjectURL(sourceUrl);sourceUrl=null;source=null;onResult=null;onPhase=null;resultUrl=null;resultName=null;$('i2iSource').removeAttribute('src');$('i2iResult').removeAttribute('src');resolveClose?.();resolveClose=null;});
    fields.denoising_strength.oninput=()=>{$('i2iDenoise').value=Number(fields.denoising_strength.value).toFixed(2);};
    $('i2iDownload').onclick=()=>{
        if(busy||!resultUrl)return;
        const a=document.createElement('a');a.href=resultUrl;a.download=resultName.replace(/\.([^.]+)$/, `_${localExportTimestamp_static_viewer_img2img_js()}.$1`);
        document.body.appendChild(a);a.click();a.remove();
    };
    $('i2iRandom').onclick=()=>{fields.seed.value='-1';};
    form.addEventListener('submit',async e=>{
        e.preventDefault(); if(busy||!ready||!source)return;
        if(!ForgeImageSize.approve(sourceWidth,sourceHeight)) return;
        const settings=Object.fromEntries(new FormData(form));
        settings.allow_padding=true;
        const body=new FormData();body.append('image',source,'cleaned.png');body.append('settings',JSON.stringify(settings));
        busy=true;onPhase?.('start');controls();$('i2iProgress').removeAttribute('value');$('i2iStatus').textContent='生成要求中…';
        let stopped=false, timer;
        async function poll(){try{const status=await json('/api/forge/status');if(stopped)return;if(status.busy){$('i2iProgress').value=Math.max(0,Math.min(1,Number(status.progress)||0));$('i2iStatus').textContent=`生成中 ${Math.round($('i2iProgress').value*100)}%`;}}catch{}finally{if(!stopped)timer=setTimeout(poll,1500);}}
        timer=setTimeout(poll,1500);
        try{
            const result=await json('/api/forge/img2img',{method:'POST',body});
            const url=result.image.startsWith('data:')?result.image:`data:image/png;base64,${result.image}`;
            const probe=new Image();probe.src=url;await probe.decode();
            if(onResult) await onResult(await (await fetch(url)).blob());
            const image=$('i2iResult');image.src=url;image.hidden=false;
            resultUrl=url;
            const ext=/^data:image\/(jpeg|jpg);/i.test(url)?'jpg':/^data:image\/webp;/i.test(url)?'webp':'png';
            resultName=`img2img_${result.seed ?? 'result'}.${ext}`;
            $('i2iActualSeed').textContent=`生成Seed: ${result.seed}`;$('i2iProgress').value=1;$('i2iStatus').textContent='生成完了（Forge Neoに保存要求済み）';onPhase?.('success');
        }catch(e){onPhase?.('error');$('i2iProgress').value=0;$('i2iStatus').textContent=e.message;}
        finally{stopped=true;clearTimeout(timer);busy=false;controls();}
    });
    window.addEventListener('beforeunload',e=>{if(busy){e.preventDefault();e.returnValue='';}});
    return {open};
})();

function localExportTimestamp_static_viewer_img2img_js() {
    const now = new Date();
    const pad = (value, width = 2) => String(value).padStart(width, '0');
    return `${pad(now.getFullYear(), 4)}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}_${pad(now.getMilliseconds(), 3)}`;
}
