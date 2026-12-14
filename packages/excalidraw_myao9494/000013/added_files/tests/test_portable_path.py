"""
別のマシンで書かれたパスを、このマシンで開けるようにする読み替え（backend/portable_path.py）のテスト。

- Obsidian のノートには、図を作ったマシンの絶対パスのリンク（`/Users/<名前>/…`、`C:\\Users\\<名前>\\…`）が残る。
  そのファイルがこのマシンに無いとき、ホームの下の同じ場所（例: `~/000_work/…`）にあれば、そちらを使う。
- `~/…` と環境変数も展開する（マシンに依存しないリンクの書き方）。
- 存在するパス・ホームの外のパスは変えない。
"""
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend import portable_path


@pytest.fixture
def home(tmp_path: Path) -> Path:
    """このマシンのホームの代わり。000_work/vault に図を 1 つ置く。"""
    home = tmp_path / "home" / "me"
    (home / "000_work" / "vault" / "01_data").mkdir(parents=True)
    (home / "000_work" / "vault" / "01_data" / "図_話題.excalidraw.md").write_text("", encoding="utf-8")
    return home


TARGET = ("000_work", "vault", "01_data", "図_話題.excalidraw.md")


@pytest.mark.parametrize(
    "raw",
    [
        "/Users/mine/000_work/vault/01_data/図_話題.excalidraw.md",  # Mac
        "/home/mine/000_work/vault/01_data/図_話題.excalidraw.md",  # Linux
        r"C:\Users\other\000_work\vault\01_data\図_話題.excalidraw.md",  # Windows
        "D:/Users/other/000_work/vault/01_data/図_話題.excalidraw.md",  # 別のドライブ・スラッシュ
        "~/000_work/vault/01_data/図_話題.excalidraw.md",  # マシンに依存しない書き方
    ],
)
def test_ほかのマシンのホームのパスを_このマシンのホームに読み替える(home: Path, raw: str):
    assert portable_path.resolve_portable_path(raw, home=home) == home.joinpath(*TARGET)


def test_存在するパスは変えない(home: Path):
    existing = home.joinpath(*TARGET)
    assert portable_path.resolve_portable_path(str(existing), home=home) == existing


def test_読み替え先にファイルもフォルダも無ければ元のパスのまま(home: Path):
    raw = "/Users/mine/000_work/無いフォルダ/無い.excalidraw.md"
    assert portable_path.resolve_portable_path(raw, home=home) == Path(raw)


def test_ホームの外のパスは読み替えない(home: Path):
    raw = "/opt/000_work/vault/01_data/図_話題.excalidraw.md"
    assert portable_path.resolve_portable_path(raw, home=home) == Path(raw)


def test_新しいファイルは_フォルダがこのマシンにあれば読み替える(home: Path):
    # 保存（新規作成）では、ファイルはまだ無い。フォルダが読み替え先にだけあれば、そちらに作る
    raw = "/Users/mine/000_work/vault/01_data/新しい図.excalidraw"
    assert portable_path.resolve_portable_path(raw, home=home) == home / "000_work" / "vault" / "01_data" / "新しい図.excalidraw"


def test_空や引用符つきのパスも扱える(home: Path):
    assert portable_path.resolve_portable_path("", home=home) == Path("")
    quoted = '"~/000_work/vault/01_data/図_話題.excalidraw.md"'
    assert portable_path.resolve_portable_path(quoted, home=home) == home.joinpath(*TARGET)


@pytest.fixture
def client(home: Path, monkeypatch) -> TestClient:
    monkeypatch.setattr(portable_path, "current_home", lambda: home)
    from backend.main import app

    return TestClient(app)


def _write_drawing(path: Path) -> None:
    path.write_text('{"type": "excalidraw", "version": 2, "elements": [], "appState": {}, "files": {}}', encoding="utf-8")


def test_APIは_ほかのマシンのパスで読み込み_このマシンのパスを返す(home: Path, client: TestClient):
    real = home / "000_work" / "vault" / "01_data" / "図.excalidraw"
    _write_drawing(real)
    mac = "/Users/mine/000_work/vault/01_data/図.excalidraw"

    loaded = client.get("/api/load-file", params={"filepath": mac})
    assert loaded.status_code == 200, loaded.text
    # フロントエンドは resolvedPath が違えば、そちらに切り替える（以後の保存もこのマシンのパスになる）
    assert loaded.json()["resolvedPath"] == str(real)

    info = client.get("/api/file-info", params={"filepath": mac}).json()
    assert info["exists"] is True


def test_APIは_チルダのパスでも読み込める(home: Path, client: TestClient):
    real = home / "000_work" / "vault" / "01_data" / "図.excalidraw"
    _write_drawing(real)
    loaded = client.get("/api/load-file", params={"filepath": "~/000_work/vault/01_data/図.excalidraw"})
    assert loaded.status_code == 200, loaded.text
    assert loaded.json()["resolvedPath"] == str(real)


def test_APIの保存も_このマシンのパスに書く(home: Path, client: TestClient):
    mac = "/Users/mine/000_work/vault/01_data/保存.excalidraw"
    response = client.post(
        "/api/save-file",
        json={"filepath": mac, "data": {"type": "excalidraw", "version": 2, "elements": [], "appState": {}, "files": {}}},
    )
    assert response.status_code == 200, response.text
    assert (home / "000_work" / "vault" / "01_data" / "保存.excalidraw").is_file()
    assert not Path(mac).exists()
