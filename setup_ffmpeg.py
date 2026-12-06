
from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path


BASE_DIR = Path(__file__).resolve().parent
FFMPEG_DIR = BASE_DIR / "tools" / "ffmpeg"

DOWNLOAD_URL = (
    "https://www.gyan.dev/ffmpeg/builds/"
    "ffmpeg-release-essentials.zip"
)

REQUIRED_FILES = (
    "ffmpeg.exe",
    "ffprobe.exe",
)


def is_installed() -> bool:
    for filename in REQUIRED_FILES:
        executable = FFMPEG_DIR / filename

        if not executable.is_file():
            return False

        try:
            subprocess.run(
                [str(executable), "-version"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=True,
                timeout=15,
            )
        except (OSError, subprocess.SubprocessError):
            return False

    return True


def download_progress(
    block_count: int,
    block_size: int,
    total_size: int,
) -> None:
    downloaded = block_count * block_size

    if total_size > 0:
        percent = min(downloaded / total_size * 100, 100)

        print(
            f"\rDownloading FFmpeg: {percent:5.1f}%",
            end="",
            flush=True,
        )


def install_ffmpeg() -> None:
    if is_installed():
        print("FFmpeg is already installed.")
        return

    print("Downloading FFmpeg stable release...")

    FFMPEG_DIR.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory() as temp_dir:
        temp_path = Path(temp_dir)
        archive_path = temp_path / "ffmpeg.zip"

        urllib.request.urlretrieve(
            DOWNLOAD_URL,
            archive_path,
            reporthook=download_progress,
        )

        print()
        print("Extracting FFmpeg...")

        with zipfile.ZipFile(archive_path) as archive:
            for filename in REQUIRED_FILES:
                matches = [
                    name
                    for name in archive.namelist()
                    if name.endswith(f"/bin/{filename}")
                ]

                if len(matches) != 1:
                    raise RuntimeError(
                        f"Executable not found: {filename}"
                    )

                destination = temp_path / filename

                with archive.open(matches[0]) as source:
                    with destination.open("wb") as target:
                        shutil.copyfileobj(source, target)

        for filename in REQUIRED_FILES:
            shutil.copy2(
                temp_path / filename,
                FFMPEG_DIR / filename,
            )

    if not is_installed():
        raise RuntimeError("FFmpeg installation verification failed.")

    print("FFmpeg installation completed.")


def main() -> int:
    try:
        install_ffmpeg()
        return 0

    except Exception as error:
        print(f"ERROR: FFmpeg setup failed: {error}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
