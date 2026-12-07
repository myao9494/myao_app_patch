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


def fetch_board_issues(client: RedmineClient, config: WipConfig, high_priorities: frozenset[int] = frozenset()) -> list[dict]:
    """設定したプロジェクトの未完了チケットのうち、メンバーの誰かが担当か、担当者なしのものを返す。

    未完了の子チケットを持つ親（まとめ役）は、設定で includeParentIssues にしない限り載せない
    （作業は子の付箋で動かすため。子がすべて終わった親は、残った作業として載せる）。
    """
    member_ids = {m.redmineUserId for m in config.members if m.redmineUserId is not None}
    raws: dict[int, dict] = {}
    for project in config.redmine.projects:
        for raw in client.iter_open_issues(project):
            raws.setdefault(raw["id"], raw)
    parents = set() if config.redmine.includeParentIssues else {
        (raw.get("parent") or {}).get("id") for raw in raws.values()
    }
    found: list[dict] = []
    for issue_id, raw in raws.items():
        if issue_id in parents:
            continue
        assignee_id = (raw.get("assigned_to") or {}).get("id")
        if assignee_id is not None and assignee_id not in member_ids:
            continue
        found.append(normalize_issue(raw, client, high_priorities))
    return sorted(found, key=lambda issue: issue["id"])


def fetch_issues_by_ids(client: RedmineClient, ids: list[int], high_priorities: frozenset[int] = frozenset()) -> list[dict]:
    """ボードにあるチケットの今の状態（完了・メンバー以外の担当も含む）。"""
    if not ids:
        return []
    return [normalize_issue(raw, client, high_priorities) for raw in client.issues_by_ids(ids)]
