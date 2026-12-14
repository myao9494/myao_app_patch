"""
Redmine 同期の「親チケット」のテスト。偽の Redmine（tests/test_redmine.py の FakeRedmine）を使う。

仕様（docs/SPECIFICATION.md 5.5「親チケット」）:
- アプリでいちばん近い登録済みの祖先があれば、そのチケットを親として比べる。ガントでタスクを移すと「アプリで変更」になり、
  送ると Redmine の親チケットが変わる（勝手には送らない）
- 祖先のチケットが別のプロジェクトなら、送るとプロジェクトも祖先のものに移す（そのことを同期の画面に出す）
- 登録済みの祖先が無ければ比べない（Redmine の親はそのまま）
- Redmine で親を変えても、ガントのタスクは動かさない（取り込めない。「このままにする」は選べる）
- 親を控えていない古いつながりは、どちらで変わったか分からないので「両方で変更」にして選んでもらう
"""
import json

import httpx
import pytest

from database import SessionLocal as database_session
from models import RedmineIssue as RedmineIssueModel
from services import redmine
from tests.test_redmine import FakeRedmine
from tests.test_redmine_my_issues import FakeRedmineWithAssignees


@pytest.fixture
def fake(client):
    server = FakeRedmineWithAssignees()
    redmine.set_transport(httpx.MockTransport(server.handler))
    response = client.put("/api/redmine/settings", json={
        "url": "https://redmine.example.com/",
        "api_key": "secret",
        "projects": [{"id": 1, "identifier": "alpha", "name": "アルファ"}, {"id": 2, "identifier": "beta", "name": "ベータ"}],
    })
    assert response.status_code == 200
    yield server
    redmine.set_transport(None)


def make_task(client, text, parent=0, kind_task=1):
    response = client.post("/api/tasks", json={
        "text": text, "start_date": "2026-12-01 00:00:00", "end_date": "2026-12-03 00:00:00",
        "parent": parent, "kind_task": kind_task,
    })
    assert response.status_code == 200, response.text
    return response.json()["id"]


def register(client, task_id, project_id=1):
    response = client.post("/api/redmine/issues", json={"task_id": task_id, "project_id": project_id})
    assert response.status_code == 200, response.text
    return response.json()["registered"][0]["issue_id"]


def move(client, task_id, parent_id):
    response = client.put(f"/api/tasks/{task_id}", json={"parent": parent_id})
    assert response.status_code == 200, response.text


def sync_items(client):
    response = client.get("/api/redmine/sync")
    assert response.status_code == 200, response.text
    return {(item["task_id"], item["field"]): item for item in response.json()["items"]}


def apply(client, task_id, field, action):
    response = client.post("/api/redmine/sync", json={"items": [{"task_id": task_id, "field": field, "action": action}]})
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
def two_projects(client, fake):
    """登録済みのプロジェクト P1（#A）・P2（#B）と、P1 の下の登録済みのタスク T（#C、親 #A）。"""
    p1 = make_task(client, "P1", kind_task=2)
    p2 = make_task(client, "P2", kind_task=2)
    a = register(client, p1)
    b = register(client, p2)
    t = make_task(client, "T", parent=p1)
    c = register(client, t)
    assert fake.issues[c]["parent"] == {"id": a}
    return {"p1": p1, "p2": p2, "t": t, "a": a, "b": b, "c": c}


def test_registered_tasks_have_no_parent_difference(client, two_projects):
    assert sync_items(client) == {}


def test_moving_a_task_shows_parent_change_and_push_changes_parent(client, fake, two_projects):
    ids = two_projects
    move(client, ids["t"], ids["p2"])

    items = sync_items(client)
    item = items[(ids["t"], "parent")]
    assert item["state"] == "app"
    assert item["label"] == "親チケット"
    assert item["app_display"] == f"#{ids['b']} P2"
    assert item["redmine_display"] == f"#{ids['a']} P1"
    assert item["can_pull"] is False
    assert item["can_push"] is True
    assert "プロジェクトへ移します" not in item["note"]  # 同じプロジェクト
    # 送るまでは Redmine を変えない
    assert fake.issues[ids["c"]]["parent"] == {"id": ids["a"]}

    result = apply(client, ids["t"], "parent", "push")
    assert result["pushed"] == 1 and result["errors"] == []
    assert fake.issues[ids["c"]]["parent"] == {"id": ids["b"]}
    assert fake.issues[ids["c"]]["project"]["id"] == 1
    assert sync_items(client) == {}


def test_parent_in_another_project_moves_the_issue_too(client, fake, two_projects):
    ids = two_projects
    q = make_task(client, "Q（ベータ）", kind_task=2)
    d = register(client, q, project_id=2)
    move(client, ids["t"], q)

    item = sync_items(client)[(ids["t"], "parent")]
    assert "送ると、親チケットのプロジェクトへ移します（アルファ → ベータ）" in item["note"]

    result = apply(client, ids["t"], "parent", "push")
    assert result["errors"] == []
    issue = fake.issues[ids["c"]]
    assert issue["parent"] == {"id": d}
    assert issue["project"]["id"] == 2
    put = [body for method, path, body in fake.requests if method == "PUT" and path == f"/issues/{ids['c']}.json"][-1]
    assert put["issue"]["parent_issue_id"] == d and put["issue"]["project_id"] == 2
    # つながりのプロジェクトも書き直す
    refs = {ref["task_id"]: ref for ref in client.get("/api/tasks").json()["redmine_issues"]}
    assert refs[ids["t"]]["project_id"] == 2
    assert sync_items(client) == {}


def test_without_registered_ancestor_parent_is_not_compared(client, fake, two_projects):
    ids = two_projects
    folder = make_task(client, "登録していないフォルダ", kind_task=2)
    move(client, ids["t"], folder)

    assert (ids["t"], "parent") not in sync_items(client)
    # Redmine の親は外さない
    assert fake.issues[ids["c"]]["parent"] == {"id": ids["a"]}


def test_imported_issue_moved_under_registered_task_can_get_a_parent(client, fake, two_projects):
    ids = two_projects
    fake.add_issue(300, "取り込んだチケット", start_date="2026-12-01", due_date="2026-12-02")
    imported = client.post("/api/redmine/my-issues/import", json={"issue_ids": [300]}).json()
    task_id = imported["imported"][0]["task_id"]
    assert sync_items(client) == {}

    move(client, task_id, ids["p1"])
    item = sync_items(client)[(task_id, "parent")]
    assert item["state"] == "app"
    assert item["redmine_display"] == "（なし）"
    apply(client, task_id, "parent", "push")
    assert fake.issues[300]["parent"] == {"id": ids["a"]}


def test_parent_changed_in_redmine_is_shown_but_not_pulled(client, fake, two_projects):
    ids = two_projects
    fake.issues[ids["c"]]["parent"] = {"id": ids["b"]}

    item = sync_items(client)[(ids["t"], "parent")]
    assert item["state"] == "redmine"
    assert item["can_pull"] is False
    # 取り込みを頼まれても、タスクは動かさない
    result = apply(client, ids["t"], "parent", "pull")
    assert result["pulled"] == 0
    assert client.get(f"/api/tasks/{ids['t']}").json()["parent"] == ids["p1"]
    # 「このままにする」で出なくなる
    apply(client, ids["t"], "parent", "accept")
    assert (ids["t"], "parent") not in sync_items(client)


def test_old_link_without_parent_snapshot_asks_which_side(client, fake, two_projects):
    ids = two_projects
    with database_session() as db:
        link = db.get(RedmineIssueModel, ids["t"])
        data = json.loads(link.snapshot)
        data["app"].pop("parent")
        data["redmine"].pop("parent")
        link.snapshot = json.dumps(data)
        db.commit()
    # 親がそろっていれば出さない
    assert (ids["t"], "parent") not in sync_items(client)

    move(client, ids["t"], ids["p2"])
    item = sync_items(client)[(ids["t"], "parent")]
    assert item["state"] == "conflict"
    assert "控えていない" in item["note"]


def test_rejected_parent_is_reported(client, fake, two_projects):
    ids = two_projects
    move(client, ids["t"], ids["p2"])
    del fake.issues[ids["b"]]  # 親にしたいチケットが Redmine で消えた

    item = sync_items(client)[(ids["t"], "parent")]
    assert item["app_display"] == f"#{ids['b']}"  # 題名は読めない
    result = apply(client, ids["t"], "parent", "push")
    assert result["pushed"] == 0
    assert result["errors"] and "親チケット" in result["errors"][0]
    assert fake.issues[ids["c"]]["parent"] == {"id": ids["a"]}
    # 送れなかったので、次の同期でもまた出す
    assert (ids["t"], "parent") in sync_items(client)


def test_fake_redmine_rejects_parent_in_another_project():
    """偽の Redmine も本物の既定と同じく、別のプロジェクトのチケットを親にできないこと（テストの前提）。"""
    server = FakeRedmine()
    server.issues[1] = {"id": 1, "project": {"id": 1}, "subject": "a", "status": server.open_status}
    server.issues[2] = {"id": 2, "project": {"id": 2}, "subject": "b", "status": server.open_status}
    request = httpx.Request(
        "PUT", "https://r/issues/1.json", headers={"X-Redmine-API-Key": "secret"},
        json={"issue": {"parent_issue_id": 2}},
    )
    assert server.handler(request).status_code == 422
