"""API キーは、この PC の REDMINE_URL の Redmine にだけ送る（共有の .wip.json の URL が違えば同期しない）"""
import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.plugins.wip_board import apikey
from backend.plugins.wip_board import router as wip_router
from backend.plugins.wip_board.redmine_client import RedmineClient, url_from_env
from wip_fixtures import FakeRedmine

client = TestClient(app)
KEY = "0123456789abcdef0123456789abcdef01234567"


class _Config:
    class redmine:
        url = "https://redmine.example.co.jp"


def test_board_url_must_match_this_pc(monkeypatch):
    monkeypatch.setenv("REDMINE_API_KEY", "secret")
    monkeypatch.setenv("REDMINE_URL", "https://evil.example.com")
    with pytest.raises(wip_router.HTTPException) as exc_info:
        wip_router.make_client(_Config)
    assert exc_info.value.status_code == 400
    detail = exc_info.value.detail
    assert "https://redmine.example.co.jp" in detail and "https://evil.example.com" in detail
    assert "REDMINE_URL" in detail


@pytest.mark.parametrize("pc_url", [
    "https://redmine.example.co.jp", "https://redmine.example.co.jp/", "HTTPS://Redmine.Example.co.jp",
    "https://redmine.example.co.jp/projects/team/issues",
])
def test_same_redmine_is_allowed(monkeypatch, pc_url):
    monkeypatch.setenv("REDMINE_API_KEY", "secret")
    monkeypatch.setenv("REDMINE_URL", pc_url)
    assert isinstance(wip_router.make_client(_Config), RedmineClient)


def test_missing_pc_url_tells_how_to_set_it(monkeypatch):
    monkeypatch.setenv("REDMINE_API_KEY", "secret")
    with pytest.raises(wip_router.HTTPException) as exc_info:
        wip_router.make_client(_Config)
    assert exc_info.value.status_code == 400
    assert "REDMINE_URL" in exc_info.value.detail
    assert "API キーを設定" in exc_info.value.detail


def test_setup_probe_does_not_send_key_to_other_url(monkeypatch):
    monkeypatch.setenv("REDMINE_API_KEY", "secret")
    monkeypatch.setenv("REDMINE_URL", "https://redmine.example.co.jp")
    response = client.post("/api/wip/setup/probe", json={"url": "https://evil.example.com"})
    assert response.status_code == 400


def test_pc_url_is_read_from_rc_file_on_mac(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(apikey, "current_platform", lambda: "darwin")
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("SHELL", "/bin/zsh")
    (tmp_path / ".zshrc").write_text('export REDMINE_URL="https://redmine.example.co.jp"\n', encoding="utf-8")
    assert url_from_env() == "https://redmine.example.co.jp"


@pytest.fixture
def mac_home(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(apikey, "current_platform", lambda: "darwin")
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    monkeypatch.setenv("SHELL", "/bin/zsh")
    monkeypatch.delenv("WIP_APIKEY_RC_FILE", raising=False)
    monkeypatch.setenv("REDMINE_API_KEY", "previous")
    fake = FakeRedmine()
    fake.add("/users/current.json", {"user": {"id": 5, "login": "yamada", "firstname": "太郎", "lastname": "山田"}})
    monkeypatch.setattr(wip_router, "make_key_client", lambda url, key: RedmineClient(url, key, transport=fake))
    return tmp_path


def test_saving_key_with_board_url_also_saves_pc_url(mac_home: Path):
    """「API キーを設定」で、キーといっしょに、この図面の Redmine の URL を REDMINE_URL として保存する"""
    response = client.post("/api/wip/apikey", json={"apiKey": KEY, "url": "https://redmine.example.co.jp/"})
    assert response.status_code == 200, response.text
    text = (mac_home / ".zshrc").read_text(encoding="utf-8")
    assert f'export REDMINE_API_KEY="{KEY}"' in text
    assert 'export REDMINE_URL="https://redmine.example.co.jp"' in text
    assert os.environ["REDMINE_URL"] == "https://redmine.example.co.jp"
    assert isinstance(wip_router.make_client(_Config), RedmineClient)


def test_windows_saves_both_user_environment_variables():
    written = []
    apikey.save_api_key(KEY, url="https://redmine.example.co.jp", platform="win32",
                        windows_writer=lambda name, value: written.append((name, value)))
    assert written == [("REDMINE_API_KEY", KEY), ("REDMINE_URL", "https://redmine.example.co.jp")]


@pytest.mark.parametrize("bad", ['https://x" ; rm -rf ~', "ftp://redmine", "redmine.example.com", "https://a b"])
def test_url_with_shell_characters_is_rejected(bad, tmp_path: Path):
    with pytest.raises(apikey.ApiKeyError):
        apikey.save_api_key(KEY, url=bad, platform="darwin", home=tmp_path, shell="/bin/zsh")
    assert not (tmp_path / ".zshrc").exists()


def test_e2e_switch_allows_only_loopback_redmine(monkeypatch):
    monkeypatch.setenv("REDMINE_API_KEY", "secret")
    monkeypatch.setenv("WIP_E2E_LOCAL_REDMINE", "1")
    assert isinstance(wip_router.make_url_client("http://127.0.0.1:43210"), RedmineClient)
    with pytest.raises(wip_router.HTTPException):
        wip_router.make_url_client("https://evil.example.com")


def test_config_tells_whether_this_pc_may_send_key_to_board_redmine(tmp_path: Path, monkeypatch):
    """パネルが「API キーを設定」を出すかを決める（キーはあっても、この図面の Redmine に送ってよいか）"""
    import json

    from wip_fixtures import SAMPLE_CONFIG

    (tmp_path / "board.wip.json").write_text(json.dumps(SAMPLE_CONFIG), encoding="utf-8")
    params = {"filepath": str(tmp_path / "board.excalidraw")}
    monkeypatch.setenv("REDMINE_API_KEY", "secret")
    assert client.get("/api/wip/config", params=params).json()["redmineUrlMatches"] is False
    monkeypatch.setenv("REDMINE_URL", "http://other.test")
    assert client.get("/api/wip/config", params=params).json()["redmineUrlMatches"] is False
    monkeypatch.setenv("REDMINE_URL", "http://redmine.test/")
    assert client.get("/api/wip/config", params=params).json()["redmineUrlMatches"] is True


def test_setup_defaults_read_pc_url_from_rc_file(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(apikey, "current_platform", lambda: "darwin")
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("SHELL", "/bin/zsh")
    (tmp_path / ".zshrc").write_text('export REDMINE_URL="https://redmine.example.co.jp"\n', encoding="utf-8")
    assert client.get("/api/wip/setup/defaults").json()["url"] == "https://redmine.example.co.jp"
