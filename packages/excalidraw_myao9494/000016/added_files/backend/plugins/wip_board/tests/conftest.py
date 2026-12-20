"""WIP ボードのテストの共通設定（プロジェクトのルートを import パスに足し、backend パッケージを読めるようにする）"""
import sys
from pathlib import Path

import pytest

PROJECT_ROOT = Path(__file__).resolve().parents[4]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from wip_fixtures import FakeRedmine  # noqa: E402


@pytest.fixture
def fake_redmine():
    return FakeRedmine()


@pytest.fixture(autouse=True)
def clear_comment_cache():
    """最新のコメントの控えは、サーバーが動いている間ずっと残るので、テストごとに空にする"""
    from backend.plugins.wip_board.issues import clear_comment_cache as clear

    clear()
    yield
    clear()


@pytest.fixture(autouse=True)
def isolate_shell_rc(tmp_path_factory, monkeypatch):
    """環境変数にキーがないときの読み込み先（~/.zshrc）を、本物ではなく空のホームに替える（開発者の本物のキーを拾わない）"""
    monkeypatch.delenv("WIP_APIKEY_RC_FILE", raising=False)
    monkeypatch.setenv("HOME", str(tmp_path_factory.mktemp("home")))


@pytest.fixture(autouse=True)
def isolate_sync_log(tmp_path_factory, monkeypatch):
    """同期の時間のログを、リポジトリの logs/ ではなく一時フォルダに書く"""
    monkeypatch.setenv("WIP_SYNC_LOG", str(tmp_path_factory.mktemp("synclog") / "wip-sync.log"))


@pytest.fixture(autouse=True)
def reset_shared_transport():
    """サーバーの中で使い回す通信の部品は、テストごとに作り直す（Windows 認証の有無を差し替えるテストがある）"""
    from backend.plugins.wip_board.redmine_client import reset_shared_transport as reset

    reset()
    yield
    reset()


@pytest.fixture(autouse=True)
def clear_lookups():
    """ステータス・優先度の一覧の控えも、テストごとに空にする"""
    from backend.plugins.wip_board import lookups

    lookups.clear()
    yield
    lookups.clear()


@pytest.fixture(autouse=True)
def clear_snapshots():
    """同期の確認画面の取得の控えも、テストごとに空にする"""
    from backend.plugins.wip_board import snapshots

    snapshots.clear()
    yield
    snapshots.clear()


@pytest.fixture(autouse=True)
def isolate_pull_cache(tmp_path_factory, monkeypatch):
    """同期の取得のキャッシュを、リポジトリの backend/data/wip-cache/ ではなく一時フォルダに置く"""
    monkeypatch.delenv("WIP_PULL_CACHE", raising=False)
    monkeypatch.setenv("WIP_CACHE_DIR", str(tmp_path_factory.mktemp("wipcache")))


@pytest.fixture(autouse=True)
def isolate_redmine_url_and_access(tmp_path_factory, monkeypatch):
    """開発機の REDMINE_URL を混ぜない（API キーの保存で書き換えても、テストの後に元へ戻す）。
    接続元の設定（access.local.json）も、この PC のものを読まない"""
    monkeypatch.setenv("REDMINE_URL", "")
    monkeypatch.delenv("REDMINE_URL")
    monkeypatch.setenv("MYAO_ACCESS_FILE", str(tmp_path_factory.mktemp("access") / "access.local.json"))
