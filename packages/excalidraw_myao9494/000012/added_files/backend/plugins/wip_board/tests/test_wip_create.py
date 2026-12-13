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
        # 本物の Redmine: 「新規作成 → そのステータス」のワークフローがないと、作成時の status_id を黙って無視して既定（新規）で作る
        self.ignore_status_on_create = False
        # ワークフローで、そのステータスへの変更を断る（422）
        self.reject_status_update = False
        # ワークフローで許されない変更を、エラーにせず黙って無視する（本物の Redmine の動き。204 で何も変えない）
        self.ignore_status_update = False
        self.statuses: dict[int, int] = {}
        self.lock = threading.Lock()
        self.ids: list[int] = []

    def __call__(self, url, headers, method="GET", data=None):
        if url.endswith("/issue_statuses.json"):
            return 200, json.dumps(STATUSES).encode()
        body = json.loads(data) if data else None
        if method == "GET" and "/issues/" in url and url.endswith(".json"):
            number = int(url.rsplit("/", 1)[1].removesuffix(".json"))
            status_id = self.statuses.get(number, 1)
            return 200, json.dumps({"issue": make_issue(number, "x", status=(status_id, {1: "新規", 2: "進行中", 5: "終了"}[status_id]))}).encode()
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
            status_id = 1 if self.ignore_status_on_create else issue.get("status_id", 1)
            self.statuses[number] = status_id
            created = make_issue(number, issue["subject"], assignee=(assignee, "誰か") if assignee else None,
                                 status=(status_id, {1: "新規", 2: "進行中", 5: "終了"}[status_id]))
            return 201, json.dumps({"issue": created}).encode()
        if method == "PUT":  # 注記・ステータス
            if self.reject_status_update and "status_id" in body["issue"]:
                return 422, json.dumps({"errors": ["ステータス は不正な値です"]}).encode()
            self.puts.append((url, body))
            if "status_id" in body["issue"] and not self.ignore_status_update:
                self.statuses[int(url.rsplit("/", 1)[1].removesuffix(".json"))] = body["issue"]["status_id"]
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


def test_status_ignored_on_create_is_set_by_a_follow_up_update(drawing, redmine):
    # 作成時にステータスを無視する Redmine でも、置いた列のステータスにそろえる（新規 → 進行中 の変更で）
    redmine.ignore_status_on_create = True
    results = create(drawing, [
        {"elementId": "e1", "subject": "治具の手配", "project": "team", "assigneeId": 7, "statusName": "進行中"},
    ])
    assert redmine.puts == [("http://redmine.test/issues/2001.json", {"issue": {"status_id": 2}})]
    assert results[0]["ok"] is True
    assert results[0]["issue"]["statusName"] == "進行中"
    assert not results[0].get("warning")


def test_status_refused_by_workflow_is_registered_with_a_warning(drawing, redmine):
    # ステータスの変更も断られたら、チケットはできたまま（登録の記録も残す）、実際のステータスと理由を返す
    redmine.ignore_status_on_create = True
    redmine.reject_status_update = True
    results = create(drawing, [
        {"elementId": "e1", "subject": "治具の手配", "project": "team", "assigneeId": 7, "statusName": "進行中"},
    ])
    assert results[0]["ok"] is True
    assert results[0]["issue"]["statusName"] == "新規"
    assert "進行中" in results[0]["warning"] and "ステータス は不正な値です" in results[0]["warning"]
    assert json.loads(registry_path(drawing).read_text(encoding="utf-8")) == {"e1": 2001}


def test_status_update_silently_ignored_is_also_a_warning(drawing, redmine):
    # 作った後の変更も、Redmine が黙って無視する（204）ことがある。読み直して確かめる
    redmine.ignore_status_on_create = True
    redmine.ignore_status_update = True
    results = create(drawing, [
        {"elementId": "e1", "subject": "治具の手配", "project": "team", "assigneeId": 7, "statusName": "進行中"},
    ])
    assert results[0]["ok"] is True
    assert results[0]["issue"]["statusName"] == "新規"
    assert "進行中" in results[0]["warning"]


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


def test_due_date_is_registered(drawing, redmine):
    # 付箋の「期日: 12/20」の行は、登録のときに期日にする
    create(drawing, [{"elementId": "e1", "subject": "治具の手配", "project": "team", "assigneeId": 6,
                      "statusName": None, "dueDate": "2026-12-20"}])
    assert redmine.posts[0]["due_date"] == "2026-12-20"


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


# --- 2 人がほぼ同時に同期しても、共有フォルダが一瞬不安定でも、同じ付箋を二重に登録しない ---


def test_lock_is_kept_fresh_while_registering(drawing, redmine, monkeypatch):
    """登録に時間がかかっても、ロックの日時を 1 件ごとに新しくする（ほかの PC が「落ちた PC の古いロック」とみなして奪わない）"""
    import os
    from backend.plugins.wip_board.registry import lock_path

    ages: list[float] = []
    original = redmine.__call__

    def slow_post(url, headers, method="GET", data=None):
        if method == "POST":
            lock = lock_path(drawing)
            ages.append(time.time() - lock.stat().st_mtime)
            old = time.time() - 600  # この 1 件に長くかかったことにする
            os.utime(lock, (old, old))
        return original(url, headers, method, data)

    monkeypatch.setattr(wip_router, "make_client", lambda config: RedmineClient(config.redmine.url, "secret", transport=slow_post))
    items = [{"elementId": f"e{i}", "subject": f"s{i}", "project": "team", "assigneeId": None, "statusName": None} for i in range(3)]
    results = create(drawing, items)
    assert [r["ok"] for r in results] == [True, True, True]
    assert all(age < 5 for age in ages), ages


def test_lock_taken_over_by_another_pc_is_not_deleted(drawing):
    """ほかの PC にロックを取られていたら（古いとみなされて取り直された）、終わるときにその人のロックを消さない"""
    from backend.plugins.wip_board.registry import lock_path, registry_lock

    with registry_lock(drawing):
        lock_path(drawing).write_text("ほかの PC", encoding="utf-8")
    assert lock_path(drawing).read_text(encoding="utf-8") == "ほかの PC"


def test_registry_is_read_again_before_each_item(drawing, redmine, monkeypatch):
    """登録の途中でほかの PC が記録を足しても、その付箋は登録し直さず、記録も消さない"""
    from backend.plugins.wip_board.registry import load_registry, save_registry

    original = redmine.__call__

    def other_pc_registers(url, headers, method="GET", data=None):
        result = original(url, headers, method, data)
        if method == "POST" and "e2" not in load_registry(drawing):
            save_registry(drawing, {**load_registry(drawing), "e2": 999})
        return result

    monkeypatch.setattr(wip_router, "make_client", lambda config: RedmineClient(config.redmine.url, "secret", transport=other_pc_registers))
    results = create(drawing, [
        {"elementId": "e1", "subject": "a", "project": "team", "assigneeId": None, "statusName": None},
        {"elementId": "e2", "subject": "b", "project": "team", "assigneeId": None, "statusName": None},
    ])
    assert len(redmine.posts) == 1
    assert results[1]["existed"] is True and results[1]["issue"]["id"] == 999
    assert json.loads(registry_path(drawing).read_text(encoding="utf-8")) == {"e1": 2001, "e2": 999}


def test_ticket_is_returned_even_if_the_record_cannot_be_written(drawing, redmine, monkeypatch):
    """チケットを作った後に記録を書けなくても（共有フォルダが一瞬つながらない）、作ったチケットを返す。
    付箋はチケット番号の付箋に置き換わるので、次の同期で二重に登録しない"""
    def broken(*args, **kwargs):
        raise OSError("ネットワーク名が見つかりません")

    monkeypatch.setattr(wip_router, "save_registry", broken)
    results = create(drawing, [{"elementId": "e1", "subject": "a", "project": "team", "assigneeId": None, "statusName": None}])
    assert results[0]["ok"] is True and results[0]["issue"]["id"] == 2001


def test_unreadable_record_does_not_register_or_overwrite(drawing, redmine):
    """記録を読めないとき（共有フォルダが不安定）は、空とみなして登録しない（二重登録と、過去の記録の上書きを防ぐ）"""
    record = registry_path(drawing)
    record.mkdir(parents=True)  # ファイルとして読めない
    results = create(drawing, [{"elementId": "e1", "subject": "a", "project": "team", "assigneeId": None, "statusName": None}])
    assert results[0]["ok"] is False and "登録の記録" in results[0]["error"]
    assert redmine.posts == []
    assert record.is_dir()
