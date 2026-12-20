"""同期で Redmine に送るリクエストを減らす（社内の Redmine は強くなく、並列にもしない）

- 最新のコメントは、付箋が覚えている「コメントを読んだときの更新日時」（commentKnown）と同じなら読まない
- 読むのは 1 回の取得で COMMENT_READS_PER_PULL 件まで（最初の 1 回の 300 件などを何回かの同期に分ける）
- ボードのチケットの今の状態は、未完了の一覧で取れたものは取り直さない
"""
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
    fake_redmine.add("/issues.json", {"issues": [], "total_count": 0}, project_id="quality")
    return fake_redmine


def _journal_reads(fake) -> list[int]:
    return [int(r["path"].split("/")[2].split(".")[0]) for r in fake.requests if r["path"].startswith("/issues/")]


def _with_comments(fake, ids):
    for issue_id in ids:
        fake.add(f"/issues/{issue_id}.json", {"issue": {**make_issue(issue_id, "x"), "journals": [
            {"id": 1, "user": {"name": "山田"}, "notes": f"コメント{issue_id}", "created_on": "2026-12-01T09:00:00Z"}]}},
            include="journals")


def _pull(drawing, board_ids=(), known=None):
    body = {"filepath": str(drawing), "boardIds": list(board_ids)}
    if known is not None:
        body["commentKnown"] = known
    return client.post("/api/wip/pull", json=body).json()


def test_comment_is_not_read_when_the_board_already_has_it_for_that_update(drawing, use_fake):
    """付箋が覚えている更新日時と同じなら、コメントは変わっていない（コメントを書くと更新日時が変わる）"""
    use_fake.add("/issues.json", {"issues": [make_issue(1, "a"), make_issue(2, "b")], "total_count": 2}, project_id="team")
    _with_comments(use_fake, [1, 2])
    body = _pull(drawing, [1, 2], known={"1": "2026-12-01T09:00:00Z", "2": "2026-11-30T09:00:00Z"})
    assert _journal_reads(use_fake) == [2]
    issues = {i["id"]: i for i in body["issues"]}
    assert "lastComment" not in issues[1]  # 触らない
    assert issues[2]["lastComment"]["text"] == "コメント2"


def test_comment_reads_are_limited_per_pull_and_the_rest_come_next_time(drawing, use_fake, monkeypatch):
    monkeypatch.setattr(wip_issues, "COMMENT_READS_PER_PULL", 3)
    use_fake.add("/issues.json", {"issues": [make_issue(i, f"t{i}") for i in range(1, 6)], "total_count": 5}, project_id="team")
    _with_comments(use_fake, range(1, 6))
    body = _pull(drawing)
    assert _journal_reads(use_fake) == [1, 2, 3]
    assert [("lastComment" in i) for i in body["issues"]] == [True, True, True, False, False]

    # 次の同期: 読んだものは付箋が覚えているので読まず、残りを読む
    use_fake.requests.clear()
    known = {str(i): "2026-12-01T09:00:00Z" for i in (1, 2, 3)}
    body = _pull(drawing, [1, 2, 3, 4, 5], known=known)
    assert _journal_reads(use_fake) == [4, 5]
    assert [("lastComment" in i) for i in body["issues"]] == [False, False, False, True, True]


def test_unreadable_comment_leaves_the_sticky_alone(drawing, use_fake):
    """読めなかった（404・権限など）ときは「コメントなし」にしない（付箋のコメントの行を消さない）"""
    use_fake.add("/issues.json", {"issues": [make_issue(1, "a")], "total_count": 1}, project_id="team")
    issue = _pull(drawing)["issues"][0]
    assert "lastComment" not in issue


def test_board_issues_already_in_the_open_list_are_not_fetched_again(drawing, use_fake):
    """ボードのチケットの今の状態: 未完了の一覧で取れたものはそのまま使い、取れなかったもの（完了・ほかのプロジェクト）だけ ID で取る"""
    use_fake.add("/issues.json", {"issues": [make_issue(1, "a"), make_issue(2, "b")], "total_count": 2}, project_id="team")
    use_fake.add("/issues.json", {"issues": [make_issue(9, "終わった", status=(5, "終了"))], "total_count": 1}, issue_id="9")
    body = _pull(drawing, [1, 2, 9], known={})
    by_ids = [r for r in use_fake.requests if r["path"] == "/issues.json" and "issue_id" in r["query"]]
    assert [r["query"]["issue_id"] for r in by_ids] == ["9"]
    assert [(i["id"], i["statusName"], i["scope"]) for i in body["boardIssues"]] == [(1, "新規", "main"), (2, "新規", "main"), (9, "終了", None)]


def test_a_whole_pull_of_300_board_tasks_sends_few_requests_once_comments_are_known(drawing, use_fake):
    """300 件のボード: 一覧 3 ページ（100 件ずつ）+ 優先度 1 + 時計 1 = 5 回（ID で取り直さない・コメントも読まない）"""
    many = [make_issue(i, f"t{i}") for i in range(1, 301)]
    for page in range(3):
        use_fake.add("/issues.json", {"issues": many[page * 100:(page + 1) * 100], "total_count": 300},
                     project_id="team", offset=page * 100)
    use_fake.add("/enumerations/issue_priorities.json", {"issue_priorities": []})
    known = {str(i): "2026-12-01T09:00:00Z" for i in range(1, 301)}
    body = _pull(drawing, range(1, 301), known=known)
    team_or_other = [r for r in use_fake.requests]
    assert len(body["boardIssues"]) == 300
    # quality（空）の一覧 1 回と、Redmine の時計（最後に更新された 1 件。次の取得で差分だけを読むため）1 回を足して 6 回
    assert len(team_or_other) == 6
    assert sum(1 for r in team_or_other if r["query"].get("sort") == "updated_on:desc") == 1
