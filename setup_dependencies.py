from __future__ import annotations

import hashlib
import importlib.metadata
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
REQUIREMENTS = ROOT / "requirements.txt"
STAMP = Path(sys.prefix) / "promptoria-setup.json"


def fingerprint():
    return {"schema": 1, "requirements": hashlib.sha256(REQUIREMENTS.read_bytes()).hexdigest(),
            "python": sys.version, "prefix": str(Path(sys.prefix).resolve()),
            "base_prefix": str(Path(sys.base_prefix).resolve())}


def run_pip(*args):
    return subprocess.run([sys.executable, "-m", "pip", *args], cwd=ROOT).returncode == 0


def requirements_present():
    # The shipped requirements file contains ordinary PEP 508 requirements.
    # Unsupported syntax conservatively triggers the normal pip installation.
    try:
        from pip._vendor.packaging.requirements import Requirement
        for line in REQUIREMENTS.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            req = Requirement(line)
            if req.url or req.extras:
                return False
            if req.marker and not req.marker.evaluate():
                continue
            version = importlib.metadata.version(req.name)
            if not req.specifier.contains(version, prereleases=True):
                return False
        return True
    except Exception:
        return False


def main():
    current = fingerprint()
    try:
        cached = json.loads(STAMP.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        cached = None
    if cached == current and requirements_present() and run_pip("check"):
        print("Python dependencies are already installed.", flush=True)
        return 0

    # Never retain a success marker after a failed or interrupted setup.
    STAMP.unlink(missing_ok=True)
    print("Preparing Python dependencies...", flush=True)
    if not run_pip("install", "--upgrade", "pip"):
        return 1
    if not run_pip("install", "-r", str(REQUIREMENTS)):
        return 1
    if not run_pip("check"):
        return 1
    if fingerprint() != current:
        print("ERROR: requirements.txt changed during setup.")
        return 1
    temp = STAMP.with_suffix(".tmp")
    temp.write_text(json.dumps(current), encoding="utf-8")
    temp.replace(STAMP)
    return 0


if __name__ == "__main__":
    sys.exit(main())
