"""ボードに載せるチケットの取得と整形"""
from .config import WipConfig
from .redmine_client import RedmineClient


def normalize_issue(raw: dict, client: RedmineClient) -> dict:
    """Redmine のチケットを、フロントエンドが使う形にそろえる。"""
    assignee = raw.get("assigned_to") or {}
    project = raw.get("project") or {}
    status = raw.get("status") or {}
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
        "url": client.issue_url(raw["id"]),
    }


def fetch_board_issues(client: RedmineClient, config: WipConfig) -> list[dict]:
    """設定したプロジェクトの未完了チケットのうち、メンバーの誰かが担当か、担当者なしのものを返す。"""
    member_ids = {m.redmineUserId for m in config.members if m.redmineUserId is not None}
    found: dict[int, dict] = {}
    for project in config.redmine.projects:
        for raw in client.iter_open_issues(project):
            assignee_id = (raw.get("assigned_to") or {}).get("id")
            if assignee_id is not None and assignee_id not in member_ids:
                continue
            found.setdefault(raw["id"], normalize_issue(raw, client))
    return sorted(found.values(), key=lambda issue: issue["id"])


def fetch_issues_by_ids(client: RedmineClient, ids: list[int]) -> list[dict]:
    """ボードにあるチケットの今の状態（完了・メンバー以外の担当も含む）。"""
    if not ids:
        return []
    return [normalize_issue(raw, client) for raw in client.issues_by_ids(ids)]
