"""
関連タスクの強調（付箋の右クリック → 関連タスクを強調・フィルターの「関連タスク #」）に使う親子の読み込み

1 件のチケットについて、親・兄弟（親の子のうち自分以外）・自分の子を返す。
Redmine の include=children は、子の番号・題名を（完了したものも）返す。自分 → 親の 2 回だけ読む（親がなければ 1 回）。
親が読めない（権限のない別プロジェクトなど）ときは、親は番号だけで兄弟なしにする（自分と子は返す）。
通信は RedmineClient（Windows では Windows 認証（NTLM）をいっしょに送る。redmine_client.py）だけを使う。
"""
from .redmine_client import RedmineClient, RedmineError


def _brief(client: RedmineClient, raw: dict) -> dict:
    return {"id": raw["id"], "subject": raw.get("subject"), "url": client.issue_url(raw["id"])}


def _with_children(client: RedmineClient, issue_id: int) -> dict:
    return client.get(f"/issues/{issue_id}.json", {"include": "children"})["issue"]


def read_relatives(client: RedmineClient, issue_id: int) -> dict:
    issue = _with_children(client, issue_id)
    children = [_brief(client, c) for c in issue.get("children") or []]
    parent_id = (issue.get("parent") or {}).get("id")
    parent = None
    siblings: list[dict] = []
    if parent_id is not None:
        try:
            raw_parent = _with_children(client, parent_id)
            parent = _brief(client, raw_parent)
            siblings = [_brief(client, c) for c in raw_parent.get("children") or [] if c["id"] != issue_id]
        except RedmineError:
            parent = {"id": parent_id, "subject": None, "url": client.issue_url(parent_id)}
    return {"issue": _brief(client, issue), "parent": parent, "siblings": siblings, "children": children}
