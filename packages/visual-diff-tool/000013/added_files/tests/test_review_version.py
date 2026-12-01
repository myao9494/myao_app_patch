"""
変更一覧の各ファイルの「版」（git_repo.working_tree_version）のテスト。

画面の「確認済み」は、確認したときの版と今の版が違えば外れる（確認したあとにファイルが変わった）。
版は中身を読まずに大きさと更新時刻から作り、削除されたファイルは "deleted"、読めないときは "unknown"。
"""

import os
import tempfile
import unittest
from pathlib import Path

from backend.app.git_repo import working_tree_version


class TestWorkingTreeVersion(unittest.TestCase):
    def test_version_changes_when_file_changes(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            target = repo / "a.md"
            target.write_text("one", encoding="utf-8")
            os.utime(target, ns=(1_000_000_000, 1_000_000_000))
            first = working_tree_version(repo, "a.md", has_current=True)
            self.assertEqual(first, "3:1000000000")
            target.write_text("two!", encoding="utf-8")
            os.utime(target, ns=(2_000_000_000, 2_000_000_000))
            self.assertNotEqual(working_tree_version(repo, "a.md", has_current=True), first)

    def test_deleted_and_missing_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            self.assertEqual(working_tree_version(repo, "gone.png", has_current=False), "deleted")
            self.assertEqual(working_tree_version(repo, "missing.png", has_current=True), "unknown")


if __name__ == "__main__":
    unittest.main()
