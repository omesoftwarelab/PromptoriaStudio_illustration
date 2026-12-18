
"use strict";

const gallery = document.querySelector("#gallery");
const viewer = document.querySelector("#viewer");
const large = document.querySelector("#large");

let items = [];
let visibleItems = [];
let index = 0;
let hideNsfw = true;
let groupByFolder = true;

// 右クリックメニュー
const contextMenu = document.createElement("div");
contextMenu.textContent = "エディタで編集する";
Object.assign(contextMenu.style, {
    position: "fixed",
    display: "none",
    zIndex: "10000",
    padding: "10px 16px",
    background: "#333",
    color: "#fff",
    border: "1px solid #666",
    borderRadius: "5px",
    cursor: "pointer",
    fontSize: "14px"
});
document.body.appendChild(contextMenu);

let contextItem = null;

contextMenu.addEventListener("click", () => {
    if (!contextItem) return;

    const url = `/image-editor/?image=${encodeURIComponent(contextItem.url)}`;
    window.open(url, "_blank");

    contextMenu.style.display = "none";
});

document.addEventListener("click", () => {
    contextMenu.style.display = "none";
});

document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
        contextMenu.style.display = "none";
    }
});

const resolution = item => item.width && item.height ? `${item.width} × ${item.height} px` : "不明";
const fmt = n => new Intl.NumberFormat().format(n);

async function load() {
    try {
        const response = await fetch("/viewer/api/images");

        if (!response.ok) {
            throw new Error("画像一覧の取得に失敗しました。");
        }

        const data = await response.json();

        items = data.items;
        document.querySelector("#folderPath").textContent =
            data.folder || "未選択";

        render();

    } catch (error) {
        console.error(error);
        document.querySelector("#count").textContent = "読み込み失敗";
    }
}

function getFolder(item) {
    const path = item.path;
    const separator = path.lastIndexOf("/");

    return separator === -1
        ? ""
        : path.substring(0, separator);
}


function sortItems() {
    const sort = document.querySelector("#sort").value;

    const compareItems = (a, b) => {
        if (sort === "old") {
            return a.modified - b.modified;
        }

        if (sort === "name") {
            return a.name.localeCompare(b.name);
        }

        return b.modified - a.modified;
    };

    // 全画像の並び替え
    items.sort(compareItems);

    // NSFWフィルター
    visibleItems = items.filter(
        item => !hideNsfw || !item.nsfw
    );

    if (!groupByFolder) {
        return;
    }

    // フォルダ単位でグループ化
    const groups = new Map();

    for (const item of visibleItems) {
        const folder = getFolder(item);

        if (!groups.has(folder)) {
            groups.set(folder, []);
        }

        groups.get(folder).push(item);
    }

    const sortedGroups = Array.from(groups.entries());

    // フォルダの並び替え
    sortedGroups.sort(([folderA, imagesA], [folderB, imagesB]) => {
        if (sort === "name") {
            return folderA.localeCompare(folderB);
        }

        return compareItems(imagesA[0], imagesB[0]);
    });

    // フォルダ順に画像を展開
    visibleItems = sortedGroups.flatMap(
        ([folder, images]) => images
    );
}


function render() {
    gallery.innerHTML = "";

    sortItems();

    document.querySelector("#count").textContent =
        `${fmt(visibleItems.length)} 枚`;

    document.querySelector("#empty").hidden =
        visibleItems.length !== 0;

    // フォルダごとの画像枚数を集計
    const folderCounts = new Map();

    if (groupByFolder) {
        for (const item of visibleItems) {
            const folder = getFolder(item);

            folderCounts.set(
                folder,
                (folderCounts.get(folder) || 0) + 1
            );
        }
    }

    let previousFolder = null;

    visibleItems.forEach((item, index) => {
        const folder = getFolder(item);

        // フォルダが変わったら見出しを追加
        if (groupByFolder && folder !== previousFolder) {
            const header = document.createElement("div");
            header.className = "folder-group-header";

            const title = document.createElement("span");
            title.className = "folder-group-name";
            title.textContent = folder || "対象フォルダ直下";

            const count = document.createElement("span");
            count.className = "folder-group-count";
            count.textContent = `${fmt(folderCounts.get(folder))} 枚`;

            header.append(title, count);
            gallery.append(header);

            previousFolder = folder;
        }

        const element = document.createElement("article");
        element.className = "tile";

        const img = document.createElement("img");
        img.loading = "lazy";
        img.decoding = "async";
        img.alt = item.name;

        const name = document.createElement("div");
        name.className = "name";
        name.textContent = item.name;

        const dimensions = document.createElement("div");
        dimensions.className = "name";
        dimensions.textContent = resolution(item);
        element.append(img, name, dimensions);
        element.addEventListener("click", () => openAt(index));

        element.addEventListener("contextmenu", event => {
            event.preventDefault();

            contextItem = item;

            contextMenu.style.left = `${event.clientX}px`;
            contextMenu.style.top = `${event.clientY}px`;
            contextMenu.style.display = "block";
        });

        gallery.append(element);
    });

    // レイアウト確定後、画面内の画像を優先して取得する。
    const thumbnails = gallery.querySelectorAll(".tile img");
    const viewportHeight = window.innerHeight;
    thumbnails.forEach((img, i) => {
        const rect = img.getBoundingClientRect();
        if (rect.bottom > 0 && rect.top < viewportHeight) {
            img.loading = "eager";
            img.fetchPriority = "high";
        }
        img.src = visibleItems[i].thumb;
    });
}



async function openAt(i) {
    if (!visibleItems.length) return;

    index = (i + visibleItems.length) % visibleItems.length;

    const item = visibleItems[index];

    large.src = item.url;

    // ファイル名
    document.querySelector("#filename").textContent =
        item.name || "不明";

    document.querySelector("#imageResolution").textContent = resolution(item);
    document.querySelector("#imageFileSize").textContent = `${(item.size / 1048576).toFixed(2)} MiB`;

    // Seed
    document.querySelector("#imageSeed").textContent =
        item.seed ?? "不明";

    // その他の情報を初期化
    document.querySelector("#imageModel").textContent = "-";
    document.querySelector("#imageLoras").textContent = "-";
    document.querySelector("#positivePrompt").textContent = "-";
    document.querySelector("#negativePrompt").textContent = "-";

    const download = document.querySelector("#download");
    download.href = item.url;
    download.download = item.name;

    viewer.hidden = false;

    // 画像メタデータ取得
    try {
        const response = await fetch(
            `/viewer/api/metadata?path=${encodeURIComponent(item.path)}`
        );

        if (!response.ok) {
            throw new Error("メタデータ取得に失敗しました。");
        }

        const metadata = await response.json();

        // 別の画像に切り替わっていたら反映しない
        if (visibleItems[index] !== item || viewer.hidden) return;

        document.querySelector("#imageSeed").textContent =
            metadata.seed ?? item.seed ?? "不明";

        document.querySelector("#imageModel").textContent =
            metadata.model ?? "-";

        const loras = metadata.loras || [];

        document.querySelector("#imageLoras").textContent =
            loras.length
                ? loras.map(lora =>
                    `${lora.name}  (強度: ${lora.strength})`
                ).join("\n")
                : "-";

        document.querySelector("#positivePrompt").textContent =
            metadata.positive_prompt || "-";

        document.querySelector("#negativePrompt").textContent =
            metadata.negative_prompt || "-";

    } catch (error) {
        console.error(error);
    }
}

function close() {
    viewer.hidden = true;
    large.src = "";
}

async function selectFolder() {
    const button = document.querySelector("#selectFolder");

    button.disabled = true;

    try {
        const response = await fetch("/viewer/api/select-folder", {
            method: "POST"
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || "フォルダ選択に失敗しました。");
        }

        if (data.cancelled) {
            return;
        }

        if (data.success) {
            await load();
        }

    } catch (error) {
        alert(error.message);
        console.error(error);

    } finally {
        button.disabled = false;
    }
}

async function removeCurrent() {
    const item = visibleItems[index];

    if (!item) return;

    if (!confirm(
        `この画像をゴミ箱に移動します。\n${item.path}\n\nよろしいですか？`
    )) {
        return;
    }

    try {
        const response = await fetch("/viewer/api/delete", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                path: item.path
            })
        });

        if (!response.ok) {
            const data = await response.json();
            throw new Error(data.error || "ゴミ箱への移動に失敗しました。");
        }

        items = items.filter(
            entry => entry.path !== item.path
        );

        render();

        if (!visibleItems.length) {
            close();
            return;
        }

        index = Math.min(index, visibleItems.length - 1);

        openAt(index);

    } catch (error) {
        alert(error.message);
        console.error(error);
    }
}

function toggleNsfw() {
    hideNsfw = !hideNsfw;

    const button = document.querySelector("#nsfwToggle");

    button.classList.toggle("active", !hideNsfw);

    if (
        !viewer.hidden &&
        hideNsfw &&
        visibleItems[index]?.nsfw
    ) {
        close();
    }

    render();
}


function toggleFolderGroup() {
    groupByFolder = !groupByFolder;

    const button = document.querySelector("#folderGroupToggle");

    button.classList.toggle("active", groupByFolder);
    button.setAttribute("aria-pressed", String(groupByFolder));

    render();
}


document.querySelector("#selectFolder").onclick = selectFolder;
document.querySelector("#refresh").onclick = load;
document.querySelector("#nsfwToggle").onclick = toggleNsfw;
document.querySelector("#folderGroupToggle").onclick = toggleFolderGroup;
document.querySelector("#sort").onchange = render;

document.querySelector("#close").onclick = close;
document.querySelector("#prev").onclick = () => openAt(index - 1);
document.querySelector("#next").onclick = () => openAt(index + 1);
document.querySelector("#delete").onclick = removeCurrent;

viewer.addEventListener("click", event => {
    if (event.target === viewer) {
        close();
    }
});

document.addEventListener("keydown", event => {
    if (viewer.hidden || (document.getElementById("preview").open || document.getElementById("cleanerPreview").open)) return;

    if (event.key === "Escape") close();
    if (event.key === "ArrowLeft") openAt(index - 1);
    if (event.key === "ArrowRight") openAt(index + 1);
});

let touchX = 0;

viewer.addEventListener("touchstart", event => {
    touchX = event.changedTouches[0].clientX;
}, { passive: true });

viewer.addEventListener("touchend", event => {
    const dx = event.changedTouches[0].clientX - touchX;

    if (Math.abs(dx) > 65) {
        openAt(index + (dx < 0 ? 1 : -1));
    }
}, { passive: true });

load();

setInterval(() => {
    if (viewer.hidden) {
        load();
    }
}, 30000);

const backgroundRows=[];
const backgroundEditor=BackgroundEditor.create({rows:backgroundRows,single:true,rectangle:true,options:()=>({blur:'0',shrink:'0',white:'0'}),onApply(row,blob){
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a'); a.href=url; a.download=row.file.name.replace(/\.[^.]+$/, '')+'_transparent_'+localExportTimestamp_static_viewer_viewer_js()+'.png'; a.click();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
}});
window.addEventListener('beforeunload',e=>{if(backgroundEditor.dirty){e.preventDefault();e.returnValue='';}});
document.getElementById('preview').addEventListener('close',()=>{if(!document.getElementById('preview').open)backgroundRows.length=0;});
document.querySelector('#removeBackground').onclick = async function () {
    const item = visibleItems[index];
    if (!item || this.disabled) return;
    this.disabled = true;
    try {
        const source = await fetch(item.url);
        if (!source.ok) throw Error('画像取得に失敗しました。');
        const file=new File([await source.blob()],item.name,{type:source.headers.get('content-type')||'image/png'});
        if(viewer.hidden||visibleItems[index]!==item||document.getElementById("cleanerPreview").open)return;
        const row={file};backgroundRows.splice(0,backgroundRows.length,row);
        if(!await backgroundEditor.open(row))backgroundRows.length=0;
    } catch(e) { alert(e.message); } finally { this.disabled=false; }
};

const cleanerRows=[];
const cleanerEditor=BackgroundEditor.create({rows:cleanerRows,single:true,cleaner:true,dialogId:'cleanerPreview',onRegenerate: (...args)=>ViewerImg2Img.open(...args),onApply(row,blob){
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download=row.file.name.replace(/\.[^.]+$/, '')+'_cleaned_'+localExportTimestamp_static_viewer_viewer_js()+'.png';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
}});
window.addEventListener('beforeunload',e=>{if(cleanerEditor.dirty){e.preventDefault();e.returnValue='';}});
document.getElementById('cleanerPreview').addEventListener('close',()=>{if(!document.getElementById('cleanerPreview').open)cleanerRows.length=0;});
document.getElementById('openCleaner').onclick=async function(){
    const item=visibleItems[index];if(!item||this.disabled)return;this.disabled=true;
    try{
        const res=await fetch('/cleaner/api/models');if(!res.ok)throw Error('モデル一覧を取得できません。');
        const data=await res.json();if(!data.models.length)throw Error('usr-data/models/ に対応するLaMaモデルを配置してください。');
        const select=document.getElementById('cleaner_cleanerModel');select.replaceChildren(...data.models.map(name=>new Option(name,name)));
        const source=await fetch(item.url);if(!source.ok)throw Error('画像取得に失敗しました。');
        const file=new File([await source.blob()],item.name,{type:source.headers.get('content-type')||'image/png'});
        if(viewer.hidden||visibleItems[index]!==item||document.getElementById('preview').open)return;
        const row={file,path:item.path};cleanerRows.splice(0,cleanerRows.length,row);if(!await cleanerEditor.open(row))cleanerRows.length=0;
    }catch(e){alert(e.message);}finally{this.disabled=false;}
};

function localExportTimestamp_static_viewer_viewer_js() {
    const now = new Date();
    const pad = (value, width = 2) => String(value).padStart(width, '0');
    return `${pad(now.getFullYear(), 4)}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}_${pad(now.getMilliseconds(), 3)}`;
}
