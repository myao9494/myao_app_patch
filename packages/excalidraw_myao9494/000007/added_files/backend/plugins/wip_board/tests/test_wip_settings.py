"""設定画面（POST /api/wip/config で保存）と接続テスト（POST /api/wip/check）のテスト"""
import json
from pathlib import Path

from fastapi.testclient import TestClient

from backend.main import app
from backend.plugins.wip_board import router as wip_router
from backend.plugins.wip_board.redmine_client import RedmineClient
from wip_fixtures import SAMPLE_CONFIG

client = TestClient(app)


def test_save_config_validates_and_writes_next_to_drawing(tmp_path: Path):
    drawing = tmp_path / "board.excalidraw"
    (tmp_path / "board.wip.json").write_text(json.dumps(SAMPLE_CONFIG), encoding="utf-8")
    changed = {**SAMPLE_CONFIG, "doneRetentionDays": 14,
               "members": SAMPLE_CONFIG["members"] + [{"key": "suzuki", "name": "鈴木", "color": "#ffd8a8", "redmineUserId": 7, "wipLimit": 1}]}
    response = client.post("/api/wip/config", json={"filepath": str(drawing), "config": changed})
    assert response.status_code == 200
    saved = json.loads((tmp_path / "board.wip.json").read_text(encoding="utf-8"))
    assert saved["doneRetentionDays"] == 14
    assert [m["key"] for m in saved["members"]] == ["yamada", "sato", "suzuki"]
    assert response.json()["config"]["members"][2]["name"] == "鈴木"


def test_save_rejects_invalid_config_without_touching_file(tmp_path: Path):
    drawing = tmp_path / "board.excalidraw"
    original = json.dumps(SAMPLE_CONFIG)
    (tmp_path / "board.wip.json").write_text(original, encoding="utf-8")
    response = client.post("/api/wip/config", json={"filepath": str(drawing), "config": {**SAMPLE_CONFIG, "members": []}})
    assert response.status_code == 400
    assert "members" in response.json()["detail"]
    assert (tmp_path / "board.wip.json").read_text(encoding="utf-8") == original


def test_save_never_writes_api_key(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("REDMINE_API_KEY", "do-not-write")
    drawing = tmp_path / "board.excalidraw"
    (tmp_path / "board.wip.json").write_text(json.dumps(SAMPLE_CONFIG), encoding="utf-8")
    client.post("/api/wip/config", json={"filepath": str(drawing), "config": {**SAMPLE_CONFIG, "apiKey": "x"}})
    text = (tmp_path / "board.wip.json").read_text(encoding="utf-8")
    assert "do-not-write" not in text and "apiKey" not in text


def test_check_runs_connection_checks(tmp_path: Path, monkeypatch, fake_redmine):
    drawing = tmp_path / "board.excalidraw"
    (tmp_path / "board.wip.json").write_text(json.dumps(SAMPLE_CONFIG), encoding="utf-8")
    fake_redmine.add("/users/current.json", {}, status=401)
    monkeypatch.setenv("REDMINE_API_KEY", "secret")
    monkeypatch.setattr(wip_router, "make_client", lambda config: RedmineClient(config.redmine.url, "secret", transport=fake_redmine))
    body = client.post("/api/wip/check", json={"filepath": str(drawing)}).json()
    assert body["ok"] is False
    assert body["lines"][0].startswith("[NG] 接続と API キー")


def test_check_without_token_says_so(tmp_path: Path, monkeypatch):
    drawing = tmp_path / "board.excalidraw"
    (tmp_path / "board.wip.json").write_text(json.dumps(SAMPLE_CONFIG), encoding="utf-8")
    monkeypatch.delenv("REDMINE_API_KEY", raising=False)
    body = client.post("/api/wip/check", json={"filepath": str(drawing)}).json()
    assert body["ok"] is False
    assert "REDMINE_API_KEY" in body["lines"][0]
