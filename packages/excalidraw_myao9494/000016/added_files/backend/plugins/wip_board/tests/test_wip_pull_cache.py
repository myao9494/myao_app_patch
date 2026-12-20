"""同期の確認画面の取得も、前回の同期からの差分だけにする（この PC のキャッシュ）テスト

前回の取得の結果を backend/data/wip-cache/ に置き、次の取得では「その後に更新されたチケット」だけを Redmine に聞く。
削除・権限の変更は差分では分からないので、1 日たったか、差分だけの取得を FULL_EVERY 回したら全部読み直す。
壊れていたり設定が違ったりしたら全部読む。
"""
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.plugins.wip_board import pull_cache, timing
from backend.plugins.wip_board import router as wip_router
from backend.plugins.wip_board.redmine_client import RedmineClient
from wip_fixtures import SAMPLE_CONFIG, MiniRedmine, make_issue

client = TestClient(app)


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


def pull(drawing, board_ids):
    response = client.post("/api/wip/pull", json={"filepath": drawing, "boardIds": board_ids})
    assert response.status_code == 200, response.text
    return response.json()


def full_pull(drawing, board_ids, monkeypatch):
    """比べるための、キャッシュを使わない取得"""
    with monkeypatch.context() as m:
        m.setenv(pull_cache.SWITCH_ENV, "off")
        return pull(drawing, board_ids)


def strip(body: dict) -> dict:
    """チケットの中身（最新のコメントは 1 回 50 件ずつ読むので、取得ごとに読めた範囲が違う）"""
    return {key: [{k: v for k, v in item.items() if k != "lastComment"} for item in body[key]]
            for key in ("issues", "boardIssues")}


def log_text() -> str:
    for handler in timing.logger.handlers:
        handler.flush()
    path = timing.log_path()
    return path.read_text(encoding="utf-8") if path.exists() else ""


def cache_files() -> list[Path]:
    return sorted(pull_cache.cache_dir().glob("*.json"))


def test_second_sync_reads_only_changes_from_the_cache(redmine, drawing, monkeypatch):
    board = [1, 2, 900]
    first = pull(drawing, board)
    assert len(cache_files()) == 1
    assert "全件取り直し（キャッシュなし）" in log_text()
    redmine.take()
    second = pull(drawing, board)
    assert redmine.issue_pages() == 0  # 重い一覧のページは読まない
    assert strip(second) == strip(first)
    assert "キャッシュから差分" in log_text()
    assert second["snapshot"]  # 実行の取得は、今までどおり確認画面からの差分


def test_changes_between_syncs_are_reflected(redmine, drawing, monkeypatch):
    board = [1, 2, 3, 900]
    pull(drawing, board)
    redmine.put(make_issue(1, "仕事1（名前を変えた）", assignee=(6, "佐藤"), status=(2, "進行中")))
    redmine.put(make_issue(2, "仕事2", assignee=(5, "山田"), status=(5, "終了")))
    redmine.put(make_issue(900, "終わった（再開）", assignee=(5, "山田")))
    redmine.put(make_issue(300, "新しい仕事", assignee=(6, "佐藤")))
    redmine.put(make_issue(3, "品質へ", assignee=(5, "山田")), project="quality")
    cached = pull(drawing, board)
    assert strip(cached) == strip(full_pull(drawing, board, monkeypatch))


def test_diff_overlaps_a_little_before_the_previous_clock(redmine, drawing):
    pull(drawing, [])
    stamp = json.loads(cache_files()[0].read_text(encoding="utf-8"))["stamp"]
    redmine.take()
    pull(drawing, [])
    since = [r["query"]["updated_on"] for r in redmine.take() if "updated_on" in r["query"]]
    assert since and since[0] == ">=" + pull_cache.overlapped(stamp)
    assert pull_cache.overlapped("2026-12-19T09:03:00Z") == "2026-12-19T08:58:00Z"


def test_full_read_every_n_cached_pulls(redmine, drawing, monkeypatch):
    monkeypatch.setattr(pull_cache, "FULL_EVERY", 2)
    pull(drawing, [])
    redmine.take()
    pull(drawing, [])
    pull(drawing, [])
    assert redmine.issue_pages() == 0
    pull(drawing, [])  # 差分だけを 2 回したので全部読む
    assert redmine.issue_pages() == 4
    assert "全件取り直し（差分だけの取得を 2 回した）" in log_text()


def test_full_read_after_a_day(redmine, drawing, monkeypatch):
    pull(drawing, [])
    real = pull_cache.now_seconds
    monkeypatch.setattr(pull_cache, "now_seconds", lambda: real() + pull_cache.FULL_AFTER_SECONDS + 1)
    redmine.take()
    pull(drawing, [])
    assert redmine.issue_pages() == 4
    assert "全件取り直し（前回の全件取得から 1 日たった）" in log_text()


def test_broken_cache_falls_back_to_a_full_read_and_is_rewritten(redmine, drawing):
    pull(drawing, [])
    cache_files()[0].write_text("{壊れた", encoding="utf-8")
    redmine.take()
    body = pull(drawing, [1])
    assert redmine.issue_pages() == 4
    assert [i["id"] for i in body["boardIssues"]] == [1]
    assert "全件取り直し（キャッシュが読めない）" in log_text()
    json.loads(cache_files()[0].read_text(encoding="utf-8"))  # 書き直した


def test_other_project_settings_do_not_use_the_cache(redmine, drawing, tmp_path):
    pull(drawing, [])
    config = {**SAMPLE_CONFIG, "redmine": {**SAMPLE_CONFIG["redmine"], "projects": ["team"]}}
    other = tmp_path / "other"
    other.mkdir()
    (other / "board.wip.json").write_text(json.dumps(config), encoding="utf-8")
    redmine.take()
    pull(str(other / "board.excalidraw"), [])
    assert redmine.issue_pages() == 3
    assert len(cache_files()) == 2


def test_drawings_with_the_same_settings_share_the_cache(redmine, drawing, tmp_path):
    pull(drawing, [])
    other = tmp_path / "other"
    other.mkdir()
    (other / "board.wip.json").write_text(json.dumps(SAMPLE_CONFIG), encoding="utf-8")
    redmine.take()
    pull(str(other / "board.excalidraw"), [1, 900])
    assert redmine.issue_pages() == 0


def test_switch_off_reads_everything(redmine, drawing, monkeypatch):
    pull(drawing, [])
    redmine.take()
    full_pull(drawing, [], monkeypatch)
    assert redmine.issue_pages() == 4


def test_cache_file_has_no_api_key(redmine, drawing):
    pull(drawing, [])
    assert "secret" not in cache_files()[0].read_text(encoding="utf-8")


def test_redmine_failure_while_reading_changes_is_a_502_and_keeps_the_cache(redmine, drawing, monkeypatch):
    pull(drawing, [])
    before = cache_files()[0].read_text(encoding="utf-8")

    def broken(url, headers, method="GET", data=None):
        return 500, b"{}"

    monkeypatch.setattr(wip_router, "make_client", lambda config: RedmineClient(config.redmine.url, "secret", transport=broken))
    response = client.post("/api/wip/pull", json={"filepath": drawing, "boardIds": []})
    assert response.status_code == 502
    assert cache_files()[0].read_text(encoding="utf-8") == before
