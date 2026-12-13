import {decorateCopy, copyText} from "../shared/copy.js";
import {CropTool} from './crop.js';
import {api,saveProject,downloadProject,readFile,imageFrom} from './project.js';
const $=id=>document.getElementById(id);


const DEFAULT_PROMPTS = {
    // ① 基本設定画：イラスト生成
    prompt: `添付したキャラクターイラストを参考に、キャラクターLoRA学習用の全身イラストを作成してください。

【出力形式】
・出力画像は1枚のみ。
・アスペクト比は1:1の正方形。
・均等な横4列×縦2行のグリッド構成。
・合計8カットとし、カット数を増減しない。
・各カットは縦横比1:2の縦長の領域とする。
・以下の配置順序を厳守する。

【1行目：基本方向】
左から1番目：正面、自然な直立姿勢、無表情。
左から2番目：左側面、自然な直立姿勢。
左から3番目：背面、自然な直立姿勢。
左から4番目：斜め45度の正面、自然な直立姿勢。

【2行目：方向・ポーズ差分】
左から1番目：斜め45度の背面、自然な直立姿勢。
左から2番目：斜め正面から見た自然に歩いている姿。
左から3番目：斜め正面から見た自然に座っている姿。
左から4番目：背面から肩越しに振り向いている姿。

【キャラクターの統一】
・全8カットで同一キャラクターを描く。
・顔立ち、髪型、髪色、瞳の色、体型、頭身、衣装、装飾品、配色、絵柄を参考画像と一致させる。
・衣装の形状、模様、装飾品の位置を統一する。
・左右非対称の特徴を反転させない。
・キャラクターデザインを独自に変更しない。
・参考画像で確認できない部分は、既存のデザインと矛盾しないように補完し、全カットで統一する。

【描画条件】
・背景は白一色。
・照明、色彩、描画品質を全カットで統一する。
・全カットで頭頂部から足先までを完全に収める。
・直立姿勢のカットでは人物の大きさと頭身を統一する。
・各カットの領域を有効に使い、人物を必要以上に小さく描かない。
・髪、衣装、手足、装飾品が隣接するカットにはみ出さないようにする。
・各カットの周囲に個別に切り出せる余白を設ける。
・身体や手指の破綻、重複、欠落を避ける。
・ポーズに必要な最低限の物以外、小物や背景を追加しない。
・文字、説明文、番号、罫線、ロゴ、透かし、背景装飾は描かない。

指定された8カットの内容、枚数、配置、構図を変更せず、個別に切り出せる1枚の画像として生成してください。`,

    // ② 基本設定画：キャプション生成
    promptCaption8: `作成したキャラクターLoRA学習用イラストを解析し、各カットに対応する学習用キャプションを作成してください。

【画像構成】
添付画像は横4列×縦2行の合計8カットで構成されています。
各カットを個別の独立した画像として解析してください。

【出力順序】
1行目：上段の左から1番目
2行目：上段の左から2番目
3行目：上段の左から3番目
4行目：上段の左から4番目
5行目：下段の左から1番目
6行目：下段の左から2番目
7行目：下段の左から3番目
8行目：下段の左から4番目

【キャプション作成条件】
・Stable DiffusionのキャラクターLoRA学習に適したキャプションを作成する。
・Danbooruタグを優先して使用する。
・英語のタグを半角カンマと半角スペースで区切る。
・タグ内のアンダースコアは半角スペースに置き換える。
・人物の性別、人数、髪型、髪色、瞳の色、身体的特徴、衣装、装飾品、構図、角度、ポーズ、表情、目線、背景などを記述する。
・各カットで実際に確認できる特徴のみを記述する。
・他のカットで確認できても、対象カットで見えない特徴は記述しない。
・同一の特徴には全カットで同じタグを使用する。
・キャラクター名、作品名、固有名詞、トリガーワードは含めない。
・masterpiece、best quality、high qualityなどの品質評価タグは含めない。
・character sheet、reference sheet、multiple viewsなど、元画像全体のレイアウトを表すタグは含めない。
・重複するタグ、矛盾するタグ、不要な類義語を含めない。
・生成時の指定内容ではなく、実際に描かれている内容を優先する。

【タグの記述順序】
人物の属性、身体的特徴、髪型・髪色、瞳、衣装、装飾品、構図、角度、ポーズ、表情、目線、背景の順に記述する。
該当する特徴が確認できない項目は省略する。

【出力形式】
・1カットにつき1行。
・必ず合計8行とする。
・各行にはキャプションのみを記述する。
・行頭に番号、記号、ラベルを付けない。
・空行を入れない。
・行末にカンマやピリオドを付けない。
・Markdown、コードブロック、見出し、説明文、補足事項を出力しない。
・トリガーワードは後から別の処理で追加するため、出力しない。

以上の条件に従い、8行のキャプションのみを出力してください。`,

    // ③ 詳細設定画：イラスト生成（余白・枠線対策済み）
    promptImage16: `添付したキャラクターイラストを参考に、キャラクターLoRA学習用の顔、表情、上半身、衣装、装飾品の詳細イラストを作成してください。

【出力形式】
・出力画像は1枚のみ。
・アスペクト比は1:1の正方形。
・均等な横4列×縦4行の仮想グリッド構成。
・合計16カットとし、カット数を増減しない。
・各カットは同じ大きさの正方形の領域とする。
・グリッドは配置の基準としてのみ使用し、実際の画像には描画しない。
・以下の配置順序を厳守する。

【1行目：基本表情】
左から1番目：正面の顔アップ、無表情。
左から2番目：正面の顔アップ、自然な笑顔。
左から3番目：正面の顔アップ、怒った表情。
左から4番目：正面の顔アップ、悲しそうな表情。

【2行目：表情・顔の角度】
左から1番目：正面の顔アップ、驚いた表情。
左から2番目：正面の顔アップ、照れた表情。
左から3番目：左側面の顔アップ、無表情。
左から4番目：斜め45度の正面の顔アップ、無表情。

【3行目：上半身・髪型】
左から1番目：正面の上半身、頭頂部から腰まで。
左から2番目：背面の上半身、頭頂部から腰まで。
左から3番目：左側面の上半身、頭頂部から腰まで。
左から4番目：背面から見た頭部と髪型の詳細。

【4行目：衣装・装飾品の詳細】
左から1番目：胸元の衣装、襟、首周辺の装飾品の拡大。
左から2番目：腰回りの衣装、ベルト、腰周辺の装飾品の拡大。
左から3番目：袖、腕、手元、手首周辺の装飾品の拡大。
左から4番目：膝下から足先までの衣装、靴、脚部の装飾品の拡大。

【キャラクターの統一】
・全16カットで同一キャラクターを描く。
・顔立ち、髪型、髪色、瞳の色、体型、衣装、装飾品、配色、絵柄を参考画像と一致させる。
・表情差分では表情以外のキャラクターデザインを変更しない。
・衣装の形状、素材、模様、装飾品の位置を統一する。
・左右非対称の特徴を反転させない。
・参考画像に存在しない衣装や装飾品を追加しない。
・参考画像で確認できない部分は、既存のデザインと矛盾しないように補完し、全カットで統一する。
・指定された部位に装飾品が存在しない場合は、その部位の衣装や身体的特徴を描く。

【余白と配置に関する厳守事項】
・各カットの上下左右に十分な白い余白を確保する。
・各カットの描画範囲は、割り当てられた領域の幅および高さの80％以内とする。
・各カットの上下左右に、それぞれ領域の10％以上の余白を設ける。
・各イラストは割り当てられた領域の中央に配置する。
・隣接するイラストの間には、連続した白い空間を確保する。
・画像全体の外周にも十分な白い余白を確保する。
・髪、衣装、手足、装飾品などが余白にはみ出さないようにする。
・描画対象を領域いっぱいに詰め込まない。
・描画対象の大きさよりも、個別に切り出しやすいことを優先する。
・枠線、罫線、区切り線、境界線、囲み枠、パネル枠を一切描かない。
・各カットを線で区切らず、白い余白だけで分離する。
・すべてのカットを、隣接するイラストを含まずに矩形で切り出せるように配置する。

【描画条件】
・背景は画像全体で均一な白一色。
・照明、色彩、描画品質を全カットで統一する。
・顔アップでは頭頂部から肩付近までを収め、顔の特徴を明瞭に描く。
・同じ種類の構図では人物の大きさを統一する。
・衣装や装飾品の詳細は、キャラクターが実際に着用している状態で描く。
・衣装や装飾品を身体から取り外した単体のイラストにしない。
・身体や手指の破綻、重複、欠落を避ける。
・文字、説明文、番号、ロゴ、透かし、背景装飾は描かない。

指定された16カットの内容、枚数、配置、構図を変更せず、枠線のない白い背景上に、十分な間隔を空けて独立した16枚のイラストを配置してください。各イラストを容易に切り出せることを最優先としてください。`,

    // ④ 詳細設定画：キャプション生成
    promptCaption16: `作成したキャラクターLoRA学習用イラストを解析し、各カットに対応する学習用キャプションを作成してください。

【画像構成】
添付画像は横4列×縦4行の合計16カットで構成されています。
各カットは枠線ではなく白い余白によって分離されています。
各カットを個別の独立した画像として解析してください。

【出力順序】
1行目：上から1段目の左から1番目
2行目：上から1段目の左から2番目
3行目：上から1段目の左から3番目
4行目：上から1段目の左から4番目
5行目：上から2段目の左から1番目
6行目：上から2段目の左から2番目
7行目：上から2段目の左から3番目
8行目：上から2段目の左から4番目
9行目：上から3段目の左から1番目
10行目：上から3段目の左から2番目
11行目：上から3段目の左から3番目
12行目：上から3段目の左から4番目
13行目：上から4段目の左から1番目
14行目：上から4段目の左から2番目
15行目：上から4段目の左から3番目
16行目：上から4段目の左から4番目

【キャプション作成条件】
・Stable DiffusionのキャラクターLoRA学習に適したキャプションを作成する。
・Danbooruタグを優先して使用する。
・英語のタグを半角カンマと半角スペースで区切る。
・タグ内のアンダースコアは半角スペースに置き換える。
・人物の性別、人数、髪型、髪色、瞳の色、身体的特徴、衣装、装飾品、構図、角度、ポーズ、表情、目線、背景などを記述する。
・各カットで実際に確認できる特徴のみを記述する。
・他のカットで確認できても、対象カットで見えない特徴は記述しない。
・同一の特徴には全カットで同じタグを使用する。
・キャラクター名、作品名、固有名詞、トリガーワードは含めない。
・masterpiece、best quality、high qualityなどの品質評価タグは含めない。
・character sheet、reference sheet、multiple viewsなど、元画像全体のレイアウトを表すタグは含めない。
・重複するタグ、矛盾するタグ、不要な類義語を含めない。
・生成時の指定内容ではなく、実際に描かれている内容を優先する。

【顔・表情の記述条件】
・顔のアップでは、髪型、髪色、瞳の色、顔の特徴、表情、口の状態、目の状態、目線、顔の向きなどを正確に記述する。
・笑顔、怒り、悲しみ、驚き、照れなどの表情を区別する。
・口の開閉、歯の露出、目の開閉、赤面など、実際に確認できる表情の特徴を記述する。
・横顔や斜め方向など、顔の角度を正確に記述する。
・描かれていない身体部位や衣装の特徴は記述しない。

【上半身・衣装・装飾品の記述条件】
・上半身の画像では、実際に描かれている身体の範囲、角度、衣装、装飾品を記述する。
・背面の画像では、髪型、髪の長さ、背面の衣装、装飾品など、確認できる特徴を記述する。
・衣装や装飾品の拡大画像では、描かれている身体部位、衣装の種類、色、形状、模様、装飾品を具体的に記述する。
・部分的な拡大画像では、close-up、upper body、feet、hands、lower bodyなど、実際の構図や描画部位に適したタグを使用する。
・顔が描かれていない画像には、顔立ち、瞳、表情、目線などのタグを付けない。
・人物の性別や人数が対象カットだけでは確認できない場合は、それらのタグを省略する。
・衣装や装飾品が存在しない場合は、無理にタグを追加しない。
・画像から確認できない素材、模様、装飾品などを推測で記述しない。

【タグの記述順序】
人物の属性、身体的特徴、髪型・髪色、瞳、衣装、装飾品、構図、角度、ポーズ、表情、目線、背景の順に記述する。
該当する特徴が確認できない項目は省略する。

【出力形式】
・1カットにつき1行。
・必ず合計16行とする。
・各行にはキャプションのみを記述する。
・行頭に番号、記号、ラベルを付けない。
・空行を入れない。
・行末にカンマやピリオドを付けない。
・Markdown、コードブロック、見出し、説明文、補足事項を出力しない。
・トリガーワードは後から別の処理で追加するため、出力しない。

以上の条件に従い、16行のキャプションのみを出力してください。`
};

// プロンプトとコピーボタンの対応
const PROMPT_FIELDS = [
    ['prompt', 'copyPrompt'],
    ['promptCaption8', 'copyPromptCaption8'],
    ['promptImage16', 'copyPromptImage16'],
    ['promptCaption16', 'copyPromptCaption16']
];

// プロジェクトの入力項目
const STATE_FIELDS = [
    'title',
    'trigger',
    ...Object.keys(DEFAULT_PROMPTS)
];

// 新規プロジェクト
const fresh = () => ({
    title: '',
    trigger: '',
    ...DEFAULT_PROMPTS,
    references: [],
    sources: [],
    items: [],
    selectedSource: null
});



let state=fresh(),dirty=false,busy=false,editing=null,savedTitle=null,dragIndex=null;
const cache=new Map();
const uid=()=>crypto.randomUUID?.()||`${Date.now()}-${Math.random()}`;
function changed(){dirty=true;$('status').textContent='未保存の変更あり';}
function report(e){alert(e.message||String(e));}
function run(fn){return async()=>{if(busy)return;busy=true;const controls=[...document.querySelectorAll('button,input,textarea,select')].filter(e=>!e.disabled);controls.forEach(e=>e.disabled=true);try{await fn();}catch(e){report(e);}finally{busy=false;controls.forEach(e=>e.disabled=false);}};}

// 出力画像のキャッシュ
const cropCache = new Map();

// 選択中の出力解像度
function getOutputSize() {
    const [rw, rh] = $('ratio').value
        .split(':')
        .map(Number);

    const size = Number($('cropSize').value);
    const longest = Math.max(rw, rh);

    return {
        w: size * rw / longest,
        h: size * rh / longest
    };
}

const crop = new CropTool(
    $('canvas'),
    (r, s) => {
        const output = getOutputSize();

        $('dimensions').textContent =
            (r
                ? `選択: ${r.w} × ${r.h} px / `
                : '') +
            `出力: ${output.w} × ${output.h} px / ` +
            `${Math.round(s * 100)}%`;
    }
);

// 比率の同期
function syncCropSize() {
    const [rw, rh] = $('ratio').value
        .split(':')
        .map(Number);

    crop.fixedSize = null;
    crop.ratio = rw / rh;

    crop.draw();
}



function el(tag,text){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;}
function button(text,fn){const b=el('button',text);b.type='button';b.onclick=()=>{if(!busy)Promise.resolve().then(fn).catch(report);};return b;}
async function copy(text){await navigator.clipboard.writeText(text);}
function referenceCopyButton(text) {
    const b = decorateCopy(el('button'));
    b.type = 'button';
    b.onclick = () => { if (!busy) copyText(text, b).catch(report); };
    return b;
}
function preview(url){$('previewImage').src=url;$('preview').showModal();}
$('closePreview').onclick=()=>$('preview').close();
async function getImage(source){if(!cache.has(source.id))cache.set(source.id,await imageFrom(source.url));return cache.get(source.id);}
function renderRefs(){const box=$('refs');box.replaceChildren();for(const r of state.references){const row=el('div');row.className='entry';const img=el('img');img.src=r.url;img.onclick=()=>preview(r.url);const right=el('div');right.append(el('div',r.name));const text=el('textarea');text.dataset.promptTranslate="";text.value=r.positive;text.readOnly=true;right.append(text,referenceCopyButton(r.positive),button('削除',()=>{state.references=state.references.filter(x=>x!==r);renderRefs();changed();}));row.append(img,right);box.append(row);}}
function renderSources(){const s=$('sources');s.replaceChildren();for(const src of state.sources){const o=el('option',src.name);o.value=src.id;s.append(o);}s.value=state.selectedSource||'';}


async function selectSource(id) {
    state.selectedSource = id;
    editing = null;

    $('add').textContent = '追加';

    renderSources();

    const src = state.sources.find(
        s => s.id === id
    );

    crop.setImage(
        src ? await getImage(src) : null
    );

    syncCropSize();
}

async function thumb(item) {
    const src = state.sources.find(
        s => s.id === item.sourceId
    );

    if (!src) {
        throw new Error('元画像が見つかりません。');
    }

    const r = item.rect;

    const key = JSON.stringify([
        item.id,
        item.sourceId,
        item.rect,
        item.output ?? null
    ]);

    const cached = cropCache.get(item.id);

    if (cached?.key === key) {
        return cached.url;
    }

    let url;

    if (item.output) {
        const blob = await (
            await fetch(src.url)
        ).blob();

        const form = new FormData();

        form.append('image', blob, 'image.png');

        form.append(
            'rect',
            JSON.stringify(item.rect)
        );

        form.append(
            'output',
            JSON.stringify(item.output)
        );

        const response = await fetch(
            '/lora/api/crop',
            {
                method: 'POST',
                body: form
            }
        );

        if (!response.ok) {
            const data = await response.json();

            throw new Error(
                data.error || '画像生成に失敗しました。'
            );
        }

        url = await readFile(
            await response.blob()
        );
    } else {
        // 旧形式の学習データ
        const im = await getImage(src);

        const c = document.createElement('canvas');

        c.width = r.w;
        c.height = r.h;

        c.getContext('2d').drawImage(
            im,
            r.x, r.y, r.w, r.h,
            0, 0, r.w, r.h
        );

        url = c.toDataURL('image/png');
    }

    cropCache.set(
        item.id,
        { key, url }
    );

    return url;
}


async function renderItems(){
    const box=$('items');
    box.replaceChildren();
    $('count').textContent=`${state.items.length}枚`;
    for(const [i,item] of state.items.entries()){const row=el('div');
        row.className='entry';const left=el('div'),img=el('img');
        img.src=await thumb(item);img.onclick=()=>preview(img.src);
        left.append(
            img,
            el('div',`${String(i+1).padStart(3,'0')}.png`),
            el(
                'small',
                `${(item.output ?? item.rect).w} × ${(item.output ?? item.rect).h} px`
            ));
            const right=el('div'),ta=el('textarea');
            ta.dataset.promptTranslate="";ta.value=item.caption;ta.placeholder='個別キャプション';
            ta.oninput=()=>{item.caption=ta.value;changed();

        };
        const bar=el('div');
        bar.className='toolbar';
        const handle=el('button','↕ 並び替え');
        handle.draggable=true;
        handle.ondragstart=e=>{if(busy){
            e.preventDefault();
            return;
        }
        dragIndex=i;
        e.dataTransfer.setData('text/plain',String(i));
        row.classList.add('dragging');
    };
    handle.ondragend=()=>{dragIndex=null;
        row.classList.remove('dragging');
    };
    row.ondragover=e=>{if(dragIndex!==null)e.preventDefault();};
    row.ondrop=async e=>{e.preventDefault();
        if(dragIndex===null||busy)return;
        const [m]=state.items.splice(dragIndex,1);
        state.items.splice(i,0,m);
        dragIndex=null;
        changed();
        await renderItems();
    };
    bar.append(handle,button('再トリミング',async()=>{
        await selectSource(item.sourceId);

editing = item.id;

const size = item.output ?? item.rect;

const presets = [
    [1, 1],
    [1, 2],
    [2, 1],
    [3, 4],
    [4, 3]
];

const ratio = size.w / size.h;

const nearest = presets.reduce(
    (best, pair) =>
        Math.abs(pair[0] / pair[1] - ratio) <
        Math.abs(best[0] / best[1] - ratio)
            ? pair
            : best
);

$('ratio').value = nearest.join(':');

if (item.output) {
    $('cropSize').value = String(
        Math.max(
            item.output.w,
            item.output.h
        )
    );
}

crop.enabled = true;

syncCropSize();

// 旧形式で比率が異なる場合は
// 選択枠を対応比率に合わせる
const r = item.rect;

const w = Math.min(
    r.w,
    r.h * crop.ratio
);

const h = w / crop.ratio;

crop.rect = {
    x: r.x + (r.w - w) / 2,
    y: r.y + (r.h - h) / 2,
    w,
    h
};

$('crop').classList.add('active');
$('add').textContent = '更新';

crop.draw();

$('canvas').scrollIntoView({
    block: 'center'
});
    }),button('削除',async()=>{if(editing===item.id){editing=null;$('add').textContent='追加';}state.items=state.items.filter(x=>x!==item);changed();await renderItems();}));right.append(ta,bar);row.append(left,right);box.append(row);}}

// プロジェクトの表示
async function render() {
    for (const key of STATE_FIELDS) {
        $(key).value = state[key] ?? '';
    }

    renderRefs();

    await selectSource(
        state.selectedSource || state.sources[0]?.id || null
    );

    await renderItems();
}

// 入力内容をプロジェクトに反映
for (const key of STATE_FIELDS) {
    $(key).oninput = () => {
        state[key] = $(key).value;
        changed();
    };
}

// 各プロンプトのコピー
for (const [fieldId, buttonId] of PROMPT_FIELDS) {
    const b = decorateCopy($(buttonId));
    b.onclick = () => {
        if (!busy) copyText($(fieldId).value, b).catch(report);
    };
}

function drop(zone,input,openButton,handler){
    const area=$(zone), picker=$(input);
    const load=async files=>{
        if(busy||!files.length)return;
        busy=true;
        try{for(const f of files)await handler(f);}
        catch(e){report(e);}
        finally{busy=false;picker.value='';}
    };
    const isFileDrag=e=>Array.from(e.dataTransfer?.types||[]).includes('Files');
    $(openButton).onclick=()=>{if(!busy)picker.click();};
    picker.onchange=e=>load([...e.target.files]);
    let depth=0;
    area.ondragenter=e=>{
        if(!isFileDrag(e))return;
        e.preventDefault();depth++;
        area.classList.add('over');
    };
    area.ondragover=e=>{
        if(!isFileDrag(e))return;
        e.preventDefault();
        e.dataTransfer.dropEffect=busy?'none':'copy';
        area.classList.add('over');
    };
    area.ondragleave=()=>{
        depth=Math.max(0,depth-1);
        if(!depth)area.classList.remove('over');
    };
    area.ondrop=e=>{
        if(!isFileDrag(e))return;
        e.preventDefault();depth=0;
        area.classList.remove('over');
        load([...e.dataTransfer.files]);
    };
}
drop('refDrop','refInput','refOpen',async f=>{const url=await readFile(f);await imageFrom(url);const form=new FormData();form.append('image',f);const {positive}=await api('metadata',{method:'POST',body:form});state.references.push({id:uid(),name:f.name,url,positive});renderRefs();changed();});
drop('sourceDrop','sourceInput','sourceOpen',async f=>{const url=await readFile(f);await imageFrom(url);const src={id:uid(),name:f.name,url};state.sources.push(src);await selectSource(src.id);changed();});
$('sources').onchange=async()=>{if(busy)return;await selectSource($('sources').value);changed();};
$('removeSource').onclick=async()=>{if(busy)return;const id=state.selectedSource;if(state.items.some(x=>x.sourceId===id)){alert('この元画像を使用する学習データが残っています。');return;}state.sources=state.sources.filter(x=>x.id!==id);cache.delete(id);await selectSource(state.sources[0]?.id||null);changed();};

// トリミングモード切り替え
$('crop').onclick = () => {
    crop.enabled = !crop.enabled;

    $('crop').classList.toggle(
        'active',
        crop.enabled
    );
};

// 縦横比変更
$('ratio').onchange = () => {
    crop.clear();

    syncCropSize();

    crop.enabled = true;

    $('crop').classList.add('active');
};

// 出力解像度変更
$('cropSize').onchange = () => {
    syncCropSize();
};

// 全体表示
$('reset').onclick = () => {
    crop.reset();
};

// 選択解除
$('clear').onclick = () => {
    crop.clear();
};


$('add').onclick = run(async () => {
    const rect = crop.getRect();

    if (!rect || !state.selectedSource) {
        alert(
            'トリミング範囲を指定してください。'
        );
        return;
    }

    const output = getOutputSize();

    const existing = editing
        ? state.items.find(
            x => x.id === editing
        )
        : null;

    const item = {
        id: existing?.id ?? uid(),
        sourceId: state.selectedSource,
        rect,
        output,
        caption: existing?.caption ?? ''
    };

    // トリミング確定時にLanczos処理
    // 失敗した場合は学習データに追加しない
    await thumb(item);

    if (existing) {
        Object.assign(existing, item);
    } else {
        state.items.push(item);
    }

    editing = null;

    $('add').textContent = '追加';

    crop.clear();

    changed();

    await renderItems();
});


function canLeave(){return !dirty||confirm('未保存の変更を破棄しますか？');}
async function save(){if(!state.title.trim()){alert('タイトルを入力してください。');return false;}if(state.items.some(x=>!x.caption.trim())&&!confirm('個別キャプションが空欄の画像があります。保存しますか？'))return false;if(savedTitle!==state.title){const {projects}=await api('projects');if(projects.some(x=>x.toLowerCase()===state.title.toLowerCase())&&!confirm('同名プロジェクトを上書きしますか？'))return false;}await saveProject(state);savedTitle=state.title;dirty=false;$('status').textContent='保存済み';return true;}
$('save').onclick=run(save);$('download').onclick=run(async()=>{if(dirty||savedTitle!==state.title){if(!await save())return;}await downloadProject(state.title);});
$('new').onclick=run(async()=>{if(!canLeave())return;state=fresh();cache.clear();cropCache.clear();savedTitle=null;dirty=false;await render();$('status').textContent='未保存';});
$('open').onclick=run(async()=>{if(!canLeave())return;const {projects}=await api('projects');$('projectList').replaceChildren(...projects.map(p=>{const o=el('option',p);o.value=p;return o;}));$('picker').showModal();});

$('deleteSavedProject').onclick = run(async () => {
    const title = $('projectList').value;
    if (!title) return;
    if (!confirm(`「${title}」のプロジェクトと学習データをごみ箱に移動しますか？`)) return;
    await api('delete', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({title})
    });
    if (savedTitle !== null && savedTitle.toLowerCase() === title.toLowerCase()) {
        savedTitle = null;
        dirty = true;
        $('status').textContent = '未保存の変更あり';
    }
    const {projects} = await api('projects');
    $('projectList').replaceChildren(...projects.map(p => {
        const o = el('option', p); o.value = p; return o;
    }));
    $('projectList').selectedIndex = -1;
});

$('cancelOpen').onclick = () => {
    $('picker').close();
};

$('confirmOpen').onclick = run(async () => {
    const title = $('projectList').value;

    if (!title) {
        return;
    }

    const data = await api(
        'open?title=' + encodeURIComponent(title)
    );

    // 旧形式のプロジェクトか確認
    const needsPromptMigration = Object.keys(DEFAULT_PROMPTS).some(
        key => typeof data[key] !== 'string'
    );

    // 保存済みデータを優先し、不足する項目を補完
    state = {
        ...fresh(),
        ...data
    };

    for (const key of Object.keys(DEFAULT_PROMPTS)) {
        if (typeof state[key] !== 'string') {
            state[key] = DEFAULT_PROMPTS[key];
        }
    }

    // 廃止済みの共通キャプションを削除
    const hadCommon = Object.prototype.hasOwnProperty.call(
        state,
        'common'
    );

    delete state.common;

    cache.clear();
    cropCache.clear();
    
    savedTitle = title;
    dirty = hadCommon || needsPromptMigration;

    await render();

    $('status').textContent = dirty
        ? '未保存の変更あり'
        : '保存済み';

    $('picker').close();
});

window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
render().catch(report);
