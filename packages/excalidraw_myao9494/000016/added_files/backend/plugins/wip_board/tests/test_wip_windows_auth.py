"""
Redmine の Windows 認証（NTLM / Negotiate）と、サーバー証明書の確認の切り替え（REDMINE_VERIFY_SSL）のテスト

Windows では requests-negotiate-sspi の HttpNegotiateAuth をいっしょに送る（negotiate_transport）。
Mac では import できないので、今まで通り urllib で送る。HttpNegotiateAuth と requests の Session は偽物に替えて試す。
"""
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from backend.plugins.wip_board import redmine_client
from backend.plugins.wip_board.redmine_client import RedmineClient, RedmineError


class FakeAuth:
    """HttpNegotiateAuth の代わり（印だけ）"""


class FakeResponse:
    def __init__(self, status_code, body=None, headers=None):
        self.status_code = status_code
        self.content = json.dumps(body).encode("utf-8") if body is not None else b""
        self.headers = headers or {}


class FakeSession:
    """requests.Session の代わり。受けた通信を控え、決まった応答を返す"""

    def __init__(self, reply=None, error=None):
        self.auth = None
        self.verify = None
        self.calls = []
        self.reply = reply or FakeResponse(200, {"user": {"id": 5, "login": "yamada"}})
        self.error = error

    def request(self, method, url, **kwargs):
        self.calls.append({"method": method, "url": url, **kwargs})
        if self.error:
            raise self.error
        return self.reply


@pytest.fixture
def no_sspi(monkeypatch):
    """Mac と同じく、requests-negotiate-sspi が無いときの状態"""
    monkeypatch.setattr(redmine_client, "negotiate_auth_factory", None)


@pytest.fixture
def with_sspi(monkeypatch):
    """Windows で requests-negotiate-sspi が入っているときの状態"""
    monkeypatch.setattr(redmine_client, "negotiate_auth_factory", FakeAuth)


# --- サーバー証明書の確認（環境変数） ---

@pytest.mark.parametrize("value, expected", [(None, True), ("1", True), ("true", True), ("0", False), ("false", False), (" OFF ", False), ("no", False)])
def test_verify_ssl_from_env(monkeypatch, value, expected):
    if value is None:
        monkeypatch.delenv(redmine_client.VERIFY_SSL_ENV, raising=False)
    else:
        monkeypatch.setenv(redmine_client.VERIFY_SSL_ENV, value)
    assert redmine_client.verify_ssl_from_env() is expected


def test_without_sspi_uses_urllib_with_verify_from_env(no_sspi, monkeypatch):
    seen = []

    def fake_urllib(url, headers, method="GET", data=None, *, verify=True):
        seen.append(verify)
        return 200, b'{"user": {"id": 1}}'

    monkeypatch.setattr(redmine_client, "urllib_transport", fake_urllib)
    monkeypatch.setenv(redmine_client.VERIFY_SSL_ENV, "0")
    assert redmine_client.windows_auth_available() is False
    RedmineClient("https://redmine.test", "k").get("/users/current.json")
    monkeypatch.delenv(redmine_client.VERIFY_SSL_ENV)
    RedmineClient("https://redmine.test", "k").get("/users/current.json")
    assert seen == [False, True]


# --- Windows 認証あり ---

def test_negotiate_transport_sends_auth_and_api_key(with_sspi, monkeypatch):
    # Windows では証明書ストアを足した pem のパスが verify に入る（設計どおり）。ここは認証とキーを見るので、足すものが無いとき（Mac と同じ）に固定する
    monkeypatch.setattr(redmine_client.windows_ca, "system_bundle", lambda name: None)
    session = FakeSession()
    client = RedmineClient("http://redmine.test", "secret", transport=redmine_client.negotiate_transport(True, session))
    assert client.get("/users/current.json") == {"user": {"id": 5, "login": "yamada"}}
    assert isinstance(session.auth, FakeAuth)
    assert session.verify is True
    call = session.calls[0]
    assert call["method"] == "GET"
    assert call["url"] == "http://redmine.test/users/current.json"
    assert call["headers"]["X-Redmine-API-Key"] == "secret"


def test_negotiate_transport_posts_json_and_turns_off_verify(with_sspi):
    session = FakeSession(reply=FakeResponse(201, {"issue": {"id": 9}}))
    client = RedmineClient("https://redmine.test", "k", transport=redmine_client.negotiate_transport(False, session))
    assert client.post("/issues.json", {"issue": {"subject": "件名"}}) == {"issue": {"id": 9}}
    assert session.verify is False
    call = session.calls[0]
    # Session の verify だけだと、環境変数 REQUESTS_CA_BUNDLE に上書きされる。リクエストごとにも渡す
    assert call["verify"] is False
    assert call["method"] == "POST"
    assert json.loads(call["data"]) == {"issue": {"subject": "件名"}}
    assert call["headers"]["Content-Type"] == "application/json"


def test_negotiate_transport_verify_on_uses_windows_store_bundle(with_sspi, monkeypatch):
    monkeypatch.setattr(redmine_client.windows_ca, "system_bundle", lambda name: "C:/Temp/wip-redmine-ca.pem")
    session = FakeSession()
    RedmineClient("https://redmine.test", "k", transport=redmine_client.negotiate_transport(True, session)).get("/users/current.json")
    assert session.verify == "C:/Temp/wip-redmine-ca.pem"
    assert session.calls[0]["verify"] == "C:/Temp/wip-redmine-ca.pem"


def test_urllib_ntlm_message_on_windows_shows_why_sspi_did_not_load(monkeypatch):
    monkeypatch.setattr(redmine_client, "SSPI_IMPORT_ERROR", "ImportError: DLL load failed while importing win32security")
    monkeypatch.setattr(redmine_client.sys, "platform", "win32")
    message = redmine_client._windows_auth_missing()
    assert "requests-negotiate-sspi" in message
    assert "DLL load failed" in message


def test_negotiate_transport_empty_body_on_put(with_sspi):
    session = FakeSession(reply=FakeResponse(204))
    client = RedmineClient("http://redmine.test", "k", transport=redmine_client.negotiate_transport(True, session))
    assert client.put("/issues/1.json", {"issue": {"notes": "x"}}) == {}


def test_negotiate_transport_connection_error(with_sspi):
    session = FakeSession(error=ConnectionError("refused"))
    client = RedmineClient("http://redmine.test", "k", transport=redmine_client.negotiate_transport(True, session))
    with pytest.raises(RedmineError, match="つながりません"):
        client.get("/users/current.json")


def test_negotiate_401_still_asking_windows_auth_says_auth_failed(with_sspi):
    session = FakeSession(reply=FakeResponse(401, headers={"WWW-Authenticate": "Negotiate, NTLM"}))
    client = RedmineClient("http://redmine.test", "k", transport=redmine_client.negotiate_transport(True, session))
    with pytest.raises(RedmineError, match="Windows 認証に失敗") as info:
        client.get("/users/current.json")
    # API キーの誤り（401）と取り違えない
    assert info.value.status is None


def test_negotiate_plain_401_is_still_api_key_error(with_sspi):
    session = FakeSession(reply=FakeResponse(401))
    client = RedmineClient("http://redmine.test", "k", transport=redmine_client.negotiate_transport(True, session))
    with pytest.raises(RedmineError, match="API キー"):
        client.get("/users/current.json")


def test_default_transport_uses_windows_auth_when_available(with_sspi, monkeypatch):
    made = []
    monkeypatch.setattr(redmine_client, "negotiate_transport", lambda verify: made.append(verify) or (lambda *a: (200, b"{}")))
    monkeypatch.setenv(redmine_client.VERIFY_SSL_ENV, "off")
    RedmineClient("https://redmine.test", "k")
    assert made == [False]


# --- urllib（Mac）で、Windows 認証を求められたとき（本物の HTTP サーバーで試す） ---

class _NtlmHandler(BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        self.send_response(401)
        self.send_header("WWW-Authenticate", "Negotiate")
        self.send_header("WWW-Authenticate", "NTLM")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def log_message(self, *args):
        pass


def test_urllib_ntlm_401_explains_what_to_install(no_sspi):
    server = HTTPServer(("127.0.0.1", 0), _NtlmHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        client = RedmineClient(f"http://127.0.0.1:{server.server_port}", "k")
        with pytest.raises(RedmineError, match="requests-negotiate-sspi"):
            client.get("/users/current.json")
    finally:
        server.shutdown()
        server.server_close()


# --- 1 つのサーバーで通信の部品を使い回す（Windows 認証をやり直さない） ---

def test_clients_share_one_transport_so_the_authenticated_connection_is_reused(with_sspi, monkeypatch):
    """API の呼び出しごとに requests.Session を作ると、そのたびに Windows 認証（401 → 認証して送り直し）からやり直す"""
    made = []
    monkeypatch.setattr(redmine_client, "default_transport", lambda verify=None: made.append(verify) or (lambda *a: (200, b"{}")))
    redmine_client.reset_shared_transport()
    first = RedmineClient("http://redmine.test", "k").transport
    second = RedmineClient("http://redmine.test", "k").transport
    assert first is second
    assert made == [True]


def test_shared_transport_follows_the_verify_setting(no_sspi, monkeypatch):
    redmine_client.reset_shared_transport()
    monkeypatch.setenv(redmine_client.VERIFY_SSL_ENV, "0")
    unverified = RedmineClient("https://redmine.test", "k").transport
    monkeypatch.delenv(redmine_client.VERIFY_SSL_ENV)
    assert RedmineClient("https://redmine.test", "k").transport is not unverified


def test_negotiate_transport_sends_one_request_at_a_time(with_sspi, monkeypatch):
    """使い回す Session は同時に使わない（認証の途中の状態を持つため。Redmine にも並列で送らない）"""
    import threading
    import time

    monkeypatch.setattr(redmine_client.windows_ca, "system_bundle", lambda name: None)
    active = []
    overlaps = []

    class SlowSession(FakeSession):
        def request(self, method, url, **kwargs):
            active.append(1)
            if len(active) > 1:
                overlaps.append(url)
            time.sleep(0.05)
            active.pop()
            return FakeResponse(200, {"ok": True})

    transport = redmine_client.negotiate_transport(True, SlowSession())
    threads = [threading.Thread(target=transport, args=(f"http://redmine.test/{i}", {})) for i in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert overlaps == []
