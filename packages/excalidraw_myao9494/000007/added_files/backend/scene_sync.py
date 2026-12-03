"""
同時編集のための保存処理（サーバーなし・ファイルサーバー上の 1 ファイルを複数人で編集する）

各自の PC の localhost で動くこのアプリが、同じ共有フォルダの図面に書き込む前提で、
次の 3 つで「後勝ちで相手の編集が消える」ことを防ぐ。

- 要素単位のマージ: ディスク上の最新と送られてきた要素を id ごとに突き合わせ、
  version が大きい方（同じなら versionNonce が小さい方）を採用する。Excalidraw 本家の
  共同編集（reconcileElements）と同じ規則で、フロントエンドの utils/sceneMerge.ts とも揃えている。
  削除は isDeleted の印として残し、2 週間より古い印は掃除する。
- ロックファイル: `.excalidraw-sync/<図面名>.lock` を作成専用（O_CREAT | O_EXCL）で作って排他する。
  SMB 上でも原子的なので PC をまたいで効く。30 秒より古いロックは落ちた人の残骸として消す。
- リビジョン: 保存のたびに `.excalidraw-sync/<図面名>.rev` に新しい値を書く。Windows の SMB クライアントは
  更新日時を最大 10 秒ほどキャッシュするため、外部更新の検知は中身を読むこの値で行う。
"""
import logging
import os
import socket
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional, Tuple

logger = logging.getLogger("excalidraw.sync")

SYNC_DIR_NAME = ".excalidraw-sync"
# この秒数より古いロックは、保存中に落ちた人の残骸とみなして消す
LOCK_STALE_SECONDS = 30
# ロックが空くのを待つ最大秒数。超えたら 423 を返し、フロントエンドが後で保存し直す
LOCK_WAIT_SECONDS = 10
LOCK_RETRY_INTERVAL_SECONDS = 0.1
# 削除済みの印を残す期間。これより長く開きっぱなしの古い画面からの保存では、削除した図形が復活しうる
TOMBSTONE_RETENTION_MS = 14 * 24 * 60 * 60 * 1000


class DrawingLockTimeout(Exception):
    """他の人が保存中で、ロックを取れなかった"""


def sync_dir(file_path: Path) -> Path:
    return Path(file_path).parent / SYNC_DIR_NAME


def lock_path(file_path: Path) -> Path:
    return sync_dir(file_path) / f"{Path(file_path).name}.lock"


def revision_path(file_path: Path) -> Path:
    return sync_dir(file_path) / f"{Path(file_path).name}.rev"


# ---------------------------------------------------------------------------
# ロック
# ---------------------------------------------------------------------------

def _try_create_lock(path: Path) -> bool:
    try:
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        return False
    with os.fdopen(fd, "w", encoding="utf-8") as lock_file:
        lock_file.write(f"{socket.gethostname()} pid={os.getpid()} at={time.time():.0f}\n")
    return True


def _remove_if_stale(path: Path) -> None:
    try:
        age = time.time() - path.stat().st_mtime
    except FileNotFoundError:
        return
    if age > LOCK_STALE_SECONDS:
        logger.warning("Removing stale lock %s (%.0f seconds old)", path, age)
        try:
            path.unlink()
        except FileNotFoundError:
            pass


@contextmanager
def drawing_lock(file_path: Path) -> Iterator[None]:
    """図面の保存を PC をまたいで排他する。取れなければ DrawingLockTimeout。"""
    path = lock_path(file_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    deadline = time.monotonic() + LOCK_WAIT_SECONDS
    while not _try_create_lock(path):
        _remove_if_stale(path)
        if time.monotonic() >= deadline:
            raise DrawingLockTimeout(str(path))
        time.sleep(LOCK_RETRY_INTERVAL_SECONDS)
    try:
        yield
    finally:
        try:
            path.unlink()
        except FileNotFoundError:
            pass


# ---------------------------------------------------------------------------
# リビジョン
# ---------------------------------------------------------------------------

def read_revision(file_path: Path) -> str:
    """このアプリで保存したことがなければ空文字"""
    try:
        return revision_path(file_path).read_text(encoding="utf-8").strip()
    except (OSError, UnicodeError):
        return ""


def write_revision(file_path: Path) -> str:
    revision = uuid.uuid4().hex
    path = revision_path(file_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp_path = path.with_name(f"{path.name}.{revision}.tmp")
    temp_path.write_text(revision, encoding="utf-8")
    os.replace(temp_path, path)
    return revision


# ---------------------------------------------------------------------------
# マージ
# ---------------------------------------------------------------------------

def _number(value: Any) -> float:
    return value if isinstance(value, (int, float)) else 0


def _wins(candidate: Dict[str, Any], current: Dict[str, Any]) -> bool:
    """candidate が current より新しければ True（Excalidraw の reconcile と同じ規則）"""
    candidate_version, current_version = _number(candidate.get("version")), _number(current.get("version"))
    if candidate_version != current_version:
        return candidate_version > current_version
    return _number(candidate.get("versionNonce")) < _number(current.get("versionNonce"))


def _is_expired_tombstone(element: Dict[str, Any], now_ms: float) -> bool:
    updated = element.get("updated")
    return bool(element.get("isDeleted")) and isinstance(updated, (int, float)) and (
        updated < now_ms - TOMBSTONE_RETENTION_MS
    )


def _order(disk: List[Dict[str, Any]], incoming: List[Dict[str, Any]], winners: Dict[str, Dict[str, Any]]) -> List[Dict[str, Any]]:
    """重なり順を決める。fractional index があればそれで、なければ送られてきた順にディスクだけの要素を差し込む"""
    order: List[str] = list(dict.fromkeys(e["id"] for e in incoming))
    placed = set(order)
    anchor = -1
    for element in disk:
        element_id = element["id"]
        if element_id in placed:
            anchor = order.index(element_id)
            continue
        anchor += 1
        order.insert(anchor, element_id)
        placed.add(element_id)

    merged = [winners[element_id] for element_id in order]
    if merged and all(isinstance(e.get("index"), str) for e in merged):
        merged.sort(key=lambda e: (e["index"], e["id"]))
    return merged


def _split_by_id(elements: List[Any]) -> Tuple[List[Dict[str, Any]], List[Any]]:
    with_id, without_id = [], []
    for element in elements:
        if isinstance(element, dict) and isinstance(element.get("id"), str):
            with_id.append(element)
        else:
            without_id.append(element)
    return with_id, without_id


def merge_elements(
    disk: List[Any],
    incoming: List[Any],
    now_ms: Optional[float] = None,
) -> List[Any]:
    """ディスク上の要素と送られてきた要素を id ごとにマージする"""
    now_ms = time.time() * 1000 if now_ms is None else now_ms
    disk_elements, _ = _split_by_id(disk)
    incoming_elements, incoming_without_id = _split_by_id(incoming)

    winners: Dict[str, Dict[str, Any]] = {e["id"]: e for e in incoming_elements}
    for element in disk_elements:
        current = winners.get(element["id"])
        if current is None or _wins(element, current):
            winners[element["id"]] = element

    merged = _order(disk_elements, incoming_elements, winners)
    return [e for e in merged if not _is_expired_tombstone(e, now_ms)] + incoming_without_id


def merge_scene(
    disk_data: Optional[Dict[str, Any]],
    incoming: Dict[str, Any],
    now_ms: Optional[float] = None,
) -> Tuple[Dict[str, Any], bool]:
    """
    保存する図面データをディスク上の最新とマージする。

    Returns:
        (マージ後のデータ, 送り手の画面に無い他人の変更が含まれるか)
        2 つ目が True なら、フロントエンドは読み込み直して画面に取り込む。
    """
    if not disk_data or not isinstance(disk_data.get("elements"), list):
        return incoming, False

    incoming_elements = incoming.get("elements") or []
    merged_elements = merge_elements(disk_data["elements"], incoming_elements, now_ms)

    incoming_by_id = {
        e["id"]: e for e in incoming_elements if isinstance(e, dict) and isinstance(e.get("id"), str)
    }
    remote_changes = False
    for element in merged_elements:
        if not isinstance(element, dict) or element.get("id") is None:
            continue
        mine = incoming_by_id.get(element["id"])
        if mine is element:
            continue
        if mine is None:
            # 削除済みの印が増えただけなら画面は変わらない
            remote_changes = remote_changes or not element.get("isDeleted")
        elif (mine.get("version"), mine.get("versionNonce")) != (element.get("version"), element.get("versionNonce")):
            remote_changes = True

    disk_files = disk_data.get("files") if isinstance(disk_data.get("files"), dict) else {}
    merged = dict(incoming)
    merged["elements"] = merged_elements
    merged["files"] = {**disk_files, **(incoming.get("files") or {})}
    return merged, remote_changes
