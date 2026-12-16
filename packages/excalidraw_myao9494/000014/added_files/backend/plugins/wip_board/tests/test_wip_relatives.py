"""関連タスクの強調（GET /api/wip/relatives）のテスト。Redmine は偽物に差し替える"""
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


def child(issue_id: int, subject: str) -> dict:
    """include=children が返す子の形（番号・トラッカー・題名だけ。孫は children に入る）"""
    return {"id": issue_id, "tracker": {"id": 1, "name": "タスク"}, "subject": subject}


def with_children(issue: dict, children: list[dict]) -> dict:
    return {"issue": {**issue, "children": children}}


def get(drawing: Path, issue_id: int):
    return client.get("/api/wip/relatives", params={"filepath": str(drawing), "id": issue_id})


def test_returns_parent_siblings_and_children(drawing, use_fake):
    use_fake.add("/issues/1302.json", with_children(make_issue(1302, "画面を作る", parent=1300), [
        child(1310, "ボタン"), child(1311, "一覧"),
    ]), include="children")
    use_fake.add("/issues/1300.json", with_children(make_issue(1300, "新しい画面"), [
        child(1301, "設計"), child(1302, "画面を作る"), child(1303, "試験"),
    ]), include="children")

    response = get(drawing, 1302)
    assert response.status_code == 200
    body = response.json()
    assert body["issue"] == {"id": 1302, "subject": "画面を作る", "url": "http://redmine.test/issues/1302"}
    assert body["parent"] == {"id": 1300, "subject": "新しい画面", "url": "http://redmine.test/issues/1300"}
    # 兄弟には自分を含めない
    assert [s["id"] for s in body["siblings"]] == [1301, 1303]
    assert body["siblings"][0] == {"id": 1301, "subject": "設計", "url": "http://redmine.test/issues/1301"}
    assert [c["id"] for c in body["children"]] == [1310, 1311]


def test_without_parent_has_no_siblings(drawing, use_fake):
    use_fake.add("/issues/1300.json", with_children(make_issue(1300, "新しい画面"), [child(1301, "設計")]), include="children")
    body = get(drawing, 1300).json()
    assert body["parent"] is None
    assert body["siblings"] == []
    assert [c["id"] for c in body["children"]] == [1301]
    # 親を読みに行かない
    assert [r["path"] for r in use_fake.requests] == ["/issues/1300.json"]


def test_parent_unreadable_still_returns_the_issue(drawing, use_fake):
    # 親が見えない（権限がない別プロジェクトなど）ときも、自分と子は返す。親は番号だけ
    use_fake.add("/issues/1302.json", with_children(make_issue(1302, "画面を作る", parent=999), []), include="children")
    body = get(drawing, 1302).json()
    assert body["parent"] == {"id": 999, "subject": None, "url": "http://redmine.test/issues/999"}
    assert body["siblings"] == []


def test_unknown_issue_is_502(drawing, use_fake):
    response = get(drawing, 4040)
    assert response.status_code == 502
    assert "4040" in response.json()["detail"] or "見つかりません" in response.json()["detail"]
