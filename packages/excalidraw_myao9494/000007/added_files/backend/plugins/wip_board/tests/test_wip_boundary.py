"""WIP ボードを「フォルダを消すだけで外せる」状態に保つための境界のテスト（Python 側）

- 本体（backend/plugins/ の外）は wip_board の名前を一切含まない（plugin_loader が自動で読み込む）
- wip_board は本体の backend モジュールを import しない（外部ライブラリと標準ライブラリと自分のモジュールだけ）
"""
import re
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[3]
FEATURE = BACKEND / "plugins" / "wip_board"
CORE_MODULES = {p.stem for p in BACKEND.glob("*.py")}


def test_core_never_names_the_plugin():
    referrers = sorted(p.name for p in BACKEND.glob("*.py") if "wip_board" in p.read_text(encoding="utf-8"))
    assert referrers == []


def test_plugin_does_not_import_core_modules():
    pattern = re.compile(r"^\s*(?:from|import)\s+(?:backend\.)?(\w+)", re.MULTILINE)
    offenders = []
    for path in FEATURE.glob("*.py"):  # tests/ は本体の app を使ってよい
        for name in pattern.findall(path.read_text(encoding="utf-8")):
            if name in CORE_MODULES:
                offenders.append(f"{path.name}: {name}")
    assert offenders == []
