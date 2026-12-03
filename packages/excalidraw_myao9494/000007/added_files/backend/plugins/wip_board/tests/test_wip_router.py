"""WIP ボードの API（/api/wip/*）のテスト。Redmine は偽物に差し替える"""
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.plugins.wip_board import router as wip_router
from backend.plugins.wip_board.redmine_client import RedmineClient
from wip_fixtures import SAMPLE_CONFIG, make_issue

client = TestClient(app)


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
    return fake_redmine


def test_config_missing_means_not_a_wip_board(tmp_path: Path):
    response = client.get("/api/wip/config", params={"filepath": str(tmp_path / "plain.excalidraw")})
    assert response.status_code == 200
    assert response.json()["exists"] is False


def test_config_returns_settings_and_token_state_without_token(drawing, monkeypatch):
    monkeypatch.setenv("REDMINE_API_KEY", "do-not-leak")
    body = client.get("/api/wip/config", params={"filepath": str(drawing)}).json()
    assert body["exists"] is True
    assert body["tokenConfigured"] is True
    assert body["config"]["members"][0]["name"] == "山田"
    assert "do-not-leak" not in json.dumps(body)


def test_config_broken_returns_400(tmp_path: Path):
    (tmp_path / "board.wip.json").write_text("{", encoding="utf-8")
    response = client.get("/api/wip/config", params={"filepath": str(tmp_path / "board.excalidraw")})
    assert response.status_code == 400
    assert "board.wip.json" in response.json()["detail"]


def test_pull_returns_member_and_unassigned_issues(drawing, use_fake):
    use_fake.add("/issues.json", {"issues": [
        make_issue(1301, "試験データ作成", assignee=(6, "佐藤")),
        make_issue(1313, "備品発注"),
        make_issue(1400, "他チームの仕事", assignee=(99, "他人")),
    ], "total_count": 3}, project_id="team")
    use_fake.add("/issues.json", {"issues": [
        make_issue(1301, "試験データ作成", assignee=(6, "佐藤")),  # 親子プロジェクトで重複しても 1 件
        make_issue(1500, "品質の確認", project=(2, "品質"), assignee=(5, "山田"), status=(2, "進行中")),
    ], "total_count": 2}, project_id="quality")

    response = client.post("/api/wip/pull", json={"filepath": str(drawing)})
    assert response.status_code == 200
    issues = {i["id"]: i for i in response.json()["issues"]}
    assert sorted(issues) == [1301, 1313, 1500]
    assert issues[1301] == {
        "id": 1301, "subject": "試験データ作成", "projectId": 1, "projectName": "チーム",
        "assigneeId": 6, "assigneeName": "佐藤", "statusId": 1, "statusName": "新規",
        "updatedOn": "2026-12-01T09:00:00Z", "url": "http://redmine.test/issues/1301",
        "startDate": None, "dueDate": None,
    }
    assert issues[1313]["assigneeId"] is None


def test_pull_without_token_is_400(drawing, monkeypatch):
    monkeypatch.delenv("REDMINE_API_KEY", raising=False)
    response = client.post("/api/wip/pull", json={"filepath": str(drawing)})
    assert response.status_code == 400
    assert "REDMINE_API_KEY" in response.json()["detail"]


def test_pull_redmine_error_is_502_with_message(drawing, use_fake):
    use_fake.add("/issues.json", {"errors": []}, status=401)
    response = client.post("/api/wip/pull", json={"filepath": str(drawing)})
    assert response.status_code == 502
    assert "API キー" in response.json()["detail"]


def test_pull_without_config_is_404(tmp_path: Path, use_fake):
    response = client.post("/api/wip/pull", json={"filepath": str(tmp_path / "plain.excalidraw")})
    assert response.status_code == 404


def test_pull_also_returns_current_state_of_board_tickets(drawing, use_fake):
    """ボードにあるチケットは、完了していてもメンバー以外が担当でも今の状態を返す（Redmine 側の変更を反映するため）"""
    use_fake.add("/issues.json", {"issues": [], "total_count": 0}, project_id="team")
    use_fake.add("/issues.json", {"issues": [], "total_count": 0}, project_id="quality")
    use_fake.add("/issues.json", {"issues": [
        make_issue(1301, "試験データ作成", assignee=(99, "他人"), status=(5, "終了")),
    ], "total_count": 1}, issue_id="1301,1302")
    body = client.post("/api/wip/pull", json={"filepath": str(drawing), "boardIds": [1302, 1301]}).json()
    assert body["issues"] == []
    assert [(i["id"], i["assigneeId"], i["statusName"]) for i in body["boardIssues"]] == [(1301, 99, "終了")]


STATUSES = {"issue_statuses": [
    {"id": 1, "name": "新規", "is_closed": False}, {"id": 2, "name": "進行中", "is_closed": False},
    {"id": 4, "name": "フィードバック", "is_closed": False}, {"id": 5, "name": "終了", "is_closed": True}]}


def test_push_writes_only_given_fields(drawing, use_fake):
    use_fake.add("/issue_statuses.json", STATUSES)
    use_fake.add("/issues/1301.json", b"", status=204, method="PUT")
    use_fake.add("/issues/1302.json", b"", status=204, method="PUT")
    use_fake.add("/issues/1303.json", b"", status=204, method="PUT")
    response = client.post("/api/wip/push", json={"filepath": str(drawing), "updates": [
        {"id": 1301, "assigneeId": 6, "statusName": "進行中"},
        {"id": 1302, "assigneeId": None},
        {"id": 1303, "subject": "新しい件名", "notes": "待ち: 業者の見積り"},
    ]})
    assert response.status_code == 200
    assert response.json()["results"] == [{"id": 1301, "ok": True, "error": None},
                                          {"id": 1302, "ok": True, "error": None},
                                          {"id": 1303, "ok": True, "error": None}]
    writes = {w["path"]: w["json"]["issue"] for w in use_fake.writes()}
    assert writes["/issues/1301.json"] == {"assigned_to_id": 6, "status_id": 2}
    assert writes["/issues/1302.json"] == {"assigned_to_id": ""}  # 担当者なし（共通の段）
    assert writes["/issues/1303.json"] == {"subject": "新しい件名", "notes": "待ち: 業者の見積り"}


def test_push_failure_of_one_does_not_stop_others(drawing, use_fake):
    use_fake.add("/issue_statuses.json", STATUSES)
    use_fake.add("/issues/1301.json", {"errors": ["ステータス は不正な値です"]}, status=422, method="PUT")
    use_fake.add("/issues/1302.json", b"", status=204, method="PUT")
    results = client.post("/api/wip/push", json={"filepath": str(drawing), "updates": [
        {"id": 1301, "statusName": "終了"}, {"id": 1302, "statusName": "存在しない"}, {"id": 1303, "subject": "x"},
    ]}).json()["results"]
    assert results[0]["ok"] is False and "不正な値" in results[0]["error"]
    assert results[1]["ok"] is False and "存在しない" in results[1]["error"]
    assert results[2]["ok"] is False and "404" in results[2]["error"]
    assert [w["path"] for w in use_fake.writes()] == ["/issues/1301.json", "/issues/1303.json"]


def test_push_without_token_is_400(drawing, monkeypatch):
    monkeypatch.delenv("REDMINE_API_KEY", raising=False)
    response = client.post("/api/wip/push", json={"filepath": str(drawing), "updates": [{"id": 1, "subject": "x"}]})
    assert response.status_code == 400


def test_pull_returns_start_and_due_dates(drawing, use_fake):
    use_fake.add("/issues.json", {"issues": [
        make_issue(1, "a", assignee=(5, "山田"), start_date="2026-12-10", due_date="2026-12-20"),
    ], "total_count": 1}, project_id="team")
    use_fake.add("/issues.json", {"issues": [], "total_count": 0}, project_id="quality")
    issue = client.post("/api/wip/pull", json={"filepath": str(drawing)}).json()["issues"][0]
    assert (issue["startDate"], issue["dueDate"]) == ("2026-12-10", "2026-12-20")


def test_me_matches_api_key_owner_to_member(drawing, use_fake):
    use_fake.add("/users/current.json", {"user": {"id": 6, "login": "sato"}})
    assert client.get("/api/wip/me", params={"filepath": str(drawing)}).json() == {
        "userId": 6, "login": "sato", "memberKey": "sato", "memberName": "佐藤"}


def test_me_when_owner_is_not_a_member(drawing, use_fake):
    use_fake.add("/users/current.json", {"user": {"id": 99, "login": "other"}})
    body = client.get("/api/wip/me", params={"filepath": str(drawing)}).json()
    assert body["memberKey"] is None and body["userId"] == 99
