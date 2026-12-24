"""
Redmine 連携のテスト。Redmine の代わりに、メモリ上の偽の Redmine（httpx.MockTransport）に答えさせる。
"""
import json
import re

import httpx
import pytest

from models import RedmineIssue as RedmineIssueModel
from database import SessionLocal as database_session
from services import redmine


class FakeRedmine:
    """
    Redmine の REST API のうち、連携で使う所だけをまねる。
    既定の設定と同じく、親チケットの開始日・期日・進捗率は子から計算する（derived）。
    """

    def __init__(self):
        self.issues: dict[int, dict] = {}
        self.next_id = 100
        self.requests: list[tuple[str, str, dict | None]] = []
        self.api_key = "secret"
        self.closed_status = {"id": 5, "name": "終了", "is_closed": True}
        self.open_status = {"id": 1, "name": "新規", "is_closed": False}
        self.project_names = {1: "アルファ", 2: "ベータ"}

    def handler(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content) if request.content else None
        self.requests.append((request.method, request.url.path, body))
        if request.headers.get("X-Redmine-API-Key") != self.api_key:
            return httpx.Response(401)
        path = request.url.path
        if path == "/users/current.json":
            return httpx.Response(200, json={"user": {"id": 7, "login": "me", "firstname": "太郎", "lastname": "山田"}})
        if path == "/projects.json":
            return httpx.Response(200, json={
                "projects": [{"id": 1, "identifier": "alpha", "name": "アルファ"}, {"id": 2, "identifier": "beta", "name": "ベータ"}],
                "total_count": 2,
            })
        if path == "/issue_statuses.json":
            return httpx.Response(200, json={"issue_statuses": [self.open_status, self.closed_status]})
        if path == "/trackers.json":
            return httpx.Response(200, json={"trackers": [{"id": 3, "name": "タスク"}]})
        if path == "/issues.json" and request.method == "POST":
            fields = body["issue"]
            if not fields.get("subject"):
                return httpx.Response(422, json={"errors": ["題名を入力してください"]})
            issue_id = self.next_id
            self.next_id += 1
            parent_id = fields.get("parent_issue_id")
            project_id = self.issues[parent_id]["project"]["id"] if parent_id else fields["project_id"]
            self.issues[issue_id] = {
                "id": issue_id,
                "project": {"id": project_id, "name": self.project_names.get(project_id, "p")},
                "subject": fields["subject"],
                "description": fields.get("description", ""),
                "start_date": fields.get("start_date"),
                "due_date": fields.get("due_date"),
                "done_ratio": fields.get("done_ratio", 0),
                "status": dict(self.open_status),
                **({"parent": {"id": parent_id}} if parent_id else {}),
                "assigned_to_id": fields.get("assigned_to_id"),
                "tracker_id": fields.get("tracker_id"),
            }
            if fields.get("status_id"):
                self.issues[issue_id]["status"] = dict(self.closed_status if fields["status_id"] == 5 else self.open_status)
            self.derive_parent(parent_id)
            return httpx.Response(201, json={"issue": self.issues[issue_id]})
        if path == "/issues.json":
            params = request.url.params
            if "parent_id" in params:
                parents = {int(value) for value in params["parent_id"].split(",") if value}
                found = [issue for issue in self.issues.values() if (issue.get("parent") or {}).get("id") in parents]
                offset = int(params.get("offset", 0))
                return httpx.Response(200, json={"issues": found[offset:offset + 100], "total_count": len(found)})
            ids = [int(value) for value in params.get("issue_id", "").split(",") if value]
            return httpx.Response(200, json={"issues": [self.issues[i] for i in ids if i in self.issues]})
        match = re.fullmatch(r"/issues/(\d+)\.json", path)
        if match:
            issue = self.issues.get(int(match.group(1)))
            if issue is None:
                return httpx.Response(404)
            if request.method == "PUT":
                fields = dict(body["issue"])
                if "status_id" in fields:
                    status_id = fields.pop("status_id")
                    issue["status"] = dict(self.closed_status if status_id == 5 else self.open_status)
                old_parent_id = (issue.get("parent") or {}).get("id")
                project_id = fields.pop("project_id", issue["project"]["id"])
                parent_id = fields.pop("parent_issue_id", old_parent_id) or None
                if parent_id is not None:
                    parent = self.issues.get(parent_id)
                    # Redmine の既定（別のプロジェクトのチケットは親にできない）
                    if parent is None or parent["project"]["id"] != project_id:
                        return httpx.Response(422, json={"errors": ["親チケットは無効です"]})
                if project_id != issue["project"]["id"]:
                    issue["project"] = {"id": project_id, "name": self.project_names.get(project_id, "p")}
                if parent_id is None:
                    issue.pop("parent", None)
                else:
                    issue["parent"] = {"id": parent_id}
                if self.children_of(issue["id"]):
                    for name in ("start_date", "due_date", "done_ratio"):
                        fields.pop(name, None)  # 子から計算する項目は変えられない
                issue.update(fields)
                self.derive_parent(old_parent_id)
                self.derive_parent(parent_id)
                return httpx.Response(204)
            return httpx.Response(200, json={"issue": issue})
        return httpx.Response(404)


    def children_of(self, issue_id):
        return [issue for issue in self.issues.values() if (issue.get("parent") or {}).get("id") == issue_id]

    def derive_parent(self, parent_id):
        """親チケットの開始日・期日・進捗率を子から計算し直す（祖先へもたどる）。"""
        while parent_id:
            parent = self.issues[parent_id]
            children = self.children_of(parent_id)
            if not children:
                # 子がいなくなった親は、計算した値をそのまま残す（本物の Redmine と同じ）
                parent_id = (parent.get("parent") or {}).get("id")
                continue
            starts = [child["start_date"] for child in children if child.get("start_date")]
            dues = [child["due_date"] for child in children if child.get("due_date")]
            parent["start_date"] = min(starts) if starts else None
            parent["due_date"] = max(dues) if dues else None
            parent["done_ratio"] = round(sum(child.get("done_ratio") or 0 for child in children) / len(children))
            parent_id = (parent.get("parent") or {}).get("id")


@pytest.fixture
def fake(client):
    server = FakeRedmine()
    redmine.set_transport(httpx.MockTransport(server.handler))
    response = client.put("/api/redmine/settings", json={
        "url": "https://redmine.example.com/",
        "api_key": "secret",
        "projects": [{"id": 1, "identifier": "alpha", "name": "アルファ"}],
        "tracker_id": 3,
    })
    assert response.status_code == 200
    yield server
    redmine.set_transport(None)


def register(client, task_id, project_id=None, with_children=False):
    return client.post("/api/redmine/issues", json={"task_id": task_id, "project_id": project_id, "with_children": with_children})


def sync_items(client):
    response = client.get("/api/redmine/sync")
    assert response.status_code == 200, response.text
    return {(item["task_id"], item["field"]): item for item in response.json()["items"]}


# --- 設定 ---

def test_settings_do_not_return_api_key(client):
    response = client.put("/api/redmine/settings", json={"url": "https://r.example.com", "api_key": "k"})
    assert response.json()["has_api_key"] is True
    assert "api_key" not in response.json()
    # api_key を省いたら今のまま、空文字なら消す
    client.put("/api/redmine/settings", json={"auto_check_minutes": 0})
    assert client.get("/api/redmine/settings").json()["has_api_key"] is True
    assert client.get("/api/redmine/settings").json()["auto_check_minutes"] == 0
    client.put("/api/redmine/settings", json={"api_key": ""})
    assert client.get("/api/redmine/settings").json()["has_api_key"] is False


def test_changing_url_drops_saved_api_key(client):
    """URL を変えたら、前の Redmine 用に保存した API キーは使わない（もう一度入れてもらう）"""
    client.put("/api/redmine/settings", json={"url": "https://r.example.com", "api_key": "k"})
    data = client.put("/api/redmine/settings", json={"url": "https://other.example.com"}).json()
    assert data["url"] == "https://other.example.com"
    assert data["has_api_key"] is False
    with database_session() as db:
        assert redmine.load_settings(db).api_key == ""
        assert redmine.load_stored_settings(db).api_key == ""
    # 同じ URL を保存し直すだけ（末尾の / の違いも）なら消さない
    client.put("/api/redmine/settings", json={"url": "https://other.example.com", "api_key": "k2"})
    assert client.put("/api/redmine/settings", json={"url": "https://other.example.com/"}).json()["has_api_key"] is True


def test_url_and_key_given_together_keep_new_key(client):
    client.put("/api/redmine/settings", json={"url": "https://r.example.com", "api_key": "k"})
    data = client.put("/api/redmine/settings", json={"url": "https://other.example.com", "api_key": "k2"}).json()
    assert data["has_api_key"] is True
    with database_session() as db:
        assert redmine.load_settings(db).api_key == "k2"


def test_changed_url_does_not_use_environment_api_key(client, monkeypatch):
    """画面で URL を変えたら、環境変数 REDMINE_API_KEY も、キーを入れ直すまで使わない"""
    monkeypatch.setenv("REDMINE_API_KEY", "envkey")
    client.put("/api/redmine/settings", json={"url": "https://r.example.com"})
    with database_session() as db:
        assert redmine.load_settings(db).api_key == "envkey"  # 最初に URL を決めるだけなら使う
    client.put("/api/redmine/settings", json={"url": "https://other.example.com"})
    data = client.get("/api/redmine/settings").json()
    assert data["has_api_key"] is False
    assert data["from_env"]["api_key"] is False  # 画面でキーを入れられるようにする
    with database_session() as db:
        assert redmine.load_settings(db).api_key == ""
    client.put("/api/redmine/settings", json={"api_key": "typed"})
    with database_session() as db:
        assert redmine.load_settings(db).api_key == "typed"  # 入れ直したキーを使う（環境変数のキーは前の Redmine 用）
    client.put("/api/redmine/settings", json={"api_key": ""})
    with database_session() as db:
        assert redmine.load_settings(db).api_key == ""  # 消しても、環境変数のキーには戻らない


def test_environment_url_keeps_environment_api_key(client, monkeypatch):
    """URL もキーも環境変数なら、その組み合わせを信じる（PC の持ち主が決めたもの）"""
    client.put("/api/redmine/settings", json={"url": "https://r.example.com", "api_key": "k"})
    client.put("/api/redmine/settings", json={"url": "https://other.example.com"})
    monkeypatch.setenv("REDMINE_URL", "https://env.example.com")
    monkeypatch.setenv("REDMINE_API_KEY", "envkey")
    with database_session() as db:
        assert redmine.load_settings(db).api_key == "envkey"


def test_connect_to_new_url_does_not_send_saved_api_key(client, fake):
    """接続の確認で別の URL を入れたら、保存したキーをその URL へ送らない（キーを入れてもらう）"""
    response = client.post("/api/redmine/connect", json={"url": "https://other.example.com"})
    assert response.status_code == 400
    assert "API キー" in response.json()["detail"]
    # 同じ URL なら保存したキーで確かめる
    assert client.post("/api/redmine/connect", json={"url": "https://redmine.example.com"}).status_code == 200


def test_settings_saved_before_key_url_keep_working(client):
    """前の版で保存した設定（キーを確かめた URL を持たない）は、そのまま使える"""
    from models import AppSetting

    with database_session() as db:
        db.add(AppSetting(key=redmine.SETTINGS_KEY, value=json.dumps({"url": "https://old.example.com", "api_key": "old"})))
        db.commit()
    assert client.get("/api/redmine/settings").json()["has_api_key"] is True
    client.put("/api/redmine/settings", json={"auto_check_minutes": 2})
    with database_session() as db:
        assert redmine.load_settings(db).api_key == "old"


def test_environment_variables_take_priority_over_saved_settings(client, monkeypatch):
    """excalidraw の WIP ボードと同じ環境変数（REDMINE_URL・REDMINE_API_KEY・REDMINE_VERIFY_SSL）があれば優先する。"""
    client.put("/api/redmine/settings", json={"url": "https://saved.example.com", "api_key": "saved", "verify_ssl": True})
    monkeypatch.setenv("REDMINE_URL", "https://env.example.com/projects/alpha")
    monkeypatch.setenv("REDMINE_API_KEY", " envkey ")
    monkeypatch.setenv("REDMINE_VERIFY_SSL", "0")
    data = client.get("/api/redmine/settings").json()
    assert data["url"] == "https://env.example.com"
    assert data["has_api_key"] is True
    assert data["verify_ssl"] is False
    assert data["from_env"] == {"url": True, "api_key": True, "verify_ssl": True}
    with database_session() as db:
        settings = redmine.load_settings(db)
        assert (settings.url, settings.api_key, settings.verify_ssl) == ("https://env.example.com", "envkey", False)
        # 保存されている値は書き換えない（環境変数を外せば元の設定に戻る）
        stored = redmine.load_stored_settings(db)
        assert (stored.url, stored.api_key, stored.verify_ssl) == ("https://saved.example.com", "saved", True)


def test_saving_other_settings_does_not_store_environment_values(client, monkeypatch):
    client.put("/api/redmine/settings", json={"url": "https://saved.example.com", "api_key": "saved"})
    monkeypatch.setenv("REDMINE_URL", "https://env.example.com")
    monkeypatch.setenv("REDMINE_API_KEY", "envkey")
    client.put("/api/redmine/settings", json={"auto_check_minutes": 3})
    monkeypatch.delenv("REDMINE_URL")
    monkeypatch.delenv("REDMINE_API_KEY")
    data = client.get("/api/redmine/settings").json()
    assert data["url"] == "https://saved.example.com"
    assert data["auto_check_minutes"] == 3
    assert data["from_env"] == {"url": False, "api_key": False, "verify_ssl": False}


def test_empty_environment_variables_fall_back_to_saved_settings(client, monkeypatch):
    client.put("/api/redmine/settings", json={"url": "https://saved.example.com", "api_key": "saved", "verify_ssl": False})
    monkeypatch.setenv("REDMINE_URL", "  ")
    monkeypatch.setenv("REDMINE_API_KEY", "")
    monkeypatch.setenv("REDMINE_VERIFY_SSL", "")
    data = client.get("/api/redmine/settings").json()
    assert (data["url"], data["has_api_key"], data["verify_ssl"]) == ("https://saved.example.com", True, False)
    # REDMINE_VERIFY_SSL は 0 / false / no / off 以外なら確かめる（WIP ボードと同じ）
    monkeypatch.setenv("REDMINE_VERIFY_SSL", "1")
    assert client.get("/api/redmine/settings").json()["verify_ssl"] is True


def test_requests_use_api_key_from_environment(client, fake, monkeypatch):
    fake.api_key = "envkey"
    monkeypatch.setenv("REDMINE_API_KEY", "envkey")
    response = client.post("/api/redmine/connect", json={})
    assert response.status_code == 200, response.text
    assert response.json()["user_name"] == "山田 太郎"


def test_connect_lists_projects_and_trackers(client, fake):
    response = client.post("/api/redmine/connect", json={})
    assert response.status_code == 200
    data = response.json()
    assert data["user_name"] == "山田 太郎"
    assert [p["identifier"] for p in data["projects"]] == ["alpha", "beta"]
    assert data["trackers"] == [{"id": 3, "name": "タスク"}]


def test_page_url_is_normalized_to_redmine_top(client, fake):
    """ブラウザーで開いていた Redmine の画面の URL を貼っても、トップの URL にそろえる。"""
    assert redmine.normalize_url(" https://example.com/redmine/projects/alpha/issues?set_filter=1 ") == "https://example.com/redmine"
    assert redmine.normalize_url("https://example.com/issues/12#note-3") == "https://example.com"
    assert redmine.normalize_url("https://example.com/my/account") == "https://example.com"
    assert redmine.normalize_url("https://example.com/redmine/") == "https://example.com/redmine"
    response = client.post("/api/redmine/connect", json={"url": "https://redmine.example.com/projects/alpha"})
    assert response.status_code == 200
    assert response.json()["url"] == "https://redmine.example.com"
    client.put("/api/redmine/settings", json={"url": "https://redmine.example.com/issues/3"})
    assert client.get("/api/redmine/settings").json()["url"] == "https://redmine.example.com"


def test_connect_with_wrong_key(client, fake):
    response = client.post("/api/redmine/connect", json={"api_key": "wrong"})
    assert response.status_code == 400
    assert "API キー" in response.json()["detail"]


def test_not_configured(client, create_task):
    task = create_task("A")
    response = register(client, task["id"], 1)
    assert response.status_code == 400
    assert "設定" in response.json()["detail"]


# --- 登録 ---

def test_register_top_level_task(client, fake, create_task):
    task = create_task("設計", start_date="2026-12-01 00:00:00", end_date="2026-12-04 00:00:00", progress=0.5, memo="メモ")
    response = register(client, task["id"], 1)
    assert response.status_code == 200, response.text
    ref = response.json()["registered"][0]
    issue = fake.issues[ref["issue_id"]]
    assert issue["subject"] == "設計"
    assert issue["start_date"] == "2026-12-01"
    assert issue["due_date"] == "2026-12-03"  # 終了日は最終日の翌日
    assert issue["done_ratio"] == 50
    assert issue["description"] == "メモ"
    assert issue["assigned_to_id"] == 7
    assert issue["tracker_id"] == 3
    # 取得したデータにつながりが入る
    data = client.get("/api/tasks").json()
    assert data["redmine_issues"] == [{"task_id": task["id"], "issue_id": ref["issue_id"], "project_id": 1, "status_name": "新規"}]
    # もう一度は登録できない
    assert register(client, task["id"], 1).status_code == 409


def test_register_requires_project_without_registered_ancestor(client, fake, create_task):
    task = create_task("A")
    response = register(client, task["id"])
    assert response.status_code == 400
    assert "プロジェクト" in response.json()["detail"]


def test_child_goes_under_nearest_registered_ancestor(client, fake, create_task):
    top = create_task("プロジェクト", kind_task=2)
    middle = create_task("中", parent=top["id"], kind_task=2)
    child = create_task("子", parent=middle["id"])
    top_issue = register(client, top["id"], 2).json()["registered"][0]["issue_id"]
    # 親（中）は未登録 → いちばん近い登録済みの祖先（プロジェクト）の子、そのプロジェクトに作る
    target = client.get(f"/api/redmine/target/{child['id']}").json()
    assert target == {
        "parent_task_id": top["id"], "parent_issue_id": top_issue, "project_id": 2, "is_step": False, "subtree_count": 1,
    }
    response = register(client, child["id"], 1)  # 選んだプロジェクトより、祖先のプロジェクトが優先
    issue = fake.issues[response.json()["registered"][0]["issue_id"]]
    assert issue["parent"] == {"id": top_issue}
    assert issue["project"]["id"] == 2


def test_process_row_steps_go_into_description(client, fake, create_task):
    row = create_task("試作品", start_date="2026-12-01 00:00:00", end_date="2026-12-10 00:00:00", memo="概要")
    step1 = create_task("設計", parent=row["id"], start_date="2026-12-01 00:00:00", end_date="2026-12-03 00:00:00", progress=1)
    step2 = create_task("試作", parent=row["id"], start_date="2026-12-03 00:00:00", end_date="2026-12-10 00:00:00")
    # 工程は登録しない
    assert client.get(f"/api/redmine/target/{step1['id']}").json()["is_step"] is True
    assert register(client, step1["id"], 1).status_code == 400

    issue_id = register(client, row["id"], 1).json()["registered"][0]["issue_id"]
    description = fake.issues[issue_id]["description"]
    assert description == (
        "概要\n\n【工程（ガントチャートと同期）】\n"
        f"* [x] 設計（〜2026-12-02） [g{step1['id']}]\n"
        f"* [ ] 試作（〜2026-12-09） [g{step2['id']}]"
    )
    assert fake.issues[issue_id]["done_ratio"] == 50


def test_register_with_children(client, fake, create_task):
    top = create_task("P", kind_task=2)
    a = create_task("A", parent=top["id"])
    create_task("A-1", parent=a["id"])  # A は工程行になり、A-1 は工程（登録しない）
    b = create_task("B", parent=top["id"], kind_task=2)
    b1 = create_task("B-1", parent=b["id"])
    response = register(client, top["id"], 1, with_children=True)
    assert response.status_code == 200, response.text
    registered = response.json()["registered"]
    assert [item["task_id"] for item in registered] == [top["id"], a["id"], b["id"], b1["id"]]
    issue_of = {item["task_id"]: item["issue_id"] for item in registered}
    assert fake.issues[issue_of[b1["id"]]]["parent"] == {"id": issue_of[b["id"]]}
    assert fake.issues[issue_of[a["id"]]]["parent"] == {"id": issue_of[top["id"]]}
    assert client.get(f"/api/redmine/target/{top['id']}").json()["subtree_count"] == 0
    # もう一度まとめて登録すると、登録済みは飛ばす
    again = register(client, top["id"], 1, with_children=True).json()
    assert again["registered"] == [] and again["skipped"] == 4


# --- つなぐ・外す ---

def test_link_and_unlink_existing_issue(client, fake, create_task):
    fake.issues[55] = {"id": 55, "project": {"id": 2}, "subject": "既存", "description": "", "start_date": None,
                       "due_date": None, "done_ratio": 0, "status": {"id": 1}}
    task = create_task("既存")
    assert client.put(f"/api/redmine/links/{task['id']}", json={"issue_id": 999}).status_code == 404
    response = client.put(f"/api/redmine/links/{task['id']}", json={"issue_id": 55})
    assert response.json() == {"task_id": task["id"], "issue_id": 55, "project_id": 2, "status_name": None}
    # 前回の値が無いので、違う項目は「両方」として出る（古い Redmine: is_closed が無ければステータスの一覧で判定）
    items = sync_items(client)
    assert items[(task["id"], "start_date")]["state"] == "conflict"
    assert items[(task["id"], "start_date")]["note"] == redmine.FIRST_TIME_NOTE
    assert (task["id"], "subject") not in items  # 同じ値は出さない
    assert client.delete(f"/api/redmine/links/{task['id']}").status_code == 200
    assert client.get("/api/tasks").json()["redmine_issues"] == []


# --- 同期 ---

def test_sync_detects_changes_on_each_side(client, fake, create_task):
    task = create_task("設計", start_date="2026-12-01 00:00:00", end_date="2026-12-04 00:00:00")
    issue_id = register(client, task["id"], 1).json()["registered"][0]["issue_id"]
    assert sync_items(client) == {}

    fake.issues[issue_id]["subject"] = "設計（改）"
    client.put(f"/api/tasks/{task['id']}", json={"memo": "アプリで書いた"})
    fake.issues[issue_id]["due_date"] = "2026-12-05"
    client.put(f"/api/tasks/{task['id']}", json={"end_date": "2026-12-08 00:00:00"})
    items = sync_items(client)
    assert items[(task["id"], "subject")]["state"] == "redmine"
    assert items[(task["id"], "subject")]["redmine_display"] == "設計（改）"
    assert items[(task["id"], "memo")]["state"] == "app"
    assert items[(task["id"], "due_date")]["state"] == "conflict"

    response = client.post("/api/redmine/sync", json={"items": [
        {"task_id": task["id"], "field": "subject", "action": "pull"},
        {"task_id": task["id"], "field": "memo", "action": "push"},
        {"task_id": task["id"], "field": "due_date", "action": "pull"},
    ]})
    assert response.status_code == 200, response.text
    assert response.json() == {"pulled": 2, "pushed": 1, "accepted": 0, "unlinked": 0, "errors": []}
    updated = client.get(f"/api/tasks/{task['id']}").json()
    assert updated["text"] == "設計（改）"
    assert updated["end_date"] == "2026-12-06 00:00:00"
    assert fake.issues[issue_id]["description"] == "アプリで書いた"
    assert sync_items(client) == {}


def test_accept_keeps_difference_until_it_changes_again(client, fake, create_task):
    task = create_task("A", start_date="2026-12-01 00:00:00", end_date="2026-12-04 00:00:00")
    issue_id = register(client, task["id"], 1).json()["registered"][0]["issue_id"]
    fake.issues[issue_id]["start_date"] = "2026-11-28"  # 親のチケットの期間が子から決まる設定など
    assert sync_items(client)[(task["id"], "start_date")]["state"] == "redmine"
    client.post("/api/redmine/sync", json={"items": [{"task_id": task["id"], "field": "start_date", "action": "accept"}]})
    assert sync_items(client) == {}
    fake.issues[issue_id]["start_date"] = "2026-11-27"
    assert sync_items(client)[(task["id"], "start_date")]["state"] == "redmine"


def test_closed_issue_sets_progress(client, fake, create_task):
    task = create_task("A")
    issue_id = register(client, task["id"], 1).json()["registered"][0]["issue_id"]
    fake.issues[issue_id]["status"] = dict(fake.closed_status)
    item = sync_items(client)[(task["id"], "progress")]
    assert (item["state"], item["redmine_display"], item["app_display"]) == ("redmine", "100%（終了）", "10%")
    client.post("/api/redmine/sync", json={"items": [{"task_id": task["id"], "field": "progress", "action": "pull"}]})
    assert client.get(f"/api/tasks/{task['id']}").json()["progress"] == 1.0


def test_step_checkboxes_sync_both_ways(client, fake, create_task):
    row = create_task("試作品", start_date="2026-12-01 00:00:00", end_date="2026-12-10 00:00:00")
    step1 = create_task("設計", parent=row["id"], start_date="2026-12-01 00:00:00", end_date="2026-12-03 00:00:00")
    step2 = create_task("試作", parent=row["id"], start_date="2026-12-03 00:00:00", end_date="2026-12-10 00:00:00")
    issue_id = register(client, row["id"], 1).json()["registered"][0]["issue_id"]
    f1, f2 = f"step:{step1['id']}", f"step:{step2['id']}"

    # Redmine で設計にチェック → 取り込むと工程が完了になる
    issue = fake.issues[issue_id]
    issue["description"] = issue["description"].replace("* [ ] 設計", "* [x] 設計").replace("\n", "\r\n")
    items = sync_items(client)
    assert items[(row["id"], f1)]["state"] == "redmine"
    assert items[(row["id"], f1)]["label"] == "工程「設計」"
    assert (items[(row["id"], f1)]["app_display"], items[(row["id"], f1)]["redmine_display"]) == ("☐ 未完了", "☑ 完了")
    assert (row["id"], f2) not in items
    assert (row["id"], "memo") not in items  # 改行の違いは差にしない
    client.post("/api/redmine/sync", json={"items": [{"task_id": row["id"], "field": f1, "action": "pull"}]})
    assert client.get(f"/api/tasks/{step1['id']}").json()["progress"] == 1.0
    # 工程行の進捗（完了した工程の割合）は、取り込んだのと一緒に送る（次の同期で「アプリで変更」と出さない）
    assert issue["done_ratio"] == 50
    assert sync_items(client) == {}

    # アプリで試作を完了 → 送ると説明のチェックが入る（説明のほかの部分は残す）
    client.put(f"/api/tasks/{step2['id']}", json={"progress": 1})
    issue["description"] = "Redmine で書いた説明\r\n\r\n" + issue["description"]
    items = sync_items(client)
    assert items[(row["id"], f2)]["state"] == "app"
    assert items[(row["id"], "memo")]["state"] == "redmine"
    client.post("/api/redmine/sync", json={"items": [
        {"task_id": row["id"], "field": f2, "action": "push"},
        {"task_id": row["id"], "field": "progress", "action": "push"},
    ]})
    assert issue["description"].startswith("Redmine で書いた説明\n\n【工程（ガントチャートと同期）】\n* [x] 設計")
    assert "* [x] 試作" in issue["description"]
    assert issue["done_ratio"] == 100
    assert set(sync_items(client)) == {(row["id"], "memo")}


def test_each_side_completes_a_different_step(client, fake, create_task):
    """アプリで試作、Redmine で設計を完了にしても、工程ごとに取り込む・送るができ、どちらの完了も消えない。"""
    row = create_task("試作品", start_date="2026-12-01 00:00:00", end_date="2026-12-10 00:00:00")
    step1 = create_task("設計", parent=row["id"], start_date="2026-12-01 00:00:00", end_date="2026-12-03 00:00:00")
    step2 = create_task("試作", parent=row["id"], start_date="2026-12-03 00:00:00", end_date="2026-12-10 00:00:00")
    issue_id = register(client, row["id"], 1).json()["registered"][0]["issue_id"]
    f1, f2 = f"step:{step1['id']}", f"step:{step2['id']}"
    issue = fake.issues[issue_id]
    issue["description"] = issue["description"].replace("* [ ] 設計", "* [x] 設計")
    client.put(f"/api/tasks/{step2['id']}", json={"progress": 1})

    items = sync_items(client)
    assert (items[(row["id"], f1)]["state"], items[(row["id"], f2)]["state"]) == ("redmine", "app")
    client.post("/api/redmine/sync", json={"items": [
        {"task_id": row["id"], "field": f1, "action": "pull"},
        {"task_id": row["id"], "field": f2, "action": "push"},
    ]})
    assert client.get(f"/api/tasks/{step1['id']}").json()["progress"] == 1.0
    assert client.get(f"/api/tasks/{step2['id']}").json()["progress"] == 1.0
    assert "* [x] 設計" in issue["description"] and "* [x] 試作" in issue["description"]
    # 送らなかった工程のチェックは Redmine のまま残す（設計だけ取り込まずに、試作だけ送った場合）
    client.put(f"/api/tasks/{step1['id']}", json={"progress": 0})
    issue["description"] = issue["description"].replace("* [x] 試作", "* [ ] 試作")
    client.put(f"/api/tasks/{step2['id']}", json={"progress": 1})
    client.post("/api/redmine/sync", json={"items": [{"task_id": row["id"], "field": f2, "action": "push"}]})
    assert "* [x] 設計" in issue["description"] and "* [x] 試作" in issue["description"]


def test_pulling_steps_keeps_progress_changed_in_redmine(client, fake, create_task):
    """Redmine で人が進捗率も変えていたら、工程を取り込んでも進捗は送らない（同期の画面で選ぶ）。"""
    row = create_task("試作品", start_date="2026-12-01 00:00:00", end_date="2026-12-10 00:00:00")
    step1 = create_task("設計", parent=row["id"], start_date="2026-12-01 00:00:00", end_date="2026-12-03 00:00:00")
    create_task("試作", parent=row["id"], start_date="2026-12-03 00:00:00", end_date="2026-12-10 00:00:00")
    issue_id = register(client, row["id"], 1).json()["registered"][0]["issue_id"]
    issue = fake.issues[issue_id]
    issue["description"] = issue["description"].replace("* [ ] 設計", "* [x] 設計")
    issue["done_ratio"] = 70
    f1 = f"step:{step1['id']}"
    client.post("/api/redmine/sync", json={"items": [{"task_id": row["id"], "field": f1, "action": "pull"}]})
    assert issue["done_ratio"] == 70
    assert sync_items(client)[(row["id"], "progress")]["state"] == "conflict"


def test_added_and_removed_steps_are_app_changes(client, fake, create_task):
    row = create_task("R", start_date="2026-12-01 00:00:00", end_date="2026-12-10 00:00:00")
    step1 = create_task("設計", parent=row["id"], start_date="2026-12-01 00:00:00", end_date="2026-12-03 00:00:00")
    issue_id = register(client, row["id"], 1).json()["registered"][0]["issue_id"]
    added = create_task("検査", parent=row["id"], start_date="2026-12-03 00:00:00", end_date="2026-12-05 00:00:00")
    items = sync_items(client)
    item = items[(row["id"], f"step:{added['id']}")]
    assert (item["state"], item["redmine_display"], item["can_pull"]) == ("app", "（なし）", False)
    client.post("/api/redmine/sync", json={"items": [{"task_id": row["id"], "field": f"step:{added['id']}", "action": "push"}]})
    assert f"[g{added['id']}]" in fake.issues[issue_id]["description"]
    assert f"[g{step1['id']}]" in fake.issues[issue_id]["description"]


def test_process_row_dates_cannot_be_pulled(client, fake, create_task):
    row = create_task("R", start_date="2026-12-01 00:00:00", end_date="2026-12-10 00:00:00")
    create_task("S", parent=row["id"], start_date="2026-12-01 00:00:00", end_date="2026-12-10 00:00:00")
    issue_id = register(client, row["id"], 1).json()["registered"][0]["issue_id"]
    fake.issues[issue_id]["start_date"] = "2026-11-01"
    item = sync_items(client)[(row["id"], "start_date")]
    assert item["can_pull"] is False and item["can_push"] is True
    # 取り込みを頼んでも変えず、次の同期でもまた出す
    client.post("/api/redmine/sync", json={"items": [{"task_id": row["id"], "field": "start_date", "action": "pull"}]})
    assert client.get(f"/api/tasks/{row['id']}").json()["start_date"] == "2026-12-01 00:00:00"
    assert (row["id"], "start_date") in sync_items(client)


def test_missing_issue_can_be_unlinked(client, fake, create_task):
    task = create_task("A")
    issue_id = register(client, task["id"], 1).json()["registered"][0]["issue_id"]
    del fake.issues[issue_id]
    item = sync_items(client)[(task["id"], "missing")]
    assert item["state"] == "missing"
    client.post("/api/redmine/sync", json={"items": [{"task_id": task["id"], "field": "missing", "action": "unlink"}]})
    assert client.get("/api/tasks").json()["redmine_issues"] == []


def test_deleted_task_is_skipped_in_sync(client, fake, create_task, db):
    task = create_task("A")
    register(client, task["id"], 1)
    client.delete(f"/api/tasks/{task['id']}")
    assert sync_items(client) == {}
    assert db.get(RedmineIssueModel, task["id"]) is not None  # ゴミ箱から戻せばまたつながる


# --- 説明の分け方 ---

def test_split_description_keeps_text_around_section():
    memo, lines = redmine.split_description(
        "前\r\n\r\n【工程（ガントチャートと同期）】\r\n* [x] 設計（〜2026-12-01） [g1]\r\n- [ ] 試作 [g2]\r\n\r\n後ろ"
    )
    assert memo == "前\n\n後ろ"
    assert redmine.parse_step_lines(lines) == {
        "1": {"done": True, "name": "設計（〜2026-12-01）"},
        "2": {"done": False, "name": "試作"},
    }
    assert redmine.split_description(None) == ("", [])


def test_registration_count_excludes_steps_and_registered(client, fake, create_task):
    top = create_task("P", kind_task=2)
    a = create_task("A", parent=top["id"])
    create_task("A-1", parent=a["id"])  # 工程
    create_task("B", parent=top["id"])
    assert client.get(f"/api/redmine/target/{top['id']}").json()["subtree_count"] == 3
    register(client, a["id"], 1)
    assert client.get(f"/api/redmine/target/{top['id']}").json()["subtree_count"] == 2


# --- 親チケット（子から計算される値） ---

def test_parent_issue_derived_values_are_not_reported(client, fake, create_task):
    top = create_task("P", kind_task=2, start_date="2026-12-01 00:00:00", end_date="2026-12-25 00:00:00")
    child = create_task("C", parent=top["id"], start_date="2026-12-05 00:00:00", end_date="2026-12-10 00:00:00", progress=0.4)
    registered = register(client, top["id"], 1, with_children=True).json()["registered"]
    top_issue = registered[0]["issue_id"]
    # Redmine は親の期間・進捗率を子から計算したが、それは「Redmine で変更」として出さない
    assert fake.issues[top_issue]["start_date"] == "2026-12-05"
    assert fake.issues[top_issue]["done_ratio"] == 40
    assert sync_items(client) == {}

    # 子の日付を Redmine で変えると、子は出るが親は出ない
    child_issue = registered[1]["issue_id"]
    fake.issues[child_issue]["due_date"] = "2026-12-12"
    fake.derive_parent(top_issue)
    assert set(sync_items(client)) == {(child["id"], "due_date")}

    # アプリで親の日付を変えたときは出す（説明付き）。送っても Redmine が計算し直すなら、送ったあとは出さない
    client.put(f"/api/tasks/{top['id']}", json={"end_date": "2026-12-28 00:00:00"})
    item = sync_items(client)[(top["id"], "due_date")]
    assert item["state"] == "app" and "親チケット" in item["note"]
    client.post("/api/redmine/sync", json={"items": [{"task_id": top["id"], "field": "due_date", "action": "push"}]})
    assert (top["id"], "due_date") not in sync_items(client)


def test_parent_issue_with_child_added_in_redmine(client, fake, create_task):
    task = create_task("A", start_date="2026-12-01 00:00:00", end_date="2026-12-04 00:00:00")
    issue_id = register(client, task["id"], 1).json()["registered"][0]["issue_id"]
    # Redmine で直接、子チケットを足した → 親の期日が子から計算し直される
    fake.issues[999] = {"id": 999, "project": {"id": 1}, "subject": "Redmine だけの子", "description": "",
                        "start_date": "2026-12-01", "due_date": "2026-12-20", "done_ratio": 0,
                        "status": dict(fake.open_status), "parent": {"id": issue_id}}
    fake.derive_parent(issue_id)
    assert sync_items(client) == {}


# --- 完了にしたらチケットを終了にする ---

def test_push_done_closes_issue_when_configured(client, fake, create_task):
    task = create_task("A")
    issue_id = register(client, task["id"], 1).json()["registered"][0]["issue_id"]
    client.put(f"/api/tasks/{task['id']}", json={"progress": 1})

    # 設定が無ければ、進捗率だけ送る
    client.post("/api/redmine/sync", json={"items": [{"task_id": task["id"], "field": "progress", "action": "push"}]})
    assert fake.issues[issue_id]["status"]["is_closed"] is False

    client.put("/api/redmine/settings", json={"closed_status_id": 5})
    assert client.get("/api/redmine/settings").json()["closed_status_id"] == 5
    client.put(f"/api/tasks/{task['id']}", json={"progress": 0.5})
    client.post("/api/redmine/sync", json={"items": [{"task_id": task["id"], "field": "progress", "action": "push"}]})
    assert fake.issues[issue_id]["status"]["is_closed"] is False
    client.put(f"/api/tasks/{task['id']}", json={"progress": 1})
    client.post("/api/redmine/sync", json={"items": [{"task_id": task["id"], "field": "progress", "action": "push"}]})
    assert fake.issues[issue_id]["status"]["is_closed"] is True
    assert sync_items(client) == {}
    # 完了のタスクを登録すると、最初から終了にする
    done = create_task("B", progress=1)
    done_issue = register(client, done["id"], 1).json()["registered"][0]["issue_id"]
    assert fake.issues[done_issue]["status"]["is_closed"] is True
    client.put("/api/redmine/settings", json={"clear_closed_status": True})
    assert client.get("/api/redmine/settings").json()["closed_status_id"] is None


def test_connect_lists_statuses(client, fake):
    statuses = client.post("/api/redmine/connect", json={}).json()["statuses"]
    assert statuses == [{"id": 1, "name": "新規", "is_closed": False}, {"id": 5, "name": "終了", "is_closed": True}]


# --- Obsidian ノートのプロパティ ---

from services import redmine_notes  # noqa: E402


def test_property_read_and_write():
    note = "---\ncreated: 2026-12-01\ntags:\n---\n\n本文\n"
    added = redmine_notes.set_property(note, "http://r.example/issues/5")
    assert added == "---\ncreated: 2026-12-01\ntags:\nredmine: http://r.example/issues/5\n---\n\n本文\n"
    assert redmine_notes.read_property(added) == "http://r.example/issues/5"
    # 書き直すときは同じ行を置き換える（リストの形で書いた行もまとめて）
    listed = "---\nredmine:\n  - http://r.example/issues/5\ntags: a\n---\n本文"
    assert redmine_notes.read_property(listed) == "http://r.example/issues/5"
    assert redmine_notes.set_property(listed, "http://r.example/issues/6") == "---\nredmine: http://r.example/issues/6\ntags: a\n---\n本文"
    # 消すのはチケットの URL・番号のときだけ
    assert redmine_notes.set_property(added, None) == note
    assert redmine_notes.set_property("---\nredmine: 調査中\n---\n", None) == "---\nredmine: 調査中\n---\n"
    # プロパティの範囲が無ければ先頭に作る
    assert redmine_notes.set_property("本文", "http://r.example/issues/1") == "---\nredmine: http://r.example/issues/1\n---\n本文"
    assert redmine_notes.read_property('---\nredmine: "#12"\n---\n') == "#12"


def test_issue_id_from_value():
    base = "https://redmine.example.com/"
    assert redmine_notes.issue_id_from_value("https://redmine.example.com/issues/12", base) == 12
    assert redmine_notes.issue_id_from_value("http://redmine.example.com/issues/12#note-3", base) == 12
    assert redmine_notes.issue_id_from_value("#12", base) == 12
    assert redmine_notes.issue_id_from_value("12", base) == 12
    assert redmine_notes.issue_id_from_value("https://other.example.com/issues/12", base) is None
    assert redmine_notes.issue_id_from_value("調査中", base) is None


def make_note(tmp_path, name="部品【1】.md", content="---\ncreated: 2026-12-01\ntags:\n---\n\n本文\n"):
    note = tmp_path / name
    note.write_text(content, encoding="utf-8")
    return note


def test_registering_writes_property_and_unlinking_removes_it(client, fake, create_task, tmp_path):
    note = make_note(tmp_path)
    task = create_task("部品", hyperlink=str(note))
    issue_id = register(client, task["id"], 1).json()["registered"][0]["issue_id"]
    url = f"https://redmine.example.com/issues/{issue_id}"
    assert note.read_text(encoding="utf-8") == f"---\ncreated: 2026-12-01\ntags:\nredmine: {url}\n---\n\n本文\n"

    client.delete(f"/api/redmine/links/{task['id']}")
    assert note.read_text(encoding="utf-8") == "---\ncreated: 2026-12-01\ntags:\n---\n\n本文\n"


def test_note_made_after_registering_gets_property(client, fake, create_task, tmp_path):
    task = create_task("部品")
    issue_id = register(client, task["id"], 1).json()["registered"][0]["issue_id"]
    response = client.post(f"/api/tasks/{task['id']}/obsidian", params={"obsidian_home": str(tmp_path)})
    note = response.json()["hyperlink"]
    assert redmine_notes.read_property(open(note, encoding="utf-8").read()) == f"https://redmine.example.com/issues/{issue_id}"


def test_property_typed_in_obsidian_links_the_task(client, fake, create_task, tmp_path):
    fake.issues[55] = {"id": 55, "project": {"id": 2}, "subject": "既存", "description": "", "start_date": None,
                       "due_date": None, "done_ratio": 0, "status": dict(fake.open_status)}
    note = make_note(tmp_path)
    task = create_task("部品", hyperlink=str(note))
    # Obsidian でプロパティに URL を貼った → プラグインが知らせる → つなぐ
    note.write_text("---\ncreated: 2026-12-01\nredmine: http://redmine.example.com/issues/55\n---\n本文\n", encoding="utf-8")
    response = client.post("/api/obsidian/steps/notify", json={"path": str(note)})
    assert response.json()["redmine_issue_id"] == 55
    assert client.get("/api/tasks").json()["redmine_issues"] == [{"task_id": task["id"], "issue_id": 55, "project_id": 2, "status_name": "新規"}]
    # アプリの URL の書き方（https）に書きそろえる
    assert "redmine: https://redmine.example.com/issues/55" in note.read_text(encoding="utf-8")
    # 同じチケットなら何もしない。無いチケット・ほかの Redmine の URL ではつながない
    assert client.post("/api/obsidian/steps/notify", json={"path": str(note)}).json()["redmine_issue_id"] is None
    note.write_text("---\nredmine: '#999'\n---\n", encoding="utf-8")
    assert client.post("/api/obsidian/steps/notify", json={"path": str(note)}).json()["redmine_issue_id"] is None
    note.write_text("---\nredmine: https://other.example.com/issues/1\n---\n", encoding="utf-8")
    assert client.post("/api/obsidian/steps/notify", json={"path": str(note)}).json()["redmine_issue_id"] is None
    assert client.get("/api/tasks").json()["redmine_issues"][0]["issue_id"] == 55


def test_opening_the_app_imports_and_restores_properties(client, fake, create_task, tmp_path):
    fake.issues[55] = {"id": 55, "project": {"id": 2}, "subject": "既存", "description": "", "start_date": None,
                       "due_date": None, "done_ratio": 0, "status": dict(fake.open_status)}
    linked_note = make_note(tmp_path, "A【1】.md")
    typed_note = make_note(tmp_path, "B【2】.md", "---\nredmine: '#55'\n---\n")
    a = create_task("A", hyperlink=str(linked_note))
    b = create_task("B", hyperlink=str(typed_note))
    issue_id = register(client, a["id"], 1).json()["registered"][0]["issue_id"]
    # Obsidian でプロパティを消しても、つながりは外さない（画面を開いたときに書き戻す）
    linked_note.write_text("---\ncreated: 2026-12-01\n---\n", encoding="utf-8")

    body = client.post("/api/obsidian/steps/sync").json()

    assert body["redmine_linked_task_ids"] == [b["id"]]
    assert redmine_notes.read_property(linked_note.read_text(encoding="utf-8")) == f"https://redmine.example.com/issues/{issue_id}"
    assert redmine_notes.read_property(typed_note.read_text(encoding="utf-8")) == "https://redmine.example.com/issues/55"


def test_changing_redmine_url_rewrites_properties(client, fake, create_task, tmp_path):
    note = make_note(tmp_path)
    task = create_task("部品", hyperlink=str(note))
    issue_id = register(client, task["id"], 1).json()["registered"][0]["issue_id"]
    client.put("/api/redmine/settings", json={"url": "https://new-redmine.example.com"})
    assert redmine_notes.read_property(note.read_text(encoding="utf-8")) == f"https://new-redmine.example.com/issues/{issue_id}"


# --- 工程の印の書き方・コメント ---

def test_step_marker_can_be_hidden_comment(client, fake, create_task):
    """印を「<!-- g101 -->」にすると、その書き方で書き、読むときはどちらの書き方も受け付ける。"""
    assert client.get("/api/redmine/settings").json()["step_marker"] == "bracket"
    client.put("/api/redmine/settings", json={"step_marker": "comment"})
    assert client.get("/api/redmine/settings").json()["step_marker"] == "comment"
    row = create_task("試作品", start_date="2026-12-01 00:00:00", end_date="2026-12-10 00:00:00")
    step1 = create_task("設計", parent=row["id"], start_date="2026-12-01 00:00:00", end_date="2026-12-03 00:00:00")
    step2 = create_task("試作", parent=row["id"], start_date="2026-12-03 00:00:00", end_date="2026-12-10 00:00:00")
    issue_id = register(client, row["id"], 1).json()["registered"][0]["issue_id"]
    issue = fake.issues[issue_id]
    assert f"* [ ] 設計（〜2026-12-02） <!-- g{step1['id']} -->" in issue["description"]
    assert f"[g{step1['id']}]" not in issue["description"]
    # 前の書き方（[g…]）の行が混ざっていても読める
    issue["description"] = issue["description"].replace(f"<!-- g{step2['id']} -->", f"[g{step2['id']}]")
    issue["description"] = issue["description"].replace("* [ ] 試作", "* [x] 試作")
    items = sync_items(client)
    assert items[(row["id"], f"step:{step2['id']}")]["state"] == "redmine"
    client.post("/api/redmine/sync", json={"items": [{"task_id": row["id"], "field": f"step:{step2['id']}", "action": "pull"}]})
    assert client.get(f"/api/tasks/{step2['id']}").json()["progress"] == 1.0
    assert redmine.split_description(issue["description"])[0] == ""


def test_sync_screen_shows_new_comments(client, fake, create_task):
    from datetime import datetime, timedelta, timezone

    def at(minutes):
        return (datetime.now(timezone.utc) + timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")

    task = create_task("部品", start_date="2026-12-01 00:00:00", end_date="2026-12-05 00:00:00")
    other = create_task("ほか", start_date="2026-12-01 00:00:00", end_date="2026-12-05 00:00:00")
    issue_id = register(client, task["id"], 1).json()["registered"][0]["issue_id"]
    other_id = register(client, other["id"], 1).json()["registered"][0]["issue_id"]
    issue = fake.issues[issue_id]
    issue["due_date"] = "2026-12-10"
    issue["journals"] = [
        {"id": 1, "user": {"id": 9, "name": "花子"}, "notes": "前のコメント", "created_on": at(-60)},
        {"id": 2, "user": {"id": 9, "name": "花子"}, "notes": "", "created_on": at(1)},
        *[{"id": 10 + n, "user": {"id": 9, "name": "花子"}, "notes": f"コメント{n}", "created_on": at(1 + n)} for n in range(4)],
    ]
    # Redmine 側の変更が無いチケットのコメントは読まない
    fake.issues[other_id]["journals"] = [{"id": 20, "user": {"name": "次郎"}, "notes": "読まない", "created_on": at(1)}]

    assert client.get("/api/redmine/sync").json()["comments"] == []  # 自動の確認では読まない
    comments = client.get("/api/redmine/sync", params={"comments": True}).json()["comments"]
    assert [comment["notes"] for comment in comments] == ["コメント3", "コメント2", "コメント1"]
    assert comments[0]["author"] == "花子" and comments[0]["issue_id"] == issue_id and comments[0]["task_id"] == task["id"]
    assert len(comments[0]["created_on"]) == 19
