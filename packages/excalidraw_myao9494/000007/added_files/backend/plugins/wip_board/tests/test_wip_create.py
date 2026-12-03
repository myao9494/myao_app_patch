"""未登録タスクの Redmine への登録（POST /api/wip/create）のテスト

- 置いた段・列で決まる担当者・ステータスと、設定のトラッカー・カスタムフィールドで登録する
- 共有フォルダのロックの中で「どの付箋をどのチケットとして登録したか」を記録し、同じ付箋は二度登録しない
  （2 つの PC が同時に同期しても、チケットが 2 枚できない）
"""
import json
import threading
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.plugins.wip_board import router as wip_router
from backend.plugins.wip_board.redmine_client import RedmineClient
from backend.plugins.wip_board.registry import registry_path
from wip_fixtures import SAMPLE_CONFIG, make_issue

client = TestClient(app)
STATUSES = {"issue_statuses": [
    {"id": 1, "name": "新規", "is_closed": False}, {"id": 2, "name": "進行中", "is_closed": False},
    {"id": 5, "name": "終了", "is_closed": True}]}


@pytest.fixture
def drawing(tmp_path: Path) -> Path:
    config = {**SAMPLE_CONFIG, "redmine": {**SAMPLE_CONFIG["redmine"], "trackerId": 3, "customFields": {"7": "A-100"}}}
    (tmp_path / "board.wip.json").write_text(json.dumps(config), encoding="utf-8")
    return tmp_path / "board.excalidraw"


class CreatingRedmine:
    """POST /issues.json で番号を振ってチケットを作る偽の Redmine（同時に呼ばれても大丈夫）"""

    def __init__(self, delay: float = 0.0):
        self.next_id = 2000
        self.posts: list[dict] = []
        self.puts: list[tuple[str, dict]] = []
        self.delay = delay
        self.reject_subjects: set[str] = set()
        self.lock = threading.Lock()
        self.ids: list[int] = []

    def __call__(self, url, headers, method="GET", data=None):
        if url.endswith("/issue_statuses.json"):
            return 200, json.dumps(STATUSES).encode()
        body = json.loads(data) if data else None
        if method == "GET" and "/issues.json" in url:
            with self.lock:
                issues = [make_issue(number, post["subject"]) for number, post in zip(self.ids, self.posts) if f"issue_id={number}" in url]
            return 200, json.dumps({"issues": issues, "total_count": len(issues)}).encode()
        if method == "POST":
            time.sleep(self.delay)
            issue = body["issue"]
            if issue["subject"] in self.reject_subjects:
                return 422, json.dumps({"errors": ["工番 を入力してください"]}).encode()
            with self.lock:
                self.next_id += 1
                number = self.next_id
                self.posts.append(issue)
                self.ids.append(number)
            assignee = issue.get("assigned_to_id")
            created = make_issue(number, issue["subject"], assignee=(assignee, "誰か") if assignee else None,
                                 status=(issue.get("status_id", 1), {1: "新規", 2: "進行中", 5: "終了"}[issue.get("status_id", 1)]))
            return 201, json.dumps({"issue": created}).encode()
        if method == "PUT":  # 注記
            self.puts.append((url, body))
            return 204, b""
        return 404, b"{}"


@pytest.fixture
def redmine(monkeypatch):
    fake = CreatingRedmine()
    monkeypatch.setenv("REDMINE_API_KEY", "secret")
    monkeypatch.setattr(wip_router, "make_client", lambda config: RedmineClient(config.redmine.url, "secret", transport=fake))
    return fake


def create(drawing: Path, items: list[dict]):
    response = client.post("/api/wip/create", json={"filepath": str(drawing), "items": items})
    assert response.status_code == 200, response.text
    return response.json()["results"]


def test_creates_with_assignee_status_tracker_and_custom_fields(drawing, redmine):
    results = create(drawing, [
        {"elementId": "e1", "subject": "手順書の誤記修正", "project": "quality", "assigneeId": 6, "statusName": "進行中"},
    ])
    assert redmine.posts == [{
        "project_id": "quality", "subject": "手順書の誤記修正", "assigned_to_id": 6, "status_id": 2,
        "tracker_id": 3, "custom_fields": [{"id": 7, "value": "A-100"}],
    }]
    assert results[0]["ok"] is True and results[0]["existed"] is False
    assert results[0]["issue"]["id"] == 2001
    assert results[0]["issue"]["statusName"] == "進行中"
    assert results[0]["issue"]["url"] == "http://redmine.test/issues/2001"


def test_unassigned_and_default_status_are_left_to_redmine(drawing, redmine):
    create(drawing, [{"elementId": "e1", "subject": "備品発注", "project": "team", "assigneeId": None, "statusName": None}])
    assert "assigned_to_id" not in redmine.posts[0]
    assert "status_id" not in redmine.posts[0]


def test_same_sticky_is_never_registered_twice(drawing, redmine):
    first = create(drawing, [{"elementId": "e1", "subject": "a", "project": "team", "assigneeId": None, "statusName": None}])
    second = create(drawing, [{"elementId": "e1", "subject": "a", "project": "team", "assigneeId": None, "statusName": None}])
    assert len(redmine.posts) == 1
    assert second[0]["existed"] is True
    assert second[0]["issue"]["id"] == first[0]["issue"]["id"]
    # 記録は共有フォルダ（図面の隣の .excalidraw-sync/）にある
    assert json.loads(registry_path(drawing).read_text(encoding="utf-8")) == {"e1": first[0]["issue"]["id"]}


def test_two_pcs_registering_at_the_same_time_make_one_ticket(drawing, monkeypatch):
    slow = CreatingRedmine(delay=0.3)
    monkeypatch.setenv("REDMINE_API_KEY", "secret")
    monkeypatch.setattr(wip_router, "make_client", lambda config: RedmineClient(config.redmine.url, "secret", transport=slow))
    item = {"elementId": "e1", "subject": "a", "project": "team", "assigneeId": None, "statusName": None}
    outcomes: list = []
    threads = [threading.Thread(target=lambda: outcomes.append(create(drawing, [item])[0])) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(slow.posts) == 1
    assert {o["issue"]["id"] for o in outcomes} == {2001}
    assert sorted(o["existed"] for o in outcomes) == [False, True]


def test_waiting_reason_is_added_as_note_after_creation(drawing, redmine):
    create(drawing, [{"elementId": "e1", "subject": "治具の手配", "project": "team", "assigneeId": 6,
                      "statusName": None, "notes": "待ち: 業者の見積り"}])
    assert redmine.puts == [("http://redmine.test/issues/2001.json", {"issue": {"notes": "待ち: 業者の見積り"}})]


def test_one_failure_does_not_stop_others_and_is_not_recorded(drawing, redmine):
    redmine.reject_subjects.add("だめ")
    results = create(drawing, [
        {"elementId": "bad", "subject": "だめ", "project": "team", "assigneeId": None, "statusName": None},
        {"elementId": "good", "subject": "よい", "project": "team", "assigneeId": None, "statusName": None},
    ])
    assert results[0]["ok"] is False and "工番 を入力してください" in results[0]["error"]
    assert results[1]["ok"] is True
    assert "bad" not in json.loads(registry_path(drawing).read_text(encoding="utf-8"))


def test_unknown_status_name_fails_only_that_item(drawing, redmine):
    results = create(drawing, [{"elementId": "e1", "subject": "a", "project": "team", "assigneeId": None, "statusName": "存在しない"}])
    assert results[0]["ok"] is False and "存在しない" in results[0]["error"]
    assert redmine.posts == []


def test_stale_lock_is_removed(drawing, redmine):
    from backend.plugins.wip_board.registry import lock_path

    lock = lock_path(drawing)
    lock.parent.mkdir(parents=True, exist_ok=True)
    lock.write_text("old", encoding="utf-8")
    old = time.time() - 120
    import os
    os.utime(lock, (old, old))
    results = create(drawing, [{"elementId": "e1", "subject": "a", "project": "team", "assigneeId": None, "statusName": None}])
    assert results[0]["ok"] is True
    assert not lock.exists()


def test_existing_registration_still_returns_id_when_lookup_fails(drawing, monkeypatch):
    """登録の記録はあるがチケットの問い合わせに失敗しても、二重登録はせず番号だけ返す"""
    from backend.plugins.wip_board.registry import save_registry

    save_registry(drawing, {"e1": 1234})
    failing = CreatingRedmine()
    monkeypatch.setenv("REDMINE_API_KEY", "secret")
    monkeypatch.setattr(wip_router, "make_client",
                        lambda config: RedmineClient(config.redmine.url, "secret", transport=lambda *a, **k: (500, b"{}")))
    results = create(drawing, [{"elementId": "e1", "subject": "a", "project": "team", "assigneeId": None, "statusName": None}])
    assert results[0] == {"elementId": "e1", "ok": True, "existed": True, "error": None, "issue": {"id": 1234}}
    assert failing.posts == []
