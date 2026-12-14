"""
Redmine の Windows 認証（NTLM / Negotiate）と、サーバー証明書の確認の切り替えのテスト。

社内の Redmine は Windows 認証で守られていて、API キーだけだと 401（WWW-Authenticate: NTLM）になる。
Windows では requests-negotiate-sspi の HttpNegotiateAuth をいっしょに送る（NegotiateTransport）。
Mac では import できないので、今まで通り httpx だけで送る。
ここでは HttpNegotiateAuth と requests の Session を偽物に差し替えて確かめる（Mac でも動く）。
"""
import json

import httpx
import pytest

from services import redmine


class FakeAuth:
    """HttpNegotiateAuth の代わり（印だけ）。"""


class FakeResponse:
    def __init__(self, status_code, body=None, headers=None):
        self.status_code = status_code
        self.content = json.dumps(body).encode() if body is not None else b""
        self.headers = {"Content-Type": "application/json", **(headers or {})}


class FakeSession:
    """requests.Session の代わり。受けた通信を控え、決まった応答を返す。"""

    def __init__(self):
        self.auth = None
        self.verify = None
        self.calls = []
        self.closed = False
        self.reply = FakeResponse(200, {"user": {"id": 7, "login": "me", "firstname": "太郎", "lastname": "山田"}})
        self.error = None

    def request(self, method, url, **kwargs):
        self.calls.append({"method": method, "url": url, **kwargs})
        if self.error:
            raise self.error
        return self.reply

    def close(self):
        self.closed = True


@pytest.fixture
def windows(monkeypatch):
    """Windows で requests-negotiate-sspi が入っているときの状態にする。"""
    session = FakeSession()
    monkeypatch.setattr(redmine, "_negotiate_auth_factory", FakeAuth)
    monkeypatch.setattr(redmine, "_new_requests_session", lambda: session)
    # 本物の Windows では証明書ストアから pem を作るので、ここでは「ストアの束なし」にそろえる
    # （束を使うときの動きは test_verify_on_uses_windows_store_bundle が確かめる）
    monkeypatch.setattr(redmine.windows_ca, "system_bundle", lambda name: None)
    redmine.set_transport(None)
    return session


def test_without_sspi_uses_plain_httpx(monkeypatch):
    """Mac など、requests-negotiate-sspi を import できないときは今まで通り（httpx の既定の通信）。"""
    monkeypatch.setattr(redmine, "_negotiate_auth_factory", None)
    redmine.set_transport(None)
    assert redmine.windows_auth_available() is False
    assert redmine._make_transport(True) is None


def test_windows_sends_negotiate_auth_with_api_key(windows):
    with redmine.Client("https://redmine.example.com/", "secret") as client:
        user = client.current_user()
    assert user["login"] == "me"
    assert isinstance(windows.auth, FakeAuth)
    assert windows.verify is True
    call = windows.calls[0]
    assert call["method"] == "GET"
    assert call["url"] == "https://redmine.example.com/users/current.json"
    assert call["headers"]["x-redmine-api-key"] == "secret"
    # Host・Content-Length は requests が付けるので渡さない
    assert "host" not in {key.lower() for key in call["headers"]}
    assert call["allow_redirects"] is False
    assert windows.closed is True


def test_windows_sends_json_body(windows):
    windows.reply = FakeResponse(201, {"issue": {"id": 101}})
    with redmine.Client("https://redmine.example.com", "secret") as client:
        issue = client.create_issue({"subject": "設計", "project_id": 1})
    assert issue == {"id": 101}
    call = windows.calls[0]
    assert call["method"] == "POST"
    assert json.loads(call["data"]) == {"issue": {"subject": "設計", "project_id": 1}}


def test_verify_ssl_can_be_turned_off(windows):
    with redmine.Client("https://redmine.example.com", "secret", verify_ssl=False) as client:
        client.current_user()
    assert windows.verify is False
    # Session の verify だけだと、環境変数 REQUESTS_CA_BUNDLE に上書きされる。リクエストごとにも渡す
    assert windows.calls[0]["verify"] is False


def test_verify_on_uses_windows_store_bundle(windows, monkeypatch):
    monkeypatch.setattr(redmine.windows_ca, "system_bundle", lambda name: "C:/Temp/gantt-redmine-ca.pem")
    with redmine.Client("https://redmine.example.com", "secret") as client:
        client.current_user()
    assert windows.verify == "C:/Temp/gantt-redmine-ca.pem"
    assert windows.calls[0]["verify"] == "C:/Temp/gantt-redmine-ca.pem"


def test_accept_encoding_is_left_to_requests(windows):
    """httpx の Accept-Encoding（requests が解凍できない形式を含むことがある）を渡さない。"""
    with redmine.Client("https://redmine.example.com", "secret") as client:
        client.current_user()
    assert "accept-encoding" not in {key.lower() for key in windows.calls[0]["headers"]}


def test_connection_error_through_windows_auth(windows):
    windows.error = ConnectionError("refused")
    with redmine.Client("https://redmine.example.com", "secret") as client:
        with pytest.raises(redmine.RedmineError) as info:
            client.current_user()
    assert info.value.status == 502


def test_ntlm_401_without_sspi_explains_what_to_install(monkeypatch):
    """Windows 認証を求められたのに requests-negotiate-sspi が無ければ、API キーの誤りとは言わずに入れ方を伝える。"""
    monkeypatch.setattr(redmine, "_negotiate_auth_factory", None)
    redmine.set_transport(httpx.MockTransport(lambda request: httpx.Response(401, headers={"WWW-Authenticate": "NTLM"})))
    try:
        with redmine.Client("https://redmine.example.com", "secret") as client:
            with pytest.raises(redmine.RedmineError) as info:
                client.current_user()
    finally:
        redmine.set_transport(None)
    assert "requests-negotiate-sspi" in info.value.message


def test_ntlm_401_on_windows_shows_why_sspi_did_not_load(monkeypatch):
    monkeypatch.setattr(redmine, "_negotiate_auth_factory", None)
    monkeypatch.setattr(redmine, "_SSPI_IMPORT_ERROR", "ImportError: DLL load failed while importing win32security")
    monkeypatch.setattr(redmine.sys, "platform", "win32")
    status, message = redmine._describe_failure(httpx.Response(401, headers={"WWW-Authenticate": "NTLM"}))
    assert status == 400
    assert "DLL load failed" in message


def test_ntlm_401_with_sspi_says_windows_auth_failed(monkeypatch):
    monkeypatch.setattr(redmine, "_negotiate_auth_factory", FakeAuth)
    response = httpx.Response(401, headers=[("WWW-Authenticate", "Negotiate"), ("WWW-Authenticate", "NTLM")])
    status, message = redmine._describe_failure(response)
    assert status == 400
    assert "Windows 認証に失敗" in message


def test_settings_store_verify_ssl_and_report_windows_auth(client, monkeypatch):
    monkeypatch.setattr(redmine, "_negotiate_auth_factory", None)
    data = client.get("/api/redmine/settings").json()
    assert data["verify_ssl"] is True
    assert data["windows_auth"] is False
    client.put("/api/redmine/settings", json={"verify_ssl": False})
    assert client.get("/api/redmine/settings").json()["verify_ssl"] is False
    # ほかの項目だけ変えても、そのまま
    client.put("/api/redmine/settings", json={"auto_check_minutes": 5})
    assert client.get("/api/redmine/settings").json()["verify_ssl"] is False
    monkeypatch.setattr(redmine, "_negotiate_auth_factory", FakeAuth)
    assert client.get("/api/redmine/settings").json()["windows_auth"] is True


def test_connect_uses_verify_ssl_from_request_or_settings(client, windows):
    client.put("/api/redmine/settings", json={"url": "https://redmine.example.com", "api_key": "secret", "verify_ssl": False})
    windows.reply = FakeResponse(200, {"user": {"id": 7, "login": "me"}, "projects": [], "total_count": 0, "trackers": [], "issue_statuses": []})
    assert client.post("/api/redmine/connect", json={}).status_code == 200
    assert windows.verify is False
    assert client.post("/api/redmine/connect", json={"verify_ssl": True}).status_code == 200
    assert windows.verify is True
