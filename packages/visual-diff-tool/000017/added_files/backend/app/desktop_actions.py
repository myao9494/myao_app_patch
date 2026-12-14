"""
手元のデスクトップへの操作（ファイルをごみ箱へ移す・既定のアプリで開く）。

Git差分の一覧の「変更を破棄」「ファイルを開く」（VS Code のソース管理と同じ操作）で使う。
- ごみ箱: まだコミットしていないファイルを「破棄」するときは消さずにごみ箱へ移す（VS Code の
  git.discardUntrackedChangesToTrash と同じ）。ごみ箱へ移せないときは消さずにエラーにする。
  Windows は Shell の SHFileOperation（元に戻せる削除）、macOS は ~/.Trash、Linux は freedesktop のごみ箱。
  VISUAL_DIFF_TRASH_DIR を指定するとそのフォルダーへ移す（テスト用）。
- 開く: OS の既定のアプリで開く。スクリプトとして実行されてしまう拡張子（Windows の .py / .js / .bat、
  macOS の .command など）は、実行せずにテキストエディターで開く。
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

from fastapi import HTTPException

# 既定のアプリで開くと実行されてしまう拡張子（その OS では、テキストエディターで開く）
WINDOWS_SCRIPT_EXTENSIONS = {
    ".bat", ".cmd", ".com", ".exe", ".msi", ".scr", ".lnk", ".hta", ".jar",
    ".js", ".jse", ".vbs", ".vbe", ".wsf", ".wsh", ".ps1", ".py", ".pyw",
}
MAC_SCRIPT_EXTENSIONS = {".command", ".tool", ".terminal", ".app", ".workflow"}


def _unique_destination(directory: Path, name: str) -> Path:
    """ごみ箱に同じ名前があれば「name 2.ext」のように番号を付ける（Finder と同じ付け方）。"""
    candidate = directory / name
    stem, suffix = Path(name).stem, Path(name).suffix
    number = 2
    while candidate.exists() or candidate.is_symlink():
        candidate = directory / f"{stem} {number}{suffix}"
        number += 1
    return candidate


def _windows_recycle(path: Path) -> None:
    import ctypes
    from ctypes import wintypes

    class SHFILEOPSTRUCTW(ctypes.Structure):
        _fields_ = [
            ("hwnd", wintypes.HWND),
            ("wFunc", wintypes.UINT),
            ("pFrom", wintypes.LPCWSTR),
            ("pTo", wintypes.LPCWSTR),
            ("fFlags", ctypes.c_uint16),
            ("fAnyOperationsAborted", wintypes.BOOL),
            ("hNameMappings", ctypes.c_void_p),
            ("lpszProgressTitle", wintypes.LPCWSTR),
        ]

    FO_DELETE = 0x3
    FOF_SILENT = 0x4
    FOF_NOCONFIRMATION = 0x10
    FOF_ALLOWUNDO = 0x40  # ごみ箱へ移す（元に戻せる削除）
    FOF_NOERRORUI = 0x400
    FOF_WANTNUKEWARNING = 0x4000  # ごみ箱が使えない場所（ネットワークドライブ等）では、完全に消す前に確認を出す
    operation = SHFILEOPSTRUCTW(
        None,
        FO_DELETE,
        str(path.resolve()) + "\0",  # 2つ目の NUL で一覧の終わりを示す
        None,
        FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI | FOF_WANTNUKEWARNING,
        False,
        None,
        None,
    )
    result = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(operation))
    if result != 0 or operation.fAnyOperationsAborted:
        raise OSError(f"SHFileOperation failed ({result})")


def _freedesktop_trash(path: Path) -> None:
    base = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "Trash"
    files_dir, info_dir = base / "files", base / "info"
    files_dir.mkdir(parents=True, exist_ok=True)
    info_dir.mkdir(parents=True, exist_ok=True)
    destination = _unique_destination(files_dir, path.name)
    info = (
        "[Trash Info]\n"
        f"Path={quote(str(path.resolve()))}\n"
        f"DeletionDate={datetime.now().strftime('%Y-%m-%dT%H:%M:%S')}\n"
    )
    (info_dir / f"{destination.name}.trashinfo").write_text(info, encoding="utf-8")
    shutil.move(str(path), str(destination))


def move_to_trash(path: Path) -> None:
    """ファイルをごみ箱へ移す。移せなければ消さずに 500 を返す（完全に消してしまわないように）。"""
    try:
        override = os.environ.get("VISUAL_DIFF_TRASH_DIR")
        if override:
            directory = Path(override)
            directory.mkdir(parents=True, exist_ok=True)
            shutil.move(str(path), str(_unique_destination(directory, path.name)))
        elif sys.platform == "win32":
            _windows_recycle(path)
        elif sys.platform == "darwin":
            # 別のボリュームでも shutil.move がコピーしてから消すので、ファイルは失われない
            shutil.move(str(path), str(_unique_destination(Path.home() / ".Trash", path.name)))
        else:
            _freedesktop_trash(path)
    except Exception as exc:  # noqa: BLE001 - OSごとの失敗をまとめて利用者へ伝える
        raise HTTPException(status_code=500, detail=f"ごみ箱へ移せなかったため、ファイルは残しました: {path.name}（{exc}）") from exc


def open_with_default_app(path: Path) -> None:
    """既定のアプリでファイルを開く。実行されてしまう拡張子はテキストエディターで開く。"""
    suffix = path.suffix.lower()
    try:
        if sys.platform == "win32":
            if suffix in WINDOWS_SCRIPT_EXTENSIONS:
                subprocess.Popen(["notepad.exe", str(path)])
            else:
                os.startfile(str(path))  # type: ignore[attr-defined]
        elif sys.platform == "darwin":
            args = ["open", "-t", str(path)] if suffix in MAC_SCRIPT_EXTENSIONS else ["open", str(path)]
            subprocess.run(args, check=True, capture_output=True, timeout=15)
        else:
            subprocess.Popen(["xdg-open", str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"ファイルを開けませんでした: {path.name}（{exc}）") from exc
