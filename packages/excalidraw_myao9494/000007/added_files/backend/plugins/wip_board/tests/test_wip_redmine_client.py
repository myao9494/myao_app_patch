"""Redmine の REST API を呼ぶ部分（標準ライブラリだけで書く）のテスト"""
import pytest

from backend.plugins.wip_board.redmine_client import RedmineClient, RedmineError, api_key_from_env
from wip_fixtures import make_issue


def test_sends_api_key_header_and_json(fake_redmine):
    fake_redmine.add("/users/current.json", {"user": {"id": 5, "login": "yamada"}})
    client = RedmineClient("http://redmine.test/", "secret", transport=fake_redmine)
    assert client.get("/users/current.json") == {"user": {"id": 5, "login": "yamada"}}
    url, headers = fake_redmine.calls[0]
    assert url == "http://redmine.test/users/current.json"
    assert headers["X-Redmine-API-Key"] == "secret"


def test_base_url_with_sub_path(fake_redmine):
    fake_redmine.add("/redmine/issues.json", {"issues": [], "total_count": 0})
    client = RedmineClient("http://server.test/redmine", "k", transport=fake_redmine)
    client.get("/issues.json")
    assert fake_redmine.calls[0][0].startswith("http://server.test/redmine/issues.json")


def test_iter_open_issues_follows_pages(fake_redmine):
    first = [make_issue(i, f"件名{i}") for i in range(1, 101)]
    second = [make_issue(101, "件名101")]
    fake_redmine.add("/issues.json", {"issues": first, "total_count": 101, "offset": 0, "limit": 100}, offset="0")
    fake_redmine.add("/issues.json", {"issues": second, "total_count": 101, "offset": 100, "limit": 100}, offset="100")
    client = RedmineClient("http://redmine.test", "k", transport=fake_redmine)
    issues = list(client.iter_open_issues("team"))
    assert [i["id"] for i in issues] == list(range(1, 102))
    assert "project_id=team" in fake_redmine.calls[0][0]
    assert "status_id=open" in fake_redmine.calls[0][0]


@pytest.mark.parametrize(
    "status, phrase",
    [(401, "API キー"), (403, "REST API"), (404, "見つかりません"), (500, "500")],
)
def test_http_errors_become_japanese_messages(fake_redmine, status, phrase):
    fake_redmine.add("/issues.json", {"errors": ["x"]}, status=status)
    client = RedmineClient("http://redmine.test", "k", transport=fake_redmine)
    with pytest.raises(RedmineError) as excinfo:
        client.get("/issues.json")
    assert phrase in str(excinfo.value)
    assert excinfo.value.status == status


def test_html_response_hints_login_page(fake_redmine):
    """SSO などの別ログインがあると、JSON ではなく HTML のログイン画面が返る"""
    fake_redmine.add("/issues.json", b"<html>login</html>")
    client = RedmineClient("http://redmine.test", "k", transport=fake_redmine)
    with pytest.raises(RedmineError) as excinfo:
        client.get("/issues.json")
    assert "JSON ではありません" in str(excinfo.value)


def test_issue_url():
    client = RedmineClient("http://redmine.test/", "k", transport=lambda url, headers: (200, b"{}"))
    assert client.issue_url(1301) == "http://redmine.test/issues/1301"


def test_api_key_from_env(monkeypatch):
    monkeypatch.delenv("REDMINE_API_KEY", raising=False)
    assert api_key_from_env() is None
    monkeypatch.setenv("REDMINE_API_KEY", "  abc  ")
    assert api_key_from_env() == "abc"


def test_put_sends_json_body(fake_redmine):
    fake_redmine.add("/issues/1301.json", b"", status=204, method="PUT")
    client = RedmineClient("http://redmine.test", "k", transport=fake_redmine)
    client.put("/issues/1301.json", {"issue": {"status_id": 2}})
    request = fake_redmine.writes()[0]
    assert request["method"] == "PUT"
    assert request["json"] == {"issue": {"status_id": 2}}
    _, headers = fake_redmine.calls[0]
    assert headers["Content-Type"] == "application/json"


def test_put_422_shows_redmine_reasons(fake_redmine):
    """ワークフローの制限などで拒否されたときは、Redmine の理由をそのまま見せる"""
    fake_redmine.add("/issues/1301.json", {"errors": ["ステータス は不正な値です"]}, status=422, method="PUT")
    client = RedmineClient("http://redmine.test", "k", transport=fake_redmine)
    with pytest.raises(RedmineError) as excinfo:
        client.put("/issues/1301.json", {"issue": {"status_id": 5}})
    assert "ステータス は不正な値です" in str(excinfo.value)
    assert excinfo.value.status == 422


def test_issues_by_ids_includes_closed(fake_redmine):
    fake_redmine.add("/issues.json", {"issues": [make_issue(1, "a"), make_issue(2, "b")], "total_count": 2})
    client = RedmineClient("http://redmine.test", "k", transport=fake_redmine)
    assert [i["id"] for i in client.issues_by_ids([2, 1])] == [1, 2]
    query = fake_redmine.requests[0]["query"]
    assert query["issue_id"] == "1,2"
    assert query["status_id"] == "*"


def test_post_returns_created_issue(fake_redmine):
    fake_redmine.add("/issues.json", {"issue": make_issue(1400, "新しいタスク")}, status=201, method="POST")
    client = RedmineClient("http://redmine.test", "k", transport=fake_redmine)
    created = client.post("/issues.json", {"issue": {"project_id": "team", "subject": "新しいタスク"}})
    assert created["issue"]["id"] == 1400
    assert fake_redmine.writes()[0]["json"] == {"issue": {"project_id": "team", "subject": "新しいタスク"}}
