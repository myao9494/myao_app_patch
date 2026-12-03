"""プラグインの API を自動で登録する仕組み（backend/plugin_loader.py）のテスト

backend/plugins/<名前>/router.py の router を見つけて登録する。本体はプラグインの名前を知らない。
1 つのプラグインが壊れていても、本体とほかのプラグインは動く。
"""
import logging
import sys
from pathlib import Path

from backend.plugin_loader import load_plugin_routers


def make_plugins(root: Path) -> Path:
    package = root / "fakeplugins"
    package.mkdir()
    (package / "__init__.py").write_text("", encoding="utf-8")
    good = package / "good"
    good.mkdir()
    (good / "__init__.py").write_text("", encoding="utf-8")
    (good / "router.py").write_text(
        "from fastapi import APIRouter\nrouter = APIRouter(prefix='/api/good')\n@router.get('/ping')\ndef ping():\n    return {'ok': True}\n",
        encoding="utf-8",
    )
    broken = package / "broken"
    broken.mkdir()
    (broken / "__init__.py").write_text("", encoding="utf-8")
    (broken / "router.py").write_text("raise RuntimeError('壊れたプラグイン')\n", encoding="utf-8")
    no_router = package / "no_router"
    no_router.mkdir()
    (no_router / "__init__.py").write_text("", encoding="utf-8")
    (package / "_private").mkdir()
    return package


def test_finds_routers_and_skips_broken_ones(tmp_path: Path, caplog, monkeypatch):
    package = make_plugins(tmp_path)
    monkeypatch.syspath_prepend(str(tmp_path))
    with caplog.at_level(logging.ERROR):
        routers = load_plugin_routers("fakeplugins", package)
    assert [r.prefix for r in routers] == ["/api/good"]
    assert "broken" in caplog.text
    sys.modules.pop("fakeplugins", None)


def test_missing_plugins_folder_means_no_plugins(tmp_path: Path):
    assert load_plugin_routers("nothing_here", tmp_path / "nothing_here") == []


def test_app_registers_plugin_apis_without_naming_them():
    """本体（main.py）はプラグインの名前を書かずに、plugins/ にあるものの API を登録している"""
    from fastapi.testclient import TestClient

    from backend.main import app

    main_source = (Path(__file__).resolve().parents[1] / "backend" / "main.py").read_text(encoding="utf-8")
    plugins = [p.name for p in (Path(__file__).resolve().parents[1] / "backend" / "plugins").iterdir()
               if p.is_dir() and not p.name.startswith("_") and (p / "router.py").exists()]
    for name in plugins:
        assert name not in main_source
    assert TestClient(app).get("/api/ecosystem").status_code == 200
