window.ProjectIO = (() => {
  const dialog = document.getElementById("projectDialog");
  const title = document.getElementById("projectDialogTitle");
  const savePanel = document.getElementById("saveProjectPanel");
  const openPanel = document.getElementById("openProjectPanel");
  const nameInput = document.getElementById("projectNameInput");
  const searchInput = document.getElementById("projectSearchInput");
  const list = document.getElementById("projectList");
  const listStatus = document.getElementById("projectListStatus");
  const openButton = document.getElementById("confirmOpenButton");
  let projects = [];
  let selectedFilename = null;

  function show(mode) {
    const saving = mode === "save";
    title.textContent = saving ? "プロジェクトを保存" : "プロジェクトを開く";
    savePanel.hidden = !saving;
    openPanel.hidden = saving;
    if (!dialog.open) dialog.showModal();
  }

  async function save(state) {
    nameInput.value = state.name || "";
    show("save");
    nameInput.focus();
    nameInput.select();
  }


async function confirmSave(state) {
  console.log("① 保存処理開始");
  const name = nameInput.value.trim();

  if (!name) {
    nameInput.setCustomValidity("プロジェクト名を入力してください。");
    nameInput.reportValidity();
    nameInput.addEventListener("input", () => nameInput.setCustomValidity(""), { once: true });
    return;
  }

  const filename = `${safeName(name)}.imgproj`;

  try {
    const existing = await window.EditorAPI.listProjects();

    if (
      existing.some(project => project.filename === filename) &&
      !window.confirm(`「${name}」は既にあります。上書きしますか？`)
    ) {
      return;
    }

    const project = {
      ...state,
      background: window.EditorCanvas.backgroundData(),
      history: window.EditorHistory.snapshot(),
      thumbnail: window.EditorCanvas.createThumbnail(state)
    };

    const result = await window.EditorAPI.saveProject(name, project);
    console.log("② 保存API完了", result);

    state.name = result.filename.replace(/\.imgproj$/i, "");

    // 保存成功後にダイアログを閉じる
    if (dialog.open) {
      dialog.close();
    }
    console.log("③ ダイアログを閉じた後", dialog.open);

    window.EditorApp.refresh();

  } catch (error) {
    alert(error.message || "プロジェクトの保存に失敗しました。");
  }
}


  async function open(state) {
    show("open");
    searchInput.value = "";
    await loadProjects();
  }

  async function loadProjects() {
    selectedFilename = null;
    openButton.disabled = true;
    listStatus.textContent = "一覧を読み込んでいます…";
    list.replaceChildren();
    try {
      projects = await window.EditorAPI.listProjects();
      renderProjects();
    } catch (error) {
      listStatus.textContent = error.message;
    }
  }

  function renderProjects() {
    const query = searchInput.value.trim().toLocaleLowerCase();
    const filtered = projects.filter(project =>
      project.name.toLocaleLowerCase().includes(query)
    );
    list.replaceChildren();
    selectedFilename = null;
    openButton.disabled = true;

    if (filtered.length === 0) {
      listStatus.textContent = projects.length
        ? "検索条件に一致するプロジェクトはありません。"
        : "保存済みプロジェクトはありません。";
      return;
    }

    listStatus.textContent = `${filtered.length} 件のプロジェクト`;
    filtered.forEach(project => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "project-item";
      button.setAttribute("aria-pressed", "false");

      const projectName = document.createElement("span");
      projectName.className = "project-item-name";
      projectName.textContent = project.name;

      const metadata = document.createElement("span");
      metadata.className = "project-item-meta";
      metadata.textContent = `${formatDate(project.updated_at)} · ${formatSize(project.size_bytes)}`;
      button.append(projectName, metadata);
      button.addEventListener("click", () => {
        list.querySelectorAll(".project-item").forEach(row => {
          row.classList.remove("selected");
          row.setAttribute("aria-pressed", "false");
        });
        button.classList.add("selected");
        button.setAttribute("aria-pressed", "true");
        selectedFilename = project.filename;
        openButton.disabled = false;
      });
      item.appendChild(button);
      list.appendChild(item);
    });
  }

  async function confirmOpen(state) {
    if (!selectedFilename) return;
    if ((state.layers.length || state.name) &&
        !window.confirm("現在の編集内容を置き換えてプロジェクトを開きますか？")) {
      return;
    }

    openButton.disabled = true;
    listStatus.textContent = "プロジェクトを開いています…";
    try {
      const project = await window.EditorAPI.openProject(selectedFilename);
      const history = project.history || {};
      delete project.history;
      delete project.format_version;
      project.name = selectedFilename.replace(/\.imgproj$/i, "");

      const background = project.background || blankBackground();
      project.background = background;
      await window.EditorCanvas.setBackground(background);
      window.EditorApp.restore(project);
      window.EditorHistory.restore(history.undo, history.redo);
      dialog.close();
    } catch (error) {
      listStatus.textContent = error.message;
      openButton.disabled = false;
    }
  }

  function blankBackground() {
    const canvas = document.createElement("canvas");
    canvas.width = 1000;
    canvas.height = 700;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  }

  function formatDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
  }

  function formatSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function safeName(name) {
    return name.replace(/[^A-Za-z0-9ぁ-んァ-ヶ一-龠_-]+/g, "_").replace(/^[._]+|[._]+$/g, "").slice(0, 80) || "untitled";
  }

  document.getElementById("saveProjectButton").addEventListener("click", () => save(window.EditorApp.state));
  document.getElementById("openProjectButton").addEventListener("click", () => open(window.EditorApp.state));
  document.getElementById("confirmSaveButton").addEventListener("click", () => {
    confirmSave(window.EditorApp.state).catch(error => alert(error.message));
  });
  document.getElementById("cancelSaveButton").addEventListener("click", () => dialog.close());
  document.getElementById("cancelOpenButton").addEventListener("click", () => dialog.close());
  document.getElementById("refreshProjectsButton").addEventListener("click", loadProjects);
  document.getElementById("confirmOpenButton").addEventListener("click", () => {
    confirmOpen(window.EditorApp.state);
  });
  searchInput.addEventListener("input", renderProjects);
  nameInput.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      document.getElementById("confirmSaveButton").click();
    }
  });

  return { save, open };
})();
