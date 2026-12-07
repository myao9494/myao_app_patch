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
def isolate_shell_rc(tmp_path_factory, monkeypatch):
    """環境変数にキーがないときの読み込み先（~/.zshrc）を、本物ではなく空のホームに替える（開発者の本物のキーを拾わない）"""
    monkeypatch.delenv("WIP_APIKEY_RC_FILE", raising=False)
    monkeypatch.setenv("HOME", str(tmp_path_factory.mktemp("home")))
