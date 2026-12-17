"""WIP ボード（Redmine 同期）のテスト用の部品: 偽の Redmine・チケット・設定"""
import json
from urllib.parse import parse_qsl, urlsplit


class FakeRedmine:
    """メソッド・パス（とクエリ）ごとに決めた JSON を返す。呼ばれた内容を記録する。"""

    def __init__(self):
        self.routes: list[tuple[str, str, dict, int, object]] = []
        self.calls: list[tuple[str, dict]] = []
        self.requests: list[dict] = []

    def add(self, path: str, body: object, status: int = 200, method: str = "GET", **query):
        # 後から足したものを優先する（同じパスの応答を上書きできる）
        self.routes.insert(0, (method, path, {k: str(v) for k, v in query.items()}, status, body))

    def __call__(self, url: str, headers: dict, method: str = "GET", data: bytes | None = None) -> tuple[int, bytes]:
        self.calls.append((url, headers))
        parts = urlsplit(url)
        query = dict(parse_qsl(parts.query))
        self.requests.append({
            "method": method, "path": parts.path, "query": query,
            "json": json.loads(data) if data else None,
        })
        for route_method, path, wanted, status, body in self.routes:
            if route_method == method and path == parts.path and all(query.get(k) == v for k, v in wanted.items()):
                return status, body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")
        return 404, b'{"errors":["Not found"]}'

    def writes(self) -> list[dict]:
        return [r for r in self.requests if r["method"] != "GET"]


def make_issue(issue_id: int, subject: str, *, project=(1, "チーム"), assignee=None, status=(1, "新規"),
               start_date=None, due_date=None, parent=None, priority=None, tracker=(1, "タスク")):
    issue = {
        "id": issue_id,
        "subject": subject,
        "project": {"id": project[0], "name": project[1]},
        "status": {"id": status[0], "name": status[1]},
        "tracker": {"id": tracker[0], "name": tracker[1]},
        "updated_on": "2026-12-01T09:00:00Z",
    }
    if assignee:
        issue["assigned_to"] = {"id": assignee[0], "name": assignee[1]}
    if parent:
        issue["parent"] = {"id": parent}
    if priority:
        issue["priority"] = {"id": priority[0], "name": priority[1]}
    if start_date:
        issue["start_date"] = start_date
    if due_date:
        issue["due_date"] = due_date
    return issue

SAMPLE_CONFIG = {
    "version": 1,
    "redmine": {"url": "http://redmine.test", "projects": ["team", "quality"], "defaultProject": "team"},
    "members": [
        {"key": "yamada", "name": "山田", "color": "#d0bfff", "redmineUserId": 5, "wipLimit": 2},
        {"key": "sato", "name": "佐藤", "color": "#99e9f2", "redmineUserId": 6, "wipLimit": 2},
    ],
}
