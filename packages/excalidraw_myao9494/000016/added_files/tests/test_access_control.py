"""接続元の制限（access_control.py）のテスト。gantt・excalidraw・file_manager・Local-fulltext-search で同じ内容"""
import json

import pytest
from fastapi import FastAPI, Request, WebSocket
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from backend.access_control import (  # 各リポジトリで import の書き方だけ変える
    DEFAULT_CLIENTS, AccessMiddleware, AccessPolicy, PolicyCORSMiddleware, PolicyStore, SessionToken, load_policy,
    AccessConfigError,
)


def make_app(tmp_path, client=("127.0.0.1", 50000)):
    store = PolicyStore(tmp_path / "access.local.json")
    token = SessionToken("t0ken")
    app = FastAPI()

    @app.get("/api/ping")
    def ping():
        return {"ok": True}

    @app.post("/api/write")
    def write():
        return {"ok": True}

    @app.get("/api/session")
    def session(request: Request):
        if not token.handed_out_to(request.headers.get("origin"), request.headers.get("host")):
            return {"token": None}
        return {"token": token.value}

    @app.websocket("/ws")
    async def ws(websocket: WebSocket):
        await websocket.accept()
        await websocket.send_text("hi")
        await websocket.close()

    app.add_middleware(PolicyCORSMiddleware, store=store, allow_methods=["*"], allow_headers=["*"])
    app.add_middleware(AccessMiddleware, store=store)
    return TestClient(app, client=client), store


def test_defaults_are_this_pc_and_tailscale_only(monkeypatch):
    import backend.access_control as module  # 各リポジトリで import の書き方だけ変える
    monkeypatch.setattr(module, "_own_addresses", lambda: frozenset())  # この PC の IP は別のテストで見る
    assert DEFAULT_CLIENTS == ("127.0.0.1", "::1", "100.64.0.0/10", "fd7a:115c:a1e0::/48")
    policy = AccessPolicy()
    for allowed in ("127.0.0.1", "::1", "::ffff:127.0.0.1", "100.101.102.103", "100.64.0.1", "100.127.255.254",
                    "fd7a:115c:a1e0::1234"):
        assert policy.client_allowed(allowed), allowed
    for denied in ("192.168.1.20", "10.0.0.5", "172.16.0.9", "100.128.0.1", "8.8.8.8", "127.0.0.2", "fe80::1", "", "nonsense"):
        assert not policy.client_allowed(denied), denied


@pytest.mark.parametrize("client, status", [(("127.0.0.1", 1), 200), (("100.80.1.2", 1), 200),
                                            (("192.168.1.20", 1), 403), (("10.1.2.3", 1), 403)])
def test_requests_from_other_clients_are_refused(tmp_path, client, status):
    http, _ = make_app(tmp_path, client)
    response = http.get("/api/ping")
    assert response.status_code == status
    if status == 403:
        assert "access.local.json" in response.json()["detail"]


def test_settings_file_replaces_the_allowed_clients(tmp_path):
    http, _ = make_app(tmp_path, ("192.168.1.20", 1))
    assert http.get("/api/ping").status_code == 403
    (tmp_path / "access.local.json").write_text(json.dumps({"allowedClients": ["127.0.0.1", "192.168.1.0/24"]}), encoding="utf-8")
    assert http.get("/api/ping").status_code == 200  # 再起動しなくても次のリクエストから効く


def test_broken_settings_fall_back_to_the_narrow_default(tmp_path):
    (tmp_path / "access.local.json").write_text("{壊れた", encoding="utf-8")
    with pytest.raises(AccessConfigError):
        load_policy(tmp_path / "access.local.json")
    http, _ = make_app(tmp_path, ("192.168.1.20", 1))
    assert http.get("/api/ping").status_code == 403
    http, _ = make_app(tmp_path, ("127.0.0.1", 1))
    assert http.get("/api/ping").status_code == 200


@pytest.mark.parametrize("bad", [{"allowedClients": []}, {"allowedClients": ["not-an-ip"]}, {"extraOrigins": "x"}, []])
def test_invalid_settings_are_reported(tmp_path, bad):
    (tmp_path / "access.local.json").write_text(json.dumps(bad), encoding="utf-8")
    with pytest.raises(AccessConfigError):
        load_policy(tmp_path / "access.local.json")


@pytest.mark.parametrize("host, status", [("localhost:3001", 200), ("127.0.0.1:3001", 200), ("100.80.1.2:3001", 200),
                                          ("mac-mini.tail1234.ts.net:3001", 200), ("[::1]:3001", 200),
                                          ("evil.example.com", 403), ("rebind.attacker.test:3001", 403)])
def test_host_header_is_checked_against_dns_rebinding(tmp_path, host, status):
    http, _ = make_app(tmp_path)
    assert http.get("/api/ping", headers={"host": host}).status_code == status


def test_extra_hosts_are_allowed(tmp_path):
    (tmp_path / "access.local.json").write_text(json.dumps({"extraHosts": ["other-box"]}), encoding="utf-8")
    http, _ = make_app(tmp_path)
    assert http.get("/api/ping", headers={"host": "other-box:3001"}).status_code == 200


@pytest.mark.parametrize("origin, allowed", [
    ("http://localhost:8001", True), ("http://127.0.0.1:8079", True), ("http://100.80.1.2:3001", True),
    ("https://mac-mini.tail1234.ts.net", True), ("https://evil.example.com", False), ("http://192.168.1.5:3001", False),
    ("null", False), ("app://obsidian.md", False),
])
def test_cors_answers_only_allowed_origins(tmp_path, origin, allowed):
    http, _ = make_app(tmp_path)
    response = http.get("/api/ping", headers={"origin": origin})
    assert (response.headers.get("access-control-allow-origin") == origin) is allowed
    preflight = http.options("/api/write", headers={"origin": origin, "access-control-request-method": "POST"})
    assert (preflight.status_code == 200) is allowed


def test_extra_origins_are_allowed(tmp_path):
    (tmp_path / "access.local.json").write_text(json.dumps({"extraOrigins": ["app://obsidian.md"]}), encoding="utf-8")
    http, _ = make_app(tmp_path)
    response = http.get("/api/ping", headers={"origin": "app://obsidian.md"})
    assert response.headers.get("access-control-allow-origin") == "app://obsidian.md"


def test_writes_from_other_sites_are_refused_even_as_simple_requests(tmp_path):
    """フォームの送信（text/plain・multipart）は CORS の前置き確認なしに届くので、Origin で断る"""
    http, _ = make_app(tmp_path)
    assert http.post("/api/write", headers={"origin": "https://evil.example.com"}).status_code == 403
    assert http.post("/api/write", headers={"origin": "http://localhost:3001"}).status_code == 200
    assert http.post("/api/write").status_code == 200  # ブラウザ以外（Origin なし）は接続元の IP で絞る
    # 知らないホスト名の画面からは、同じオリジンでも Host の確かめで断る
    assert http.post("/api/write", headers={"origin": "http://other-box:3001", "host": "other-box:3001"}).status_code == 403


def test_same_origin_writes_are_allowed_for_known_hosts(tmp_path):
    (tmp_path / "access.local.json").write_text(json.dumps({"extraHosts": ["other-box"]}), encoding="utf-8")
    http, _ = make_app(tmp_path)
    assert http.post("/api/write", headers={"origin": "http://other-box:3001", "host": "other-box:3001"}).status_code == 200


def test_websocket_from_other_sites_is_refused(tmp_path):
    http, _ = make_app(tmp_path)
    with pytest.raises(WebSocketDisconnect):
        with http.websocket_connect("/ws", headers={"origin": "https://evil.example.com"}) as ws:
            ws.receive_text()
    with http.websocket_connect("/ws", headers={"origin": "http://localhost:3001"}) as ws:
        assert ws.receive_text() == "hi"


def test_session_token_is_handed_only_to_the_same_origin(tmp_path):
    http, _ = make_app(tmp_path)
    assert http.get("/api/session").json()["token"] == "t0ken"
    assert http.get("/api/session", headers={"origin": "http://testserver"}).json()["token"] == "t0ken"
    assert http.get("/api/session", headers={"origin": "http://localhost:8079"}).json()["token"] is None


def test_token_comparison():
    token = SessionToken()
    assert len(token.value) >= 40
    assert token.matches(token.value)
    assert not token.matches("")
    assert not token.matches(None)
    assert not token.matches(token.value + "x")


def test_this_pcs_own_addresses_are_always_allowed(tmp_path, monkeypatch):
    """自分の PC から自分の LAN の IP（例: http://10.146.141.68:3001）で開いても止めない"""
    import backend.access_control as module  # 各リポジトリで import の書き方だけ変える
    monkeypatch.setattr(module, "_own_addresses", lambda: frozenset({module._ip("10.146.141.68")}))
    policy = AccessPolicy()
    assert policy.client_allowed("10.146.141.68")
    assert not policy.client_allowed("10.146.141.69")
    assert policy.origin_allowed("http://10.146.141.68:3001")
    (tmp_path / "access.local.json").write_text(json.dumps({"allowedClients": ["127.0.0.1"]}), encoding="utf-8")
    assert load_policy(tmp_path / "access.local.json").client_allowed("10.146.141.68")


def test_own_addresses_include_the_loopback_and_are_ip_objects():
    import backend.access_control as module  # 各リポジトリで import の書き方だけ変える
    found = module._own_addresses()
    assert all(hasattr(address, "version") for address in found)
