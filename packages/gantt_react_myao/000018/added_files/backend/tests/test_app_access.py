"""gantt の接続元の制限と CORS（共通の access_control.py をアプリに組み込んだもの）"""
import json

from fastapi.testclient import TestClient

from main import app


def _client(host):
    return TestClient(app, client=(host, 50000))


def test_lan_client_is_rejected_by_default():
    response = _client("192.168.1.20").get("/api/redmine/settings")
    assert response.status_code == 403
    assert "access.local.json" in response.json()["detail"]


def test_loopback_and_tailscale_clients_are_allowed():
    assert _client("127.0.0.1").get("/api/redmine/settings").status_code == 200
    assert _client("100.101.102.103").get("/api/redmine/settings").status_code == 200
    assert _client("fd7a:115c:a1e0::1").get("/api/redmine/settings").status_code == 200


def test_access_file_can_allow_lan(tmp_path, monkeypatch):
    path = tmp_path / "access.local.json"
    path.write_text(json.dumps({"allowedClients": ["127.0.0.1", "192.168.1.0/24"]}), encoding="utf-8")
    monkeypatch.setenv("MYAO_ACCESS_FILE", str(path))
    assert _client("192.168.1.20").get("/api/redmine/settings").status_code == 200


def test_cors_is_not_open_to_every_origin(client):
    evil = client.get("/api/redmine/settings", headers={"Origin": "https://evil.example.com"})
    assert "access-control-allow-origin" not in evil.headers
    local = client.get("/api/redmine/settings", headers={"Origin": "http://localhost:3001"})
    assert local.headers.get("access-control-allow-origin") == "http://localhost:3001"


def test_writes_from_other_sites_are_rejected(client):
    response = client.put(
        "/api/redmine/settings", json={"auto_check_minutes": 1}, headers={"Origin": "https://evil.example.com"}
    )
    assert response.status_code == 403


def test_rebinding_host_is_rejected(client):
    assert client.get("/api/redmine/settings", headers={"Host": "evil.example.com"}).status_code == 403
