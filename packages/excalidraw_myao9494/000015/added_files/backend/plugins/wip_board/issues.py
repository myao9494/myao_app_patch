"""ボードに載せるチケットの取得と整形"""
from .config import WipConfig
from .redmine_client import RedmineClient, RedmineError


def high_priority_ids(client: RedmineClient) -> frozenset[int]:
    """既定（ふつうは「通常」）より上の優先度の ID。一覧は低い順に並ぶ。読めなければ空（高いものはないとみなす）。"""
    try:
        priorities = client.get("/enumerations/issue_priorities.json").get("issue_priorities", [])
    except RedmineError:
        return frozenset()
    default = next((i for i, p in enumerate(priorities) if p.get("is_default")), None)
    if default is None:
        return frozenset()
    return frozenset(p["id"] for p in priorities[default + 1:])


def normalize_issue(raw: dict, client: RedmineClient, high_priorities: frozenset[int] = frozenset()) -> dict:
    """Redmine のチケットを、フロントエンドが使う形にそろえる。"""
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
    }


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
) -> list[dict]:
    """ボードに載せる候補を返す。
    - メインのプロジェクト: 未完了チケットすべて（担当者なし・ボードの人以外の担当も。ボードでは共通の領域に置く）
    - サブのプロジェクト: 未完了チケットのうち、ボードの人の誰かが担当のものだけ

    同期の対象にするトラッカー（syncTrackers）を選んでいれば、そのトラッカーのチケットだけを載せる（選んでいなければすべて）。
    未完了の子チケットを持つ親（まとめ役）は、設定で includeParentIssues にしない限り載せない
    （作業は子の付箋で動かすため。子がすべて終わった親は、残った作業として載せる）。
    ただし、子と違うトラッカーの親（タスクの子を持つユニットなど）は載せる。子に親と同じトラッカーが1つでもあれば載せない。
    """
    member_ids = {m.redmineUserId for m in config.members if m.redmineUserId is not None}
    raws, scopes = opened if opened is not None else fetch_open_issues(client, config)
    trackers = set(config.redmine.syncTrackers)
    parents = set() if config.redmine.includeParentIssues else _parents_with_same_tracker_children(raws)
    found: list[dict] = []
    for issue_id, raw in raws.items():
        if issue_id in parents:
            continue
        if trackers and (raw.get("tracker") or {}).get("name") not in trackers:
            continue  # 同期の対象にしないトラッカー
        assignee_id = (raw.get("assigned_to") or {}).get("id")
        if scopes[issue_id] == "sub" and assignee_id not in member_ids:
            continue
        found.append({**normalize_issue(raw, client, high_priorities), "scope": scopes[issue_id]})
    return sorted(found, key=lambda issue: issue["id"])


def fetch_issues_by_ids(
    client: RedmineClient,
    ids: list[int],
    high_priorities: frozenset[int] = frozenset(),
    scopes: dict[int, str] | None = None,
) -> list[dict]:
    """ボードにあるチケットの今の状態（完了・メンバー以外の担当も含む）。
    scope は、メイン・サブのプロジェクトの未完了チケットならその範囲、それ以外（完了・ほかのプロジェクト）なら None。"""
    if not ids:
        return []
    scopes = scopes or {}
    return [
        {**normalize_issue(raw, client, high_priorities), "scope": scopes.get(raw["id"])}
        for raw in client.issues_by_ids(ids)
    ]
