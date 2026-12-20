"""同期にかかった時間のログ（会社の PC で、どこが遅いかを後から読むため）

- Redmine へのリクエスト 1 回ごと: メソッド・パスとクエリ・ステータス・秒数・受け取った大きさ・Windows 認証のやり直し回数
- 段階（/api/wip/pull などの 1 回の呼び出し）ごと: 合計の秒数・リクエストの回数・Redmine を待った秒数
- 画面の段階（確認画面まで・書き戻し・図面への反映など）: 画面から /api/wip/sync-timing で送られてきた秒数

書くのは URL と秒数だけ。API キー（ヘッダーで送る）・リクエストの本文・Redmine の応答の中身は書かない。
置き場所は、リポジトリの logs/wip-sync.log（*.log は Git に入れない）。環境変数 WIP_SYNC_LOG で変えられる。
1 MB を超えたら wip-sync.log.1 … .3 へ回す。
"""
import logging
import os
import threading
import time
from contextlib import contextmanager
from logging.handlers import RotatingFileHandler
from pathlib import Path

LOG_ENV = "WIP_SYNC_LOG"
DEFAULT_LOG = Path(__file__).resolve().parents[3] / "logs" / "wip-sync.log"
MAX_BYTES = 1_000_000
BACKUP_COUNT = 3

logger = logging.getLogger("excalidraw.wip.timing")
logger.propagate = False  # コンソールには出さない（ファイルだけ）
logger.setLevel(logging.INFO)

_lock = threading.Lock()
_handler_path: Path | None = None
_local = threading.local()


def log_path() -> Path:
    override = os.environ.get(LOG_ENV, "").strip()
    return Path(override) if override else DEFAULT_LOG


def _ensure_handler() -> bool:
    """書き先のファイルを開く（環境変数が変われば開き直す）。開けなければ書かない（同期は止めない）。"""
    global _handler_path
    path = log_path()
    with _lock:
        if _handler_path == path and logger.handlers:
            return True
        for old in list(logger.handlers):
            logger.removeHandler(old)
            old.close()
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            handler = RotatingFileHandler(path, maxBytes=MAX_BYTES, backupCount=BACKUP_COUNT, encoding="utf-8")
        except OSError:
            _handler_path = None
            return False
        handler.setFormatter(logging.Formatter("%(asctime)s %(message)s", "%Y-%m-%d %H:%M:%S"))
        logger.addHandler(handler)
        _handler_path = path
        return True


def write(line: str) -> None:
    if _ensure_handler():
        logger.info(line)


class _Stage:
    def __init__(self, name: str):
        self.name = name
        self.requests = 0
        self.waited = 0.0
        self.notes: list[str] = []


@contextmanager
def stage(name: str):
    """1 回の呼び出し（pull / push など）を測る。中で行った Redmine へのリクエストもこの段階に数える。"""
    current = _Stage(name)
    previous = getattr(_local, "stage", None)
    _local.stage = current
    started = time.perf_counter()
    write(f"[{name}] 開始")
    outcome = "完了"
    try:
        yield current
    except BaseException:
        outcome = "失敗"
        raise
    finally:
        _local.stage = previous
        elapsed = time.perf_counter() - started
        notes = "".join(f" {note}" for note in current.notes)
        write(
            f"[{name}] {outcome} {elapsed:.2f}秒（Redmine {current.requests} 回・待ち {current.waited:.2f}秒・"
            f"それ以外 {max(elapsed - current.waited, 0):.2f}秒）{notes}"
        )


def note(text: str) -> None:
    """今の段階の終わりの行に添える（「差分だけ取得」など）"""
    current = getattr(_local, "stage", None)
    if current is not None:
        current.notes.append(text)


def note_auth_rounds(rounds: int) -> None:
    """Windows 認証のやり直し（401 → 認証して送り直し）の回数を、次に書くリクエストの行に添える"""
    _local.auth_rounds = rounds


def record_request(method: str, url: str, status: int | str, seconds: float, size: int | None) -> None:
    """Redmine へのリクエスト 1 回。url はヘッダーを含まない（API キーはヘッダーで送るので、ここには出ない）。"""
    current = getattr(_local, "stage", None)
    if current is not None:
        current.requests += 1
        current.waited += seconds
    rounds = getattr(_local, "auth_rounds", 0)
    _local.auth_rounds = 0
    auth = f" 認証のやり直し {rounds} 回" if rounds else ""
    amount = f" {size / 1024:.1f}KB" if size is not None else ""
    prefix = f"[{current.name}] " if current is not None else ""
    write(f"{prefix}  {method} {url} → {status} {seconds:.2f}秒{amount}{auth}")
