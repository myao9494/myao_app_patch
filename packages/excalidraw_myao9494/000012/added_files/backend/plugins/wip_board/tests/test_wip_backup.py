"""WIP ボードの図面の、人ごとの控え（backup.py と POST /api/wip/backup）のテスト"""
import json
from datetime import datetime, timedelta
from pathlib import Path

from fastapi.testclient import TestClient

from backend.main import app
from backend.plugins.wip_board import backup

client = TestClient(app)

SCENE = {"type": "excalidraw", "version": 2, "source": "test", "elements": [{"id": "a", "type": "rectangle"}], "appState": {}, "files": {}}
T0 = datetime(2026, 12, 8, 9, 30, 0)


def test_場所は環境変数かPCのローカルのフォルダ():
    home = Path("/home/taro")
    assert backup.backup_root({"WIP_BACKUP_DIR": "/x/y"}, "win32", home) == Path("/x/y")
    assert backup.backup_root({"LOCALAPPDATA": r"C:\Users\taro\AppData\Local"}, "win32", home) == Path(r"C:\Users\taro\AppData\Local") / "excalidraw-wip-backup"
    assert backup.backup_root({}, "darwin", home) == home / "Library/Application Support/excalidraw-wip-backup"
    assert backup.backup_root({}, "linux", home) == home / ".local/share/excalidraw-wip-backup"


def test_人のフォルダは設定の人_わからなければPCのログイン名():
    assert backup.person_folder_name("sato") == "sato"
    assert backup.person_folder_name(None, "taro") == "pc-taro"
    assert backup.person_folder_name("../../etc", None) == "etc"  # フォルダの外へ出さない
    assert backup.person_folder_name("鈴木 一郎") == "鈴木_一郎"


def test_図面の名前は拡張子を外す():
    assert backup.drawing_stem(r"\\server\share\チーム.excalidraw.md") == "チーム"
    assert backup.drawing_stem("/share/board.excalidraw") == "board"
    assert backup.drawing_stem("/share/board.md") == "board"


def test_図面ごとのフォルダは名前とパスのハッシュ_区切りと大文字小文字は同じとみなす():
    a = backup.drawing_folder_name(r"\\server\share\チーム.excalidraw.md")
    assert a.startswith("チーム-") and len(a) == len("チーム-") + 8
    assert backup.drawing_folder_name("//SERVER/share/チーム.excalidraw.md") == a
    assert backup.drawing_folder_name(r"\\server\other\チーム.excalidraw.md") != a


def test_書いた控えは図面としてそのまま読める(tmp_path):
    filepath = r"\\server\share\board.excalidraw"
    path = backup.write_backup(filepath, SCENE, "sato", root=tmp_path, now=T0)
    assert path == tmp_path / "sato" / backup.drawing_folder_name(filepath) / "board_20261208_093000_000.excalidraw"
    assert json.loads(path.read_text(encoding="utf-8")) == SCENE
    assert not list(tmp_path.rglob("*.tmp"))


def test_同じミリ秒の保存でも上書きしない(tmp_path):
    first = backup.write_backup("board.excalidraw", SCENE, "sato", root=tmp_path, now=T0)
    second = backup.write_backup("board.excalidraw", SCENE, "sato", root=tmp_path, now=T0)
    assert first != second and first.exists() and second.exists()


def test_人ごと図面ごとに20ファイルまでで古いものから消す_ほかの図面ほかの人ほかのファイルは触らない(tmp_path):
    board = r"\\server\share\board.excalidraw"
    other_drawing = [backup.write_backup(r"\\server\share\other.excalidraw.md", SCENE, "sato", root=tmp_path, now=T0 + timedelta(seconds=i)) for i in range(3)]
    same_name_elsewhere = backup.write_backup(r"\\server\old\board.excalidraw", SCENE, "sato", root=tmp_path, now=T0)
    other_person = backup.write_backup(board, SCENE, "suzuki", root=tmp_path, now=T0)
    folder = tmp_path / "sato" / backup.drawing_folder_name(board)
    folder.mkdir(parents=True)
    keepsake = folder / "手で置いた.excalidraw"
    keepsake.write_text("{}", encoding="utf-8")

    written = [backup.write_backup(board, SCENE, "sato", root=tmp_path, now=T0 + timedelta(seconds=10 + i)) for i in range(23)]

    left = sorted(p.name for p in folder.glob("board_*.excalidraw"))
    assert len(left) == 20
    assert {p.name for p in written[3:]} == set(left)  # この図面の古い 3 つだけが消えた
    assert keepsake.exists()
    assert all(path.exists() for path in other_drawing)  # ほかの図面の控えは、この図面の 20 に数えない
    assert same_name_elsewhere.exists()  # 別の場所の同じ名前の図面も別に数える
    assert other_person.exists()


def test_編集が続いても20ファイルで2時間以上前まで戻れる_新しい10は全部残し残りは15分の区切りごとに残す(tmp_path):
    # 3 時間、10 秒ごとに保存し続けた（自動保存と同じ間隔）
    written = [backup.write_backup("a.excalidraw", SCENE, "sato", root=tmp_path, now=T0 + timedelta(seconds=10 * i)) for i in range(3 * 360)]
    folder = written[0].parent
    left = sorted(folder.glob("a_*.excalidraw"), key=backup._age_key)
    assert len(left) == 20
    assert left[-10:] == written[-10:]  # 新しい 10 は全部残る
    stamps = [datetime.strptime(backup._age_key(p)[0], "%Y%m%d_%H%M%S_%f") for p in left]
    assert stamps[-1] - stamps[0] >= timedelta(hours=2)  # 前は 20 × 10 秒 = 約 3 分前までしか戻れなかった
    slots = [(t - datetime(2026, 1, 1)) // timedelta(minutes=15) for t in stamps[:10]]
    assert len(set(slots)) == 10  # 古い方の 10 は、それぞれ別の 15 分の区切り


def test_図面ごとに20ずつ残す(tmp_path):
    for i in range(25):
        backup.write_backup("a.excalidraw", SCENE, "sato", root=tmp_path, now=T0 + timedelta(seconds=i))
        backup.write_backup("b.excalidraw", SCENE, "sato", root=tmp_path, now=T0 + timedelta(seconds=i))
    counts = sorted(len(list(folder.glob("*.excalidraw"))) for folder in (tmp_path / "sato").iterdir())
    assert counts == [20, 20]


def test_APIはWIP_BACKUP_DIRに書き_人がわからなければPCのログイン名(tmp_path, monkeypatch):
    monkeypatch.setenv("WIP_BACKUP_DIR", str(tmp_path))
    monkeypatch.setattr(backup.getpass, "getuser", lambda: "taro")
    # 図面の場所（共有フォルダ）も設定も読まない（サーバーが落ちていても控えは作れる）
    response = client.post("/api/wip/backup", json={"filepath": r"\\down-server\share\board.excalidraw", "member": None, "data": SCENE})
    assert response.status_code == 200
    path = Path(response.json()["path"])
    assert path.parent == tmp_path / "pc-taro" / backup.drawing_folder_name(r"\\down-server\share\board.excalidraw")
    assert json.loads(path.read_text(encoding="utf-8"))["elements"] == SCENE["elements"]

    response = client.post("/api/wip/backup", json={"filepath": "board.excalidraw", "member": "sato", "data": SCENE})
    assert Path(response.json()["path"]).parent == tmp_path / "sato" / backup.drawing_folder_name("board.excalidraw")


def test_書けなければ500で理由を返す(tmp_path, monkeypatch):
    blocker = tmp_path / "file"
    blocker.write_text("x", encoding="utf-8")
    monkeypatch.setenv("WIP_BACKUP_DIR", str(blocker))  # フォルダの代わりにファイルがある
    response = client.post("/api/wip/backup", json={"filepath": "board.excalidraw", "member": "sato", "data": SCENE})
    assert response.status_code == 500
    assert "控えを書けませんでした" in response.json()["detail"]
