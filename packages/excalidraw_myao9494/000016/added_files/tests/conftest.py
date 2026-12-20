"""pytest共通設定: プロジェクトルートを import パスに追加し、backend パッケージを読み込めるようにする。"""
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

import pytest  # noqa: E402


@pytest.fixture(autouse=True)
def isolate_access_file(tmp_path, monkeypatch):
    """この PC の接続元の設定（access.local.json）がテストに混ざらないようにする（無いファイル = 既定）"""
    monkeypatch.setenv("MYAO_ACCESS_FILE", str(tmp_path / "access.local.json"))
