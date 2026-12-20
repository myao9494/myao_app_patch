"""
テスト用のフィクスチャと共通設定
"""
import shutil
import tempfile
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.main import app


@pytest.fixture
def anyio_backend():
    """asyncio固有APIを使うバックエンド実装の非同期テストをasyncioで実行する。"""
    return "asyncio"


@pytest.fixture
def client():
    """テスト用のFastAPIクライアント（画面と同じく、危険な操作のトークンを付ける）"""
    from app.security import SESSION_TOKEN

    return TestClient(app, headers={"X-Session-Token": SESSION_TOKEN.value})


@pytest.fixture
def bare_client():
    """トークンを付けないクライアント（ほかのページ・スクリプトからの呼び出し）"""
    return TestClient(app)


@pytest.fixture(autouse=True)
def isolated_access_file(monkeypatch, tmp_path):
    """この PC の接続元の設定（access.local.json）を読まない（無いファイル = 既定。テストが tmp_path に書けばそれを読む）"""
    monkeypatch.setenv("MYAO_ACCESS_FILE", str(tmp_path / "access.local.json"))


@pytest.fixture
def temp_dir():
    """テスト用の一時ディレクトリを作成"""
    with tempfile.TemporaryDirectory() as tmpdir:
        # テスト用のファイルとフォルダを作成
        test_dir = Path(tmpdir)

        # フォルダ作成
        (test_dir / "folder1").mkdir()
        (test_dir / "folder2").mkdir()

        # ファイル作成
        (test_dir / "file1.txt").write_text("test content 1")
        (test_dir / "file2.md").write_text("# Markdown")
        (test_dir / "folder1" / "nested.txt").write_text("nested content")

        yield test_dir


@pytest.fixture(autouse=True)
def isolated_preferences(monkeypatch, tmp_path_factory):
    """リポジトリの settings.json（利用者のパス置換設定など）をテストで読み書きしない"""
    from app import config

    preferences_path = tmp_path_factory.mktemp("prefs") / "settings.json"
    monkeypatch.setattr(config.settings, "_preferences_file_override", preferences_path)
    return preferences_path


@pytest.fixture(autouse=True)
def fake_trash(monkeypatch, tmp_path_factory):
    """
    実際のゴミ箱を汚さないよう send2trash（Windows は SHFileOperationW）を一時フォルダへの移動に差し替える。
    trash.items には (元のパス, 退避先パス) が記録される。
    """
    import send2trash

    trash_dir = tmp_path_factory.mktemp("trash")
    state = SimpleNamespace(dir=trash_dir, items=[], fail=False)

    def fake_send2trash(path):
        if state.fail:
            raise OSError("trash unavailable")
        src = Path(path)
        dest = trash_dir / f"{len(state.items)}_{src.name}"
        shutil.move(str(src), str(dest))
        state.items.append((str(src), dest))

    monkeypatch.setattr(send2trash, "send2trash", fake_send2trash)
    # Windows では send2trash ではなく SHFileOperationW で本物のゴミ箱へ送るので、そちらも差し替える
    from app.services import trash

    state.real_move_to_trash_windows = trash._move_to_trash_windows
    monkeypatch.setattr(trash, "_move_to_trash_windows", fake_send2trash)
    # 失敗させるテストで Windows のロック待ちのリトライ（最大約 8 秒）を待たない
    monkeypatch.setattr(trash, "WINDOWS_DELETE_RETRY_BASE_SECONDS", 0)
    monkeypatch.setattr(trash, "WINDOWS_DELETE_RETRY_MAX_SECONDS", 0)
    return state
