"""WIP ボードを始める（設定のない図面に .wip.json を作る）API のテスト。Redmine は偽物に差し替える"""
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.plugins.wip_board import router as wip_router
from backend.plugins.wip_board.redmine_client import RedmineClient
from wip_fixtures import SAMPLE_CONFIG

client = TestClient(app)
URL = "http://redmine.test"


@pytest.fixture
def use_fake(monkeypatch, fake_redmine):
    monkeypatch.setenv("REDMINE_API_KEY", "secret")
    monkeypatch.setattr(
        wip_router, "make_url_client",
        lambda url: RedmineClient(url, "secret", transport=fake_redmine),
    )
    return fake_redmine


def _redmine_basics(fake):
    fake.add("/users/current.json", {"user": {"id": 5, "login": "yamada", "firstname": "太郎", "lastname": "山田"}})
    fake.add("/projects.json", {"projects": [
        {"id": 1, "identifier": "team", "name": "設計チーム"},
        {"id": 2, "identifier": "quality", "name": "品質"},
    ], "total_count": 2, "offset": 0, "limit": 100})
    fake.add("/issue_statuses.json", {"issue_statuses": [
        {"id": 1, "name": "新規"}, {"id": 2, "name": "進行中"}, {"id": 4, "name": "フィードバック"}, {"id": 5, "name": "終了"},
    ]})
    fake.add("/trackers.json", {"trackers": [{"id": 1, "name": "バグ"}, {"id": 2, "name": "機能"}, {"id": 4, "name": "タスク"}]})


def test_defaults_give_url_from_env_and_token_state_without_token(monkeypatch):
    monkeypatch.setenv("REDMINE_URL", "https://redmine.example.co.jp")
    monkeypatch.setenv("REDMINE_API_KEY", "do-not-leak")
    body = client.get("/api/wip/setup/defaults").json()
    assert body == {"url": "https://redmine.example.co.jp", "tokenConfigured": True}

    monkeypatch.delenv("REDMINE_URL")
    monkeypatch.delenv("REDMINE_API_KEY")
    assert client.get("/api/wip/setup/defaults").json() == {"url": "", "tokenConfigured": False}


def test_probe_returns_me_projects_and_statuses(use_fake):
    _redmine_basics(use_fake)
    response = client.post("/api/wip/setup/probe", json={"url": URL})
    assert response.status_code == 200
    body = response.json()
    assert body["me"] == {"id": 5, "login": "yamada", "name": "山田 太郎"}
    assert body["projects"] == [{"identifier": "team", "name": "設計チーム"}, {"identifier": "quality", "name": "品質"}]
    assert body["statuses"] == ["新規", "進行中", "フィードバック", "終了"]
    assert body["trackers"] == [{"id": 1, "name": "バグ"}, {"id": 2, "name": "機能"}, {"id": 4, "name": "タスク"}]
    assert all(r["method"] == "GET" for r in use_fake.requests)  # 読むだけ


def test_probe_without_tracker_list_still_connects(use_fake):
    # トラッカーの一覧を読めなくても接続はできる（登録は Redmine の既定のトラッカーになる）
    _redmine_basics(use_fake)
    use_fake.add("/trackers.json", {"errors": ["forbidden"]}, status=403)
    response = client.post("/api/wip/setup/probe", json={"url": URL})
    assert response.status_code == 200
    assert response.json()["trackers"] == []


def test_probe_follows_project_pages(use_fake):
    _redmine_basics(use_fake)
    use_fake.add("/projects.json", {"projects": [{"id": i, "identifier": f"p{i}", "name": f"P{i}"} for i in range(100)],
                                    "total_count": 101, "offset": 0, "limit": 100}, offset=0)
    use_fake.add("/projects.json", {"projects": [{"id": 100, "identifier": "p100", "name": "P100"}],
                                    "total_count": 101, "offset": 100, "limit": 100}, offset=100)
    body = client.post("/api/wip/setup/probe", json={"url": URL}).json()
    assert len(body["projects"]) == 101
    assert body["projects"][-1]["identifier"] == "p100"


def test_probe_without_token_is_400(monkeypatch):
    monkeypatch.delenv("REDMINE_API_KEY", raising=False)
    response = client.post("/api/wip/setup/probe", json={"url": URL})
    assert response.status_code == 400
    assert "REDMINE_API_KEY" in response.json()["detail"]


def test_probe_reports_redmine_failure_as_502(use_fake):
    use_fake.add("/users/current.json", {"errors": ["no"]}, status=401)
    response = client.post("/api/wip/setup/probe", json={"url": URL})
    assert response.status_code == 502
    assert response.json()["detail"]


def test_members_are_users_of_chosen_projects_without_groups_or_duplicates(use_fake):
    use_fake.add("/projects/team/memberships.json", {"memberships": [
        {"id": 1, "user": {"id": 5, "name": "山田 太郎"}},
        {"id": 2, "user": {"id": 6, "name": "佐藤 花子"}},
        {"id": 3, "group": {"id": 50, "name": "設計グループ"}},
    ], "total_count": 3})
    use_fake.add("/projects/quality/memberships.json", {"memberships": [
        {"id": 4, "user": {"id": 6, "name": "佐藤 花子"}},
        {"id": 5, "user": {"id": 7, "name": "鈴木 一郎"}},
    ], "total_count": 2})
    response = client.post("/api/wip/setup/members", json={"url": URL, "projects": ["team", "quality"]})
    assert response.status_code == 200
    assert response.json()["members"] == [
        {"id": 5, "name": "山田 太郎"}, {"id": 6, "name": "佐藤 花子"}, {"id": 7, "name": "鈴木 一郎"},
    ]


def test_member_names_follow_the_same_order_as_the_connection_result(use_fake):
    # Redmine の表示形式が「名 姓」でも、段の名前は接続の結果（姓 名）と同じ並びにそろえる
    use_fake.add("/users/current.json", {"user": {"id": 5, "login": "taro", "firstname": "太郎", "lastname": "山田"}})
    use_fake.add("/projects/team/memberships.json", {"memberships": [
        {"id": 1, "user": {"id": 5, "name": "太郎 山田"}},
        {"id": 2, "user": {"id": 6, "name": "花子 佐藤"}},
        {"id": 3, "user": {"id": 8, "name": "suzuki"}},  # 1 語の名前はそのまま
    ], "total_count": 3})
    body = client.post("/api/wip/setup/members", json={"url": URL, "projects": ["team"]}).json()
    assert [m["name"] for m in body["members"]] == ["山田 太郎", "佐藤 花子", "suzuki"]


def test_member_names_already_in_last_first_order_are_kept(use_fake):
    use_fake.add("/users/current.json", {"user": {"id": 5, "login": "taro", "firstname": "太郎", "lastname": "山田"}})
    use_fake.add("/projects/team/memberships.json", {"memberships": [
        {"id": 1, "user": {"id": 5, "name": "山田 太郎"}},
        {"id": 2, "user": {"id": 6, "name": "佐藤 花子"}},
    ], "total_count": 2})
    body = client.post("/api/wip/setup/members", json={"url": URL, "projects": ["team"]}).json()
    assert [m["name"] for m in body["members"]] == ["山田 太郎", "佐藤 花子"]


def test_members_unreadable_is_502_with_hint_to_type_ids(use_fake):
    use_fake.add("/projects/team/memberships.json", {"errors": ["forbidden"]}, status=403)
    response = client.post("/api/wip/setup/members", json={"url": URL, "projects": ["team"]})
    assert response.status_code == 502
    assert "ユーザー ID" in response.json()["detail"]


def test_create_writes_config_next_to_drawing_without_token(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("REDMINE_API_KEY", "do-not-leak")
    drawing = tmp_path / "チーム.excalidraw"
    response = client.post("/api/wip/setup/create", json={"filepath": str(drawing), "config": SAMPLE_CONFIG})
    assert response.status_code == 200
    written = (tmp_path / "チーム.wip.json").read_text(encoding="utf-8")
    assert json.loads(written)["members"][0]["name"] == "山田"
    assert "do-not-leak" not in written
    assert response.json()["config"]["redmine"]["defaultProject"] == "team"


def test_create_never_overwrites_existing_config(tmp_path: Path):
    drawing = tmp_path / "board.excalidraw"
    existing = tmp_path / "board.wip.json"
    existing.write_text('{"keep": true}', encoding="utf-8")
    response = client.post("/api/wip/setup/create", json={"filepath": str(drawing), "config": SAMPLE_CONFIG})
    assert response.status_code == 409
    assert existing.read_text(encoding="utf-8") == '{"keep": true}'


def test_create_rejects_invalid_config_and_writes_nothing(tmp_path: Path):
    drawing = tmp_path / "board.excalidraw"
    response = client.post("/api/wip/setup/create", json={"filepath": str(drawing), "config": {**SAMPLE_CONFIG, "members": []}})
    assert response.status_code == 400
    assert not (tmp_path / "board.wip.json").exists()


def test_create_for_obsidian_markdown_drawing(tmp_path: Path):
    drawing = tmp_path / "チーム.excalidraw.md"
    response = client.post("/api/wip/setup/create", json={"filepath": str(drawing), "config": SAMPLE_CONFIG})
    assert response.status_code == 200
    assert (tmp_path / "チーム.wip.json").exists()
