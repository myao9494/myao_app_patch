"""
セキュリティ対策のテスト

- 外部サイトからの書き込み系リクエスト（CSRF）とターミナル WebSocket 接続を拒否する
- 同一オリジン・localhost・設定で許可したオリジンは許可する
- Origin ヘッダーのない（ブラウザ以外の）リクエストは従来どおり許可する
- DNSリバインディング対策として、未知のホスト名（Hostヘッダー）を拒否する
- CORS は許可したオリジンにだけ応答ヘッダーを返す
- /quick/ と SPA の静的配信で配信フォルダの外のファイルを返さない
"""
import pytest
from starlette.websockets import WebSocketDisconnect

from app import security


@pytest.fixture
def target(tmp_path):
    folder = tmp_path / "work"
    folder.mkdir()
    return folder


def create_folder(client, target, **headers):
    return client.post(
        "/api/create-folder", json={"path": str(target), "name": "new"}, headers=headers
    )


class TestOriginGuard:
    def test_rejects_cross_site_write_request(self, client, target):
        response = create_folder(client, target, origin="https://evil.example.com")

        assert response.status_code == 403
        assert not (target / "new").exists()

    def test_rejects_null_origin(self, client, target):
        response = create_folder(client, target, origin="null")

        assert response.status_code == 403

    def test_allows_same_origin(self, client, target):
        response = create_folder(client, target, origin="http://testserver")

        assert response.status_code == 200
        assert (target / "new").is_dir()

    @pytest.mark.parametrize("origin", ["http://localhost:5173", "http://127.0.0.1:8001", "http://[::1]:3000"])
    def test_allows_localhost_origins(self, client, target, origin):
        assert create_folder(client, target, origin=origin).status_code == 200

    def test_allows_configured_origin(self, client, target, monkeypatch):
        from app import config

        monkeypatch.setattr(config.settings, "allowed_origins", "http://mypc.taild3cb7c.ts.net:8001, https://x.example")

        response = create_folder(client, target, origin="http://mypc.taild3cb7c.ts.net:8001")

        assert response.status_code == 200

    def test_allows_requests_without_origin(self, client, target):
        """curl やスクリプトなどブラウザ以外からの呼び出しは従来どおり"""
        assert create_folder(client, target).status_code == 200

    def test_read_requests_are_not_blocked_by_origin(self, client, target):
        response = client.get("/api/files", params={"path": str(target)}, headers={"origin": "https://evil.example.com"})

        assert response.status_code == 200
        assert "access-control-allow-origin" not in response.headers

    def test_rejects_cross_site_terminal_websocket(self, client):
        with pytest.raises(WebSocketDisconnect) as exc:
            with client.websocket_connect("/api/terminal/ws", headers={"origin": "https://evil.example.com"}):
                pass
        assert exc.value.code == 1008


class TestHostGuard:
    @pytest.mark.parametrize("host", ["evil.example.com", "evil.example.com:8001", "rebind.attacker.net"])
    def test_rejects_unknown_host_names(self, client, target, host):
        response = client.get("/api/files", params={"path": str(target)}, headers={"host": host})

        assert response.status_code == 403
        assert "access.local.json" in response.json()["detail"]

    @pytest.mark.parametrize(
        "host",
        ["localhost:8001", "127.0.0.1:8001", "[::1]:8001", "192.168.1.20:8001", "mypc.taild3cb7c.ts.net:8001", "testserver"],
    )
    def test_allows_local_ip_and_tailscale_hosts(self, client, target, host):
        response = client.get("/api/files", params={"path": str(target)}, headers={"host": host})

        assert response.status_code == 200

    def test_allows_machine_hostname(self, client, target, monkeypatch):
        from app import access_control

        monkeypatch.setattr(access_control, "_machine_names", lambda: frozenset({"my-pc", "my-pc.corp.local"}))

        response = client.get("/api/files", params={"path": str(target)}, headers={"host": "MY-PC.corp.local:8001"})

        assert response.status_code == 200

    def test_allows_configured_host(self, client, target, monkeypatch):
        """前からの環境変数 FILE_MANAGER_ALLOWED_HOSTS も、access.local.json の extraHosts と同じに効く"""
        from app import config

        monkeypatch.setattr(config.settings, "allowed_hosts", "files.corp.example")
        assert client.get("/api/files", params={"path": str(target)}, headers={"host": "files.corp.example"}).status_code == 200
        # "*"（検証しない）は使えなくなった（DNS リバインディングの道になるため）
        monkeypatch.setattr(config.settings, "allowed_hosts", "*")
        assert client.get("/api/files", params={"path": str(target)}, headers={"host": "anything.example"}).status_code == 403

    def test_access_file_extra_hosts(self, client, target, tmp_path, monkeypatch):
        path = tmp_path / "access.local.json"
        path.write_text('{"extraHosts": ["files.corp.example"]}', encoding="utf-8")
        monkeypatch.setenv("MYAO_ACCESS_FILE", str(path))
        assert client.get("/api/files", params={"path": str(target)}, headers={"host": "files.corp.example"}).status_code == 200


class TestClientGuard:
    """接続元の IP は、既定でこの PC と Tailscale だけ"""

    def test_lan_client_is_rejected(self, target):
        from fastapi.testclient import TestClient
        from app.main import app

        response = TestClient(app, client=("192.168.1.20", 5000)).get("/api/files", params={"path": str(target)})
        assert response.status_code == 403
        assert "access.local.json" in response.json()["detail"]

    @pytest.mark.parametrize("ip", ["127.0.0.1", "::1", "100.101.1.2", "fd7a:115c:a1e0::5"])
    def test_loopback_and_tailscale_are_allowed(self, target, ip):
        from fastapi.testclient import TestClient
        from app.main import app

        assert TestClient(app, client=(ip, 5000)).get("/api/files", params={"path": str(target)}).status_code == 200

    def test_access_file_can_allow_lan(self, target, tmp_path, monkeypatch):
        from fastapi.testclient import TestClient
        from app.main import app

        path = tmp_path / "access.local.json"
        path.write_text('{"allowedClients": ["127.0.0.1", "192.168.1.0/24"]}', encoding="utf-8")
        monkeypatch.setenv("MYAO_ACCESS_FILE", str(path))
        assert TestClient(app, client=("192.168.1.20", 5000)).get("/api/files", params={"path": str(target)}).status_code == 200


class TestSessionToken:
    """ターミナル・実行・OS での起動は、許可した相手でもトークンが要る"""

    def test_token_is_given_only_to_same_origin(self, bare_client):
        assert bare_client.get("/api/session").json()["token"]
        assert bare_client.get("/api/session", headers={"origin": "http://testserver"}).status_code == 200
        assert bare_client.get("/api/session", headers={"origin": "http://localhost:3001"}).status_code == 403

    def test_terminal_websocket_needs_token(self, bare_client):
        with pytest.raises(WebSocketDisconnect) as exc:
            with bare_client.websocket_connect("/api/terminal/ws") as websocket:
                websocket.receive_json()
        assert exc.value.code == 1008

    def test_terminal_websocket_accepts_token_in_query(self, bare_client, monkeypatch):
        from app.routers import terminal

        class FakeShell(terminal.ShellProcess):
            async def start(self):
                raise RuntimeError("no shell in test")

        monkeypatch.setattr(terminal, "create_shell_process", lambda cwd: FakeShell(cwd))
        monkeypatch.setattr(terminal.platform, "system", lambda: "Darwin")
        token = bare_client.get("/api/session").json()["token"]
        with bare_client.websocket_connect(f"/api/terminal/ws?token={token}") as websocket:
            message = websocket.receive_json()
        assert "Error starting shell" in message["data"]

    @pytest.mark.parametrize("path", ["/api/open/execute", "/api/open/smart", "/api/open/default", "/api/open-path"])
    def test_launch_endpoints_need_token(self, bare_client, tmp_path, monkeypatch, path):
        from app.routers import launcher

        script = tmp_path / "a.py"
        script.write_text("print(1)", encoding="utf-8")
        calls = []
        monkeypatch.setattr(launcher.subprocess, "Popen", lambda *a, **k: calls.append(a))
        response = bare_client.post(path, json={"path": str(script)})
        assert response.status_code == 403
        assert calls == []
        token = bare_client.get("/api/session").json()["token"]
        assert bare_client.post(path, json={"path": str(script)}, headers={"X-Session-Token": "wrong"}).status_code == 403
        assert bare_client.post(path, json={"path": str(script)}, headers={"X-Session-Token": token}).status_code != 403


class TestCors:
    def test_cors_headers_only_for_allowed_origins(self, client, target):
        allowed = client.options(
            "/api/create-folder",
            headers={"origin": "http://localhost:5173", "access-control-request-method": "POST"},
        )
        denied = client.options(
            "/api/create-folder",
            headers={"origin": "https://evil.example.com", "access-control-request-method": "POST"},
        )

        assert allowed.headers.get("access-control-allow-origin") == "http://localhost:5173"
        assert "access-control-allow-origin" not in denied.headers


class TestStaticServingContainment:
    def test_quick_does_not_serve_files_outside_dist(self, client, tmp_path, monkeypatch):
        from app import main

        dist = tmp_path / "quick-dist"
        dist.mkdir()
        (dist / "index.html").write_text("<html>quick</html>")
        (tmp_path / "secret.txt").write_text("SECRET")
        monkeypatch.setattr(main, "QUICK_DIST_DIR", dist)

        response = client.get("/quick/..%2fsecret.txt")

        assert "SECRET" not in response.text

    def test_static_file_helper_rejects_traversal(self, tmp_path):
        from app import main

        dist = tmp_path / "dist"
        dist.mkdir()
        (dist / "app.js").write_text("ok")
        (tmp_path / "secret.txt").write_text("SECRET")

        assert main.resolve_static_file(dist, "app.js") == dist / "app.js"
        assert main.resolve_static_file(dist, "../secret.txt") is None
        assert main.resolve_static_file(dist, "") is None
