"""WIP ボードの図面の、人ごとの控え（保存のたびに作る）

図面はファイルサーバー（共有フォルダ）にあり、サーバーが不安定なときにも保存する。万一に備えて、
保存のたびに、書こうとした内容をこの PC のローカルのフォルダへ控えておく（サーバーが落ちていても残る）。

- 場所: 環境変数 WIP_BACKUP_DIR があればそこ。なければ Windows は %LOCALAPPDATA%\\excalidraw-wip-backup、
  Mac は ~/Library/Application Support/excalidraw-wip-backup、ほかは ~/.local/share/excalidraw-wip-backup
- 人・図面ごとのフォルダ: <場所>/<人>/<図面の名前>-<図面のパスのハッシュ 8 桁>/。
  人は WIP の設定の人（API キーの持ち主。/api/wip/me の memberKey）。わからない（Redmine に一度もつながっていない）ときは、
  この PC のログイン名に pc- を付けたもの。ハッシュは、別の場所にある同じ名前の図面を分けるため
- ファイル: <図面の名前>_<年月日>_<時分秒>_<ミリ秒>.excalidraw（.excalidraw の JSON。このアプリでそのまま開ける）
- 人ごと・図面ごとに 20 ファイルまで。超えたら古いもの（名前の日時が古い順）から消す
  （この仕組みが付けた名前のファイルだけを数えて消す。人が置いたファイルは触らない）
"""
from __future__ import annotations

import getpass
import hashlib
import json
import os
import re
import sys
from datetime import datetime
from pathlib import Path

BACKUP_DIR_ENV = "WIP_BACKUP_DIR"
MAX_FILES_PER_DRAWING = 20  # 人ごと・図面ごと
_SUFFIX = ".excalidraw"
_UNSAFE = re.compile(r"[^\w.\-]+")


def backup_root(environ: dict[str, str] | None = None, platform: str | None = None, home: Path | None = None) -> Path:
    """控えを置く、この PC のローカルのフォルダ。"""
    environ = os.environ if environ is None else environ
    platform = platform or sys.platform
    home = home or Path.home()
    if environ.get(BACKUP_DIR_ENV):
        return Path(environ[BACKUP_DIR_ENV])
    if platform == "win32":
        base = environ.get("LOCALAPPDATA")
        return (Path(base) if base else home / "AppData" / "Local") / "excalidraw-wip-backup"
    if platform == "darwin":
        return home / "Library" / "Application Support" / "excalidraw-wip-backup"
    return home / ".local" / "share" / "excalidraw-wip-backup"


def _safe(name: str) -> str:
    """フォルダ・ファイルの名前に使えない文字を _ にする（日本語はそのまま）。空なら unknown。"""
    cleaned = _UNSAFE.sub("_", name).strip("._")
    return cleaned[:80] or "unknown"


def person_folder_name(member: str | None, login: str | None = None) -> str:
    """人のフォルダの名前。設定の人がわかればその key、わからなければ pc-<ログイン名>。"""
    if member:
        return _safe(member)
    try:
        login = login or getpass.getuser()
    except (KeyError, OSError):  # 環境変数にも pwd にも名前が無い PC
        login = "unknown"
    return "pc-" + _safe(login)


def drawing_stem(filepath: str) -> str:
    """図面のパスから、控えの名前に使う図面の名前（.excalidraw.md・.excalidraw・.md を外す）。"""
    name = Path(filepath.replace("\\", "/")).name
    for ending in (".excalidraw.md", ".excalidraw", ".md"):
        if name.lower().endswith(ending):
            name = name[: -len(ending)]
            break
    return _safe(name)


def drawing_folder_name(filepath: str) -> str:
    """図面ごとのフォルダの名前（<図面の名前>-<パスのハッシュ 8 桁>）。

    パスは区切りを / にそろえ、大文字小文字を区別しない（Windows の共有フォルダは区別しないため）。
    """
    normalized = filepath.replace("\\", "/").casefold()
    digest = hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:8]
    return f"{drawing_stem(filepath)}-{digest}"


def write_backup(
    filepath: str,
    data: dict,
    member: str | None,
    *,
    root: Path | None = None,
    now: datetime | None = None,
    login: str | None = None,
    keep: int = MAX_FILES_PER_DRAWING,
) -> Path:
    """控えを 1 つ書き、その人のその図面のフォルダを keep 個までに減らす。書いたファイルのパスを返す。"""
    folder = (root or backup_root()) / person_folder_name(member, login) / drawing_folder_name(filepath)
    folder.mkdir(parents=True, exist_ok=True)
    stamp = (now or datetime.now()).strftime("%Y%m%d_%H%M%S_%f")[:-3]
    target = folder / f"{drawing_stem(filepath)}_{stamp}{_SUFFIX}"
    counter = 2
    while target.exists():  # 同じミリ秒に 2 回保存したとき
        target = folder / f"{drawing_stem(filepath)}_{stamp}_{counter}{_SUFFIX}"
        counter += 1
    tmp = target.with_name(target.name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, target)
    prune(folder, keep)
    return target


_STAMP = re.compile(r"_(\d{8}_\d{6}_\d{3})(?:_(\d+))?\.excalidraw$")


def _age_key(path: Path) -> tuple[str, int]:
    """古い順に並べる鍵（名前の日時。コピーなどで更新日時が変わっても崩れない）。"""
    match = _STAMP.search(path.name)
    return (match.group(1), int(match.group(2) or 1)) if match else ("", 0)


def prune(folder: Path, keep: int = MAX_FILES_PER_DRAWING) -> list[Path]:
    """フォルダの控え（この仕組みが付けた名前の *.excalidraw だけ）を keep 個までにする。消したファイルを返す。

    人が置いたほかのファイルは数えず、消さない。
    """
    files = sorted((p for p in folder.glob(f"*{_SUFFIX}") if p.is_file() and _STAMP.search(p.name)), key=_age_key)
    removed = files[: max(0, len(files) - keep)]
    for path in removed:
        try:
            path.unlink()
        except OSError:
            continue  # 開いているなどで消せなければ、次の保存で消す
    return removed
