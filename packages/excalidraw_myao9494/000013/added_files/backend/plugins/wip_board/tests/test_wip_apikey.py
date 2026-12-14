"""Redmine の API キーを、この PC の環境変数として保存する（Windows はユーザー環境変数、Mac はシェルの設定ファイル）"""
import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.plugins.wip_board import apikey
from backend.plugins.wip_board import router as wip_router
from backend.plugins.wip_board.redmine_client import RedmineClient, api_key_from_env
from wip_fixtures import FakeRedmine

client = TestClient(app)
KEY = "0123456789abcdef0123456789abcdef01234567"


# --- 保存先の決め方と書き方（apikey.py） ---

def test_mac_appends_export_line_to_zshrc(tmp_path: Path):
    rc = tmp_path / ".zshrc"
    rc.write_text("export PATH=/opt/bin:$PATH\n", encoding="utf-8")
    target = apikey.save_api_key(KEY, platform="darwin", home=tmp_path, shell="/bin/zsh")
    assert target == str(rc)
    text = rc.read_text(encoding="utf-8")
    assert text.startswith("export PATH=/opt/bin:$PATH\n")  # 今ある行はそのまま
    assert f'export REDMINE_API_KEY="{KEY}"\n' in text


def test_mac_replaces_existing_line_and_keeps_others(tmp_path: Path):
    rc = tmp_path / ".zshrc"
    rc.write_text('alias ll="ls -l"\n  export REDMINE_API_KEY="old"\nexport REDMINE_URL=http://x\nexport REDMINE_API_KEY=older\n', encoding="utf-8")
    apikey.save_api_key(KEY, platform="darwin", home=tmp_path, shell="/bin/zsh")
    lines = rc.read_text(encoding="utf-8").splitlines()
    assert lines == ['alias ll="ls -l"', f'export REDMINE_API_KEY="{KEY}"', "export REDMINE_URL=http://x"]


@pytest.mark.skipif(os.name == "nt", reason="Windows には POSIX の権限ビットが無い")
def test_mac_new_file_is_private(tmp_path: Path):
    apikey.save_api_key(KEY, platform="darwin", home=tmp_path, shell="/bin/zsh")
    assert (tmp_path / ".zshrc").stat().st_mode & 0o077 == 0  # キーが入るので自分だけ読める


def test_mac_bash_uses_bash_profile(tmp_path: Path):
    assert apikey.save_api_key(KEY, platform="darwin", home=tmp_path, shell="/bin/bash") == str(tmp_path / ".bash_profile")


def test_rc_file_can_be_redirected_for_tests(tmp_path: Path, monkeypatch):
    target = tmp_path / "e2e" / "shellrc"
    monkeypatch.setenv("WIP_APIKEY_RC_FILE", str(target))
    assert apikey.save_api_key(KEY, platform="darwin", home=tmp_path, shell="/bin/zsh") == str(target)
    assert not (tmp_path / ".zshrc").exists()


def test_windows_writes_user_environment_variable():
    written = []
    target = apikey.save_api_key(KEY, platform="win32", windows_writer=lambda name, value: written.append((name, value)))
    assert written == [("REDMINE_API_KEY", KEY)]
    assert "ユーザー環境変数" in target


@pytest.mark.parametrize("bad", ["", "abc", 'abc"; rm -rf ~', "a" * 200, "キー1234567890"])
def test_rejects_values_that_are_not_api_keys(bad, tmp_path: Path):
    # シェルの設定ファイルに書くので、英数字以外は受け付けない（Redmine の API キーは英数字）
    with pytest.raises(apikey.ApiKeyError):
        apikey.save_api_key(bad, platform="darwin", home=tmp_path, shell="/bin/zsh")
    assert not (tmp_path / ".zshrc").exists()


def test_unsupported_os():
    with pytest.raises(apikey.ApiKeyError):
        apikey.save_api_key(KEY, platform="linux")


def test_storage_description():
    assert apikey.storage_of("win32")["platform"] == "windows"
    mac = apikey.storage_of("darwin", home=Path("/Users/me"), shell="/bin/zsh")
    assert mac == {"platform": "mac", "target": str(Path("/Users/me") / ".zshrc")}  # 区切りはテストを流す OS のもの
    assert apikey.storage_of("linux")["platform"] == "other"


# --- API（/api/wip/apikey） ---

@pytest.fixture
def mac_home(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(apikey, "current_platform", lambda: "darwin")
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))  # Windows の Path.home() は USERPROFILE を見る
    monkeypatch.setenv("SHELL", "/bin/zsh")
    monkeypatch.delenv("WIP_APIKEY_RC_FILE", raising=False)
    monkeypatch.setenv("REDMINE_API_KEY", "previous")  # テストの後に元に戻す
    return tmp_path


@pytest.fixture
def redmine(monkeypatch):
    fake = FakeRedmine()
    monkeypatch.setattr(wip_router, "make_key_client", lambda url, key: RedmineClient(url, key, transport=fake))
    return fake


def test_info_tells_where_it_will_be_saved(mac_home: Path):
    body = client.get("/api/wip/apikey").json()
    assert body == {"platform": "mac", "target": str(mac_home / ".zshrc"), "configured": True}


def test_save_checks_the_key_with_redmine_then_saves_and_takes_effect_now(mac_home: Path, redmine: FakeRedmine):
    redmine.add("/users/current.json", {"user": {"id": 5, "login": "yamada", "firstname": "太郎", "lastname": "山田"}})
    response = client.post("/api/wip/apikey", json={"apiKey": KEY, "url": "http://redmine.test"})
    assert response.status_code == 200, response.text
    assert response.json() == {"target": str(mac_home / ".zshrc"), "userName": "山田 太郎"}
    assert f'export REDMINE_API_KEY="{KEY}"' in (mac_home / ".zshrc").read_text(encoding="utf-8")
    assert os.environ["REDMINE_API_KEY"] == KEY  # サーバーを起動し直さなくても使える
    assert redmine.calls[0][1]["X-Redmine-API-Key"] == KEY


def test_key_refused_by_redmine_is_not_saved(mac_home: Path, redmine: FakeRedmine):
    redmine.add("/users/current.json", {}, status=401)
    response = client.post("/api/wip/apikey", json={"apiKey": KEY, "url": "http://redmine.test"})
    assert response.status_code == 400
    assert "受け付けて" in response.json()["detail"]
    assert not (mac_home / ".zshrc").exists()
    assert os.environ["REDMINE_API_KEY"] == "previous"


def test_save_without_url_skips_the_check(mac_home: Path):
    response = client.post("/api/wip/apikey", json={"apiKey": KEY})
    assert response.status_code == 200
    assert response.json()["userName"] is None


def test_bad_key_is_400(mac_home: Path):
    response = client.post("/api/wip/apikey", json={"apiKey": "a b"})
    assert response.status_code == 400
    assert not (mac_home / ".zshrc").exists()


def test_mac_symlinked_rc_writes_to_the_link_target(tmp_path: Path):
    # dotfiles をリンクで管理している人のリンクを壊さない
    real = tmp_path / "dotfiles" / "zshrc"
    real.parent.mkdir()
    real.write_text("export A=1\n", encoding="utf-8")
    (tmp_path / ".zshrc").symlink_to(real)
    apikey.save_api_key(KEY, platform="darwin", home=tmp_path, shell="/bin/zsh")
    assert (tmp_path / ".zshrc").is_symlink()
    assert f'export REDMINE_API_KEY="{KEY}"' in real.read_text(encoding="utf-8")


# --- 環境変数にないときは、保存先のシェルの設定ファイルから読む（`zsh --no_rcs` の端末やアプリから起動しても効く） ---

def test_key_is_read_from_rc_file_when_env_is_missing(tmp_path: Path, monkeypatch):
    rc = tmp_path / "shellrc"
    rc.write_text(f'export PATH=/x\n# コメント\nexport REDMINE_API_KEY="{KEY}"\n', encoding="utf-8")
    monkeypatch.setattr(apikey, "current_platform", lambda: "darwin")
    monkeypatch.setenv("WIP_APIKEY_RC_FILE", str(rc))
    monkeypatch.delenv("REDMINE_API_KEY", raising=False)
    assert api_key_from_env() == KEY
    assert "REDMINE_API_KEY" not in os.environ  # 環境変数は書き換えない


@pytest.mark.parametrize("line", [f"export REDMINE_API_KEY={KEY}", f"export REDMINE_API_KEY='{KEY}'", f'  export REDMINE_API_KEY="{KEY}"  # メモ'])
def test_rc_file_quoting_styles(tmp_path: Path, monkeypatch, line: str):
    rc = tmp_path / "shellrc"
    rc.write_text(line + "\n", encoding="utf-8")
    monkeypatch.setattr(apikey, "current_platform", lambda: "darwin")
    monkeypatch.setenv("WIP_APIKEY_RC_FILE", str(rc))
    monkeypatch.delenv("REDMINE_API_KEY", raising=False)
    assert api_key_from_env() == KEY


def test_env_wins_over_rc_file(tmp_path: Path, monkeypatch):
    rc = tmp_path / "shellrc"
    rc.write_text(f'export REDMINE_API_KEY="{KEY}"\n', encoding="utf-8")
    monkeypatch.setattr(apikey, "current_platform", lambda: "darwin")
    monkeypatch.setenv("WIP_APIKEY_RC_FILE", str(rc))
    monkeypatch.setenv("REDMINE_API_KEY", "fromenv123")
    assert api_key_from_env() == "fromenv123"


def test_rc_file_is_not_read_on_windows_or_when_missing(tmp_path: Path, monkeypatch):
    monkeypatch.delenv("REDMINE_API_KEY", raising=False)
    monkeypatch.setenv("WIP_APIKEY_RC_FILE", str(tmp_path / "none"))
    monkeypatch.setattr(apikey, "current_platform", lambda: "darwin")
    assert api_key_from_env() is None
    rc = tmp_path / "shellrc"
    rc.write_text(f'export REDMINE_API_KEY="{KEY}"\n', encoding="utf-8")
    monkeypatch.setenv("WIP_APIKEY_RC_FILE", str(rc))
    monkeypatch.setattr(apikey, "current_platform", lambda: "win32")
    assert api_key_from_env() is None
