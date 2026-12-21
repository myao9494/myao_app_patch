# 自分のアプリ・ブックマーク・外部アプリから開いたリンクは、確かめるページを出さずに開く
# （知らないサイトからのリンクだけ確かめる。access.local.json の許可リストと同じ考え方）
import pytest

HTML = {"accept": "text/html"}


@pytest.fixture
def launched(monkeypatch, temp_dir):
    from app import config
    from app.routers import launcher
    monkeypatch.setattr(config.settings, "_base_dir_override", temp_dir)
    monkeypatch.setattr(launcher.platform, "system", lambda: "Darwin")
    calls = []
    monkeypatch.setattr(launcher.subprocess, "Popen", lambda *a, **k: calls.append(a[0]))
    return calls


TRUSTED = [
    {"sec-fetch-site": "none"},  # ブックマーク・アドレスバー・Obsidian などほかのアプリから
    {"sec-fetch-site": "same-origin"},
    {"sec-fetch-site": "same-site"},  # localhost:3001（excalidraw）→ localhost:8001 など
    {"sec-fetch-site": "cross-site", "referer": "http://127.0.0.1:8079/search?q=x"},  # LFS（127.0.0.1）→ localhost
    {"sec-fetch-site": "cross-site", "referer": "http://mac-mini.tail1234.ts.net:8000/"},  # Tailscale の別の PC
    {"referer": "http://localhost:3001/"},  # Sec-Fetch-Site を送らない古いブラウザでも、自分のアプリからなら
]
UNTRUSTED = [
    {"sec-fetch-site": "cross-site"},
    {"sec-fetch-site": "cross-site", "referer": "https://evil.example/"},
    {"sec-fetch-site": "cross-site", "referer": "http://192.168.1.20:8000/"},  # 許可していない LAN のページ
    {},  # どこから来たか分からない
]


@pytest.mark.parametrize("headers", TRUSTED)
def test_open_path_from_own_apps_opens_directly(client, temp_dir, launched, headers):
    response = client.get("/api/open-path", params={"path": str(temp_dir / "file1.txt")}, headers={**HTML, **headers})
    assert response.status_code == 200
    assert "X-Session-Token" not in response.text  # 確かめるページではない
    assert "window.close()" in response.text
    assert launched and launched[0][0] == "open"


@pytest.mark.parametrize("headers", UNTRUSTED)
def test_open_path_from_unknown_sites_still_asks(client, temp_dir, launched, headers):
    response = client.get("/api/open-path", params={"path": str(temp_dir / "file1.txt")}, headers={**HTML, **headers})
    assert response.status_code == 200
    assert "X-Session-Token" in response.text
    assert launched == []


@pytest.mark.parametrize("headers", TRUSTED)
def test_fullpath_from_own_apps_opens_directly(client, temp_dir, launched, headers):
    target = temp_dir / "report.docx"
    target.write_bytes(b"x")
    response = client.get("/api/fullpath", params={"path": str(target)}, headers={**HTML, **headers})
    assert response.status_code == 200
    assert "X-Session-Token" not in response.text
    assert "window.close()" in response.text
    assert launched and launched[0][0] == "open"


@pytest.mark.parametrize("headers", UNTRUSTED)
def test_fullpath_from_unknown_sites_still_asks(client, temp_dir, launched, headers):
    target = temp_dir / "report.docx"
    target.write_bytes(b"x")
    response = client.get("/api/fullpath", params={"path": str(target)}, headers={**HTML, **headers})
    assert "X-Session-Token" in response.text
    assert launched == []


def test_fullpath_obsidian_from_own_apps_opens_obsidian_directly(client, temp_dir, launched, monkeypatch):
    from app import config
    note = temp_dir / "obsidian-vault" / "note.md"
    note.parent.mkdir(parents=True)
    note.write_text("# n\n", encoding="utf-8")
    prefs = temp_dir / "settings.json"
    prefs.write_text('{"markdownOpenMode": "external"}\n', encoding="utf-8")
    monkeypatch.setattr(config.settings, "_preferences_file_override", prefs)
    response = client.get("/api/fullpath", params={"path": str(note)}, headers={**HTML, "sec-fetch-site": "same-site"})
    assert "X-Session-Token" not in response.text
    assert launched[0][:3] == ["open", "-a", "Obsidian"]


def test_fullpath_redirect_targets_are_followed_without_asking(client, temp_dir, launched):
    """開いた結果がブラウザで見るもの（URL）なら、そこへ移す"""
    from app.routers import launcher
    target = temp_dir / "report.docx"
    target.write_bytes(b"x")
    launcher_result = {"success": True, "redirect": "/somewhere"}

    async def fake_open(request, decoded_path):
        return launcher_result
    import app.routers.launcher as module
    original = module._fullpath_open_result
    module._fullpath_open_result = fake_open
    try:
        response = client.get("/api/fullpath", params={"path": str(target)}, headers={**HTML, "sec-fetch-site": "none"},
                              follow_redirects=False)
    finally:
        module._fullpath_open_result = original
    assert response.status_code == 307 and response.headers["location"] == "/somewhere"
