from pathlib import Path
from image_editor.services.project_manager import save_project

def autosave(project, path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    save_project(project, path)
