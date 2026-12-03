"""
登録の記録（どの付箋をどのチケットとして登録したか）と、共有フォルダのロック

2 つの PC が同時に同期しても同じ付箋を二度登録しないよう、登録は共有フォルダのロックの中で行い、
図面の隣の .excalidraw-sync/<図面名>.wip-registry.json に「付箋の要素 ID → チケット ID」を残す。
ロックは作成専用（O_EXCL）でファイルを作る方式で、ファイルサーバー上でも PC をまたいで効く。
既存の同時編集（backend/scene_sync.py）とは別に持つ（WIP の機能を切り離せるように）。
"""
import json
import os
import time
from contextlib import contextmanager
from pathlib import Path

SYNC_DIR = ".excalidraw-sync"
LOCK_TIMEOUT_SECONDS = 10.0
STALE_LOCK_SECONDS = 30.0


class RegistryLockTimeout(Exception):
    """ほかの人が登録中で、待ってもロックが取れなかった"""


def registry_path(drawing_path: Path) -> Path:
    return drawing_path.parent / SYNC_DIR / f"{drawing_path.name}.wip-registry.json"


def lock_path(drawing_path: Path) -> Path:
    return drawing_path.parent / SYNC_DIR / f"{drawing_path.name}.wip-registry.lock"


@contextmanager
def registry_lock(drawing_path: Path, timeout: float = LOCK_TIMEOUT_SECONDS):
    path = lock_path(drawing_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    deadline = time.monotonic() + timeout
    while True:
        try:
            fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            os.write(fd, f"{os.getpid()} {time.time()}".encode())
            os.close(fd)
            break
        except FileExistsError:
            try:
                if time.time() - path.stat().st_mtime > STALE_LOCK_SECONDS:
                    path.unlink(missing_ok=True)  # 落ちた PC が残した古いロック
                    continue
            except FileNotFoundError:
                continue
            if time.monotonic() > deadline:
                raise RegistryLockTimeout("ほかの人が Redmine に登録しています。少し待ってから同期し直してください")
            time.sleep(0.1)
    try:
        yield
    finally:
        path.unlink(missing_ok=True)


def load_registry(drawing_path: Path) -> dict[str, int]:
    path = registry_path(drawing_path)
    if not path.exists():
        return {}
    try:
        return {str(k): int(v) for k, v in json.loads(path.read_text(encoding="utf-8")).items()}
    except (OSError, ValueError):
        return {}


def save_registry(drawing_path: Path, registry: dict[str, int]) -> None:
    """一時ファイルに書いてから置き換える（途中で止まっても壊れない）"""
    path = registry_path(drawing_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f".{os.getpid()}.tmp")
    tmp.write_text(json.dumps(registry, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def hold_lock_for_check(drawing: str, hold: float) -> bool:
    """確認スクリプト（site_check）用: 別のプロセスでロックを取りに行き、取れたら hold 秒持つ。

    別のプロセスに渡す関数は、直接起動されるファイル（python -m で動かす site_check）の中に置くと
    見つけられないことがあるので、ここに置く。
    """
    try:
        with registry_lock(Path(drawing), timeout=0.5):
            time.sleep(hold)
            return True
    except RegistryLockTimeout:
        return False
