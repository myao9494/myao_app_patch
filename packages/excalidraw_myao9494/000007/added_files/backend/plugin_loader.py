"""
プラグインの API を自動で登録する

backend/plugins/<名前>/router.py に `router`（FastAPI の APIRouter）があれば、main.py がそれを登録する。
本体はプラグインの名前を知らない。プラグインを外すときは、そのフォルダを消すだけでよい。
1 つのプラグインが読み込めなくても、ログに出して飛ばし、本体とほかのプラグインは動かす。
名前が _ で始まるフォルダと、router.py のないフォルダは飛ばす。
"""
import importlib
import logging
import pkgutil
from pathlib import Path

logger = logging.getLogger("excalidraw")

PLUGINS_DIR = Path(__file__).resolve().parent / "plugins"


def _default_package() -> str:
    # backend をパッケージとして読んだとき（uvicorn backend.main:app）と、backend/ をカレントにしたとき（uvicorn main:app）の両方に対応
    return f"{__package__}.plugins" if __package__ else "plugins"


def load_plugin_routers(package: str | None = None, directory: Path | None = None) -> list:
    package = package or _default_package()
    directory = directory or PLUGINS_DIR
    if not directory.is_dir():
        return []
    routers = []
    for info in sorted(pkgutil.iter_modules([str(directory)]), key=lambda module: module.name):
        if not info.ispkg or info.name.startswith("_") or not (directory / info.name / "router.py").exists():
            continue
        try:
            module = importlib.import_module(f"{package}.{info.name}.router")
        except Exception:  # noqa: BLE001  壊れたプラグインで本体を止めない
            logger.exception("プラグイン %s を読み込めないので飛ばします", info.name)
            continue
        router = getattr(module, "router", None)
        if router is None:
            logger.error("プラグイン %s の router.py に router がないので飛ばします", info.name)
            continue
        routers.append(router)
    return routers
