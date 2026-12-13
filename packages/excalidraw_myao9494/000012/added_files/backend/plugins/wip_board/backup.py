"""WIP ボードの図面の、人ごとの控え（保存のたびに作る）

図面はファイルサーバー（共有フォルダ）にあり、サーバーが不安定なときにも保存する。万一に備えて、
保存のたびに、書こうとした内容をこの PC のローカルのフォルダへ控えておく（サーバーが落ちていても残る）。

- 場所: 環境変数 WIP_BACKUP_DIR があればそこ。なければ Windows は %LOCALAPPDATA%\\excalidraw-wip-backup、
  Mac は ~/Library/Application Support/excalidraw-wip-backup、ほかは ~/.local/share/excalidraw-wip-backup
- 人・図面ごとのフォルダ: <場所>/<人>/<図面の名前>-<図面のパスのハッシュ 8 桁>/。
  人は WIP の設定の人（API キーの持ち主。/api/wip/me の memberKey）。わからない（Redmine に一度もつながっていない）ときは、
  この PC のログイン名に pc- を付けたもの。ハッシュは、別の場所にある同じ名前の図面を分けるため
- ファイル: <図面の名前>_<年月日>_<時分秒>_<ミリ秒>.excalidraw（.excalidraw の JSON。このアプリでそのまま開ける）
- 人ごと・図面ごとに 20 ファイルまで。新しい 10 ファイルは全部残し、残りの 10 は時計の 15 分ごとの区切りのそれぞれで
  いちばん新しいものを、新しい区切りから順に残す（編集中は 10 秒ごとに保存されるので、新しい順に 20 残すだけだと
  約 3 分前までしか戻れない。これで 2 時間以上前まで戻れる）。
  あけて残すものが足りなければ、新しいものから埋める。この仕組みが付けた名前のファイルだけを数えて消す。人が置いたファイルは触らない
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
RECENT_FILES = 10  # そのうち、新しいものから全部残す数
SPREAD_MINUTES = 15  # 残りは、この分数ごとの区切りのいちばん新しいものを残す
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


def _saved_at(path: Path) -> datetime:
    return datetime.strptime(_age_key(path)[0], "%Y%m%d_%H%M%S_%f")


def _slot(path: Path) -> int:
    """控えの日時が入る、15 分ごとの区切りの番号"""
    saved = _saved_at(path)
    return (saved.toordinal() * 24 * 60 + saved.hour * 60 + saved.minute) // SPREAD_MINUTES


def _choose(files: list[Path], keep: int) -> set[Path]:
    """残す控え（files は新しい順）。新しい RECENT_FILES 個は全部。残りは、時計の 15 分ごとの区切りのそれぞれで
    いちばん新しい控えを、新しい区切りから順に（新しい RECENT_FILES 個と同じ区切りは除く）。足りなければ新しいものから埋める。
    区切りのいちばん新しい控えは、区切りが過ぎると変わらないので、保存のたびに消していっても古い方へさかのぼれる"""
    kept = files[: min(RECENT_FILES, keep)]
    slots = {_slot(path) for path in kept}
    for path in files[len(kept):]:
        if len(kept) >= keep:
            break
        if _slot(path) not in slots:
            slots.add(_slot(path))
            kept.append(path)
    for path in files:
        if len(kept) >= keep:
            break
        if path not in kept:
            kept.append(path)
    return set(kept)


def prune(folder: Path, keep: int = MAX_FILES_PER_DRAWING) -> list[Path]:
    """フォルダの控え（この仕組みが付けた名前の *.excalidraw だけ）を keep 個までにする。消したファイルを返す。

    新しい RECENT_FILES 個は全部残し、残りは SPREAD_MINUTES 分ごとの区切りのいちばん新しいものを残す（_choose）。
    人が置いたほかのファイルは数えず、消さない。
    """
    files = sorted((p for p in folder.glob(f"*{_SUFFIX}") if p.is_file() and _STAMP.search(p.name)), key=_age_key, reverse=True)
    kept = _choose(files, keep)
    removed = sorted((p for p in files if p not in kept), key=_age_key)
    for path in removed:
        try:
            path.unlink()
        except OSError:
            continue  # 開いているなどで消せなければ、次の保存で消す
    return removed
