
"use strict";

window.ProjectExplorer = (() => {
  const dialog = document.getElementById("projectDialog");
  const panel = document.getElementById("openProjectPanel");
  const savePanel = document.getElementById("saveProjectPanel");

  const searchInput = document.getElementById("projectSearchInput");
  const sortSelect = document.getElementById("projectSortSelect");
  const list = document.getElementById("projectList");
  const status = document.getElementById("projectListStatus");

  const openButton = document.getElementById("explorerOpenButton");
  const renameButton = document.getElementById("explorerRenameButton");
  const downloadButton = document.getElementById("explorerDownloadButton");
  const deleteButton = document.getElementById("explorerDeleteButton");

  const contextMenu = document.getElementById("projectContextMenu");

  let projects = [];
  let selected = [];
  let lastSelectedIndex = null;

  function show() {
    document.getElementById("projectDialogTitle").textContent =
      "プロジェクト";

    savePanel.hidden = true;
    panel.hidden = false;

    dialog.classList.add("explorer-open");

    if (!dialog.open) {
      dialog.showModal();
    }

    searchInput.value = "";
    loadProjects();
  }

  async function loadProjects() {
    status.textContent = "一覧を読み込んでいます…";
    list.replaceChildren();
    selected = [];
    lastSelectedIndex = null;
    updateButtons();

    try {
      projects = await window.EditorAPI.listProjects();
      render();
    } catch (error) {
      status.textContent = error.message;
    }
  }

  function getFilteredProjects() {
    const query = searchInput.value.trim().toLocaleLowerCase();

    const filtered = projects.filter(project =>
      project.name.toLocaleLowerCase().includes(query)
    );

    const sort = sortSelect.value;

    filtered.sort((a, b) => {
      switch (sort) {
        case "updated_asc":
          return a.updated_at.localeCompare(b.updated_at);

        case "name_asc":
          return a.name.localeCompare(b.name, "ja");

        case "name_desc":
          return b.name.localeCompare(a.name, "ja");

        case "size_desc":
          return b.size_bytes - a.size_bytes;

        case "size_asc":
          return a.size_bytes - b.size_bytes;

        case "updated_desc":
        default:
          return b.updated_at.localeCompare(a.updated_at);
      }
    });

    return filtered;
  }

  function render() {
    const filtered = getFilteredProjects();

    list.replaceChildren();
    selected = [];
    lastSelectedIndex = null;
    updateButtons();

    if (filtered.length === 0) {
      status.textContent = "プロジェクトがありません。";
      return;
    }

    filtered.forEach((project, index) => {
      const row = document.createElement("tr");
      row.dataset.filename = project.filename;
      row.dataset.index = String(index);
      row.tabIndex = 0;

      
      const nameCell = document.createElement("td");
      nameCell.className = "explorer-name";

      const nameContainer = document.createElement("div");
      nameContainer.className = "explorer-name-container";

      const thumbnail = document.createElement("div");
      thumbnail.className = "explorer-thumbnail";

      const image = document.createElement("img");
      image.loading = "lazy";
      image.decoding = "async";
      image.draggable = false;
      image.alt = "";

      image.addEventListener("error", () => {
        image.remove();
        thumbnail.classList.add("no-thumbnail");
      });

      image.src =
        `/api/project/thumbnail/${encodeURIComponent(project.filename)}` +
        `?v=${encodeURIComponent(project.updated_at)}`;

      thumbnail.appendChild(image);

      const nameText = document.createElement("span");
      nameText.className = "explorer-name-text";
      nameText.textContent = project.name;
      nameText.title = project.name;

      nameContainer.append(thumbnail, nameText);
      nameCell.appendChild(nameContainer);


      const dateCell = document.createElement("td");
      dateCell.textContent = formatDate(project.updated_at);

      const sizeCell = document.createElement("td");
      sizeCell.textContent = formatSize(project.size_bytes);

      row.append(nameCell, dateCell, sizeCell);

      row.addEventListener("click", event => {
        selectRow(index, project.filename, event);
      });

      row.addEventListener("dblclick", () => {
        selected = [project.filename];
        updateButtons();
        openSelected();
      });

      row.addEventListener("contextmenu", event => {
        event.preventDefault();

        if (!selected.includes(project.filename)) {
          selected = [project.filename];
          lastSelectedIndex = index;
          updateSelection();
        }

        showContextMenu(event.clientX, event.clientY);
      });

      row.addEventListener("keydown", event => {
        if (event.key === "Enter") {
          event.preventDefault();
          selected = [project.filename];
          updateButtons();
          openSelected();
        }
      });

      list.appendChild(row);
    });

    status.textContent =
      `${filtered.length} 件中 ${selected.length} 件を選択`;
  }

  function selectRow(index, filename, event) {
    const filtered = getFilteredProjects();

    if (event.shiftKey && lastSelectedIndex !== null) {
      const start = Math.min(lastSelectedIndex, index);
      const end = Math.max(lastSelectedIndex, index);

      selected = filtered
        .slice(start, end + 1)
        .map(project => project.filename);
    } else if (event.ctrlKey || event.metaKey) {
      if (selected.includes(filename)) {
        selected = selected.filter(item => item !== filename);
      } else {
        selected.push(filename);
      }

      lastSelectedIndex = index;
    } else {
      selected = [filename];
      lastSelectedIndex = index;
    }

    updateSelection();
    updateButtons();
  }

  function updateSelection() {
    list.querySelectorAll("tr").forEach(row => {
      row.classList.toggle(
        "selected",
        selected.includes(row.dataset.filename)
      );
    });
  }

  function updateButtons() {
    const count = selected.length;

    openButton.disabled = count !== 1;
    renameButton.disabled = count !== 1;
    downloadButton.disabled = count !== 1;
    deleteButton.disabled = count === 0;

    status.textContent =
      `${getFilteredProjects().length} 件中 ${count} 件を選択`;
  }

  async function openSelected() {
    if (selected.length !== 1) return;

    const filename = selected[0];
    const state = window.EditorApp.state;

    if (
      (state.layers.length || state.name) &&
      !window.confirm(
        "現在の編集内容を置き換えてプロジェクトを開きますか？"
      )
    ) {
      return;
    }

    openButton.disabled = true;
    status.textContent = "プロジェクトを開いています…";

    try {
      const project = await window.EditorAPI.openProject(filename);

      const history = project.history || {};
      delete project.history;
      delete project.format_version;

      project.name = filename.replace(/\.imgproj$/i, "");

      const background =
        project.background || window.EditorCanvas.backgroundData();

      project.background = background;

      await window.EditorCanvas.setBackground(background);
      window.EditorApp.restore(project);
      window.EditorHistory.restore(history.undo, history.redo);

      dialog.close();
    } catch (error) {
      alert(`プロジェクトを開けませんでした。\n${error.message}`);
      status.textContent = error.message;
      updateButtons();
    }
  }

  async function renameSelected() {
    if (selected.length !== 1) return;

    const filename = selected[0];
    const currentName = filename.replace(/\.imgproj$/i, "");

    const newName = window.prompt(
      "新しいプロジェクト名を入力してください。",
      currentName
    );

    if (newName === null) return;

    const trimmed = newName.trim();

    if (!trimmed) {
      alert("プロジェクト名を入力してください。");
      return;
    }

    try {
      await window.EditorAPI.renameProject(filename, trimmed);
      await loadProjects();
    } catch (error) {
      alert(`名前変更に失敗しました。\n${error.message}`);
    }
  }

  async function deleteSelected() {
    if (selected.length === 0) return;

    const targets = [...selected];

    const message = targets.length === 1
      ? `「${targets[0].replace(/\.imgproj$/i, "")}」を削除しますか？`
      : `${targets.length} 件のプロジェクトを削除しますか？`;

    if (!window.confirm(`${message}\nこの操作は取り消せません。`)) {
      return;
    }

    try {
      for (const filename of targets) {
        await window.EditorAPI.deleteProject(filename);
      }

      await loadProjects();
    } catch (error) {
      alert(`削除に失敗しました。\n${error.message}`);
      await loadProjects();
    }
  }

  function downloadSelected() {
    if (selected.length !== 1) return;
    window.EditorAPI.downloadProject(selected[0]);
  }

  function showContextMenu(x, y) {
    contextMenu.hidden = false;

    const width = contextMenu.offsetWidth;
    const height = contextMenu.offsetHeight;

    contextMenu.style.left =
      `${Math.min(x, window.innerWidth - width - 8)}px`;

    contextMenu.style.top =
      `${Math.min(y, window.innerHeight - height - 8)}px`;
  }

  function hideContextMenu() {
    contextMenu.hidden = true;
  }

  function handleContextAction(action) {
    hideContextMenu();

    switch (action) {
      case "open":
        openSelected();
        break;

      case "rename":
        renameSelected();
        break;

      case "download":
        downloadSelected();
        break;

      case "delete":
        deleteSelected();
        break;
    }
  }

  function formatDate(value) {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return value;
    }

    return date.toLocaleString("ja-JP");
  }

  function formatSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    }

    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  }

  // 既存 project.js の「開く」ボタン処理を置き換える
  document
    .getElementById("openProjectButton")
    .addEventListener("click", event => {
      event.preventDefault();
      event.stopImmediatePropagation();
      show();
    }, true);

  openButton.addEventListener("click", openSelected);
  renameButton.addEventListener("click", renameSelected);
  downloadButton.addEventListener("click", downloadSelected);
  deleteButton.addEventListener("click", deleteSelected);

  document
    .getElementById("refreshProjectsButton")
    .addEventListener("click", loadProjects);

  document
    .getElementById("cancelOpenButton")
    .addEventListener("click", () => dialog.close());

  searchInput.addEventListener("input", render);
  sortSelect.addEventListener("change", render);

  contextMenu.addEventListener("click", event => {
    const button = event.target.closest("[data-action]");
    if (!button) return;

    handleContextAction(button.dataset.action);
  });

  document.addEventListener("click", event => {
    if (!contextMenu.contains(event.target)) {
      hideContextMenu();
    }
  });

  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      hideContextMenu();
    }

    if (
      dialog.open &&
      !panel.hidden &&
      event.key === "Delete" &&
      selected.length > 0
    ) {
      event.preventDefault();
      deleteSelected();
    }
  });

  dialog.addEventListener("close", () => {
    dialog.classList.remove("explorer-open");
  });

  return {
    show,
    loadProjects
  };
})();
