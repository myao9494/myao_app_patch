""".agents/scripts のスクリプトが、標準出力・標準エラーを UTF-8 で出すかのテスト。
実行: python3 -m unittest discover -s .agents/scripts/tests -v   (Vault のルートから)

Windows のコンソールやパイプは cp932 になることがあり、そのままだと日本語が文字化けするか、
UnicodeEncodeError で止まる。ここでは PYTHONIOENCODING=cp932 で Windows に近い状態を作り、
出力のバイト列が UTF-8 として読めることを確かめる（tag_tool.py と同じく main で reconfigure する）。
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1]

# PYTHONUTF8=1: ファイルの読み書きを UTF-8 にそろえる。PYTHONIOENCODING=cp932: 標準出力は Windows のコンソールに近くする
ENV_CP932 = {**os.environ, "PYTHONUTF8": "1", "PYTHONIOENCODING": "cp932"}


def run_script(name: str, *args: str, cwd: Path, env: dict | None = None) -> tuple[int, str, str]:
    result = subprocess.run([sys.executable, str(SCRIPTS / name), *args], cwd=cwd, capture_output=True,
                            env={**ENV_CP932, **(env or {})})
    # UTF-8 で出していなければ、ここで UnicodeDecodeError になる
    return result.returncode, result.stdout.decode("utf-8"), result.stderr.decode("utf-8")


class OutputEncodingTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name).resolve()

    def write(self, rel: str, text: str) -> Path:
        p = self.dir / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
        return p

    def test_list_tags(self) -> None:
        self.write("01_data/a.md", "---\ntags:\n  - 見積\n---\n本文\n")
        code, out, err = run_script("list_tags.py", cwd=self.dir)
        self.assertEqual(code, 0, err)
        self.assertIn("1\t見積", out)

    def test_check_note(self) -> None:
        note = self.write("x/メモ.md", "---\ntags:\n  - 株\n---\n# 概要\n\n本文\n")
        code, out, err = run_script("check_note.py", str(note), "--no-location", cwd=self.dir)
        self.assertIn(code, (0, 1), err)
        self.assertIn("WARN 置き場所: --no-location のため確かめていない", out)
        self.assertIn("--- NG ", out)

    def test_excalidraw_to_md(self) -> None:
        src = self.write("図.excalidraw", json.dumps({"type": "excalidraw", "elements": [
            {"id": "t1", "type": "text", "text": "申請を受け付ける"}]}, ensure_ascii=False))
        dest = self.dir / "out" / "図_申請.excalidraw.md"
        code, out, err = run_script("excalidraw_to_md.py", str(src), str(dest), cwd=self.dir)
        self.assertEqual(code, 0, err)
        self.assertIn("書いた:", out)
        self.assertIn("![[図_申請.excalidraw|1475]]", out)

    def test_rag_search_接続できないときのメッセージ(self) -> None:
        # 使っていないポートに向けて、接続できないときの日本語のメッセージ（標準エラー）を出させる
        code, out, err = run_script("rag_search.py", "手数料", cwd=self.dir, env={"LFS_URL": "http://127.0.0.1:9"})
        self.assertEqual(code, 2, out)
        self.assertIn("RAG（Local-fulltext-search）に接続できない", err)


if __name__ == "__main__":
    unittest.main()
