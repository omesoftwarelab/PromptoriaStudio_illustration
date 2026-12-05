
window.EditorAPI = {
  async saveProject(name, project) {
    const json = JSON.stringify({ name, project });

    console.log(
      "保存データサイズ:",
      (new Blob([json]).size / 1024 / 1024).toFixed(2),
      "MB"
    );

    const response = await fetch("/api/project/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: json
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || "保存に失敗しました。");
    }

    return data;
  },

  async listProjects() {
    const response = await fetch("/api/project/list");

    if (!response.ok) {
      throw new Error("一覧を取得できません。");
    }

    return (await response.json()).projects;
  },

  async openProject(filename) {
    const response = await fetch(
      `/api/project/open/${encodeURIComponent(filename)}`
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "読み込みに失敗しました。");
    }

    return data.project;
  },

  async deleteProject(filename) {
    const response = await fetch(
      `/api/project/delete/${encodeURIComponent(filename)}`,
      { method: "DELETE" }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "削除に失敗しました。");
    }

    return data;
  },

  async renameProject(filename, name) {
    const response = await fetch(
      `/api/project/rename/${encodeURIComponent(filename)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "名前変更に失敗しました。");
    }

    return data;
  },

  downloadProject(filename) {
    window.location.href =
      `/api/project/download/${encodeURIComponent(filename)}`;
  }
};
