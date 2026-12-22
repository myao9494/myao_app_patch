"""ボードの付箋すべてに最新のコメントを出す

- 1 回の取得で読める件数（COMMENT_READS_PER_PULL）は、ボードにある付箋から先に使う（取り込んでいない候補に使い切られない）
- 読めなかったチケットは、同じ取得の中で 2 回試さず、番号を返す（確認画面に出す）
- 残りは /api/wip/comments で続けて読む
- 非公開のコメントは返さない（共有の図面に載せない）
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
UPDATED = "2026-12-01T09:00:00Z"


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


def _open(fake, ids):
    fake.add("/issues.json", {"issues": [make_issue(i, f"t{i}") for i in ids], "total_count": len(ids)}, project_id="team")


def _journals(fake, issue_id, *notes):
    """notes: 文字列か（文字列, 非公開か）"""
    pairs = [n if isinstance(n, tuple) else (n, False) for n in notes]
    fake.add(f"/issues/{issue_id}.json", {"issue": {**make_issue(issue_id, "x"), "journals": [
        {"id": k, "user": {"name": "山田"}, "notes": text, "private_notes": private, "created_on": UPDATED}
        for k, (text, private) in enumerate(pairs)]}}, include="journals")


def _reads(fake) -> list[int]:
    return [int(r["path"].split("/")[2].split(".")[0]) for r in fake.requests if r["path"].startswith("/issues/")]


def _pull(drawing, board_ids):
    return client.post("/api/wip/pull", json={"filepath": str(drawing), "boardIds": board_ids, "commentKnown": {}}).json()


def _comments(drawing, items):
    return client.post("/api/wip/comments", json={"filepath": str(drawing), "items": items})


def test_board_stickies_are_read_before_candidates_not_on_the_board(drawing, use_fake, monkeypatch):
    monkeypatch.setattr(wip_issues, "COMMENT_READS_PER_PULL", 2)
    _open(use_fake, [1, 2, 3, 8, 9])
    for i in (1, 2, 3, 8, 9):
        _journals(use_fake, i, f"c{i}")
    body = _pull(drawing, [8, 9])
    assert _reads(use_fake) == [8, 9]
    assert [i["lastComment"]["text"] for i in body["boardIssues"]] == ["c8", "c9"]
    # 候補の側にも同じ中身を付ける
    assert {i["id"]: "lastComment" in i for i in body["issues"]} == {1: False, 2: False, 3: False, 8: True, 9: True}


def test_unreadable_ticket_is_tried_once_per_pull_and_reported(drawing, use_fake):
    _open(use_fake, [1, 2])
    _journals(use_fake, 2, "c2")
    body = _pull(drawing, [1, 2])
    assert _reads(use_fake) == [1, 2]
    assert body["commentFailed"] == [1]
    # 次の取得ではもう一度試す
    use_fake.requests.clear()
    _journals(use_fake, 1, "c1")
    body = _pull(drawing, [1, 2])
    assert body["commentFailed"] == []
    assert body["boardIssues"][0]["lastComment"]["text"] == "c1"


def test_unreadable_candidate_not_on_the_board_is_not_reported(drawing, use_fake):
    _open(use_fake, [1, 2])
    _journals(use_fake, 2, "c2")
    assert _pull(drawing, [2])["commentFailed"] == []


def test_private_comment_is_skipped_for_the_public_one_before_it(drawing, use_fake):
    _open(use_fake, [1, 2])
    _journals(use_fake, 1, "公開", ("ないしょ", True))
    _journals(use_fake, 2, ("ないしょ", True))
    body = _pull(drawing, [1, 2])
    assert [(i["lastComment"] or {}).get("text") for i in body["boardIssues"]] == ["公開", None]
    assert "ないしょ" not in json.dumps(body, ensure_ascii=False)


def test_rest_of_the_comments_can_be_read_in_order(drawing, use_fake):
    _journals(use_fake, 1, "c1")
    _journals(use_fake, 2)
    response = _comments(drawing, {"1": UPDATED, "2": UPDATED, "3": UPDATED})
    assert response.status_code == 200
    body = response.json()
    assert {k: (v or {}).get("text") for k, v in body["comments"].items()} == {"1": "c1", "2": None}
    assert body["failed"] == [3]
    assert _reads(use_fake) == [1, 2, 3]
    # 同じ更新日時なら控えを使う（読めなかった 3 だけ試し直す）
    use_fake.requests.clear()
    _comments(drawing, {"1": UPDATED, "2": UPDATED, "3": UPDATED})
    assert _reads(use_fake) == [3]


def test_rest_request_is_limited(drawing, use_fake):
    too_many = {str(i): UPDATED for i in range(1, wip_issues.COMMENT_READS_PER_PULL + 2)}
    assert _comments(drawing, too_many).status_code == 422
    assert _reads(use_fake) == []


def test_rest_needs_the_board_config(tmp_path, use_fake):
    assert _comments(tmp_path / "none.excalidraw", {"1": UPDATED}).status_code == 404
