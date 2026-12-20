"""同期の取得のキャッシュ（この PC だけ。確認画面の取得も、前回の同期からの差分だけにする）

置き場所: backend/data/wip-cache/<Redmine の URL・プロジェクトの設定・API キーから作った名前>.json
（環境変数 WIP_CACHE_DIR で変えられる。Git には入れない。中身はチケットの一覧で、API キーは書かない）。
同じ Redmine・同じプロジェクトの設定の図面どうしは、同じキャッシュを使う。

- 取得のたびに、プロジェクトごとの未完了チケットと、ボードにあった完了チケットと、Redmine の時計（stamp）を書く
- 次の取得では「stamp の OVERLAP_SECONDS 前から後に更新されたチケット」だけを読んで重ねる（少し重ねて、時計のずれで取りこぼさない）
- 全部読み直す: キャッシュが無い・読めない・設定が違う・前回の全件取得から FULL_AFTER_SECONDS（1 日）たった・
  差分だけの取得を FULL_EVERY 回した（削除・権限の変更・設定にないプロジェクトへの移動は、差分では分からないため）
- 環境変数 WIP_PULL_CACHE を off にすると使わない（いつも全部読む）
"""
import hashlib
import json
import os
import tempfile
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

VERSION = 1
DIR_ENV = "WIP_CACHE_DIR"
SWITCH_ENV = "WIP_PULL_CACHE"
DEFAULT_DIR = Path(__file__).resolve().parents[2] / "data" / "wip-cache"
FULL_AFTER_SECONDS = 24 * 60 * 60
FULL_EVERY = 10
OVERLAP_SECONDS = 5 * 60

Projects = tuple[tuple[str, ...], tuple[str, ...]]


def now_seconds() -> float:
    return time.time()


def enabled() -> bool:
    return os.environ.get(SWITCH_ENV, "").strip().lower() not in {"0", "off", "false", "no"}


def cache_dir() -> Path:
    override = os.environ.get(DIR_ENV, "").strip()
    return Path(override) if override else DEFAULT_DIR


def _path(base_url: str, projects: Projects, api_key: str) -> Path:
    # API キーそのものは書かない（名前を作るのに使うだけ。ほかの人のキーなら見えるチケットが違うので別にする）
    digest = hashlib.sha256(json.dumps([base_url, projects, api_key], ensure_ascii=False).encode("utf-8")).hexdigest()[:20]
    return cache_dir() / f"{digest}.json"


def overlapped(stamp: str) -> str:
    """stamp（Redmine の更新日時）の OVERLAP_SECONDS 前。読めない形ならそのまま"""
    try:
        moment = datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        return stamp
    return (moment - timedelta(seconds=OVERLAP_SECONDS)).strftime("%Y-%m-%dT%H:%M:%SZ")


@dataclass
class Cached:
    stamp: str
    per_project: list[tuple[str, str, dict[int, dict]]]
    board_extra: dict[int, dict]
    full_at: float
    diff_count: int


def load(base_url: str, projects: Projects, api_key: str) -> tuple[Cached | None, str]:
    """使えるキャッシュと、使えなければ全部読む理由"""
    if not enabled():
        return None, f"キャッシュを使わない設定（{SWITCH_ENV}）"
    path = _path(base_url, projects, api_key)
    if not path.exists():
        return None, "キャッシュなし"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if data.get("version") != VERSION:
            return None, "キャッシュの形が古い"
        if data["baseUrl"] != base_url or [tuple(p) for p in data["projects"]] != list(projects):
            return None, "設定が違う"
        cached = Cached(
            stamp=str(data["stamp"]),
            per_project=[(scope, project, {int(k): v for k, v in found.items()}) for scope, project, found in data["perProject"]],
            board_extra={int(k): v for k, v in data["boardExtra"].items()},
            full_at=float(data["fullAt"]),
            diff_count=int(data["diffCount"]),
        )
    except (OSError, ValueError, KeyError, TypeError):
        return None, "キャッシュが読めない"
    if now_seconds() - cached.full_at > FULL_AFTER_SECONDS:
        return None, "前回の全件取得から 1 日たった"
    if cached.diff_count >= FULL_EVERY:
        return None, f"差分だけの取得を {FULL_EVERY} 回した"
    if [(scope, project) for scope, project, _found in cached.per_project] != (
        [("main", p) for p in projects[0]] + [("sub", p) for p in projects[1]]
    ):
        return None, "設定が違う"
    return cached, ""


def save(base_url: str, projects: Projects, api_key: str, cached: Cached) -> None:
    """書く（一時ファイルに書いてから置き換える）。書けなくても同期は止めない"""
    if not enabled():
        return
    path = _path(base_url, projects, api_key)
    data = {
        "version": VERSION,
        "baseUrl": base_url,
        "projects": [list(p) for p in projects],
        "stamp": cached.stamp,
        "fullAt": cached.full_at,
        "diffCount": cached.diff_count,
        "perProject": [[scope, project, {str(k): v for k, v in found.items()}] for scope, project, found in cached.per_project],
        "boardExtra": {str(k): v for k, v in cached.board_extra.items()},
    }
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, temp = tempfile.mkstemp(prefix=path.name, suffix=".tmp", dir=path.parent)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(data, handle, ensure_ascii=False)
            os.replace(temp, path)
        finally:
            Path(temp).unlink(missing_ok=True)
    except OSError:
        pass
