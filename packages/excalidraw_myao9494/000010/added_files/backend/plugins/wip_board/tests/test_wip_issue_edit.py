"""「タスクの編集」画面の API（GET /api/wip/issue・POST /api/wip/issue/update）のテスト。Redmine は偽物に差し替える"""
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.plugins.wip_board import router as wip_router
from backend.plugins.wip_board.redmine_client import RedmineClient
from wip_fixtures import SAMPLE_CONFIG, make_issue

client = TestClient(app)

STATUSES = {"issue_statuses": [
    {"id": 1, "name": "新規"}, {"id": 2, "name": "進行中"}, {"id": 4, "name": "フィードバック"}, {"id": 5, "name": "終了"},
]}
PRIORITIES = {"issue_priorities": [
    {"id": 1, "name": "低め"}, {"id": 2, "name": "通常", "is_default": True}, {"id": 3, "name": "高め"},
]}
UPDATED = "2026-12-01T09:00:00Z"


@pytest.fixture
def drawing(tmp_path: Path) -> Path:
    path = tmp_path / "board.excalidraw"
    (tmp_path / "board.wip.json").write_text(json.dumps(SAMPLE_CONFIG), encoding="utf-8")
    return path


@pytest.fixture
def use_fake(monkeypatch, fake_redmine):
    monkeypatch.setenv("REDMINE_API_KEY", "secret")
    monkeypatch.setattr(
        wip_router, "make_client",
        lambda config: RedmineClient(config.redmine.url, "secret", transport=fake_redmine),
    )
    fake_redmine.add("/enumerations/issue_priorities.json", PRIORITIES)
    fake_redmine.add("/issue_statuses.json", STATUSES)
    return fake_redmine


def detailed(issue_id: int, subject: str = "図面の確認", **kwargs) -> dict:
    """編集画面で使う項目（進捗率・説明）まで入ったチケット"""
    return {**make_issue(issue_id, subject, **kwargs), "done_ratio": 30, "description": "手順:\n1. 図面を開く"}


# --- 読み込み ---

def test_issue_returns_editable_fields_and_allowed_statuses(drawing, use_fake):
    raw = detailed(1301, assignee=(5, "山田"), status=(2, "進行中"), start_date="2026-12-07", due_date="2026-12-11",
                   priority=(3, "高め"))
    raw["allowed_statuses"] = [{"id": 2, "name": "進行中"}, {"id": 4, "name": "フィードバック"}, {"id": 5, "name": "終了"}]
    use_fake.add("/issues/1301.json", {"issue": raw}, include="allowed_statuses")
    response = client.get("/api/wip/issue", params={"filepath": str(drawing), "id": 1301})
    assert response.status_code == 200
    body = response.json()
    issue = body["issue"]
    assert issue["id"] == 1301
    assert issue["subject"] == "図面の確認"
    assert issue["startDate"] == "2026-12-07"
    assert issue["dueDate"] == "2026-12-11"
    assert issue["assigneeId"] == 5
    assert issue["statusId"] == 2
    assert issue["doneRatio"] == 30
    assert issue["description"] == "手順:\n1. 図面を開く"
    assert issue["updatedOn"] == UPDATED
    assert issue["priorityHigh"] is True  # 付箋の札をそろえるのに使う
    assert issue["url"] == "http://redmine.test/issues/1301"
    # Redmine 5 以降はワークフローで選べるステータスだけを出す
    assert body["statuses"] == [{"id": 2, "name": "進行中"}, {"id": 4, "name": "フィードバック"}, {"id": 5, "name": "終了"}]
    assert body["statusesLimited"] is True


def test_issue_falls_back_to_all_statuses_on_old_redmine(drawing, use_fake):
    # allowed_statuses を返さない古い Redmine では、すべてのステータスを出す（保存後に読み直して確かめる）
    use_fake.add("/issues/1301.json", {"issue": detailed(1301)}, include="allowed_statuses")
    body = client.get("/api/wip/issue", params={"filepath": str(drawing), "id": 1301}).json()
    assert [s["name"] for s in body["statuses"]] == ["新規", "進行中", "フィードバック", "終了"]
    assert body["statusesLimited"] is False
    assert body["issue"]["startDate"] is None and body["issue"]["dueDate"] is None


def test_issue_not_found_is_502_with_message(drawing, use_fake):
    response = client.get("/api/wip/issue", params={"filepath": str(drawing), "id": 9999})
    assert response.status_code == 502
    assert "404" in response.json()["detail"]


def test_issue_without_token_is_400(drawing, monkeypatch):
    monkeypatch.delenv("REDMINE_API_KEY", raising=False)
    response = client.get("/api/wip/issue", params={"filepath": str(drawing), "id": 1301})
    assert response.status_code == 400


# --- 保存 ---

def _update(drawing: Path, changes: dict, updated_on: str | None = UPDATED, issue_id: int = 1301):
    return client.post("/api/wip/issue/update", json={
        "filepath": str(drawing), "id": issue_id, "updatedOn": updated_on, "changes": changes,
    })


def test_update_writes_only_changed_fields_and_returns_fresh_issue(drawing, use_fake):
    before = detailed(1301, assignee=(5, "山田"), status=(1, "新規"), start_date="2026-12-07", due_date="2026-12-11")
    use_fake.add("/issues/1301.json", {"issue": before})
    use_fake.add("/issues/1301.json", b"", status=204, method="PUT")
    response = _update(drawing, {
        "subject": "図面の確認（改訂）", "startDate": "2026-12-14", "dueDate": "2026-12-18",
        "assigneeId": 6, "statusId": 2, "doneRatio": 50, "description": "新しい説明",
    })
    assert response.status_code == 200, response.text
    writes = use_fake.writes()
    assert len(writes) == 1
    assert writes[0]["json"]["issue"] == {
        "subject": "図面の確認（改訂）", "start_date": "2026-12-14", "due_date": "2026-12-18",
        "assigned_to_id": 6, "status_id": 2, "done_ratio": 50, "description": "新しい説明",
    }


def test_update_returns_reread_issue(drawing, use_fake, monkeypatch):
    before = detailed(1301, assignee=(5, "山田"), status=(1, "新規"))
    after = {**detailed(1301, "新しい題名", assignee=(5, "山田"), status=(1, "新規")), "updated_on": "2026-12-10T01:00:00Z"}
    reads = iter([before, after])
    use_fake.add("/issues/1301.json", b"", status=204, method="PUT")
    original = use_fake.__call__

    def transport(url, headers, method="GET", data=None):
        if method == "GET" and url.split("?")[0].endswith("/issues/1301.json"):
            use_fake.requests.append({"method": method, "path": "/issues/1301.json", "query": {}, "json": None})
            return 200, json.dumps({"issue": next(reads)}).encode("utf-8")
        return original(url, headers, method, data)

    monkeypatch.setattr(wip_router, "make_client",
                        lambda config: RedmineClient(config.redmine.url, "secret", transport=transport))
    body = _update(drawing, {"subject": "新しい題名"}).json()
    assert body["issue"]["subject"] == "新しい題名"
    assert body["issue"]["updatedOn"] == "2026-12-10T01:00:00Z"
    assert body["warning"] is None


def test_update_clears_dates_and_assignee_with_empty_values(drawing, use_fake):
    use_fake.add("/issues/1301.json", {"issue": detailed(1301)})
    use_fake.add("/issues/1301.json", b"", status=204, method="PUT")
    _update(drawing, {"startDate": None, "dueDate": None, "assigneeId": None})
    # 空文字で送ると Redmine は空にする
    assert use_fake.writes()[0]["json"]["issue"] == {"start_date": "", "due_date": "", "assigned_to_id": ""}


def test_update_with_no_changes_does_not_write(drawing, use_fake):
    use_fake.add("/issues/1301.json", {"issue": detailed(1301)})
    response = _update(drawing, {})
    assert response.status_code == 200
    assert use_fake.writes() == []


def test_update_refuses_when_redmine_changed_after_opening(drawing, use_fake):
    # 画面を開いた後にほかの人が Redmine で変えていたら、上書きせずに知らせる
    use_fake.add("/issues/1301.json", {"issue": {**detailed(1301), "updated_on": "2026-12-09T08:00:00Z"}})
    response = _update(drawing, {"subject": "x"})
    assert response.status_code == 409
    assert "開き直して" in response.json()["detail"]
    assert use_fake.writes() == []


@pytest.mark.parametrize("changes, word", [
    ({"subject": "   "}, "題名"),
    ({"doneRatio": 120}, "進捗率"),
    ({"doneRatio": -1}, "進捗率"),
    ({"startDate": "2026/12/14"}, "開始日"),
    ({"dueDate": "2026-02-30"}, "期日"),
    ({"startDate": "2026-12-14", "dueDate": "2026-12-10"}, "期日"),
])
def test_update_rejects_invalid_values_before_writing(drawing, use_fake, changes, word):
    use_fake.add("/issues/1301.json", {"issue": detailed(1301)})
    response = _update(drawing, changes)
    assert response.status_code == 400
    assert word in response.json()["detail"]
    assert use_fake.writes() == []


def test_update_checks_due_against_current_start_when_only_due_changes(drawing, use_fake):
    use_fake.add("/issues/1301.json", {"issue": detailed(1301, start_date="2026-12-14")})
    response = _update(drawing, {"dueDate": "2026-12-10"})
    assert response.status_code == 400
    assert use_fake.writes() == []


def test_update_reports_changes_redmine_silently_ignored(drawing, use_fake):
    # ワークフローで許されないステータス・割り当てられない担当者・ステータスで決まる進捗率は、Redmine が黙って無視する
    use_fake.add("/issues/1301.json", {"issue": detailed(1301, assignee=(5, "山田"), status=(1, "新規"))})
    use_fake.add("/issues/1301.json", b"", status=204, method="PUT")
    body = _update(drawing, {"statusId": 5, "assigneeId": 6, "doneRatio": 80}).json()
    assert "ステータス" in body["warning"]
    assert "担当者" in body["warning"]
    assert "進捗率" in body["warning"]
    # 付箋は Redmine の実際の値にそろえる
    assert body["issue"]["statusName"] == "新規"
    assert body["issue"]["assigneeId"] == 5


def test_update_redmine_error_is_502_with_reason(drawing, use_fake):
    use_fake.add("/issues/1301.json", {"issue": detailed(1301)})
    use_fake.add("/issues/1301.json", {"errors": ["題名 が長すぎます"]}, status=422, method="PUT")
    response = _update(drawing, {"subject": "長い題名"})
    assert response.status_code == 502
    assert "長すぎます" in response.json()["detail"]
