"""ほとんど変わらない Redmine の一覧（ステータス・優先度）の控え

同期のたびに読み直すと、そのぶん強くない社内の Redmine を待つ（1 回の同期で 2〜4 回）。サーバーが動いている間、
Redmine の URL ごとに TTL_SECONDS だけ控える。読めなかったときは控えない（次に読み直す）。
ボードの設定にないステータスの名前があれば、控えが古いかもしれないので読み直す（statuses(..., need=...)）。
"""
import threading
import time

from .redmine_client import RedmineClient

TTL_SECONDS = 600

_CACHE: dict[tuple[str, str], tuple[float, list[dict]]] = {}
_LOCK = threading.Lock()


def clear() -> None:
    with _LOCK:
        _CACHE.clear()


def _cached(client: RedmineClient, kind: str, path: str, key: str, fresh: bool = False) -> list[dict]:
    cache_key = (client.base_url, kind)
    now = time.monotonic()
    with _LOCK:
        hit = _CACHE.get(cache_key)
    if hit is not None and not fresh and now - hit[0] < TTL_SECONDS:
        return hit[1]
    value = client.get(path).get(key, [])  # RedmineError はそのまま（控えない）
    with _LOCK:
        _CACHE[cache_key] = (now, value)
    return value


def statuses(client: RedmineClient, need: set[str] | frozenset[str] = frozenset()) -> list[dict]:
    """ステータスの一覧。need の名前が控えに無ければ読み直す（Redmine にステータスを足したばかりのとき）"""
    found = _cached(client, "statuses", "/issue_statuses.json", "issue_statuses")
    if need - {s.get("name") for s in found}:
        found = _cached(client, "statuses", "/issue_statuses.json", "issue_statuses", fresh=True)
    return found


def status_ids(client: RedmineClient, need: set[str] | frozenset[str] = frozenset()) -> dict[str, int]:
    return {s["name"]: s["id"] for s in statuses(client, need)}


def closed_status_ids(client: RedmineClient) -> set[int]:
    return {s["id"] for s in statuses(client) if s.get("is_closed")}


def priorities(client: RedmineClient) -> list[dict]:
    return _cached(client, "priorities", "/enumerations/issue_priorities.json", "issue_priorities")
