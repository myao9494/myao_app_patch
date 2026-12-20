"""同期の「確認画面」で読んだ Redmine のチケットの控え（「実行」で差分だけを読むため）

同期は、確認画面を開くときと「同期する」を押したときの 2 回 Redmine を読む（確認している間のほかの人の変更を拾うため）。
300 件のボードでは 1 回に一覧のページを 3〜4 回読み、強くない社内の Redmine では 1 回の取得が数十秒になるので、
2 回目は 1 回目の控えに「その後に更新されたチケット」だけを重ねる。

- 1 回目の最初に、メインのプロジェクトで最後に更新された日時（Redmine の時計）を 1 件だけ読んで stamp にする。
  その後の変更の更新日時は必ず stamp 以降なので、「stamp 以降に更新されたもの」（updated_on>=stamp）で取りこぼさない
- 控えはサーバーのメモリにだけ置き、図面・Redmine の URL・プロジェクトの設定が同じときだけ使う。
  使うのは 1 回だけ。TTL_SECONDS を過ぎたものや、見つからないもの（サーバーを再起動した）は使わず全部読む
- 差分で拾えないもの: 確認している数十秒の間に、設定にないプロジェクトへ移した・削除したチケット。次の同期の確認画面
  （いつも全部読む）で直る
"""
import threading
import time
import uuid
from collections import OrderedDict
from dataclasses import dataclass, field

TTL_SECONDS = 30 * 60
MAX_SNAPSHOTS = 16


@dataclass
class Snapshot:
    filepath: str
    base_url: str
    projects: tuple[tuple[str, ...], tuple[str, ...]]
    stamp: str
    # (scope, プロジェクト) → そのプロジェクトの未完了チケット（ID → チケット）。設定の順（メイン → サブ）
    per_project: list[tuple[str, str, dict[int, dict]]]
    # ボードにあるチケットのうち、未完了の一覧に無かったもの（完了・ほかのプロジェクト）
    board_extra: dict[int, dict] = field(default_factory=dict)
    # この PC のキャッシュ（pull_cache.py）の、前回の全件取得の日時と、その後に差分だけで取得した回数（実行の取得の後に書き直すため）
    full_at: float = 0.0
    diff_count: int = 0
    created: float = field(default_factory=time.monotonic)


_STORE: "OrderedDict[str, Snapshot]" = OrderedDict()
_LOCK = threading.Lock()


def clear() -> None:
    with _LOCK:
        _STORE.clear()


def keep(snapshot: Snapshot) -> str:
    token = uuid.uuid4().hex
    with _LOCK:
        _STORE[token] = snapshot
        while len(_STORE) > MAX_SNAPSHOTS:
            _STORE.popitem(last=False)
    return token


def take(token: str | None, filepath: str, base_url: str, projects: tuple[tuple[str, ...], tuple[str, ...]]) -> Snapshot | None:
    """使える控えを取り出す（取り出したものは消す）。使えなければ None。"""
    if not token:
        return None
    with _LOCK:
        snapshot = _STORE.pop(token, None)
    if snapshot is None:
        return None
    if time.monotonic() - snapshot.created > TTL_SECONDS:
        return None
    if (snapshot.filepath, snapshot.base_url, snapshot.projects) != (filepath, base_url, projects):
        return None
    return snapshot
