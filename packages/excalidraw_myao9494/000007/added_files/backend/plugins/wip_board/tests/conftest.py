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
