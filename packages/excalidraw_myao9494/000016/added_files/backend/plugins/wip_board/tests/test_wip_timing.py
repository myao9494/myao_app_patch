"""同期の時間のログ（logs/wip-sync.log）のテスト"""
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.plugins.wip_board import router as wip_router
from backend.plugins.wip_board import timing
from backend.plugins.wip_board.redmine_client import RedmineClient
from wip_fixtures import SAMPLE_CONFIG, make_issue

client = TestClient(app)


@pytest.fixture
def log_file(tmp_path, monkeypatch) -> Path:
    path = tmp_path / "logs" / "wip-sync.log"
    monkeypatch.setenv(timing.LOG_ENV, str(path))
    return path


def read(path: Path) -> str:
    for handler in timing.logger.handlers:
        handler.flush()
    return path.read_text(encoding="utf-8")


def test_each_request_is_logged_with_url_and_seconds_but_not_the_api_key(log_file, fake_redmine):
    fake_redmine.add("/issues.json", {"issues": [make_issue(1, "a")], "total_count": 1})
    api = RedmineClient("http://redmine.test", "very-secret-key", transport=fake_redmine)
    with timing.stage("pull"):
        list(api.iter_open_issues("team"))
    text = read(log_file)
    assert "GET http://redmine.test/issues.json?project_id=team&status_id=open" in text
    assert "→ 200" in text
    assert "[pull] 完了" in text and "Redmine 1 回" in text
    assert "very-secret-key" not in text


def test_failed_requests_are_logged_too(log_file, fake_redmine):
    api = RedmineClient("http://redmine.test", "k", transport=fake_redmine)
    with pytest.raises(Exception):
        with timing.stage("pull"):
            api.get("/missing.json")
    text = read(log_file)
    assert "GET http://redmine.test/missing.json → 404" in text
    assert "[pull] 失敗" in text


def test_auth_rounds_are_added_to_the_request_line(log_file):
    def transport(url, headers, method="GET", data=None):
        timing.note_auth_rounds(2)
        return 200, b"{}"

    RedmineClient("http://redmine.test", "k", transport=transport).get("/issue_statuses.json")
    assert "認証のやり直し 2 回" in read(log_file)


def test_pull_endpoint_writes_its_stage(log_file, tmp_path, monkeypatch, fake_redmine):
    (tmp_path / "board.wip.json").write_text(json.dumps(SAMPLE_CONFIG), encoding="utf-8")
    monkeypatch.setenv("REDMINE_API_KEY", "secret")
    monkeypatch.setattr(wip_router, "make_client", lambda config: RedmineClient(config.redmine.url, "secret", transport=fake_redmine))
    fake_redmine.add("/issues.json", {"issues": [], "total_count": 0})
    response = client.post("/api/wip/pull", json={"filepath": str(tmp_path / "board.excalidraw"), "boardIds": []})
    assert response.status_code == 200
    text = read(log_file)
    assert "[取得] 完了" in text
    assert "secret" not in text


def test_screen_timings_are_written(log_file, tmp_path):
    response = client.post("/api/wip/sync-timing", json={
        "filepath": str(tmp_path / "board.excalidraw"),
        "label": "同期",
        "stages": [{"name": "確認画面まで", "ms": 28052}, {"name": "図面への反映", "ms": 412}],
    })
    assert response.status_code == 200
    text = read(log_file)
    assert "[画面] 同期 board.excalidraw: 確認画面まで 28.05秒・図面への反映 0.41秒" in text


def test_log_failure_does_not_stop_the_sync(tmp_path, monkeypatch, fake_redmine):
    blocker = tmp_path / "file"
    blocker.write_text("x")
    monkeypatch.setenv(timing.LOG_ENV, str(blocker / "sub" / "wip-sync.log"))  # ファイルの下には作れない
    fake_redmine.add("/issue_statuses.json", {"issue_statuses": []})
    assert RedmineClient("http://redmine.test", "k", transport=fake_redmine).get("/issue_statuses.json") == {"issue_statuses": []}
