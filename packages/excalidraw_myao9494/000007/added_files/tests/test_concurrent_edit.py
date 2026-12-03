"""
同時編集（ファイルサーバー上の 1 ファイルを複数人が各自の localhost から編集する）のテスト

- 保存はディスク上の最新と要素単位でマージする（version が大きい方、同じなら versionNonce が小さい方）
- 削除は isDeleted の印として残し、2 週間より古い印は掃除する
- 保存中はロックファイルで排他し、古いロックは落ちた人の残骸として無視する
- 保存のたびにリビジョンを更新し、SMB の更新日時キャッシュに頼らず外部更新を検知できる
- .excalidraw.md も .backup/ にバックアップする
"""
import json
import os
import time

import pytest
from fastapi.testclient import TestClient

from backend import scene_sync
from backend.main import app
from backend.scene_sync import merge_elements, merge_scene

client = TestClient(app)

NOW_MS = 1_800_000_000_000
DAY_MS = 24 * 60 * 60 * 1000


def el(element_id, version=1, nonce=None, **overrides):
    element = {
        "id": element_id,
        "type": "rectangle",
        "x": 0,
        "y": 0,
        "width": 10,
        "height": 10,
        "version": version,
        "versionNonce": version if nonce is None else nonce,
        "isDeleted": False,
        "updated": NOW_MS,
    }
    element.update(overrides)
    return element


def scene(elements, files=None):
    return {
        "type": "excalidraw",
        "version": 2,
        "source": "https://excalidraw.com",
        "elements": elements,
        "appState": {},
        "files": files or {},
    }


def save(path, data, force_backup=False):
    return client.post(
        "/api/save-file",
        json={"filepath": str(path), "data": data, "force_backup": force_backup},
    )


def load(path):
    return client.get("/api/load-file", params={"filepath": str(path)})


def ids(elements):
    return [e["id"] for e in elements]


# ---------------------------------------------------------------------------
# マージの規則
# ---------------------------------------------------------------------------

class TestMergeElements:
    def test_keeps_elements_added_by_each_side(self):
        merged = merge_elements([el("a"), el("disk")], [el("a"), el("mine")], now_ms=NOW_MS)
        assert sorted(ids(merged)) == ["a", "disk", "mine"]

    def test_higher_version_wins_regardless_of_side(self):
        disk = [el("a", version=5, x=50), el("b", version=1, x=1)]
        incoming = [el("a", version=3, x=30), el("b", version=2, x=2)]
        merged = {e["id"]: e for e in merge_elements(disk, incoming, now_ms=NOW_MS)}
        assert merged["a"]["x"] == 50
        assert merged["b"]["x"] == 2

    def test_same_version_lower_nonce_wins_on_both_sides(self):
        low = el("a", version=4, nonce=10, x=1)
        high = el("a", version=4, nonce=99, x=2)
        assert merge_elements([low], [high], now_ms=NOW_MS)[0]["x"] == 1
        assert merge_elements([high], [low], now_ms=NOW_MS)[0]["x"] == 1

    def test_newer_deletion_is_not_resurrected_by_stale_copy(self):
        disk = [el("a", version=6, isDeleted=True)]
        incoming = [el("a", version=3)]
        merged = merge_elements(disk, incoming, now_ms=NOW_MS)
        assert merged[0]["isDeleted"] is True

    def test_old_tombstones_are_purged(self):
        old = el("old", isDeleted=True, updated=NOW_MS - 15 * DAY_MS)
        recent = el("recent", isDeleted=True, updated=NOW_MS - 13 * DAY_MS)
        live_old = el("live", updated=NOW_MS - 30 * DAY_MS)
        merged = merge_elements([old, recent], [live_old], now_ms=NOW_MS)
        assert sorted(ids(merged)) == ["live", "recent"]

    def test_orders_by_fractional_index_when_present(self):
        disk = [el("a", index="a0"), el("c", index="a2")]
        incoming = [el("a", index="a0"), el("b", index="a1")]
        assert ids(merge_elements(disk, incoming, now_ms=NOW_MS)) == ["a", "b", "c"]

    def test_without_index_inserts_disk_only_elements_after_their_predecessor(self):
        disk = [el("a"), el("disk1"), el("b"), el("disk2")]
        incoming = [el("a"), el("mine"), el("b")]
        assert ids(merge_elements(disk, incoming, now_ms=NOW_MS)) == ["a", "disk1", "mine", "b", "disk2"]


class TestMergeScene:
    def test_without_disk_returns_incoming_unchanged(self):
        incoming = scene([el("a")])
        merged, remote_changes = merge_scene(None, incoming, now_ms=NOW_MS)
        assert ids(merged["elements"]) == ["a"]
        assert remote_changes is False

    def test_reports_remote_changes_only_when_visible_state_differs(self):
        # ディスクにだけある削除済みの印は、画面に影響しないので「他人の変更」に数えない
        disk = scene([el("a", version=2), el("gone", version=3, isDeleted=True)])
        _, remote_changes = merge_scene(disk, scene([el("a", version=2)]), now_ms=NOW_MS)
        assert remote_changes is False

        _, remote_changes = merge_scene(scene([el("a"), el("new")]), scene([el("a")]), now_ms=NOW_MS)
        assert remote_changes is True

        _, remote_changes = merge_scene(scene([el("a", version=5)]), scene([el("a", version=2)]), now_ms=NOW_MS)
        assert remote_changes is True

    def test_files_are_unioned_and_incoming_wins(self):
        disk = scene([el("img1"), el("img2")], files={"f1": {"id": "f1", "mimeType": "image/png"}, "f2": {"id": "f2", "v": "disk"}})
        incoming = scene([el("img2")], files={"f2": {"id": "f2", "v": "mine"}})
        merged, _ = merge_scene(disk, incoming, now_ms=NOW_MS)
        assert merged["files"]["f1"]["mimeType"] == "image/png"
        assert merged["files"]["f2"]["v"] == "mine"


# ---------------------------------------------------------------------------
# 保存 API（2 人がほぼ同時に保存しても失われない）
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("name", ["board.excalidraw", "board.excalidraw.md"])
def test_two_users_saving_from_stale_copies_keep_both_edits(tmp_path, name):
    drawing = tmp_path / name
    assert save(drawing, scene([el("base")])).status_code == 200

    # A と B は同じ版を読み込み、それぞれ別の図形を追加して保存する
    assert save(drawing, scene([el("base"), el("by_a")])).status_code == 200
    response = save(drawing, scene([el("base"), el("by_b")]))
    assert response.status_code == 200
    assert response.json()["mergedRemoteChanges"] is True

    loaded = load(drawing).json()["data"]["elements"]
    assert sorted(ids(loaded)) == ["base", "by_a", "by_b"]


def test_deletion_by_one_user_is_not_undone_by_another(tmp_path):
    drawing = tmp_path / "board.excalidraw"
    assert save(drawing, scene([el("a"), el("b")])).status_code == 200

    assert save(drawing, scene([el("a"), el("b", version=2, isDeleted=True)])).status_code == 200
    # B は削除を知らずに a だけ動かして保存する
    assert save(drawing, scene([el("a", version=2, x=99), el("b")])).status_code == 200

    loaded = {e["id"]: e for e in load(drawing).json()["data"]["elements"]}
    assert loaded["a"]["x"] == 99
    assert loaded["b"]["isDeleted"] is True


def test_markdown_keeps_images_added_by_another_user(tmp_path):
    drawing = tmp_path / "board.excalidraw.md"
    png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
    image = el("img", type="image", fileId="file1")
    assert save(drawing, scene([el("base"), image], files={"file1": {"id": "file1", "mimeType": "image/png", "dataURL": png}})).status_code == 200

    # 画像を知らない人が保存しても、画像のリンクは Embedded Files に残る
    assert save(drawing, scene([el("base"), el("mine")])).status_code == 200

    content = drawing.read_text(encoding="utf-8")
    assert "file1: [[" in content
    body = load(drawing).json()
    assert "file1" in body["data"]["files"]
    assert body["data"]["files"]["file1"].get("dataURL", "").startswith("data:image/")


def test_markdown_text_elements_exclude_deleted_text(tmp_path):
    drawing = tmp_path / "board.excalidraw.md"
    text = el("t1", type="text", text="消した文字", originalText="消した文字", version=3, isDeleted=True)
    assert save(drawing, scene([el("a"), text])).status_code == 200
    content = drawing.read_text(encoding="utf-8")
    text_section = content.split("## Text Elements", 1)[1].split("##", 1)[0]
    assert "消した文字" not in text_section


# ---------------------------------------------------------------------------
# リビジョン（SMB の更新日時キャッシュに頼らない外部更新の検知）
# ---------------------------------------------------------------------------

def test_revision_changes_on_every_save_and_is_reported_everywhere(tmp_path):
    drawing = tmp_path / "board.excalidraw"
    first = save(drawing, scene([el("a")])).json()["revision"]
    second = save(drawing, scene([el("a", version=2)])).json()["revision"]

    assert first and second and first != second
    assert load(drawing).json()["revision"] == second
    info = client.get("/api/file-info", params={"filepath": str(drawing)}).json()
    assert info["revision"] == second


def test_revision_is_empty_for_files_never_saved_by_this_app(tmp_path):
    drawing = tmp_path / "board.excalidraw"
    drawing.write_text(json.dumps(scene([])), encoding="utf-8")
    assert load(drawing).json()["revision"] == ""
    assert client.get("/api/file-info", params={"filepath": str(drawing)}).json()["revision"] == ""


# ---------------------------------------------------------------------------
# ロックファイルによる排他
# ---------------------------------------------------------------------------

def test_lock_is_released_after_save(tmp_path):
    drawing = tmp_path / "board.excalidraw"
    assert save(drawing, scene([el("a")])).status_code == 200
    assert not scene_sync.lock_path(drawing).exists()


def test_save_waits_for_fresh_lock_and_fails_with_423(tmp_path, monkeypatch):
    monkeypatch.setattr(scene_sync, "LOCK_WAIT_SECONDS", 0.3)
    drawing = tmp_path / "board.excalidraw"
    assert save(drawing, scene([el("a")])).status_code == 200

    lock = scene_sync.lock_path(drawing)
    lock.write_text("other-pc", encoding="utf-8")
    response = save(drawing, scene([el("a"), el("b")]))

    assert response.status_code == 423
    assert "保存中" in response.json()["detail"]
    assert lock.exists(), "他人のロックを消してはいけない"
    assert ids(load(drawing).json()["data"]["elements"]) == ["a"]


def test_stale_lock_is_ignored(tmp_path):
    drawing = tmp_path / "board.excalidraw"
    lock = scene_sync.lock_path(drawing)
    lock.parent.mkdir(parents=True, exist_ok=True)
    lock.write_text("crashed-pc", encoding="utf-8")
    old = time.time() - scene_sync.LOCK_STALE_SECONDS - 5
    os.utime(lock, (old, old))

    assert save(drawing, scene([el("a")])).status_code == 200
    assert not lock.exists()


def test_lock_and_revision_live_in_hidden_sync_folder(tmp_path):
    drawing = tmp_path / "board.excalidraw"
    assert save(drawing, scene([el("a")])).status_code == 200
    assert scene_sync.revision_path(drawing).parent == tmp_path / ".excalidraw-sync"
    assert scene_sync.lock_path(drawing).parent == tmp_path / ".excalidraw-sync"


# ---------------------------------------------------------------------------
# バックアップ
# ---------------------------------------------------------------------------

def test_markdown_backup_goes_to_hidden_backup_folder(tmp_path):
    drawing = tmp_path / "board.excalidraw.md"
    assert save(drawing, scene([el("a")])).status_code == 200
    assert save(drawing, scene([el("a"), el("b")]), force_backup=True).status_code == 200

    backups = list((tmp_path / ".backup").glob("board.excalidraw_backup_*.md"))
    assert len(backups) == 1
    assert not (tmp_path / "backup").exists()


def test_backup_holds_disk_state_before_merge(tmp_path):
    drawing = tmp_path / "board.excalidraw"
    assert save(drawing, scene([el("a"), el("by_a")])).status_code == 200
    assert save(drawing, scene([el("a"), el("by_b")]), force_backup=True).status_code == 200

    backups = list((tmp_path / "backup").glob("board_backup_*.excalidraw"))
    assert len(backups) == 1
    backed_up = json.loads(backups[0].read_text(encoding="utf-8"))
    assert sorted(ids(backed_up["elements"])) == ["a", "by_a"]
