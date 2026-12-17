import { decorateCopy, copyText } from "../shared/copy.js";
import { CropTool } from './crop.js';
import { api, saveProject, downloadProject, readFile, imageFrom } from './project.js';
const $ = id => document.getElementById(id);


const MAX_REFERENCES = 5;
const DEFAULT_PROMPTS = {
    "promptImageA": "添付したすべての参考イラストを参考に、同一キャラクターのLoRA学習用イラスト集Aを生成してください。\n【出力形式】\n画像1枚、横長3:2、可能な限り高解像度。均等な横3列×縦2行、合計6カット。各カットは正方形。\n1段目 左から1番目：全身正面、直立、無表情\n1段目 左から2番目：全身左側面、直立\n1段目 左から3番目：全身背面、直立\n2段目 左から1番目：全身右側面、直立\n2段目 左から2番目：全身斜め前、直立\n2段目 左から3番目：全身斜め後ろ、直立\n【描画条件】\n顔立ち、髪型、髪色、瞳、体型、衣装、装飾品、配色、絵柄を全参考画像と一致させる。左右非対称の特徴を反転させない。不明な部分は矛盾なく補完する。各カットに人物を描き、靴や装飾品などのパーツ単体は描かない。全身指定では頭頂から足先まで収める。背景は白一色。隣接カットへのはみ出しを避け、切り出せる余白を確保する。文字、番号、罫線、ロゴ、透かしは描かない。",
    "promptCaptionA": "イラスト集A（横3列×縦2行、6カット）の実画像を解析し、上段左から右、次に下段左から右の順にキャプションを作成してください。\n【キャプション作成条件】\n・Stable DiffusionのキャラクターLoRA学習に適したキャプションを作成する。\n・Danbooruタグを優先して使用する。\n・英語のタグを半角カンマと半角スペースで区切る。\n・タグ内のアンダースコアは半角スペースに置き換える。\n・人物の性別、人数、髪型、髪色、瞳の色、身体的特徴、衣装、装飾品、構図、角度、ポーズ、表情、目線、背景などを記述する。\n・各カットで実際に確認できる特徴のみを記述する。\n・他のカットで確認できても、対象カットで見えない特徴は記述しない。\n・同一の特徴には全カットで同じタグを使用する。\n・キャラクター名、作品名、固有名詞、トリガーワードは含めない。\n・masterpiece、best quality、high qualityなどの品質評価タグは含めない。\n・character sheet、reference sheet、multiple viewsなど、元画像全体のレイアウトを表すタグは含めない。\n・重複するタグ、矛盾するタグ、不要な類義語を含めない。\n・生成時の指定内容ではなく、実際に描かれている内容を優先する。\n\n【タグの記述順序】\n人物の属性、身体的特徴、髪型・髪色、瞳、衣装、装飾品、構図、角度、ポーズ、表情、目線、背景の順に記述する。\n該当する特徴が確認できない項目は省略する。\n\n【出力形式】\n1カットにつき1行、合計6行。番号、空行、説明、Markdown、行末のカンマやピリオドは不要。トリガーワードは含めない。",
    "promptImageB": "添付したすべての参考イラストを参考に、同一キャラクターのLoRA学習用イラスト集Bを生成してください。\n【出力形式】\n画像1枚、横長3:2、可能な限り高解像度。均等な横3列×縦2行、合計6カット。各カットは正方形。\n1段目 左から1番目：斜め前からの上半身\n1段目 左から2番目：斜め後ろからの上半身\n1段目 左から3番目：左斜め前からの全身\n2段目 左から1番目：右斜め後ろからの全身\n2段目 左から2番目：やや上から見た全身\n2段目 左から3番目：やや下から見た全身\n【描画条件】\n顔立ち、髪型、髪色、瞳、体型、衣装、装飾品、配色、絵柄を全参考画像と一致させる。左右非対称の特徴を反転させない。不明な部分は矛盾なく補完する。各カットに人物を描き、靴や装飾品などのパーツ単体は描かない。全身指定では頭頂から足先まで収める。背景は白一色。隣接カットへのはみ出しを避け、切り出せる余白を確保する。文字、番号、罫線、ロゴ、透かしは描かない。",
    "promptCaptionB": "イラスト集B（横3列×縦2行、6カット）の実画像を解析し、上段左から右、次に下段左から右の順にキャプションを作成してください。\n【キャプション作成条件】\n・Stable DiffusionのキャラクターLoRA学習に適したキャプションを作成する。\n・Danbooruタグを優先して使用する。\n・英語のタグを半角カンマと半角スペースで区切る。\n・タグ内のアンダースコアは半角スペースに置き換える。\n・人物の性別、人数、髪型、髪色、瞳の色、身体的特徴、衣装、装飾品、構図、角度、ポーズ、表情、目線、背景などを記述する。\n・各カットで実際に確認できる特徴のみを記述する。\n・他のカットで確認できても、対象カットで見えない特徴は記述しない。\n・同一の特徴には全カットで同じタグを使用する。\n・キャラクター名、作品名、固有名詞、トリガーワードは含めない。\n・masterpiece、best quality、high qualityなどの品質評価タグは含めない。\n・character sheet、reference sheet、multiple viewsなど、元画像全体のレイアウトを表すタグは含めない。\n・重複するタグ、矛盾するタグ、不要な類義語を含めない。\n・生成時の指定内容ではなく、実際に描かれている内容を優先する。\n\n【タグの記述順序】\n人物の属性、身体的特徴、髪型・髪色、瞳、衣装、装飾品、構図、角度、ポーズ、表情、目線、背景の順に記述する。\n該当する特徴が確認できない項目は省略する。\n\n【出力形式】\n1カットにつき1行、合計6行。番号、空行、説明、Markdown、行末のカンマやピリオドは不要。トリガーワードは含めない。",
    "promptImageC": "添付したすべての参考イラストを参考に、同一キャラクターのLoRA学習用イラスト集Cを生成してください。\n【出力形式】\n画像1枚、横長3:2、可能な限り高解像度。均等な横3列×縦2行、合計6カット。各カットは正方形。\n1段目 左から1番目：正面の顔アップ、無表情\n1段目 左から2番目：笑顔\n1段目 左から3番目：怒り\n2段目 左から1番目：悲しみ\n2段目 左から2番目：驚き\n2段目 左から3番目：照れ\n【描画条件】\n顔立ち、髪型、髪色、瞳、体型、衣装、装飾品、配色、絵柄を全参考画像と一致させる。左右非対称の特徴を反転させない。不明な部分は矛盾なく補完する。各カットに人物を描き、靴や装飾品などのパーツ単体は描かない。全身指定では頭頂から足先まで収める。背景は白一色。隣接カットへのはみ出しを避け、切り出せる余白を確保する。文字、番号、罫線、ロゴ、透かしは描かない。",
    "promptCaptionC": "イラスト集C（横3列×縦2行、6カット）の実画像を解析し、上段左から右、次に下段左から右の順にキャプションを作成してください。\n【キャプション作成条件】\n・Stable DiffusionのキャラクターLoRA学習に適したキャプションを作成する。\n・Danbooruタグを優先して使用する。\n・英語のタグを半角カンマと半角スペースで区切る。\n・タグ内のアンダースコアは半角スペースに置き換える。\n・人物の性別、人数、髪型、髪色、瞳の色、身体的特徴、衣装、装飾品、構図、角度、ポーズ、表情、目線、背景などを記述する。\n・各カットで実際に確認できる特徴のみを記述する。\n・他のカットで確認できても、対象カットで見えない特徴は記述しない。\n・同一の特徴には全カットで同じタグを使用する。\n・キャラクター名、作品名、固有名詞、トリガーワードは含めない。\n・masterpiece、best quality、high qualityなどの品質評価タグは含めない。\n・character sheet、reference sheet、multiple viewsなど、元画像全体のレイアウトを表すタグは含めない。\n・重複するタグ、矛盾するタグ、不要な類義語を含めない。\n・生成時の指定内容ではなく、実際に描かれている内容を優先する。\n\n【タグの記述順序】\n人物の属性、身体的特徴、髪型・髪色、瞳、衣装、装飾品、構図、角度、ポーズ、表情、目線、背景の順に記述する。\n該当する特徴が確認できない項目は省略する。\n\n【出力形式】\n1カットにつき1行、合計6行。番号、空行、説明、Markdown、行末のカンマやピリオドは不要。トリガーワードは含めない。",
    "promptImageD": "添付したすべての参考イラストを参考に、同一キャラクターのLoRA学習用イラスト集Dを生成してください。\n【出力形式】\n画像1枚、横長3:2、可能な限り高解像度。均等な横3列×縦2行、合計6カット。各カットは正方形。\n1段目 左から1番目：歩く\n1段目 左から2番目：走る\n1段目 左から3番目：座る\n2段目 左から1番目：腕を組む\n2段目 左から2番目：振り向く\n2段目 左から3番目：自然な動作のポーズ\n【描画条件】\n顔立ち、髪型、髪色、瞳、体型、衣装、装飾品、配色、絵柄を全参考画像と一致させる。左右非対称の特徴を反転させない。不明な部分は矛盾なく補完する。各カットに人物を描き、靴や装飾品などのパーツ単体は描かない。全身指定では頭頂から足先まで収める。背景は白一色。隣接カットへのはみ出しを避け、切り出せる余白を確保する。文字、番号、罫線、ロゴ、透かしは描かない。",
    "promptCaptionD": "イラスト集D（横3列×縦2行、6カット）の実画像を解析し、上段左から右、次に下段左から右の順にキャプションを作成してください。\n【キャプション作成条件】\n・Stable DiffusionのキャラクターLoRA学習に適したキャプションを作成する。\n・Danbooruタグを優先して使用する。\n・英語のタグを半角カンマと半角スペースで区切る。\n・タグ内のアンダースコアは半角スペースに置き換える。\n・人物の性別、人数、髪型、髪色、瞳の色、身体的特徴、衣装、装飾品、構図、角度、ポーズ、表情、目線、背景などを記述する。\n・各カットで実際に確認できる特徴のみを記述する。\n・他のカットで確認できても、対象カットで見えない特徴は記述しない。\n・同一の特徴には全カットで同じタグを使用する。\n・キャラクター名、作品名、固有名詞、トリガーワードは含めない。\n・masterpiece、best quality、high qualityなどの品質評価タグは含めない。\n・character sheet、reference sheet、multiple viewsなど、元画像全体のレイアウトを表すタグは含めない。\n・重複するタグ、矛盾するタグ、不要な類義語を含めない。\n・生成時の指定内容ではなく、実際に描かれている内容を優先する。\n\n【タグの記述順序】\n人物の属性、身体的特徴、髪型・髪色、瞳、衣装、装飾品、構図、角度、ポーズ、表情、目線、背景の順に記述する。\n該当する特徴が確認できない項目は省略する。\n\n【出力形式】\n1カットにつき1行、合計6行。番号、空行、説明、Markdown、行末のカンマやピリオドは不要。トリガーワードは含めない。"
};
const PROMPT_FIELDS = [["promptImageA", "copyPromptImageA"], ["promptCaptionA", "copyPromptCaptionA"], ["promptImageB", "copyPromptImageB"], ["promptCaptionB", "copyPromptCaptionB"], ["promptImageC", "copyPromptImageC"], ["promptCaptionC", "copyPromptCaptionC"], ["promptImageD", "copyPromptImageD"], ["promptCaptionD", "copyPromptCaptionD"]];

// プロジェクトの入力項目
const STATE_FIELDS = [
    'title',
    'trigger'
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



let state = fresh(), dirty = false, busy = false, editing = null, savedTitle = null, dragIndex = null;
const cache = new Map();
const uid = () => crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;
function changed() {
    dirty = true;
    $('status').textContent = '未保存の変更あり';
}
function report(e) {
    alert(e.message || String(e));
}
function run(fn) {
    return async () => {
        if (busy) return;
        busy = true;
        const controls = [...document.querySelectorAll('button,input,textarea,select')].filter(e => !e.disabled);
        controls.forEach(e => e.disabled = true);
        try {
            await fn();
        } catch (e) {
            report(e);
        } finally {
            busy = false;
            controls.forEach(e => e.disabled = false);
        }
    };
}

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



function el(tag, text) {
    const e = document.createElement(tag);
    if (text !== undefined) e.textContent = text;
    return e;
}
function button(text, fn) {
    const b = el('button', text);
    b.type = 'button';
    b.onclick = () => {
        if (!busy) Promise.resolve().then(fn).catch(report);
    };
    return b;
}
async function copy(text) {
    await navigator.clipboard.writeText(text);
}
function referenceCopyButton(text) {
    const b = decorateCopy(el('button'));
    b.type = 'button';
    b.onclick = () => {
        if (!busy) copyText(text, b).catch(report);
    };
    return b;
}
function preview(url) {
    $('previewImage').src = url;
    $('preview').showModal();
}
$('closePreview').onclick = () => $('preview').close();
async function getImage(source) {
    if (!cache.has(source.id)) cache.set(source.id, await imageFrom(source.url));
    return cache.get(source.id);
}
function renderRefs() {
    const box = $('refs');
    box.replaceChildren();
    $('refCount').textContent = `${state.references.length}/${MAX_REFERENCES}枚`;
    for (const r of state.references) {
        const row = el('div');
        row.className = 'ref-thumb';
        const open = button('', () => preview(r.url));
        open.className = 'ref-image';
        open.setAttribute('aria-label', r.name + 'を拡大');
        const img = el('img');
        img.src = r.url;
        img.alt = r.name;
        open.append(img);
        const remove = button('×', () => {
            state.references = state.references.filter(x => x !== r);
            renderRefs();
            changed();
        });
        remove.className = 'ref-remove';
        remove.setAttribute('aria-label', r.name + 'を登録解除');
        row.append(open, remove);
        box.append(row);
    }
}
function renderSources() {
    const s = $('sources');
    s.replaceChildren();
    for (const src of state.sources) {
        const o = el('option', src.name);
        o.value = src.id;
        s.append(o);
    }
    s.value = state.selectedSource || '';
}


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


async function renderItems() {
    const box = $('items');
    box.replaceChildren();
    $('count').textContent = `${state.items.length}枚`;
    for (const [i, item] of state.items.entries()) {
        const row = el('div');
        row.className = 'entry';
        const left = el('div'), img = el('img');
        img.src = await thumb(item);
        img.onclick = () => preview(img.src);
        left.append(
            img,
            el('div', `${String(i + 1).padStart(3, '0')}.png`),
            el(
                'small',
                `${(item.output ?? item.rect).w} × ${(item.output ?? item.rect).h} px`
            ));
        const right = el('div'), ta = el('textarea');
        ta.dataset.promptTranslate = "";
        ta.value = item.caption;
        ta.placeholder = '個別キャプション';
        ta.oninput = () => {
            item.caption = ta.value;
            changed();

        };
        const bar = el('div');
        bar.className = 'toolbar';
        const handle = el('button', '↕ 並び替え');
        handle.draggable = true;
        handle.ondragstart = e => {
            if (busy) {
                e.preventDefault();
                return;
            }
            dragIndex = i;
            e.dataTransfer.setData('text/plain', String(i));
            row.classList.add('dragging');
        };
        handle.ondragend = () => {
            dragIndex = null;
            row.classList.remove('dragging');
        };
        row.ondragover = e => {
            if (dragIndex !== null) e.preventDefault();
        };
        row.ondrop = async e => {
            e.preventDefault();
            if (dragIndex === null || busy) return;
            const [m] = state.items.splice(dragIndex, 1);
            state.items.splice(i, 0, m);
            dragIndex = null;
            changed();
            await renderItems();
        };
        bar.append(handle, button('再トリミング', async () => {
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
        }), button('削除', async () => {
            if (editing === item.id) {
                editing = null;
                $('add').textContent = '追加';
            }
            state.items = state.items.filter(x => x !== item);
            changed();
            await renderItems();
        }));
        right.append(ta, bar);
        row.append(left, right);
        box.append(row);
    }
}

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
    const b = $(buttonId);
    b.onclick = () => {
        if (!busy) {
            const label = b.textContent.trim().replace(/^\d+\.\s*/, '');
            copyText(state[fieldId], b).then(() => {
                $('status').textContent = `${label}をコピーしました。`;
            }).catch(report);
        }
    };
}

// Muse operates only on the explicitly saved project.
$('museLoraMessage').onclick = run(async () => {
    if (dirty || savedTitle !== state.title || !savedTitle) throw Error('先にプロジェクトを保存してください。');
    if (state.references.length > MAX_REFERENCES) throw Error('参考画像を5枚以下にして保存してください。');
    if (!state.references.length) throw Error('参考画像を登録して保存してください。');
    const response = await fetch('/api/prompt-list/control', { cache: 'no-store' });
    const c = await response.json();
    if (!response.ok) throw Error(c.error || response.status);
    if (!c.enabled || !c.url || !c.token) throw Error('設定画面でMuse APIと接続先を設定してください。');
    const required = ['read', 'images', 'edit', 'overwrite'];
    if (!required.every(p => c.permissions.includes(p))) throw Error('読み取り・画像取得・編集・プロジェクト上書きの権限が必要です。');
    const url = c.url.replace(/\/$/, '');
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(url)) throw Error('Museから接続できるTailscale接続先を設定してください。');
    const size = Number($('cropSize').value);
    const message = `Promptoria Studio illustrationのキャラLoRA学習データを一括作成してください。
接続先: ${url}
認証: Authorization: Bearer ${c.token}
対象プロジェクト名: ${JSON.stringify(savedTitle)}
基準解像度（長辺）: ${size}px

1. GET ${url}/api/muse/guide で仕様書を取得し、キャラLoRA用APIの節を読んでください。すべてのAPIリクエストに認証ヘッダーを付けてください。トークンは指定接続先以外に送信せず、報告にも含めないでください。
2. GET ${url}/api/muse/lora/project?title=${encodeURIComponent(savedTitle)} で対象プロジェクトとrevisionを取得してください。referencesの全参考画像（最大5枚）を実際に確認し、キャラクターの特徴を統一してください。参考画像は学習素材に混入させず、既存素材、トリガーワード、指示文を保持してください。
3. promptImageA、promptImageB、promptImageC、promptImageD に従いMuse側でイラスト集A〜Dをそれぞれ1枚生成してください。各画像は横3列×縦2行、6カット、横長3:2で可能な限り高解像度とし、パーツ単体は生成しないでください。
4. 各イラスト集の実画像を確認し、対応する promptCaptionA〜D に従い各6件のキャプションを作成してください。
5. 各画像を上段左から右、次の段へという順で切り分けてください。各カットは正方形。元画像の実ピクセル寸法から整数のrectを計算し、各領域内に収め、欠落や隣接カットの混入がないか確認してください。outputは ${size}×${size}。必要に応じてcrop APIで確認してください。キャプションは各カットに対応させ、トリガーワードを重複させないでください。
6. 元画像4枚をsourcesに、24件の切り抜き設定とキャプションをitemsに追加してください。新しい一意のIDを使用し、既存要素を削除・変更しないでください。仕様書に従い全参考画像・全元画像の実ファイルとproject JSON、取得時のrevisionをmultipart/form-dataでPOST ${url}/api/muse/lora/project に送信してください。保存時にサーバーが学習用PNG・TXTを作成します。
7. 保存後に再取得して追加した24件とキャプションを確認し、日本語で結果を報告してください。人間がプロジェクトを開き直して確認します。ZIP出力やLoRA学習は実行しないでください。

既存の学習素材がある場合は追加前にユーザーに確認してください。画像生成・画像取得・HTTP操作に必要な機能が利用できない場合、画像やキャプションの数・構成が合わない場合、APIエラーやrevision競合が発生した場合は停止して報告してください。無断で再生成・再保存・別プロジェクト作成を行わないでください。`;
    await copyText(message, $('museLoraMessage'));
    $('status').textContent = 'Museへの一括指示メッセージをコピーしました。';
});

function drop(zone, input, openButton, handler) {
    const area = $(zone), picker = $(input);
    const load = async files => {
        if (busy || !files.length) return;
        busy = true;
        try {
            for (const f of files) await handler(f);
        }
        catch (e) {
            report(e);
        }
        finally {
            busy = false;
            picker.value = '';
        }
    };
    const isFileDrag = e => Array.from(e.dataTransfer?.types || []).includes('Files');
    $(openButton).onclick = () => {
        if (!busy) picker.click();
    };
    picker.onchange = e => load([...e.target.files]);
    let depth = 0;
    area.ondragenter = e => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        depth++;
        area.classList.add('over');
    };
    area.ondragover = e => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = busy ? 'none' : 'copy';
        area.classList.add('over');
    };
    area.ondragleave = () => {
        depth = Math.max(0, depth - 1);
        if (!depth) area.classList.remove('over');
    };
    area.ondrop = e => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        depth = 0;
        area.classList.remove('over');
        load([...e.dataTransfer.files]);
    };
}
drop('refDrop', 'refInput', 'refOpen', async f => {
    if (state.references.length >= MAX_REFERENCES) throw Error('参考画像は最大5枚です。');
    const url = await readFile(f);
    await imageFrom(url);
    const form = new FormData();
    form.append('image', f);
    const { positive } = await api('metadata', { method: 'POST', body: form });
    state.references.push({ id: uid(), name: f.name, url, positive });
    renderRefs();
    changed();
});
drop('sourceDrop', 'sourceInput', 'sourceOpen', async f => {
    const url = await readFile(f);
    await imageFrom(url);
    const src = { id: uid(), name: f.name, url };
    state.sources.push(src);
    await selectSource(src.id);
    changed();
});
$('sources').onchange = async () => {
    if (busy) return;
    await selectSource($('sources').value);
    changed();
};
$('removeSource').onclick = async () => {
    if (busy) return;
    const id = state.selectedSource;
    if (state.items.some(x => x.sourceId === id)) {
        alert('この元画像を使用する学習データが残っています。');
        return;
    }
    state.sources = state.sources.filter(x => x.id !== id);
    cache.delete(id);
    await selectSource(state.sources[0]?.id || null);
    changed();
};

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


function canLeave() {
    return !dirty || confirm('未保存の変更を破棄しますか？');
}
async function save() {
    if (state.references.length > MAX_REFERENCES) {
        alert('参考画像を5枚以下にしてください。');
        return false;
    }
    if (!state.title.trim()) {
        alert('タイトルを入力してください。');
        return false;
    }
    if (state.items.some(x => !x.caption.trim()) && !confirm('個別キャプションが空欄の画像があります。保存しますか？')) return false;
    if (savedTitle !== state.title) {
        const { projects } = await api('projects');
        if (projects.some(x => x.toLowerCase() === state.title.toLowerCase()) && !confirm('同名プロジェクトを上書きしますか？')) return false;
    }
    await saveProject(state);
    savedTitle = state.title;
    dirty = false;
    $('status').textContent = '保存済み';
    return true;
}
$('save').onclick = run(save);
$('download').onclick = run(async () => {
    if (dirty || savedTitle !== state.title) {
        if (!await save()) return;
    }
    await downloadProject(state.title);
});
$('new').onclick = run(async () => {
    if (!canLeave()) return;
    state = fresh();
    cache.clear();
    cropCache.clear();
    savedTitle = null;
    dirty = false;
    await render();
    $('status').textContent = '未保存';
});
$('open').onclick = run(async () => {
    if (!canLeave()) return;
    const { projects } = await api('projects');
    $('projectList').replaceChildren(...projects.map(p => {
        const o = el('option', p);
        o.value = p;
        return o;
    }));
    $('picker').showModal();
});

$('deleteSavedProject').onclick = run(async () => {
    const title = $('projectList').value;
    if (!title) return;
    if (!confirm(`「${title}」のプロジェクトと学習データをごみ箱に移動しますか？`)) return;
    await api('delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title })
    });
    if (savedTitle !== null && savedTitle.toLowerCase() === title.toLowerCase()) {
        savedTitle = null;
        dirty = true;
        $('status').textContent = '未保存の変更あり';
    }
    const { projects } = await api('projects');
    $('projectList').replaceChildren(...projects.map(p => {
        const o = el('option', p);
        o.value = p;
        return o;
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

window.addEventListener('beforeunload', e => {
    if (dirty) {
        e.preventDefault();
        e.returnValue = '';
    }
});
render().catch(report);

$('trainLora').onclick = () => {
    if (dirty || !savedTitle) {
        alert("先にプロジェクトを保存してください。");
        return;
    }
    window.StudioTabs.open("/lora-training/?project=" + encodeURIComponent(savedTitle));
};

// AIへの依頼方法は画面の表示だけを切り替える。
(() => {
    const key = 'promptoria.lora.requestMode';
    let mode = 'muse';
    try {
        if (localStorage.getItem(key) === 'manual') mode = 'manual';
    } catch (_) { }
    function setMode(next) {
        const manual = next === 'manual';
        $('loraManualMessages').hidden = !manual;
        $('loraMuseMessages').hidden = manual;
        $('loraModeMuse').setAttribute('aria-pressed', String(!manual));
        $('loraModeManual').setAttribute('aria-pressed', String(manual));
        try {
            localStorage.setItem(key, next);
        } catch (_) { }
    }
    $('loraModeMuse').addEventListener('click', () => setMode('muse'));
    $('loraModeManual').addEventListener('click', () => setMode('manual'));
    setMode(mode);
})();
