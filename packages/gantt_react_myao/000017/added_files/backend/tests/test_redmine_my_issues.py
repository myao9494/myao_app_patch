"""
Redmine の「自分のチケット」の取り込みのテスト。偽の Redmine（tests/test_redmine.py の FakeRedmine）に、
担当者での絞り込み（assigned_to_id=me・status_id=open / *）を足して答えさせる。

仕様（docs/SPECIFICATION.md 5.5「自分のチケットの取り込み」）:
- 一覧は API キーの本人が担当のチケットだけ。既定は未完了だけ、include_closed で終了したものも出す
- 取り込むと、最上位のプロジェクト「Redmine の自分のチケット」の下にタスクを作ってつなぐ（題名・開始日・期日・進捗・memo）
- 取り込んだ直後の同期には違いが出ない。そのあと Redmine で変えたら「Redmine で変更」として出る
- 取り込み済みのチケットは二重に取り込まない。置き場所のプロジェクトは使い回し、消されていたら作り直す
- つながりにはステータスの名前を控え、GET /api/tasks で返す（同期で読み直したら書き直す）
"""
import httpx
import pytest

from database import SessionLocal as database_session
from models import Task as TaskModel
from services import redmine
from tests.test_redmine import FakeRedmine

ME = 7
OTHER = 8


class FakeRedmineWithAssignees(FakeRedmine):
    """FakeRedmine に、担当者・ステータスでの一覧の絞り込みを足したもの。"""

    def __init__(self):
        super().__init__()
        self.progress_status = {"id": 2, "name": "進行中", "is_closed": False}

    def add_issue(self, issue_id, subject, assignee=ME, status=None, **fields):
        issue = {
            "id": issue_id,
            "project": {"id": 1, "name": "アルファ"},
            "subject": subject,
            "description": fields.pop("description", ""),
            "start_date": fields.pop("start_date", None),
            "due_date": fields.pop("due_date", None),
            "done_ratio": fields.pop("done_ratio", 0),
            "status": dict(status or self.open_status),
            "assigned_to": {"id": assignee, "name": "someone"},
            "tracker": {"id": 3, "name": "タスク"},
        }
        issue.update(fields)
        self.issues[issue_id] = issue
        return issue

    def handler(self, request: httpx.Request) -> httpx.Response:
        params = request.url.params
        if request.method == "GET" and request.url.path == "/issues.json" and "assigned_to_id" in params:
            self.requests.append((request.method, request.url.path, dict(params)))
            if request.headers.get("X-Redmine-API-Key") != self.api_key:
                return httpx.Response(401)
            assert params["assigned_to_id"] == "me"
            found = [issue for issue in self.issues.values() if (issue.get("assigned_to") or {}).get("id") == ME]
            if params.get("status_id", "open") == "open":
                found = [issue for issue in found if not issue["status"]["is_closed"]]
            found.sort(key=lambda issue: (issue.get("due_date") or "9999", issue["id"]))
            offset = int(params.get("offset", 0))
            limit = int(params.get("limit", 25))
            return httpx.Response(200, json={"issues": found[offset:offset + limit], "total_count": len(found)})
        return super().handler(request)


@pytest.fixture
def fake(client):
    server = FakeRedmineWithAssignees()
    redmine.set_transport(httpx.MockTransport(server.handler))
    response = client.put("/api/redmine/settings", json={
        "url": "https://redmine.example.com/",
        "api_key": "secret",
        "projects": [{"id": 1, "identifier": "alpha", "name": "アルファ"}],
    })
    assert response.status_code == 200
    yield server
    redmine.set_transport(None)


def my_issues(client, include_closed=False):
    response = client.get("/api/redmine/my-issues", params={"include_closed": include_closed})
    assert response.status_code == 200, response.text
    return response.json()


def import_issues(client, issue_ids):
    response = client.post("/api/redmine/my-issues/import", json={"issue_ids": issue_ids})
    assert response.status_code == 200, response.text
    return response.json()


def sync_items(client):
    response = client.get("/api/redmine/sync")
    assert response.status_code == 200, response.text
    return {(item["task_id"], item["field"]): item for item in response.json()["items"]}


def test_lists_only_my_open_issues_by_default(client, fake):
    fake.add_issue(1, "自分の未完了", due_date="2026-12-20")
    fake.add_issue(2, "自分の完了", status=fake.closed_status)
    fake.add_issue(3, "ほかの人の", assignee=OTHER)
    fake.add_issue(4, "自分の進行中", status=fake.progress_status, due_date="2026-12-18")

    data = my_issues(client)
    assert data["user_name"] == "山田 太郎"
    # 期日の早い順
    assert [issue["issue_id"] for issue in data["issues"]] == [4, 1]
    first = data["issues"][0]
    assert first["status_name"] == "進行中"
    assert first["is_closed"] is False
    assert first["url"] == "https://redmine.example.com/issues/4"
    assert first["project_name"] == "アルファ"
    assert first["task_id"] is None

    with_closed = my_issues(client, include_closed=True)
    assert {issue["issue_id"] for issue in with_closed["issues"]} == {1, 2, 4}
    closed = next(issue for issue in with_closed["issues"] if issue["issue_id"] == 2)
    assert closed["is_closed"] is True


def test_list_reads_every_page(client, fake):
    for issue_id in range(1, 131):
        fake.add_issue(issue_id, f"チケット{issue_id}")
    assert len(my_issues(client)["issues"]) == 130


def test_import_creates_tasks_under_my_issues_project(client, fake):
    fake.add_issue(
        10, "設計レビュー", status=fake.progress_status,
        start_date="2026-12-01", due_date="2026-12-05", done_ratio=40, description="レビューの準備",
    )
    fake.add_issue(11, "日付の無いチケット")
    fake.add_issue(12, "終わったチケット", status=fake.closed_status, start_date="2026-11-01", due_date="2026-11-02", done_ratio=80)

    result = import_issues(client, [11, 10, 12])
    assert result["skipped"] == 0
    assert [ref["issue_id"] for ref in result["imported"]] == [10, 11, 12]
    parent_id = result["parent_task_id"]

    data = client.get("/api/tasks").json()
    tasks = {task["id"]: task for task in data["tasks"]}
    parent = tasks[parent_id]
    assert parent["text"] == "Redmine の自分のチケット"
    assert parent["kind_task"] == 2
    assert parent["parent"] == 0

    by_issue = {ref["issue_id"]: ref for ref in data["redmine_issues"]}
    review = tasks[by_issue[10]["task_id"]]
    assert review["text"] == "設計レビュー"
    assert review["parent"] == parent_id
    assert review["start_date"].startswith("2026-12-01")
    assert review["end_date"].startswith("2026-12-06")  # 終了日は最終日の翌日で持つ
    assert review["progress"] == pytest.approx(0.4)
    assert review["memo"] == "レビューの準備"
    assert by_issue[10]["status_name"] == "進行中"
    assert by_issue[10]["project_id"] == 1

    # 終了したチケットは 100%
    assert tasks[by_issue[12]["task_id"]]["progress"] == pytest.approx(1.0)
    assert by_issue[12]["status_name"] == "終了"
    # 番号の順に並ぶ
    children = sorted((task for task in tasks.values() if task["parent"] == parent_id), key=lambda task: task["sortorder"])
    assert [task["text"] for task in children] == ["設計レビュー", "日付の無いチケット", "終わったチケット"]
    # プロジェクトの期間は取り込んだチケットを含む
    assert parent["start_date"][:10] <= "2026-11-01" and parent["end_date"][:10] >= "2026-12-06"

    # 取り込んだ直後は違いが出ない（日付の無いチケットも）
    assert sync_items(client) == {}


def test_imported_issue_follows_the_normal_sync(client, fake):
    fake.add_issue(20, "取り込むチケット", start_date="2026-12-01", due_date="2026-12-03")
    task_id = import_issues(client, [20])["imported"][0]["task_id"]

    # Redmine で期日とステータスを変える
    fake.issues[20]["due_date"] = "2026-12-10"
    fake.issues[20]["status"] = dict(fake.progress_status)
    items = sync_items(client)
    assert items[(task_id, "due_date")]["state"] == "redmine"
    # 比べたときにステータスの名前も書き直す
    refs = {ref["task_id"]: ref for ref in client.get("/api/tasks").json()["redmine_issues"]}
    assert refs[task_id]["status_name"] == "進行中"

    # 取り込む
    response = client.post("/api/redmine/sync", json={"items": [{"task_id": task_id, "field": "due_date", "action": "pull"}]})
    assert response.status_code == 200, response.text
    assert client.get(f"/api/tasks/{task_id}").json()["end_date"].startswith("2026-12-11")

    # アプリで題名を変えると「アプリで変更」になり、送れる
    client.put(f"/api/tasks/{task_id}", json={"text": "名前を変えた"})
    items = sync_items(client)
    assert items[(task_id, "subject")]["state"] == "app"
    client.post("/api/redmine/sync", json={"items": [{"task_id": task_id, "field": "subject", "action": "push"}]})
    assert fake.issues[20]["subject"] == "名前を変えた"


def test_already_linked_issues_are_marked_and_not_imported_twice(client, fake):
    fake.add_issue(30, "一度目")
    fake.add_issue(31, "二度目")
    first = import_issues(client, [30])
    task_id = first["imported"][0]["task_id"]

    listed = {issue["issue_id"]: issue for issue in my_issues(client)["issues"]}
    assert listed[30]["task_id"] == task_id
    assert listed[31]["task_id"] is None

    second = import_issues(client, [30, 31, 999])  # 999 は見つからない
    assert [ref["issue_id"] for ref in second["imported"]] == [31]
    assert second["skipped"] == 2
    # 同じプロジェクトを使い回す
    assert second["parent_task_id"] == first["parent_task_id"]
    tasks = client.get("/api/tasks").json()["tasks"]
    assert sum(1 for task in tasks if task["text"] == "Redmine の自分のチケット") == 1


def test_import_recreates_project_after_it_was_deleted(client, fake):
    fake.add_issue(40, "前のチケット")
    fake.add_issue(41, "あとのチケット")
    first = import_issues(client, [40])
    with database_session() as db:
        db.delete(db.get(TaskModel, first["parent_task_id"]))
        db.commit()

    second = import_issues(client, [41])
    assert second["parent_task_id"] != first["parent_task_id"]
    parent = client.get(f"/api/tasks/{second['parent_task_id']}").json()
    assert parent["text"] == "Redmine の自分のチケット"


def test_import_with_nothing_new_changes_nothing(client, fake):
    assert import_issues(client, []) == {"imported": [], "skipped": 0, "parent_task_id": None}
    tasks = client.get("/api/tasks").json()["tasks"]
    assert not any(task["text"] == "Redmine の自分のチケット" for task in tasks)


def test_my_issues_reports_wrong_api_key(client, fake):
    fake.api_key = "other"
    response = client.get("/api/redmine/my-issues")
    assert response.status_code in (400, 401, 502)
    assert response.json()["detail"]


def test_registering_a_task_remembers_status(client, fake):
    task = client.post("/api/tasks", json={
        "text": "登録するタスク", "start_date": "2026-12-01 00:00:00", "end_date": "2026-12-02 00:00:00",
    }).json()
    response = client.post("/api/redmine/issues", json={"task_id": task["id"], "project_id": 1})
    assert response.status_code == 200, response.text
    assert response.json()["registered"][0]["status_name"] == "新規"
