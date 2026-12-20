"""接続元の制限・CORS と、危険な操作（コマンドの実行・OS のアプリでの起動）のトークン"""
import json

import pytest
from fastapi.testclient import TestClient

from backend import main
from backend.main import app

client = TestClient(app)


def _token():
    return client.get("/api/session").json()["token"]


@pytest.fixture
def launched(monkeypatch):
    calls = []
    monkeypatch.setattr(main.system_open, "spawn_system_command", lambda command, cwd=None: calls.append(("run", command)) or type("P", (), {"pid": 1})())
    monkeypatch.setattr(main.system_open, "launch_with_system", lambda target: calls.append(("open", target)))
    monkeypatch.setattr(main.system_open, "open_folder_in_file_manager", lambda target: calls.append(("folder", target)))
    monkeypatch.setattr(main.system_open, "find_vscode_executable", lambda: None)
    return calls


def test_lan_client_is_rejected_and_tailscale_allowed():
    assert TestClient(app, client=("192.168.1.20", 5000)).get("/api/file-info", params={"filepath": "/x"}).status_code == 403
    assert TestClient(app, client=("100.80.1.2", 5000)).get("/api/file-info", params={"filepath": "/x"}).status_code == 200


def test_access_file_can_allow_lan(tmp_path, monkeypatch):
    path = tmp_path / "lan.json"
    path.write_text(json.dumps({"allowedClients": ["127.0.0.1", "192.168.1.0/24"]}), encoding="utf-8")
    monkeypatch.setenv("MYAO_ACCESS_FILE", str(path))
    assert TestClient(app, client=("192.168.1.20", 5000)).get("/api/file-info", params={"filepath": "/x"}).status_code == 200


def test_cors_allows_only_known_origins():
    evil = client.get("/api/file-info", params={"filepath": "/x"}, headers={"Origin": "http://192.168.1.50:3001"})
    assert "access-control-allow-origin" not in evil.headers
    tailscale = client.get("/api/file-info", params={"filepath": "/x"}, headers={"Origin": "http://100.80.1.2:3001"})
    assert tailscale.headers.get("access-control-allow-origin") == "http://100.80.1.2:3001"


def test_session_token_is_given_only_to_same_origin():
    assert client.get("/api/session").json()["token"]
    same = client.get("/api/session", headers={"Origin": "http://testserver"})
    assert same.status_code == 200
    other = client.get("/api/session", headers={"Origin": "http://localhost:8001"})
    assert other.status_code == 403


def test_run_command_needs_token(launched, tmp_path):
    body = {"command": "cmd echo hi", "working_directory": str(tmp_path)}
    assert client.post("/api/run-command", json=body).status_code == 403
    assert client.post("/api/run-command", json=body, headers={"X-Session-Token": "wrong"}).status_code == 403
    assert launched == []
    response = client.post("/api/run-command", json=body, headers={"X-Session-Token": _token()})
    assert response.status_code == 200
    assert launched == [("run", "echo hi")]


@pytest.mark.parametrize("path,body", [
    ("/api/open-file", "file"),
    ("/api/open-folder", "folder"),
    ("/api/open-in-editor", "folder"),
])
def test_os_launch_needs_token(launched, tmp_path, path, body):
    target = tmp_path / "a.txt"
    target.write_text("x", encoding="utf-8")
    payload = {"filepath": str(target)} if body == "file" else {"path": str(tmp_path)}
    assert client.post(path, json=payload).status_code == 403
    assert launched == []
    assert client.post(path, json=payload, headers={"X-Session-Token": _token()}).status_code == 200
    assert launched


def test_open_url_is_post_with_token(launched):
    url = "obsidian://open?vault=v&file=a"
    assert client.get("/api/open-url", params={"url": url}).status_code in (404, 405)  # GET では開かない
    assert launched == []
    assert client.post("/api/open-url", json={"url": url}).status_code == 403
    response = client.post("/api/open-url", json={"url": url}, headers={"X-Session-Token": _token()})
    assert response.status_code == 200
    assert launched == [("open", url)]


def test_get_open_file_does_not_launch_but_asks(launched, tmp_path):
    """GET（リンクを開いただけ）では起動しない。確かめるページを返し、そこで押したら POST で開く"""
    target = tmp_path / "a.txt"
    target.write_text("x", encoding="utf-8")
    response = client.get("/api/open-file", params={"filepath": str(target)})
    assert response.status_code == 200
    assert launched == []
    assert "開く" in response.text
    assert "/api/session" in response.text and "X-Session-Token" in response.text
    # パスはエスケープして出す
    evil = client.get("/api/open-file", params={"filepath": "</script><script>alert(1)</script>"})
    assert "<script>alert(1)" not in evil.text
