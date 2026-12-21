"""check_note のテスト。実行: python -m unittest discover -s .agents/scripts/tests -v   (Vault のルートから)

note-feedback スキルで check_note.py に検査を足したときは、ここに「通る例」と「NG になる例」のテストを足す。
"""
from __future__ import annotations

import io
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))

import check_note  # noqa: E402

GOOD = """---
created: 2026-12-13 09:00:00
modified: 2026-12-13 09:00:00
ai_generated: claude-code
ai_reviewed: false
tags:
  - 株
---
# 概要

手数料のメモである。

# 結論

手数料は 0 円である（2026年12月時点）。

# 詳細

- 本文

# リンク

- [[関連]]
"""


class CheckNoteTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.vault = Path(self._tmp.name).resolve()
        patcher = mock.patch.object(check_note, "VAULT", str(self.vault))
        patcher.start()
        self.addCleanup(patcher.stop)
        self.write("01_data/2026/01/01/関連.md", "---\ntags:\n  - 株\n---\n本文\n")

    def write(self, rel: str, text: str) -> Path:
        p = self.vault / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
        return p

    def run_check(self, rel: str, text: str) -> tuple[int, str]:
        path = self.write(rel, text)
        out = io.StringIO()
        with redirect_stdout(out):
            ng = check_note.check(str(path), no_location=False).print()
        return ng, out.getvalue()

    def test_決まりどおりのノートはNGなし(self) -> None:
        ng, out = self.run_check("01_data/2026/12/13/手数料.md", GOOD)
        self.assertEqual(ng, 0, out)

    def test_置き場所とファイル名の日付(self) -> None:
        ng, out = self.run_check("02_MOC/手数料 2026-12-13.md", GOOD)
        self.assertIn("NG   置き場所", out)
        self.assertIn("NG   ファイル名: 日付が入っている", out)

    def test_見出しの順と結論の長さ(self) -> None:
        bad = GOOD.replace("# 概要", "# はじめに").replace("手数料は 0 円である（2026年12月時点）。",
                                                         "一。二。三。四。")
        ng, out = self.run_check("01_data/2026/12/13/手数料.md", bad)
        self.assertIn("NG   見出し: 最初の見出しが「# 概要」ではない", out)
        self.assertIn("NG   結論の長さ: 1〜3文にする（4 文）", out)

    def test_タグと本文のタグとリンク(self) -> None:
        bad = GOOD.replace("tags:\n  - 株", "tags: [株, a/b]").replace("- 本文", "- 本文 #メモ").replace("[[関連]]", "[[無いノート]]")
        ng, out = self.run_check("01_data/2026/12/13/手数料.md", bad)
        self.assertIn("NG   tags の形", out)
        self.assertIn("NG   本文のタグ", out)
        self.assertIn("NG   リンクの節: 実在しないノートを指している: ['無いノート']", out)


    def test_modifiedが無ければ警告(self) -> None:
        # 2026-12-21: OpenCode の vault-notes が modified を付けずにノートを作っていた。気づけるように警告する (人の古いノートもあるので NG にはしない)
        ng, out = self.run_check("01_data/2026/12/13/手数料.md", GOOD.replace("modified: 2026-12-13 09:00:00\n", ""))
        self.assertEqual(ng, 0, out)
        self.assertIn("WARN modified", out)

if __name__ == "__main__":
    unittest.main()
