"""接続元の制限（この PC と Tailscale だけ）・CORS の許可リスト・ファイル削除のトークン"""
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.fixture()
def app():
    return create_app()


def test_lan_client_is_rejected(app) -> None:
    response = TestClient(app, client=("192.168.1.20", 5000)).get("/api/health")
    assert response.status_code == 403
    assert "access.local.json" in response.json()["detail"]


@pytest.mark.parametrize("ip", ["127.0.0.1", "::1", "100.70.1.2", "fd7a:115c:a1e0::9"])
def test_loopback_and_tailscale_are_allowed(app, ip: str) -> None:
    assert TestClient(app, client=(ip, 5000)).get("/api/health").status_code == 200


def test_access_file_can_allow_lan(app, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    path = tmp_path / "lan.json"
    path.write_text(json.dumps({"allowedClients": ["127.0.0.1", "192.168.1.0/24"]}), encoding="utf-8")
    monkeypatch.setenv("MYAO_ACCESS_FILE", str(path))
    assert TestClient(app, client=("192.168.1.20", 5000)).get("/api/health").status_code == 200


def test_cors_is_not_open_to_every_origin(app) -> None:
    client = TestClient(app)
    evil = client.get("/api/health", headers={"Origin": "https://evil.example.com"})
    assert "access-control-allow-origin" not in evil.headers
    local = client.get("/api/health", headers={"Origin": "http://localhost:5173"})
    assert local.headers.get("access-control-allow-origin") == "http://localhost:5173"


def test_session_token_only_for_same_origin(app) -> None:
    client = TestClient(app)
    assert client.get("/api/session").json()["token"]
    assert client.get("/api/session", headers={"Origin": "http://localhost:8001"}).status_code == 403


def test_delete_file_needs_token(app, monkeypatch: pytest.MonkeyPatch) -> None:
    removed: list[str] = []
    monkeypatch.setattr("os.remove", lambda path: removed.append(path))
    client = TestClient(app, raise_server_exceptions=False)
    params = {"expected_path": "/x/a.txt"}
    assert client.delete("/api/files/1", params=params).status_code == 403
    assert client.delete("/api/files/1", params=params, headers={"X-Session-Token": "wrong"}).status_code == 403
    assert removed == []
    token = client.get("/api/session").json()["token"]
    # トークンがあれば削除の処理へ進む（このテストではインデックスの DB を用意しないので 403 以外）
    assert client.delete("/api/files/1", params=params, headers={"X-Session-Token": token}).status_code != 403
