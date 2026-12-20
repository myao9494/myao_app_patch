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


MINI_STATUSES = [
    {"id": 1, "name": "新規"}, {"id": 2, "name": "進行中"}, {"id": 4, "name": "フィードバック"},
    {"id": 5, "name": "終了", "is_closed": True},
]
MINI_CLOSED = {5}


class MiniRedmine:
    """絞り込み（project_id・status_id・updated_on>=・issue_id・並べ替え・ページ）を実際に行う偽の Redmine"""

    def __init__(self):
        self.issues: dict[int, dict] = {}
        self.projects: dict[int, str] = {}  # チケット → プロジェクトの識別子
        self.clock = 0
        self.requests: list[dict] = []

    def put(self, issue: dict, project: str = "team") -> None:
        self.clock += 1
        issue = {**issue, "updated_on": f"2026-12-19T09:{self.clock // 60:02d}:{self.clock % 60:02d}Z"}
        self.issues[issue["id"]] = issue
        self.projects[issue["id"]] = project

    def __call__(self, url, headers, method="GET", data=None):
        parts = urlsplit(url)
        query = dict(parse_qsl(parts.query))
        self.requests.append({"path": parts.path, "query": query})
        if parts.path == "/issue_statuses.json":
            return 200, json.dumps({"issue_statuses": MINI_STATUSES}).encode()
        if parts.path == "/enumerations/issue_priorities.json":
            return 200, json.dumps({"issue_priorities": []}).encode()
        if parts.path.startswith("/issues/"):
            return 200, json.dumps({"issue": {"journals": []}}).encode()
        if parts.path != "/issues.json":
            return 404, b"{}"
        found = list(self.issues.values())
        if "project_id" in query:
            found = [i for i in found if self.projects[i["id"]] == query["project_id"]]
        if "issue_id" in query:
            wanted = {int(x) for x in query["issue_id"].split(",")}
            found = [i for i in found if i["id"] in wanted]
        status = query.get("status_id", "open")
        if status == "open":
            found = [i for i in found if i["status"]["id"] not in MINI_CLOSED]
        elif status == "closed":
            found = [i for i in found if i["status"]["id"] in MINI_CLOSED]
        if "updated_on" in query:
            since = query["updated_on"].removeprefix(">=")
            found = [i for i in found if i["updated_on"] >= since]
        if query.get("sort") == "updated_on:desc":
            found.sort(key=lambda i: i["updated_on"], reverse=True)
        else:
            found.sort(key=lambda i: i["id"])
        offset, limit = int(query.get("offset", 0)), int(query.get("limit", 25))
        return 200, json.dumps({"issues": found[offset:offset + limit], "total_count": len(found)}).encode()

    def issue_pages(self) -> int:
        """全件の一覧のページ（重いリクエスト）を読んだ回数"""
        return sum(1 for r in self.requests if r["path"] == "/issues.json" and r["query"].get("status_id") == "open")

    def take(self) -> list[dict]:
        taken, self.requests = self.requests, []
        return taken


