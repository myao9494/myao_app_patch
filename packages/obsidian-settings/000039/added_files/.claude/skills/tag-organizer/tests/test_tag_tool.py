"""tag_tool のテスト。実行: python3 -m unittest discover -s .agents/skills/tag-organizer/tests -v   (Vault のルートから)"""
from __future__ import annotations

import datetime as dt
import io
import os
import sys
import tempfile
import unittest
from unittest import mock
from pathlib import Path

SKILL_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SKILL_DIR / "scripts"))

import tag_tool as cli  # noqa: E402

NOW = dt.datetime(2026, 12, 4, 9, 5, 3)


class Base(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.vault = Path(self._tmp.name).resolve() / "vault"
        (self.vault / ".obsidian").mkdir(parents=True)
        self.backup_root = Path(self._tmp.name).resolve() / "backup"
        patcher = mock.patch.object(cli, "BACKUP_ROOT", self.backup_root)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.write("01_data/a.md", "---\ntags:\n  - 見積\n  - 会議\n---\n本文 [[対象]]\n")
        self.write("01_data/b.md", "---\ntags: [見積, Python]\n---\n本文 #設計 です\n")
        self.write("01_data/c.md", "---\ntags:\n  - python\n---\n")
        self.write("00_templates/t.md", "---\ntags:\n  - テンプレート専用\n---\n")

    def write(self, relative: str, text: str) -> Path:
        path = self.vault / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode("utf-8"))
        return path

    def run_cli(self, *argv: str) -> tuple[int, str, str]:
        out, err = io.StringIO(), io.StringIO()
        code = cli.main(list(argv), stdout=out, stderr=err, cwd=self.vault, now=NOW)
        return code, out.getvalue(), err.getvalue()


class CheckTests(Base):
    def test_ノートを確かめる(self) -> None:
        self.write("01_data/対象.md", "---\ncreated: 2026-01-01 09:00:00\ntags:\n  - 会議\n---\n本文 #設計\n")
        code, out, _ = self.run_cli("check", "01_data/対象.md")
        self.assertEqual(code, 0)
        self.assertIn("Obsidian のノートです: 01_data/対象.md", out)
        self.assertIn("いまのタグ: 会議 / 本文の #タグ: 設計 (決まりに合わない", out)

    def test_Obsidianのノートでないものは断る(self) -> None:
        outside = Path(self._tmp.name) / "外.md"
        outside.write_text("本文", encoding="utf-8")
        cases = {
            str(outside): "Vault の中のノートではありません",
            "01_data/表.xlsx": "Obsidian のノート (.md) ではありません",
            "01_data/図.excalidraw.md": "図・キャンバス・Base",
            "00_templates/t.md": "ノートではない場所",
            "01_data/common_image/x.md": "触らない場所",
            "01_data/無い.md": "ノートがありません",
            "01_data/絵.md": "Excalidraw の図です",
        }
        self.write("01_data/表.xlsx", "x")
        self.write("01_data/図.excalidraw.md", "x")
        self.write("01_data/common_image/x.md", "x")
        self.write("01_data/絵.md", "---\nexcalidraw-plugin: parsed\n---\n")
        for target, message in cases.items():
            code, _, err = self.run_cli("check", target)
            self.assertEqual(code, 2, target)
            self.assertIn(message, err, target)

    def test_閉じていないfrontmatterは断る(self) -> None:
        self.write("01_data/壊.md", "---\ntags:\n  - 会議\n本文\n")
        code, _, err = self.run_cli("check", "01_data/壊.md")
        self.assertEqual(code, 2)
        self.assertIn("閉じていません", err)


class ListAndSuggestTests(Base):
    def test_既存のタグは綴りの違いをまとめ_frontmatterだけから数える(self) -> None:
        known = cli.collect(self.vault)
        self.assertEqual(known.counts.get("見積"), 2)
        self.assertEqual(known.counts.get(known.canonical("PYTHON")), 2)  # 大文字小文字の違いは 1 つ
        self.assertNotIn("設計", known.counts)  # 本文の #タグ は数えない (list_tags.py と同じ)
        self.assertNotIn("テンプレート専用", known.counts)  # ノートではない場所は数えない

    def test_list_tags_pyと同じ数え方(self) -> None:
        import subprocess
        script = SKILL_DIR.parents[1] / "scripts" / "list_tags.py"
        result = subprocess.run([sys.executable, str(script)], cwd=self.vault, capture_output=True, text=True, encoding="utf-8",
                                env={**os.environ, "PYTHONUTF8": "1"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("2\t見積", result.stdout)
        self.assertNotIn("設計", result.stdout)

    def test_候補は本文とリンクから(self) -> None:
        self.write("01_data/対象.md", "---\ntags:\n---\n見積の打合せ。[[c]] を参照\n")
        code, out, _ = self.run_cli("suggest", "01_data/対象.md")
        self.assertEqual(code, 0)
        self.assertIn("見積 (2) ← 本文・題名に出る", out)
        self.assertRegex(out, r"(Python|python) \(2\) ← .*リンク先のノート 1 個")
        self.assertRegex(out, r"会議 \(1\) ← .*リンク元のノート 1 個")  # a.md が [[対象]] にリンクしている

    def test_本文の照合はリンク先の名前と単語の一部を除く(self) -> None:
        self.write("01_data/対象.md", "machine の話。[[会議メモ]] と https://a.example/見積 を参照\n")
        _, out, _ = self.run_cli("suggest", "01_data/対象.md")
        self.assertNotIn("本文・題名に出る", out)  # python は machine の一部ではない・会議と見積はリンク先と URL の中だけ
        self.assertTrue(cli.appears_in("mac", "mac のブラウザ"))
        self.assertFalse(cli.appears_in("mac", "machine"))

    def test_特別なタグは候補に出さない(self) -> None:
        self.write("01_data/入口.md", "---\ntags:\n  - top\n  - excalidraw\n---\n[[対象]]\n")
        self.write("01_data/対象.md", "top と excalidraw の話\n")
        _, out, _ = self.run_cli("suggest", "01_data/対象.md")
        self.assertNotIn("top (", out)
        self.assertNotIn("excalidraw (", out)

    def test_付いているタグは候補に出さない(self) -> None:
        self.write("01_data/対象.md", "---\ntags:\n  - 見積\n---\n見積\n")
        _, out, _ = self.run_cli("suggest", "01_data/対象.md")
        self.assertNotIn("見積 (2) ←", out)


class AddTests(Base):
    def test_既存のタグを足し_印とバックアップを残す(self) -> None:
        path = self.write("01_data/対象.md", "---\ncreated: 2026-01-01 09:00:00\ntags:\n  - 会議\n---\n本文\n")
        code, out, err = self.run_cli("add", "01_data/対象.md", "--tags", "見積,PYTHON")
        self.assertEqual(code, 0, err)
        text = path.read_text(encoding="utf-8")
        self.assertIn("tags:\n  - 会議\n  - 見積\n", text)
        self.assertRegex(text, r"  - (Python|python)\n")  # 既存の綴りで付ける
        self.assertIn("created: 2026-01-01 09:00:00", text)
        self.assertIn("ai_edited: 2026-12-04 09:05:03\nai_reviewed: false\n---\n本文\n", text)
        self.assertIn("既存の綴り", out)
        backups = list(self.backup_root.glob("20261204-090503_対象*.md"))
        self.assertEqual(len(backups), 1)
        self.assertIn("対象.md", (self.backup_root / "index.tsv").read_text(encoding="utf-8"))
        self.assertFalse((self.vault / ".handoff").exists(), "Vault の中に写しを置かない")

    def test_新しいタグは了承の印なしでは書かない(self) -> None:
        path = self.write("01_data/対象.md", "---\ntags:\n---\n本文\n")
        before = path.read_bytes()
        code, _, err = self.run_cli("add", "01_data/対象.md", "--tags", "見積,見積書")
        self.assertEqual(code, 2)
        self.assertIn("Vault に無いタグです", err)
        self.assertIn("見積書 (似た既存のタグ: 見積 (2))", err)
        self.assertIn("了承を得てから --new", err)
        self.assertEqual(path.read_bytes(), before, "一部だけ書いたりしない")
        self.assertFalse(self.backup_root.exists())

    def test_了承した新しいタグは_newで付けられる(self) -> None:
        path = self.write("01_data/対象.md", "---\ntags:\n---\n本文\n")
        code, out, err = self.run_cli("add", "01_data/対象.md", "--tags", "見積", "--new", "見積書,会議")
        self.assertEqual(code, 0, err)
        self.assertIn("tags:\n  - 見積\n  - 見積書\n  - 会議\n", path.read_text(encoding="utf-8"))
        self.assertIn("新しいタグ (ユーザーの了承済み): 見積書", out)
        self.assertIn("'会議' は既存のタグ", out)

    def test_リスト形式にそろえ_字下げを保つ(self) -> None:
        cases = {
            "---\ntags: [会議]\n---\n": "tags:\n  - 会議\n  - 見積\n",
            "---\ntags: [会議, \"設計\"]\n---\n": "tags:\n  - 会議\n  - 設計\n  - 見積\n",
            "---\ntags: []\n---\n": "tags:\n  - 見積\n",
            "---\ntags: 会議\n---\n": "tags:\n  - 会議\n  - 見積\n",
            "---\ncreated: x\n---\n": "created: x\ntags:\n  - 見積\n",
            "本文だけ\n": "---\ntags:\n  - 見積\n",
            "---\ntags:\n    - 会議\nother: 1\n---\n": "tags:\n    - 会議\n    - 見積\nother: 1\n",
        }
        for number, (text, expected) in enumerate(cases.items()):
            path = self.write(f"01_data/形{number}.md", text)
            code, _, err = self.run_cli("add", f"01_data/形{number}.md", "--tags", "見積")
            self.assertEqual(code, 0, f"{text!r}: {err}")
            self.assertIn(expected, path.read_text(encoding="utf-8"), text)

    def test_CRLFとBOMを保つ(self) -> None:
        path = self.vault / "01_data" / "窓.md"
        path.write_bytes(b"\xef\xbb\xbf---\r\ntags:\r\n  - \xe4\xbc\x9a\xe8\xad\xb0\r\n---\r\n\xe6\x9c\xac\xe6\x96\x87\r\n")
        code, _, err = self.run_cli("add", "01_data/窓.md", "--tags", "見積")
        self.assertEqual(code, 0, err)
        raw = path.read_bytes()
        self.assertTrue(raw.startswith(b"\xef\xbb\xbf---\r\n"))
        self.assertNotIn(b"\n", raw.replace(b"\r\n", b""), "LF だけの行を混ぜない")
        self.assertIn("  - 見積\r\n", raw.decode("utf-8-sig"))

    def test_付いているタグは足さない(self) -> None:
        path = self.write("01_data/対象.md", "---\ntags:\n  - 会議\n  - 見積\n---\n本文\n")
        before = path.read_bytes()
        code, out, _ = self.run_cli("add", "01_data/対象.md", "--tags", "会議,見積")
        self.assertEqual(code, 0)
        self.assertIn("すでに付いているタグ: 会議, 見積", out)
        self.assertIn("何も書いていません", out)
        self.assertEqual(path.read_bytes(), before)

    def test_5個以上にはしない(self) -> None:
        path = self.write("01_data/対象.md", "---\ntags:\n  - 会議\n  - 見積\n  - python\n---\n本文\n")
        before = path.read_bytes()
        code, _, err = self.run_cli("add", "01_data/対象.md", "--new", "設計,原価")
        self.assertEqual(code, 2)
        self.assertIn("決まりは 1〜4 個", err)
        self.assertEqual(path.read_bytes(), before)

    def test_本文の_タグと同じものは_frontmatterに足せる(self) -> None:
        path = self.write("01_data/対象.md", "---\ntags:\n  - 会議\n---\n本文 #見積\n")
        code, _, err = self.run_cli("add", "01_data/対象.md", "--tags", "見積")
        self.assertEqual(code, 0, err)
        text = path.read_text(encoding="utf-8")
        self.assertIn("  - 会議\n  - 見積\n", text)
        self.assertIn("本文 #見積\n", text, "本文は変えない")

    def test_使えないタグ(self) -> None:
        self.write("01_data/対象.md", "本文\n")
        for bad in ("a/b", "空 白", "123", "a.b", "top", "excalidraw"):
            code, _, err = self.run_cli("add", "01_data/対象.md", "--new", bad)
            self.assertEqual(code, 2, bad)
            self.assertIn("エラー", err)

    def test_本文のタグの読み方(self) -> None:
        body = "#見出しではない\n# 見出し\nURL https://a.example/p#frag と #1 と `#コード`\n```\n#ブロック\n```\n(#括弧) 文中#つながり"
        self.assertEqual(cli.inline_tags(body), ["見出しではない", "括弧"])


class ReadBackTests(unittest.TestCase):
    """書いた直後に、ウイルス対策や OneDrive が一瞬ファイルを開いていて読めなくても、待って読み直す。"""

    def test_使用中なら待って読み直す(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "a.md"
            path.write_bytes(b"abc")
            real = Path.read_bytes
            calls = {"n": 0}

            def busy_once(self: Path) -> bytes:
                calls["n"] += 1
                if calls["n"] == 1:
                    raise PermissionError(32, "別のプロセスが使用中です")
                return real(self)

            with mock.patch.object(Path, "read_bytes", busy_once), mock.patch.object(cli, "READ_BACK_WAIT_SEC", 0):
                self.assertEqual(cli.read_back(path), b"abc")
            with mock.patch.object(Path, "read_bytes", lambda self: (_ for _ in ()).throw(PermissionError(32, "使用中"))), \
                    mock.patch.object(cli, "READ_BACK_WAIT_SEC", 0):
                with self.assertRaises(PermissionError):
                    cli.read_back(path)  # ずっと使用中なら、隠さずに失敗する (呼び出し側で 検査: NG にする)


class VerifyTests(Base):
    """書いた後に、ファイルから読み直して確かめる。うまくいかなかったら「検査: NG」と終了コード 6。"""

    def test_うまくいけば_最後の行が検査OK(self) -> None:
        self.write("01_data/対象.md", "\ufeff---\r\ntags:\r\n  - 会議\r\n---\r\n本文\r\n")
        code, out, err = self.run_cli("add", "01_data/対象.md", "--tags", "見積")
        self.assertEqual(code, 0, err)
        self.assertTrue(out.rstrip().splitlines()[-1].startswith("検査: OK"), out)

    def test_書いたファイルで本文が変わっていたら_NG(self) -> None:
        self.write("01_data/対象.md", "---\ntags:\n  - 会議\n---\n本文\n")
        real = cli.set_front_keys
        with mock.patch.object(cli, "set_front_keys", lambda text, values: real(text, values).replace("本文", "本")):
            code, out, _ = self.run_cli("add", "01_data/対象.md", "--tags", "見積")
        self.assertEqual(code, cli.VERIFY_FAILED)
        self.assertIn("検査: NG — 本文が変わっています", out)

    def test_元のタグが消えたら_NG(self) -> None:
        self.write("01_data/対象.md", "---\ntags:\n  - 会議\n---\n本文\n")
        real = cli.set_front_keys
        with mock.patch.object(cli, "set_front_keys", lambda text, values: real(text, values).replace("  - 会議\n", "")):
            code, out, _ = self.run_cli("add", "01_data/対象.md", "--tags", "見積")
        self.assertEqual(code, cli.VERIFY_FAILED)
        self.assertIn("元のタグが消えています (会議)", out)


if __name__ == "__main__":
    unittest.main()
