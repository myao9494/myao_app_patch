"""同期の「実行」での取得を、確認画面の取得からの差分だけにするテスト

確認画面の取得（全部読む）の結果をサーバーが控え、実行の取得では「その後に更新されたチケット」だけを Redmine に聞く。
結果は全部読み直したときと同じになること。控えが使えなければ全部読む。
"""
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.plugins.wip_board import router as wip_router
from backend.plugins.wip_board import snapshots
from backend.plugins.wip_board.redmine_client import RedmineClient
from wip_fixtures import SAMPLE_CONFIG, MiniRedmine, make_issue

client = TestClient(app)

@pytest.fixture(autouse=True)
def without_pull_cache(monkeypatch):
    """ここでは確認画面の控え（snapshot）だけを見る。この PC のキャッシュ（test_wip_pull_cache.py）は使わない"""
    monkeypatch.setenv("WIP_PULL_CACHE", "off")


@pytest.fixture
def redmine(monkeypatch) -> MiniRedmine:
    fake = MiniRedmine()
    monkeypatch.setenv("REDMINE_API_KEY", "secret")
    monkeypatch.setattr(wip_router, "make_client", lambda config: RedmineClient(config.redmine.url, "secret", transport=fake))
    for i in range(1, 251):
        fake.put(make_issue(i, f"仕事{i}", assignee=(5, "山田")))
    fake.put(make_issue(900, "終わった", assignee=(5, "山田"), status=(5, "終了")))
    return fake


@pytest.fixture
def drawing(tmp_path: Path) -> str:
    (tmp_path / "board.wip.json").write_text(json.dumps(SAMPLE_CONFIG), encoding="utf-8")
    return str(tmp_path / "board.excalidraw")


def pull(drawing, board_ids, since=None):
    body = {"filepath": drawing, "boardIds": board_ids, **({"since": since} if since else {})}
    response = client.post("/api/wip/pull", json=body)
    assert response.status_code == 200, response.text
    return response.json()


def same_content(a: dict, b: dict) -> bool:
    """チケットの中身が同じか（最新のコメントは 1 回 50 件ずつ読むので、取得ごとに読めた範囲が違う。別のテストで見る）"""
    def strip(items):
        return [{k: v for k, v in item.items() if k != "lastComment"} for item in items]
    return all(strip(a[key]) == strip(b[key]) for key in ("issues", "boardIssues"))


def test_confirm_reads_only_what_changed_and_gets_the_same_result(redmine, drawing):
    board = [1, 2, 900]
    preview = pull(drawing, board)
    assert preview["snapshot"]
    redmine.take()
    confirm = pull(drawing, board, preview["snapshot"])
    assert redmine.issue_pages() == 0  # 全件の一覧（3 ページ）は読み直さない
    assert same_content(confirm, preview)
    assert same_content(confirm, pull(drawing, board))  # 全部読み直したときと同じ


def test_changes_after_the_preview_are_reflected(redmine, drawing):
    board = [1, 2, 3, 900]
    preview = pull(drawing, board)
    redmine.put(make_issue(1, "仕事1（名前を変えた）", assignee=(6, "佐藤"), status=(2, "進行中")))
    redmine.put(make_issue(2, "仕事2", assignee=(5, "山田"), status=(5, "終了")))  # 完了した
    redmine.put(make_issue(900, "終わった（再開）", assignee=(5, "山田")))  # 完了から戻った
    redmine.put(make_issue(300, "新しい仕事", assignee=(6, "佐藤")))  # 新しく起票された
    redmine.put(make_issue(3, "品質へ", assignee=(5, "山田")), project="quality")  # ほかの（設定にある）プロジェクトへ
    confirm = pull(drawing, board, preview["snapshot"])
    assert same_content(confirm, pull(drawing, board))
    issues = {i["id"]: i for i in confirm["issues"]}
    assert issues[1]["subject"] == "仕事1（名前を変えた）" and issues[1]["statusName"] == "進行中"
    assert 2 not in issues and 300 in issues and 900 in issues
    board_issues = {i["id"]: i for i in confirm["boardIssues"]}
    assert board_issues[2]["statusName"] == "終了" and board_issues[2]["scope"] is None
    assert board_issues[900]["scope"] == "main"


def test_board_tickets_that_the_preview_did_not_have_are_read_in_full(redmine, drawing):
    preview = pull(drawing, [1])
    confirm = pull(drawing, [1, 900], preview["snapshot"])
    assert [i["id"] for i in confirm["boardIssues"]] == [1, 900]


def test_unknown_snapshot_falls_back_to_a_full_read(redmine, drawing):
    pull(drawing, [1])
    redmine.take()
    confirm = pull(drawing, [1], "no-such-snapshot")
    assert redmine.issue_pages() == 4  # team 3 ページ + quality 1 ページ
    assert confirm["snapshot"]


def test_snapshot_of_another_drawing_is_not_used(redmine, drawing, tmp_path):
    other = tmp_path / "other"
    other.mkdir()
    (other / "board.wip.json").write_text(json.dumps(SAMPLE_CONFIG), encoding="utf-8")
    preview = pull(drawing, [1])
    redmine.take()
    pull(str(other / "board.excalidraw"), [1], preview["snapshot"])
    assert redmine.issue_pages() == 4  # team 3 ページ + quality 1 ページ


def test_snapshot_expires(redmine, drawing, monkeypatch):
    preview = pull(drawing, [1])
    monkeypatch.setattr(snapshots.time, "monotonic", lambda: 10**9)
    redmine.take()
    pull(drawing, [1], preview["snapshot"])
    assert redmine.issue_pages() == 4  # team 3 ページ + quality 1 ページ


def test_confirm_reads_comments_only_for_changed_tickets(redmine, drawing):
    """確認画面で読み切れなかったコメント（1 回 50 件まで）を、実行でまた 50 件読むと、実行が確認画面と同じだけ遅くなる"""
    preview = pull(drawing, [])
    redmine.put(make_issue(7, "仕事7（コメントが付いた）", assignee=(5, "山田")))
    redmine.take()
    pull(drawing, [], preview["snapshot"])
    reads = [r["path"] for r in redmine.take() if r["path"].startswith("/issues/")]
    assert reads == ["/issues/7.json"]
