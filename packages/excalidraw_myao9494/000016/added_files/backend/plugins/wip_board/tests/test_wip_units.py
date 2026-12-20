"""ユニットの領域・最新のコメント・ゴミ箱の子孫（/api/wip/pull と /api/wip/descendants）のテスト"""
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.plugins.wip_board import issues as wip_issues
from backend.plugins.wip_board import router as wip_router
from backend.plugins.wip_board.redmine_client import RedmineClient
from wip_fixtures import SAMPLE_CONFIG, make_issue

client = TestClient(app)
UNIT = (5, "ユニット")


@pytest.fixture
def drawing(tmp_path: Path) -> Path:
    (tmp_path / "board.wip.json").write_text(json.dumps(SAMPLE_CONFIG), encoding="utf-8")
    return tmp_path / "board.excalidraw"


@pytest.fixture
def use_fake(monkeypatch, fake_redmine):
    monkeypatch.setenv("REDMINE_API_KEY", "secret")
    monkeypatch.setattr(
        wip_router, "make_client",
        lambda config: RedmineClient(config.redmine.url, "secret", transport=fake_redmine),
    )
    wip_issues.clear_comment_cache()
    fake_redmine.add("/issues.json", {"issues": [], "total_count": 0}, project_id="quality")
    return fake_redmine


def _pull(drawing, board_ids=()):
    return client.post("/api/wip/pull", json={"filepath": str(drawing), "boardIds": list(board_ids)}).json()


def test_units_with_open_children_go_to_the_unit_area_with_their_parent(drawing, use_fake):
    """子を持つユニットは、子にユニットがいても載せ、ユニットの領域に出す印（unitArea）と親の番号を付ける"""
    use_fake.add("/issues.json", {"issues": [
        make_issue(10, "吐出ユニット", tracker=UNIT),
        make_issue(11, "ノズル部", tracker=UNIT, parent=10),
        make_issue(12, "ノズルの図面", assignee=(5, "山田"), parent=11),
        make_issue(13, "子のないユニット", tracker=UNIT),
        make_issue(20, "まとめのタスク"),
        make_issue(21, "子のタスク", parent=20),
    ], "total_count": 6}, project_id="team")
    body = _pull(drawing)
    got = {i["id"]: (i["unitArea"], i["parentId"], i["trackerName"]) for i in body["issues"]}
    assert got == {
        10: (True, None, "ユニット"),
        11: (True, 10, "ユニット"),
        12: (False, 11, "タスク"),
        13: (False, None, "ユニット"),  # 子のないユニットはふつうの付箋
        21: (False, 20, "タスク"),  # タスクの下のタスクの親（まとめ役）は今までどおり載せない
    }


def test_board_issues_also_say_whether_they_belong_to_the_unit_area(drawing, use_fake):
    use_fake.add("/issues.json", {"issues": [
        make_issue(10, "吐出ユニット", tracker=UNIT),
        make_issue(12, "ノズルの図面", parent=10),
    ], "total_count": 2}, project_id="team")
    use_fake.add("/issues.json", {"issues": [
        make_issue(30, "終わったユニット", tracker=UNIT, status=(5, "終了")),
    ], "total_count": 1}, issue_id="30")
    body = _pull(drawing, [10, 30])
    assert {i["id"]: i["unitArea"] for i in body["boardIssues"]} == {10: True, 30: False}


def _journals(issue_id, journals, updated_on="2026-12-01T09:00:00Z"):
    return {"issue": {**make_issue(issue_id, "x"), "updated_on": updated_on, "journals": journals}}


def test_pull_returns_the_latest_comment_by_anyone(drawing, use_fake):
    """コメント（注記）のある最後の履歴。注記のない履歴（ステータスだけの変更など）は飛ばす"""
    use_fake.add("/issues.json", {"issues": [make_issue(1301, "試験データ作成", assignee=(5, "山田"))],
                                  "total_count": 1}, project_id="team")
    use_fake.add("/issues/1301.json", _journals(1301, [
        {"id": 1, "user": {"id": 5, "name": "山田 太郎"}, "notes": "古いコメント", "created_on": "2026-12-10T01:00:00Z"},
        {"id": 2, "user": {"id": 6, "name": "佐藤 花子"}, "notes": "見積りを依頼しました\n来週回答", "created_on": "2026-12-15T02:00:00Z"},
        {"id": 3, "user": {"id": 5, "name": "山田 太郎"}, "notes": "", "created_on": "2026-12-16T03:00:00Z"},
    ]), include="journals")
    issue = _pull(drawing)["issues"][0]
    assert issue["lastComment"] == {"author": "佐藤 花子", "createdOn": "2026-12-15T02:00:00Z", "text": "見積りを依頼しました\n来週回答"}


def test_issue_without_comment_or_unreadable_history_has_no_comment(drawing, use_fake):
    use_fake.add("/issues.json", {"issues": [make_issue(1, "a"), make_issue(2, "b")], "total_count": 2}, project_id="team")
    use_fake.add("/issues/1.json", _journals(1, [{"id": 1, "user": {"id": 5, "name": "山田"}, "notes": None}]), include="journals")
    # 2 は履歴を読めない（404）。同期は止めず、lastComment を付けない（付箋のコメントの行に触らない）
    assert {i["id"]: i.get("lastComment", "触らない") for i in _pull(drawing)["issues"]} == {1: None, 2: "触らない"}


def test_latest_comment_is_read_again_only_when_the_issue_was_updated(drawing, use_fake):
    """同期のたびに全チケットの履歴を読まない（社内の Windows 認証の Redmine では 1 件ずつが遅い）。更新日時が変わったものだけ読み直す"""
    use_fake.add("/issues.json", {"issues": [make_issue(1, "a")], "total_count": 1}, project_id="team")
    use_fake.add("/issues/1.json", _journals(1, [{"id": 1, "user": {"name": "山田"}, "notes": "一つ目", "created_on": "2026-12-01T09:00:00Z"}]), include="journals")
    _pull(drawing)
    _pull(drawing)
    reads = [r for r in use_fake.requests if r["path"] == "/issues/1.json"]
    assert len(reads) == 1

    updated = {**make_issue(1, "a"), "updated_on": "2026-12-02T09:00:00Z"}
    use_fake.add("/issues.json", {"issues": [updated], "total_count": 1}, project_id="team")
    use_fake.add("/issues/1.json", _journals(1, [{"id": 2, "user": {"name": "佐藤"}, "notes": "二つ目", "created_on": "2026-12-02T09:00:00Z"}], "2026-12-02T09:00:00Z"), include="journals")
    assert _pull(drawing)["issues"][0]["lastComment"]["text"] == "二つ目"


def test_descendants_lists_open_children_and_grandchildren_with_depth(drawing, use_fake):
    use_fake.add("/issues.json", {"issues": [
        make_issue(11, "ノズル部", tracker=UNIT, parent=10),
        make_issue(12, "ノズルの図面", parent=11),
        make_issue(13, "吐出の試験", parent=10),
    ], "total_count": 3}, parent_id="~10", status_id="open")
    use_fake.add("/issues.json", {"issues": [], "total_count": 0}, parent_id="~40", status_id="open")
    body = client.post("/api/wip/descendants", json={"filepath": str(drawing), "ids": [10, 40]}).json()
    assert body["descendants"] == {
        "10": [
            {"id": 11, "subject": "ノズル部", "parentId": 10, "depth": 1, "statusName": "新規"},
            {"id": 12, "subject": "ノズルの図面", "parentId": 11, "depth": 2, "statusName": "新規"},
            {"id": 13, "subject": "吐出の試験", "parentId": 10, "depth": 1, "statusName": "新規"},
        ],
        "40": [],
    }


def test_descendants_redmine_error_is_502(drawing, use_fake):
    use_fake.add("/issues.json", {"errors": []}, status=401, parent_id="~10", status_id="open")
    response = client.post("/api/wip/descendants", json={"filepath": str(drawing), "ids": [10]})
    assert response.status_code == 502
