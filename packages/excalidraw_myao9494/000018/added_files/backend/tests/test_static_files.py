import os
import sys
from pathlib import Path

import pytest


PROJECT_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(PROJECT_ROOT))


def static_file_response(path: Path):
    from backend.main import CacheControlledStaticFiles

    static_files = CacheControlledStaticFiles(directory=str(path.parent))
    return static_files.file_response(
        str(path),
        os.stat(path),
        {"method": "GET", "headers": []},
    )


def test_static_files_are_served_with_cache_headers():
    dist_path = PROJECT_ROOT / "dist"

    manifest_response = static_file_response(dist_path / "manifest.json")
    assert manifest_response.headers["cache-control"] == "no-cache, no-store, must-revalidate"

    script_path = next((dist_path / "assets").glob("index-*.js"))
    script_response = static_file_response(script_path)
    assert script_response.headers["cache-control"] == "public, max-age=31536000, immutable"


@pytest.mark.parametrize("name", ["index-DX9GQbFA.js", "index-BA_IvxOI.js", "kab-KAB-ZGHBKWFO-CbYrLf_7.js", "roundRect-DmQsBj-p.mjs"])
def test_vite_hashed_names_are_immutable(name):
    """Vite の印は base64url（英数字と - _）なので、記号が入っていても長く保存してよい部品とみなす"""
    from backend.main import CacheControlledStaticFiles

    headers = CacheControlledStaticFiles.build_static_cache_headers(name)
    assert headers["Cache-Control"] == "public, max-age=31536000, immutable"


@pytest.mark.parametrize("name", ["app.js", "favicon.ico", "icon-192.png"])
def test_unhashed_names_are_short_cached(name):
    from backend.main import CacheControlledStaticFiles

    headers = CacheControlledStaticFiles.build_static_cache_headers(name)
    assert headers["Cache-Control"] == "public, max-age=3600"


def test_service_worker_recognizes_the_same_hashed_names():
    """sw.js のキャッシュファーストの判定も、サーバーの判定と同じ文字を使う"""
    assert (PROJECT_ROOT / "public" / "sw.js").read_text(encoding="utf-8").count("-[0-9A-Za-z_-]{6,}") == 3


def test_service_worker_allows_root_scope():
    response = static_file_response(PROJECT_ROOT / "dist" / "sw.js")

    assert response.headers["cache-control"] == "no-cache, no-store, must-revalidate"
    assert response.headers["service-worker-allowed"] == "/"
