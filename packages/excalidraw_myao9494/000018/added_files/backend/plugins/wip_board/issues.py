"""ボードに載せるチケットの取得と整形"""
import unicodedata
from collections.abc import Iterable

from . import lookups
from .config import WipConfig
from .redmine_client import RedmineClient, RedmineError


def tracker_key(name: str | None) -> str:
    """トラッカーの名前を比べる形にそろえる（全角半角・大文字小文字・前後の空白を区別しない）"""
    return unicodedata.normalize("NFKC", name or "").strip().casefold()


def high_priority_ids(client: RedmineClient) -> frozenset[int]:
    """既定（ふつうは「通常」）より上の優先度の ID。一覧は低い順に並ぶ。読めなければ空（高いものはないとみなす）。"""
    try:
        priorities = lookups.priorities(client)  # サーバーが動いている間、しばらく控える
    except RedmineError:
        return frozenset()
    default = next((i for i, p in enumerate(priorities) if p.get("is_default")), None)
    if default is None:
        return frozenset()
    return frozenset(p["id"] for p in priorities[default + 1:])


def normalize_issue(
    raw: dict,
    client: RedmineClient,
    high_priorities: frozenset[int] = frozenset(),
    unit_parents: frozenset[int] | set[int] = frozenset(),
    comments: "CommentReader | None" = None,
) -> dict:
    """Redmine のチケットを、フロントエンドが使う形にそろえる。
    unit_parents は、未完了の子を持つユニット（ボードの「ユニット」の領域に階層で出す）の ID。
    comments があれば最新のコメントも付ける（同期の取得だけ）。読まなかった・読めなかったチケットには lastComment を付けない
    （付箋のコメントの行に触らない）。"""
    assignee = raw.get("assigned_to") or {}
    project = raw.get("project") or {}
    status = raw.get("status") or {}
    priority = raw.get("priority") or {}
    return {
        "id": raw["id"],
        "subject": raw.get("subject", ""),
        "projectId": project.get("id"),
        "projectName": project.get("name", ""),
        "assigneeId": assignee.get("id"),
        "assigneeName": assignee.get("name"),
        "statusId": status.get("id"),
        "statusName": status.get("name", ""),
        "updatedOn": raw.get("updated_on"),
        # 表示のフィルターと印に使う（自分の画面だけ。書き戻しの判定には使わない）
        "startDate": raw.get("start_date"),
        "dueDate": raw.get("due_date"),
        # 既定より上の優先度なら付箋に印を出す（書き戻しの判定には使わない）
        "priorityName": priority.get("name"),
        "priorityHigh": priority.get("id") in high_priorities,
        "url": client.issue_url(raw["id"]),
        # ユニットの領域の階層に使う（親の番号。トラッカーは表示用）
        "parentId": (raw.get("parent") or {}).get("id"),
        "trackerName": _tracker_name(raw),
        "unitArea": raw["id"] in unit_parents,
        **(comments.entry(raw) if comments is not None else {}),
    }


# 最新のコメントの控え（Redmine の URL とチケット番号 → (更新日時, コメント)）。サーバーが動いている間だけ持つ。
# チケット一覧の API は履歴（journals）を返さないので 1 件ずつ読むしかなく、社内の Windows 認証の Redmine では遅い。
# 更新日時が同じなら履歴も同じなので、読み直さない
_COMMENT_CACHE: dict[tuple[str, int], tuple[str | None, dict | None]] = {}
_COMMENT_CACHE_LIMIT = 5000


def clear_comment_cache() -> None:
    _COMMENT_CACHE.clear()


# 1 回の取得でコメントを読む（チケットを 1 件ずつ Redmine に聞く）のはこの件数まで。残りは同期のあとに画面が続けて読む。
# 最初の同期（付箋がまだコメントを覚えていない 300 件など）で、強くない社内の Redmine に一度に負荷をかけないため
COMMENT_READS_PER_PULL = 50

MISSING = object()


class CommentReader:
    """1 回の取得（/api/wip/pull）の間の、最新のコメントの読み方。並列にはしない（1 件ずつ順に読む）。

    - known（チケット番号 → 付箋がコメントを読んだときの更新日時）と今の更新日時が同じなら読まない
      （コメントを書くと更新日時が変わる。付箋は図面に入るので、ほかの PC・サーバーの再起動でも覚えている）
    - サーバーの控え（_COMMENT_CACHE）にあれば読まない（確認画面と実行で 2 回取得するため）
    - Redmine に聞くのは COMMENT_READS_PER_PULL 件まで。読まなかったものは、同期のあとに画面が /api/wip/comments で続けて読む
    - 読めなかったチケット（failed）は、同じ取得の中で 2 回試さない（候補とボードの両方に出てくるため）
    """

    def __init__(self, client: RedmineClient, known: dict[int, str | None] | None = None, only: set[int] | None = None):
        self.client = client
        self.known = known or {}
        self.budget = COMMENT_READS_PER_PULL
        # 差分だけの取得（同期の実行）では、変わったチケットのコメントだけを Redmine に聞く（ほかは控えにあれば使う）
        self.only = only
        self.failed: set[int] = set()

    def entry(self, raw: dict) -> dict:
        """lastComment の項目（付けないなら空）"""
        updated = raw.get("updated_on")
        if raw["id"] in self.known and self.known[raw["id"]] == updated:
            return {}
        comment = self.read(raw)
        return {} if comment is MISSING else {"lastComment": comment}

    def read(self, raw: dict):
        """最新のコメント（なければ None）。読まない・読めないなら MISSING"""
        key = (self.client.base_url, raw["id"])
        updated = raw.get("updated_on")
        cached = _COMMENT_CACHE.get(key)
        if cached is not None and updated is not None and cached[0] == updated:
            return cached[1]
        if raw["id"] in self.failed or self.budget <= 0 or (self.only is not None and raw["id"] not in self.only):
            return MISSING
        self.budget -= 1
        comment = latest_comment(self.client, raw)
        if comment is MISSING:
            self.failed.add(raw["id"])
        return comment


def latest_comment(client: RedmineClient, raw: dict):
    """誰が書いたかを問わず、コメント（注記）のある最後の履歴。なければ None。非公開の注記は飛ばす（図面は共有なので載せない）。
    読めなければ MISSING（同期は止めず、付箋に触らない）。"""
    key = (client.base_url, raw["id"])
    updated = raw.get("updated_on")
    try:
        journals = client.get(f"/issues/{raw['id']}.json", {"include": "journals"}).get("issue", {}).get("journals") or []
    except RedmineError:
        return MISSING  # 読めなかったものは控えない（次の同期で読み直す）
    comment = None
    for journal in reversed(journals):
        notes = (journal.get("notes") or "").strip()
        if notes and not journal.get("private_notes"):
            comment = {
                "author": (journal.get("user") or {}).get("name") or "",
                "createdOn": journal.get("created_on"),
                "text": notes,
            }
            break
    if len(_COMMENT_CACHE) >= _COMMENT_CACHE_LIMIT:
        _COMMENT_CACHE.clear()
    _COMMENT_CACHE[key] = (updated, comment)
    return comment


def fetch_open_issues(client: RedmineClient, config: WipConfig) -> tuple[dict[int, dict], dict[int, str]]:
    """メイン・サブのプロジェクトの未完了チケット（ID → チケット）と、それぞれの範囲（ID → main / sub）。
    メインとサブの両方で見つかったチケットはメインとする（親子プロジェクトで重なることがある）。"""
    raws: dict[int, dict] = {}
    scopes: dict[int, str] = {}
    for scope, projects in (("main", config.redmine.projects), ("sub", config.redmine.subProjects)):
        for project in projects:
            for raw in client.iter_open_issues(project):
                raws.setdefault(raw["id"], raw)
                scopes.setdefault(raw["id"], scope)
    return raws, scopes


def _tracker_name(raw: dict | None) -> str | None:
    return ((raw or {}).get("tracker") or {}).get("name")


def unit_parents_of(raws: dict[int, dict], unit_trackers: Iterable[str]) -> set[int]:
    """未完了の子（トラッカーは問わない）を持つ、unit_trackers（設定の redmine.unitTrackers）のトラッカーの親。
    ボードでは「ユニット」の領域に階層で出す。"""
    keys = {tracker_key(name) for name in unit_trackers}
    units: set[int] = set()
    for raw in raws.values():
        parent_id = (raw.get("parent") or {}).get("id")
        parent = raws.get(parent_id) if parent_id is not None else None
        if parent is not None and tracker_key(_tracker_name(parent)) in keys:
            units.add(parent_id)
    return units


def _parents_with_same_tracker_children(raws: dict[int, dict]) -> set[int]:
    """未完了の子チケットを持つ親のうち、親と同じトラッカーの子がいるもの（まとめ役として載せない親）。
    親が取り込む範囲に無い（トラッカーが分からない）ときも、今までどおり載せない側に入れる。"""
    parents: set[int] = set()
    for raw in raws.values():
        parent_id = (raw.get("parent") or {}).get("id")
        if parent_id is None:
            continue
        parent_tracker = _tracker_name(raws.get(parent_id))
        if parent_tracker is None or parent_tracker == _tracker_name(raw):
            parents.add(parent_id)
    return parents


def fetch_board_issues(
    client: RedmineClient,
    config: WipConfig,
    high_priorities: frozenset[int] = frozenset(),
    opened: tuple[dict[int, dict], dict[int, str]] | None = None,
    comments: CommentReader | None = None,
) -> list[dict]:
    """ボードに載せる候補を返す。
    - メインのプロジェクト: 未完了チケットすべて（担当者なし・ボードの人以外の担当も。ボードでは共通の領域に置く）
    - サブのプロジェクト: 未完了チケットのうち、ボードの人の誰かが担当のものだけ

    同期の対象にするトラッカー（syncTrackers）を選んでいれば、そのトラッカーのチケットだけを載せる（選んでいなければすべて）。
    未完了の子チケットを持つ親（まとめ役）は、設定で includeParentIssues にしない限り載せない
    （作業は子の付箋で動かすため。子がすべて終わった親は、残った作業として載せる）。
    ただし、子と違うトラッカーの親（タスクの子を持つユニットなど）は載せる。子に親と同じトラッカーが1つでもあれば載せない。
    unitTrackers のトラッカーの親は、子のトラッカーにかかわらず載せる（ユニットの領域に出す）。
    """
    member_ids = {m.redmineUserId for m in config.members if m.redmineUserId is not None}
    raws, scopes = opened if opened is not None else fetch_open_issues(client, config)
    trackers = set(config.redmine.syncTrackers)
    units = unit_parents_of(raws, config.redmine.unitTrackers)
    # 子を持つユニットは、子にユニットがいても載せる（ユニットの領域に階層で出す）
    parents = set() if config.redmine.includeParentIssues else _parents_with_same_tracker_children(raws) - units
    found: list[dict] = []
    for issue_id, raw in raws.items():
        if issue_id in parents:
            continue
        if trackers and (raw.get("tracker") or {}).get("name") not in trackers:
            continue  # 同期の対象にしないトラッカー
        assignee_id = (raw.get("assigned_to") or {}).get("id")
        if scopes[issue_id] == "sub" and assignee_id not in member_ids:
            continue
        found.append({**normalize_issue(raw, client, high_priorities, units, comments), "scope": scopes[issue_id]})
    return sorted(found, key=lambda issue: issue["id"])


def fetch_issues_by_ids(
    client: RedmineClient,
    ids: list[int],
    high_priorities: frozenset[int] = frozenset(),
    scopes: dict[int, str] | None = None,
    unit_parents: set[int] | None = None,
    opened_raws: dict[int, dict] | None = None,
    comments: CommentReader | None = None,
) -> list[dict]:
    """ボードにあるチケットの今の状態（完了・メンバー以外の担当も含む）。
    scope は、メイン・サブのプロジェクトの未完了チケットならその範囲、それ以外（完了・ほかのプロジェクト）なら None。
    unit_parents は、未完了の子を持つユニット（unitArea にする）。
    opened_raws（未完了の一覧で取ったもの）にあるチケットは取り直さず、無いもの（完了・ほかのプロジェクト）だけ ID で取る。"""
    if not ids:
        return []
    scopes = scopes or {}
    units = unit_parents or set()
    opened_raws = opened_raws or {}
    known = [opened_raws[i] for i in dict.fromkeys(ids) if i in opened_raws]
    rest = [i for i in ids if i not in opened_raws]
    raws = sorted(known + (client.issues_by_ids(rest) if rest else []), key=lambda raw: raw["id"])
    return [
        {**normalize_issue(raw, client, high_priorities, units, comments), "scope": scopes.get(raw["id"])}
        for raw in raws
    ]


def open_descendants(client: RedmineClient, issue_id: int) -> list[dict]:
    """未完了の子・孫…を、親の次に子が来る順（深さ優先。同じ親の子は番号順）で、深さ（子 = 1）を付けて返す。"""
    raws = {raw["id"]: raw for raw in client.iter_open_descendants(issue_id)}
    children: dict[int, list[int]] = {}
    for raw in raws.values():
        parent = (raw.get("parent") or {}).get("id")
        children.setdefault(parent if parent in raws else issue_id, []).append(raw["id"])
    found: list[dict] = []

    def walk(parent: int, depth: int) -> None:
        for child in sorted(children.get(parent, [])):
            raw = raws[child]
            found.append({
                "id": child,
                "subject": raw.get("subject", ""),
                "parentId": (raw.get("parent") or {}).get("id"),
                "depth": depth,
                "statusName": (raw.get("status") or {}).get("name", ""),
            })
            walk(child, depth + 1)

    walk(issue_id, 1)
    return found
