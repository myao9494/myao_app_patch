"""
置換ブロックの中の行の並べ方（似ている行どうしを同じ段にする）のテスト。

以前は対応のつかなかった範囲の行を位置の順に並べていたため、上に段落を1つ足して下の段落を少し直すと、
直した段落が無関係な新しい段落と対になり、直した段落そのものは「まるごと追加」に見えた。
字下げを変えたコードも、別の行と対になって「まるごと削除」「まるごと追加」に分かれていた。
"""

from __future__ import annotations

import unittest

from fastapi.testclient import TestClient

from backend.app.text_diff import build_markdown_text_diff_rows, build_text_diff_rows


def changed_rows(rows):
    return [row for row in rows if row["kind"] not in {"equal", "format"}]


class TestLinePairing(unittest.TestCase):
    def test_edited_paragraph_pairs_with_its_old_version_after_inserted_paragraph(self):
        old_text = "# 仕様\n\n画像の差分を左右に並べて表示する。\n\n## 次\n"
        new_text = (
            "# 仕様\n\n"
            "差分メモは別タブで開き、メモと付箋を置ける。\n\n"
            "画像の差分を左右に並べて、変わった所を枠で表示する。\n\n"
            "## 次\n"
        )
        for ignore_format in (False, True):
            with self.subTest(ignore_format=ignore_format):
                rows = changed_rows(build_markdown_text_diff_rows(old_text, new_text, ignore_format=ignore_format))
                inserted = [row["new"] for row in rows if row["kind"] == "insert"]
                replaced = [(row["old"], row["new"]) for row in rows if row["kind"] == "replace"]
                self.assertIn("差分メモは別タブで開き、メモと付箋を置ける。", inserted)
                self.assertEqual(
                    replaced,
                    [("画像の差分を左右に並べて表示する。", "画像の差分を左右に並べて、変わった所を枠で表示する。")],
                )
                # 直した段落は行内の強調で「足した部分」だけが変わったと分かる
                new_segments = next(row for row in rows if row["kind"] == "replace")["new_segments"]
                self.assertEqual(new_segments[0], {"text": "画像の差分を左右に並べて", "changed": False})

    def test_reindented_code_pairs_each_line_with_itself(self):
        old_text = "def f(items):\n    for item in items:\n        use(item)\n    return items\n"
        new_text = (
            "def f(items):\n"
            "    if items:\n"
            "        for item in items:\n"
            "            use(item)\n"
            "    return items\n"
        )
        rows = changed_rows(build_text_diff_rows(old_text, new_text))
        self.assertEqual(
            [(row["kind"], row["old"], row["new"]) for row in rows],
            [
                ("insert", None, "    if items:"),
                ("replace", "    for item in items:", "        for item in items:"),
                ("replace", "        use(item)", "            use(item)"),
            ],
        )
        # 字下げだけの違いなので、文字は強調しない（空白だけが変わった）
        for row in rows[1:]:
            self.assertFalse(any(segment["changed"] for segment in row["new_segments"] if segment["text"].strip()))

    def test_line_split_into_new_lines_keeps_closest_pair(self):
        old_text = "a = 1\nconst stop = listen(() => setTick((v) => v + 1));\nb = 2\n"
        new_text = (
            "a = 1\n"
            "let timer = null;\n"
            "const stop = listen(() => {\n"
            "  setTick((v) => v + 1);\n"
            "});\n"
            "b = 2\n"
        )
        rows = changed_rows(build_text_diff_rows(old_text, new_text))
        self.assertEqual(rows[0]["kind"], "insert")
        self.assertEqual(rows[0]["new"], "let timer = null;")
        paired = [row for row in rows if row["kind"] == "replace"]
        self.assertEqual(len(paired), 1)
        self.assertEqual(paired[0]["old"], "const stop = listen(() => setTick((v) => v + 1));")

    def test_unrelated_lines_still_pair_by_position(self):
        """似ている行がない書き換えは、以前どおり位置の順に並べる（行数を増やさない）。"""
        rows = changed_rows(build_text_diff_rows("x\nalpha\nbeta\ny\n", "x\none\ntwo\nthree\ny\n"))
        self.assertEqual(
            [(row["kind"], row["old"], row["new"]) for row in rows],
            [("replace", "alpha", "one"), ("replace", "beta", "two"), ("insert", None, "three")],
        )

    def test_blank_lines_inside_changed_block_are_equal(self):
        old_text = "first old paragraph text\n\nsecond old paragraph\n"
        new_text = "first new paragraph text\n\nsecond new paragraph\n"
        rows = build_text_diff_rows(old_text, new_text)
        self.assertEqual([row["kind"] for row in rows], ["replace", "equal", "replace"])

    def test_deleted_line_inside_block_is_restored_after_previous_pair(self):
        """置換ブロックの中の削除行は、直前の対の後ろへ戻す位置（new_index）を持つ。"""
        old_text = "head\nvalue = compute(1)\nremoved_line = True\nresult = finish(value)\ntail\n"
        new_text = "head\nvalue = compute(2)\nresult = finish(value, 2)\ntail\n"
        rows = build_text_diff_rows(old_text, new_text)
        deleted = next(row for row in rows if row["kind"] == "delete")
        self.assertEqual(deleted["old"], "removed_line = True")
        self.assertEqual(deleted["new_index"], 2)
        self.assertEqual(
            [(row["kind"], row["old_index"], row["new_index"]) for row in rows],
            [("equal", 0, 0), ("replace", 1, 1), ("delete", 2, 2), ("replace", 3, 2), ("equal", 4, 3)],
        )

    def test_large_block_falls_back_to_position_order(self):
        old_lines = [f"old line number {index} alpha" for index in range(300)]
        new_lines = [f"new row {index} beta" for index in range(300)]
        rows = build_text_diff_rows("\n".join(old_lines), "\n".join(new_lines))
        self.assertEqual(len(rows), 300)
        self.assertTrue(all(row["old_index"] == row["new_index"] for row in rows))


class TestLineMatchingLikeGit(unittest.TestCase):
    """行の対応づけ（histogram diff）と、変更のまとまりの位置（git の indent heuristic）。"""

    def inserted(self, old_text, new_text):
        return [row["new"] for row in build_text_diff_rows(old_text, new_text) if row["kind"] == "insert"]

    def test_added_function_starts_at_its_definition(self):
        old_text = "def a():\n    return 1\n\ndef c():\n    return 3\n"
        new_text = "def a():\n    return 1\n\ndef b():\n    return 2\n\ndef c():\n    return 3\n"
        self.assertEqual(self.inserted(old_text, new_text), ["def b():", "    return 2", ""])

    def test_added_block_does_not_start_with_previous_closing_brace(self):
        old_text = "  useEffect(() => {\n    a();\n  }, [a]);\n\n  useEffect(() => {\n    c();\n  }, [c]);\n"
        new_text = (
            "  useEffect(() => {\n    a();\n  }, [a]);\n\n"
            "  useEffect(() => {\n    b();\n  }, [b]);\n\n"
            "  useEffect(() => {\n    c();\n  }, [c]);\n"
        )
        self.assertEqual(self.inserted(old_text, new_text), ["  useEffect(() => {", "    b();", "  }, [b]);", ""])

    def test_block_appended_at_end_keeps_separating_blank_line_first(self):
        old_text = "function a() {\n  x();\n}\n"
        new_text = "function a() {\n  x();\n}\n\nfunction b() {\n  y();\n}\n"
        self.assertEqual(self.inserted(old_text, new_text), ["", "function b() {", "  y();", "}"])

    def test_rare_lines_anchor_instead_of_repeated_lines(self):
        """よく出る行（`}`・`display: flex;`）ではなく、珍しい行（セレクター）を目印に対応づける。"""
        old_rules = [f".rule-{index} {{\n  display: flex;\n  color: c{index};\n}}\n" for index in range(6)]
        new_rules = list(old_rules)
        new_rules.insert(3, ".added {\n  display: flex;\n  gap: 4px;\n}\n")
        rows = build_text_diff_rows("".join(old_rules), "".join(new_rules))
        changed = [(row["kind"], row["new"]) for row in rows if row["kind"] != "equal"]
        self.assertEqual(
            changed,
            [("insert", ".added {"), ("insert", "  display: flex;"), ("insert", "  gap: 4px;"), ("insert", "}")],
        )


class TestRevertLineInsidePairedBlock(unittest.TestCase):
    def test_revert_deleted_line_goes_back_to_its_place(self):
        import shutil
        import subprocess
        import tempfile
        from pathlib import Path

        from backend.app.main import app

        repo = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, repo, True)

        def git(*args):
            subprocess.run(["git", *args], cwd=repo, check=True, capture_output=True)

        git("init", "-q")
        git("config", "user.email", "test@example.com")
        git("config", "user.name", "test")
        path = repo / "a.py"
        path.write_text("head\nvalue = compute(1)\nremoved_line = True\nresult = finish(value)\ntail\n", encoding="utf-8")
        git("add", "a.py")
        git("commit", "-q", "-m", "base")
        path.write_text("head\nvalue = compute(2)\nresult = finish(value, 2)\ntail\n", encoding="utf-8")

        rows = build_text_diff_rows(
            "head\nvalue = compute(1)\nremoved_line = True\nresult = finish(value)\ntail\n",
            path.read_text(encoding="utf-8"),
        )
        row = next(row for row in rows if row["kind"] == "delete")
        response = TestClient(app).post(
            "/api/git/revert-line",
            json={"folder": str(repo), "path": "a.py", "text_extensions": [".py"], "row": row},
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(
            path.read_text(encoding="utf-8"),
            "head\nvalue = compute(2)\nremoved_line = True\nresult = finish(value, 2)\ntail\n",
        )


if __name__ == "__main__":
    unittest.main()
