"""ユニットの領域に出す親のトラッカーを選べる（redmine.unitTrackers）のテスト。会社の Redmine はトラッカーが「unit」"""
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.plugins.wip_board import issues as wip_issues
from backend.plugins.wip_board import router as wip_router
from backend.plugins.wip_board.config import DEFAULT_UNIT_TRACKERS, RedmineSettings
from backend.plugins.wip_board.redmine_client import RedmineClient
from wip_fixtures import SAMPLE_CONFIG, make_issue

client = TestClient(app)
UNIT_EN = (7, "unit")
UNIT_JA = (5, "ユニット")


def _drawing(tmp_path: Path, **redmine) -> Path:
    config = {**SAMPLE_CONFIG, "redmine": {**SAMPLE_CONFIG["redmine"], **redmine}}
    (tmp_path / "board.wip.json").write_text(json.dumps(config), encoding="utf-8")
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
    fake_redmine.add("/issues.json", {"issues": [
        make_issue(10, "吐出 unit", tracker=UNIT_EN),
        make_issue(11, "ノズルの図面", parent=10),
        make_issue(20, "まとめのタスク"),
        make_issue(21, "子のタスク", parent=20),
        make_issue(30, "カタカナのユニット", tracker=UNIT_JA),
        make_issue(31, "その子", parent=30),
    ], "total_count": 6}, project_id="team")
    return fake_redmine


def _areas(drawing, board_ids=()):
    body = client.post("/api/wip/pull", json={"filepath": str(drawing), "boardIds": list(board_ids)}).json()
    return {i["id"]: i["unitArea"] for i in body["issues"]}, {i["id"]: i["unitArea"] for i in body["boardIssues"]}


def test_default_unit_tracker_is_still_katakana():
    assert DEFAULT_UNIT_TRACKERS == ("ユニット",)
    settings = RedmineSettings(url="http://r", projects=["p"])
    assert settings.unitTrackers == ["ユニット"]


def test_chosen_trackers_decide_the_unit_area_and_task_parents_can_be_units(tmp_path, use_fake):
    """会社: 「unit」と「タスク」の両方に子が付く。どちらも子を持てばユニットの領域へ（タスクの親も載せる）"""
    drawing = _drawing(tmp_path, unitTrackers=["unit", "タスク"], syncTrackers=["タスク", "unit", "ユニット"])
    issues, board = _areas(drawing, [10, 20, 30])
    assert issues[10] is True and issues[20] is True  # unit とタスクの親
    assert issues[11] is False and issues[21] is False  # 子はふつうの付箋
    assert issues[30] is False  # 選んでいない「ユニット」は、子があってもふつうの付箋（違うトラッカーの子なので載る）
    assert board == {10: True, 20: True, 30: False}


def test_names_are_compared_ignoring_case_and_width(tmp_path, use_fake):
    """設定ファイルに手で書いた「Unit」「ＵＮＩＴ」でも、Redmine の「unit」に当たる"""
    for name in ("Unit", "ＵＮＩＴ", " unit "):
        issues, _ = _areas(_drawing(tmp_path, unitTrackers=[name], syncTrackers=[]))
        assert issues[10] is True, name


def test_empty_list_means_no_unit_area(tmp_path, use_fake):
    issues, _ = _areas(_drawing(tmp_path, unitTrackers=[], syncTrackers=[]))
    assert not any(issues.values())


def test_without_the_setting_the_katakana_unit_works_as_before(tmp_path, use_fake):
    issues, _ = _areas(_drawing(tmp_path, syncTrackers=[]))
    assert issues[30] is True and issues[10] is False
