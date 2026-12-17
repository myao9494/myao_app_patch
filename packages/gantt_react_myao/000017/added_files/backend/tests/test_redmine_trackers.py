"""
同期の対象にするトラッカー（設定の sync_trackers）と、プロジェクトをユニットで登録するテスト

仕様:
- sync_trackers は既定で「タスク」「ユニット」。設定で選び直せる（重なり・空白は取り除く）
- 「自分のチケット」の一覧は、選んだトラッカーのチケットだけを出す（何も選ばなければすべて）。トラッカー名も返す
- プロジェクト（kind_task=2）を登録するときはトラッカー「ユニット」、ほかは設定の登録するトラッカー（タスク）。
  Redmine に「ユニット」が無ければ、設定の登録するトラッカーにする
"""
import httpx
import pytest

from services import redmine
from tests.test_redmine_my_issues import FakeRedmineWithAssignees, my_issues

TASK = {"id": 3, "name": "タスク"}
UNIT = {"id": 4, "name": "ユニット"}
BUG = {"id": 1, "name": "バグ"}


class FakeRedmineWithTrackers(FakeRedmineWithAssignees):
    def __init__(self, trackers=(TASK, UNIT, BUG)):
        super().__init__()
        self.tracker_list = list(trackers)

    def handler(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/trackers.json":
            self.requests.append((request.method, request.url.path, None))
            return httpx.Response(200, json={"trackers": self.tracker_list})
        return super().handler(request)


def _use(client, server, **settings):
    redmine.set_transport(httpx.MockTransport(server.handler))
    response = client.put("/api/redmine/settings", json={
        "url": "https://redmine.example.com/",
        "api_key": "secret",
        "projects": [{"id": 1, "identifier": "alpha", "name": "アルファ"}],
        "tracker_id": 3,
        **settings,
    })
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
def fake(client):
    server = FakeRedmineWithTrackers()
    _use(client, server)
    yield server
    redmine.set_transport(None)


def test_sync_trackers_default_and_update(client, fake):
    assert client.get("/api/redmine/settings").json()["sync_trackers"] == ["タスク", "ユニット"]
    saved = client.put("/api/redmine/settings", json={"sync_trackers": [" バグ ", "タスク", "バグ", ""]}).json()
    assert saved["sync_trackers"] == ["バグ", "タスク"]
    # 送らなければ今のまま
    assert client.put("/api/redmine/settings", json={"auto_check_minutes": 5}).json()["sync_trackers"] == ["バグ", "タスク"]
    assert client.put("/api/redmine/settings", json={"sync_trackers": []}).json()["sync_trackers"] == []


def test_my_issues_lists_only_selected_trackers(client, fake):
    fake.add_issue(1, "タスクのチケット", tracker=TASK)
    fake.add_issue(2, "ユニットのチケット", tracker=UNIT)
    fake.add_issue(3, "バグのチケット", tracker=BUG)

    issues = my_issues(client)["issues"]
    assert [(issue["issue_id"], issue["tracker_name"]) for issue in issues] == [(1, "タスク"), (2, "ユニット")]

    client.put("/api/redmine/settings", json={"sync_trackers": ["バグ"]})
    assert [issue["issue_id"] for issue in my_issues(client)["issues"]] == [3]

    # 何も選ばなければすべて
    client.put("/api/redmine/settings", json={"sync_trackers": []})
    assert [issue["issue_id"] for issue in my_issues(client)["issues"]] == [1, 2, 3]


def register(client, task_id, project_id=None, with_children=False):
    response = client.post(
        "/api/redmine/issues", json={"task_id": task_id, "project_id": project_id, "with_children": with_children}
    )
    assert response.status_code == 200, response.text
    return response.json()["registered"]


def test_project_is_registered_as_unit_and_tasks_as_task(client, fake, create_task):
    project = create_task("プロジェクト", kind_task=2)
    task = create_task("作業", parent=project["id"])
    sub_project = create_task("中のプロジェクト", parent=project["id"], kind_task=2)
    registered = register(client, project["id"], 1, with_children=True)
    by_task = {item["task_id"]: fake.issues[item["issue_id"]] for item in registered}
    assert by_task[project["id"]]["tracker_id"] == UNIT["id"]
    assert by_task[sub_project["id"]]["tracker_id"] == UNIT["id"]
    assert by_task[task["id"]]["tracker_id"] == TASK["id"]
    # トラッカーの一覧は1回の登録で1度だけ読む
    assert [path for _, path, _ in fake.requests].count("/trackers.json") == 1


def test_project_falls_back_to_registration_tracker_without_unit(client, create_task):
    server = FakeRedmineWithTrackers(trackers=(TASK, BUG))
    _use(client, server)
    try:
        project = create_task("プロジェクト", kind_task=2)
        registered = register(client, project["id"], 1)
        assert server.issues[registered[0]["issue_id"]]["tracker_id"] == TASK["id"]
    finally:
        redmine.set_transport(None)
