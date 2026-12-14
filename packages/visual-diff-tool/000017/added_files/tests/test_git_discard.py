"""
Git差分の一覧の「変更を破棄」（POST /api/git/discard）と「ファイルを開く」（POST /api/git/open-file）のテスト。
- 変更・削除・stage済みの変更は HEAD の内容に戻す
- 未追跡・新規・リネーム先はごみ箱（テストでは VISUAL_DIFF_TRASH_DIR）へ移し、完全には消さない
- 変更一覧にないファイルは拒否する。ほかのファイルの変更には触らない
- 開くのは一覧にあり作業ツリーにあるファイルだけ
"""

import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from backend.app.main import app


def _git(cwd: Path, *args: str) -> str:
    return subprocess.run(["git", "-C", str(cwd), *args], check=True, capture_output=True, text=True).stdout


class TestGitDiscard(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.temp_dir = tempfile.TemporaryDirectory()
        root = Path(self.temp_dir.name)
        self.repo = root / "work"
        self.trash = root / "trash"
        self.repo.mkdir()
        _git(self.repo, "init", "--quiet", "-b", "main")
        _git(self.repo, "config", "user.email", "test@example.com")
        _git(self.repo, "config", "user.name", "Tester")
        for name in ("a.md", "b.md", "old.md", "gone.md"):
            (self.repo / name).write_text(f"{name}\n", encoding="utf-8")
        _git(self.repo, "add", ".")
        _git(self.repo, "commit", "--quiet", "-m", "base")
        patcher = mock.patch.dict(os.environ, {"VISUAL_DIFF_TRASH_DIR": str(self.trash)})
        patcher.start()
        self.addCleanup(patcher.stop)

    def tearDown(self):
        self.temp_dir.cleanup()

    def _post(self, path, endpoint="/api/git/discard"):
        return self.client.post(endpoint, json={"folder": str(self.repo), "path": path, "text_extensions": [".md"]})

    def _status(self) -> str:
        return _git(self.repo, "status", "--porcelain")

    def test_modified_and_staged_file_goes_back_to_head(self):
        (self.repo / "a.md").write_text("changed\n", encoding="utf-8")
        _git(self.repo, "add", "a.md")
        (self.repo / "a.md").write_text("changed again\n", encoding="utf-8")
        (self.repo / "b.md").write_text("keep\n", encoding="utf-8")

        response = self._post("a.md")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["restored"], ["a.md"])
        self.assertEqual(response.json()["trashed"], [])
        self.assertEqual((self.repo / "a.md").read_text(encoding="utf-8"), "a.md\n")
        # ほかのファイルの変更は残る
        self.assertEqual(self._status(), " M b.md\n")

    def test_deleted_file_is_restored(self):
        (self.repo / "gone.md").unlink()
        self.assertEqual(self._post("gone.md").status_code, 200)
        self.assertEqual((self.repo / "gone.md").read_text(encoding="utf-8"), "gone.md\n")
        self.assertEqual(self._status(), "")

    def test_untracked_and_added_files_move_to_trash(self):
        (self.repo / "new.md").write_text("new\n", encoding="utf-8")
        (self.repo / "added.md").write_text("added\n", encoding="utf-8")
        _git(self.repo, "add", "added.md")

        for name in ("new.md", "added.md"):
            response = self._post(name)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["trashed"], [name])
            self.assertFalse((self.repo / name).exists())
            # 完全には消さず、ごみ箱に残す
            self.assertEqual((self.trash / name).read_text(encoding="utf-8"), name.split(".")[0] + "\n")
        self.assertEqual(self._status(), "")

    def test_same_name_in_trash_gets_number(self):
        self.trash.mkdir()
        (self.trash / "new.md").write_text("earlier\n", encoding="utf-8")
        (self.repo / "new.md").write_text("new\n", encoding="utf-8")
        self.assertEqual(self._post("new.md").status_code, 200)
        self.assertEqual((self.trash / "new.md").read_text(encoding="utf-8"), "earlier\n")
        self.assertEqual((self.trash / "new 2.md").read_text(encoding="utf-8"), "new\n")

    def test_rename_trashes_new_path_and_restores_old_path(self):
        _git(self.repo, "mv", "old.md", "renamed.md")
        (self.repo / "renamed.md").write_text("old.md\nmore\n", encoding="utf-8")
        _git(self.repo, "add", "renamed.md")

        response = self._post("renamed.md")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json(), {"path": "renamed.md", "restored": ["old.md"], "trashed": ["renamed.md"]})
        self.assertEqual((self.repo / "old.md").read_text(encoding="utf-8"), "old.md\n")
        self.assertFalse((self.repo / "renamed.md").exists())
        self.assertEqual(self._status(), "")

    def test_rejects_unlisted_or_missing_path(self):
        self.assertEqual(self._post("b.md").status_code, 409)
        self.assertEqual(self._post("../outside.md").status_code, 409)
        self.assertEqual(self.client.post("/api/git/discard", json={"folder": str(self.repo)}).status_code, 422)

    def test_trash_failure_keeps_file(self):
        (self.repo / "new.md").write_text("new\n", encoding="utf-8")
        with mock.patch("backend.app.desktop_actions.shutil.move", side_effect=OSError("denied")):
            response = self._post("new.md")
        self.assertEqual(response.status_code, 500)
        self.assertTrue((self.repo / "new.md").exists())

    def test_open_file_only_for_listed_existing_files(self):
        (self.repo / "a.md").write_text("changed\n", encoding="utf-8")
        (self.repo / "gone.md").unlink()
        with mock.patch("backend.app.routes.git.open_with_default_app") as opener:
            self.assertEqual(self._post("a.md", "/api/git/open-file").status_code, 200)
            opener.assert_called_once_with(self.repo.resolve() / "a.md")
            self.assertEqual(self._post("gone.md", "/api/git/open-file").status_code, 409)
            self.assertEqual(self._post("b.md", "/api/git/open-file").status_code, 409)
            self.assertEqual(opener.call_count, 1)


if __name__ == "__main__":
    unittest.main()
