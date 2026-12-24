"""feedback_tool のテスト。実行: python -m unittest discover -s .agents/skills/note-feedback/tests -v   (Vault のルートから)"""
from __future__ import annotations

import datetime as dt
import http.server
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

SKILL_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SKILL_DIR / "scripts"))

import feedback_tool as cli  # noqa: E402

NOW = dt.datetime(2026, 12, 13, 9, 5, 3)

REVIEW = """---
note: /x/01_data/2026/12/12/戦略.md
review: /x/.handoff/reviews/01_data/2026/12/12/戦略.review.md
updated: 2026-12-12 10:10:00
comments: 2
open: 2
---
# レビュー: 戦略

人がノート `/x/01_data/2026/12/12/戦略.md` を読んで付けたコメント（2件、うち未対応 2件）。

AI への依頼:
- 状態が「未対応」のコメントだけを扱う。

## 1
- id: rv-aaa
- 状態: 未対応
- 種類: 文字列
- 場所: L8（# 結論）
- 日時: 2026-12-12 10:00:00

対象:
```text
手数料は 100 円
```

コメント:
```text
手数料は 2026年12月から 0 円になった。
## これは見出しではない
```

## 2
- id: rv-bbb
- 状態: 未対応
- 種類: 文字列
- 場所: L10（# 結論）
- 日時: 2026-12-12 10:01:00

対象:
````text
`code` を含む
````

コメント:
```text
直して
```

AIの返答:
```text
前の返答
```
"""

NOTE_CREATE = """---
name: note-create
---

# note-create

## 手順

1. 書く

## してはいけないこと
- 上書きする。
"""


def answering_server(body: bytes):  # type: ignore[no-untyped-def]
    """決まった JSON を返す、この PC の中の偽の検索アプリ。"""
    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args) -> None:  # noqa: ANN002
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


PROXY = {"HTTP_PROXY": "http://127.0.0.1:9", "http_proxy": "http://127.0.0.1:9", "NO_PROXY": "", "no_proxy": ""}


class Base(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.vault = Path(self._tmp.name).resolve() / "vault"
        (self.vault / ".obsidian").mkdir(parents=True)

    def write(self, rel: str, text: str) -> Path:
        p = self.vault / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(text.encode("utf-8"))
        return p

    def read(self, rel: str) -> str:
        return (self.vault / rel).read_bytes().decode("utf-8")

    def run_cli(self, *argv: str, now: dt.datetime = NOW) -> tuple[int, str, str]:
        out, err = io.StringIO(), io.StringIO()
        code = cli.main(list(argv), stdout=out, stderr=err, cwd=self.vault, now=now)
        return code, out.getvalue(), err.getvalue()


class ReviewTests(Base):
    def setUp(self) -> None:
        super().setUp()
        self.write("01_data/2026/12/12/戦略.md", "---\ncreated: 2026-12-12 09:00:00\n---\n本文\n")
        self.write(".handoff/reviews/01_data/2026/12/12/戦略.review.md", REVIEW)

    def test_未対応のコメントを出す(self) -> None:
        code, out, _ = self.run_cli("review", "01_data/2026/12/12/戦略.md")
        self.assertEqual(code, 0)
        self.assertIn("コメント 2 件、うち未対応 2 件", out)
        self.assertIn("手数料は 2026年12月から 0 円になった。\n## これは見出しではない", out)
        self.assertIn("対象: `code` を含む", out)

    def test_図の範囲のコメントは範囲と画像のパスも出し_返しても行を残す(self) -> None:
        region = (
            "\n## 3\n- id: rv-ccc\n- 状態: 未対応\n- 種類: 図\n- 場所: L9\n"
            "- 範囲: 四角 x=25% y=25% w=50% h=50%\n"
            "- 画像: /x/01_data/2026/12/12/sample.png（200×100px、340バイト）\n"
            "- 印付きの画像: /x/.handoff/reviews/01_data/2026/12/12/戦略.review-images/sample_印.png\n"
            "- 切り出した画像: /x/.handoff/reviews/01_data/2026/12/12/戦略.review-images/rv-ccc.png\n"
            "- 日時: 2026-12-12 10:00:00\n\n対象:\n```text\n![[sample.png|300]]\n```\n\n"
            "コメント:\n```text\nこの部分の色が薄い\n```\n"
        )
        self.write(".handoff/reviews/01_data/2026/12/12/戦略.review.md", REVIEW + region)
        code, out, _ = self.run_cli("review", "01_data/2026/12/12/戦略.md")
        self.assertEqual(code, 0)
        self.assertIn("範囲: 四角 x=25% y=25% w=50% h=50%", out)
        self.assertIn("印付きの画像: /x/.handoff/reviews/01_data/2026/12/12/戦略.review-images/sample_印.png", out)
        self.assertIn("切り出した画像: /x/.handoff/reviews/01_data/2026/12/12/戦略.review-images/rv-ccc.png", out)
        code, _, _ = self.run_cli("resolve", "01_data/2026/12/12/戦略.md", "--id", "rv-ccc",
                                  "--status", "見送り", "--reply", "画像の差し替えが要る")
        self.assertEqual(code, 0)
        text = self.read(".handoff/reviews/01_data/2026/12/12/戦略.review.md")
        self.assertIn("- 範囲: 四角 x=25% y=25% w=50% h=50%", text)
        self.assertIn("- 切り出した画像: /x/.handoff/reviews/01_data/2026/12/12/戦略.review-images/rv-ccc.png", text)

    def test_レビューファイルのパスでも読める(self) -> None:
        code, out, _ = self.run_cli("review", ".handoff/reviews/01_data/2026/12/12/戦略.review.md")
        self.assertEqual(code, 0)
        self.assertIn("# レビュー: 01_data/2026/12/12/戦略.md", out)

    def test_レビューファイルが無ければそう言う(self) -> None:
        self.write("01_data/a.md", "本文")
        code, out, _ = self.run_cli("review", "01_data/a.md")
        self.assertEqual(code, 0)
        self.assertIn("レビューファイルが無い", out)

    def test_状態と返答を書き件数を合わせる(self) -> None:
        code, out, _ = self.run_cli("resolve", "01_data/2026/12/12/戦略.md", "--id", "rv-aaa",
                                    "--status", "対応済み", "--reply", "結論を 0 円に直した。```も入る")
        self.assertEqual(code, 0, out)
        self.assertIn("検査: OK", out)
        text = self.read(".handoff/reviews/01_data/2026/12/12/戦略.review.md")
        self.assertIn("open: 1", text)
        self.assertIn("updated: 2026-12-13 09:05:03", text)
        self.assertIn("（2件、うち未対応 1件）", text)
        self.assertIn("AIの返答:\n````text\n結論を 0 円に直した。```も入る\n````", text)
        # 他のコメントとコードブロックの中身は変わらない
        self.assertIn("````text\n`code` を含む\n````", text)
        self.assertIn("- id: rv-bbb\n- 状態: 未対応", text)

    def test_既存の返答は置き換える(self) -> None:
        code, _, _ = self.run_cli("resolve", "01_data/2026/12/12/戦略.md", "--id", "rv-bbb",
                                  "--status", "見送り", "--reply", "直さない理由")
        self.assertEqual(code, 0)
        text = self.read(".handoff/reviews/01_data/2026/12/12/戦略.review.md")
        self.assertNotIn("前の返答", text)
        self.assertEqual(text.count("AIの返答:"), 1)
        _, items = cli.load_review(self.vault / ".handoff/reviews/01_data/2026/12/12/戦略.review.md")
        self.assertEqual([it["状態"] for it in items], ["未対応", "見送り"])

    def test_CRLFを保つ(self) -> None:
        self.write(".handoff/reviews/01_data/2026/12/12/戦略.review.md", REVIEW.replace("\n", "\r\n"))
        code, _, _ = self.run_cli("resolve", "01_data/2026/12/12/戦略.md", "--id", "rv-aaa",
                                  "--status", "対応済み", "--reply", "直した")
        self.assertEqual(code, 0)
        raw = (self.vault / ".handoff/reviews/01_data/2026/12/12/戦略.review.md").read_bytes()
        self.assertNotIn(b"\r\r", raw)
        self.assertEqual(raw.count(b"\n"), raw.count(b"\r\n"))

    def test_返答の無い対応済みと知らないidは断る(self) -> None:
        code, _, err = self.run_cli("resolve", "01_data/2026/12/12/戦略.md", "--id", "rv-aaa", "--status", "対応済み")
        self.assertEqual(code, 2)
        self.assertIn("--reply", err)
        code, _, err = self.run_cli("resolve", "01_data/2026/12/12/戦略.md", "--id", "rv-zzz",
                                    "--status", "対応済み", "--reply", "x")
        self.assertEqual(code, 2)
        self.assertIn("rv-zzz", err)


class SearchTests(Base):
    def test_プロキシの環境変数があっても_この_PC_の検索アプリへ直接つなぐ(self) -> None:
        """会社の PC に HTTP_PROXY があると、127.0.0.1 への問い合わせまで中継に送られて失敗する (2026-12-24)。"""
        server = answering_server(b'{"items": [{"full_path": "C:/x.md"}]}')
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        with mock.patch.dict(os.environ, PROXY), mock.patch.object(urllib.request, "_opener", None), \
                mock.patch.object(cli, "LFS_URL", f"http://127.0.0.1:{server.server_address[1]}"):
            self.assertEqual(cli.rag_fetch("見積", Path("C:/notes"), 5), [{"full_path": "C:/x.md"}])

    def setUp(self) -> None:
        super().setUp()
        self.write("01_data/2026/12/12/戦略.md", "---\ncreated: 2026-12-12 09:00:00\n---\n手数料は 0 円\n")
        self.write("01_data/2026/01/01/古い.md", "---\ncreated: 2026-01-01 09:00:00\n---\n# 結論\n手数料は 100 円かかる。\n")
        self.write("01_data/2026/02/01/AI.md", "---\ncreated: 2026-02-01 09:00:00\nai_generated: codex\nai_reviewed: false\n---\n別の話\n")
        self.write("01_data/2026/02/01/図_手数料.excalidraw.md", "手数料\n")
        self.write("00_templates/t.md", "手数料\n")
        self.write(".trash/x.md", "手数料\n")

    def fake_rag(self, query: str, scope: Path, limit: int) -> list[dict]:
        return [
            {"full_path": str(self.vault / "01_data/2026/02/01/AI.md"), "hybrid_score": 0.8},
            {"full_path": str(self.vault / "01_data/2026/01/01/古い.md"), "hybrid_score": 0.5},
            {"full_path": str(self.vault / "01_data/2026/12/12/戦略.md"), "hybrid_score": 1.0},
            {"full_path": str(self.vault / "01_data/2026/06/17/test.pdf"), "hybrid_score": 0.9},
        ]

    def test_RAGとキーワードの両方で探し除く(self) -> None:
        with mock.patch.object(cli, "RAG_FETCH", self.fake_rag):
            code, out, _ = self.run_cli("search", "--query", "手数料", "--keyword", "手数料",
                                        "--exclude", "01_data/2026/12/12/戦略.md")
        self.assertEqual(code, 0, out)
        self.assertIn("1. [[古い]]  (rag+keyword", out)
        self.assertIn("L5: 手数料は 100 円かかる。", out)
        self.assertIn("[[AI]]  (rag", out)
        self.assertIn("AI 作（codex、reviewed: false）", out)
        for name in ("戦略]]", "図_手数料", "test.pdf", "00_templates", ".trash"):
            self.assertNotIn(name, out)

    def test_RAGに接続できなくてもキーワードの結果は出す(self) -> None:
        def down(*_a):
            raise urllib.error.URLError("refused")
        with mock.patch.object(cli, "RAG_FETCH", down):
            code, out, _ = self.run_cli("search", "--query", "手数料", "--keyword", "手数料", "--json")
        self.assertEqual(code, 2)
        self.assertIn('"rag_ok": false', out)
        self.assertIn("01_data/2026/01/01/古い.md", out)

    def test_jsonのときWARNは標準エラーに出し_標準出力はJSONだけ(self) -> None:
        def down(*_a):
            raise urllib.error.URLError("refused")
        with mock.patch.object(cli, "RAG_FETCH", down):
            code, out, err = self.run_cli("search", "--query", "手数料", "--keyword", "手数料", "--json")
        self.assertEqual(code, 2)
        data = json.loads(out)  # WARN が混ざると、ここで読めない
        self.assertFalse(data["rag_ok"])
        self.assertIn("WARN RAG", err)

    def test_jsonでないときのWARNは今までどおり標準出力(self) -> None:
        def down(*_a):
            raise urllib.error.URLError("refused")
        with mock.patch.object(cli, "RAG_FETCH", down):
            code, out, _ = self.run_cli("search", "--query", "手数料", "--keyword", "手数料")
        self.assertEqual(code, 2)
        self.assertIn("WARN RAG", out)

    def test_標準出力はUTF8で出す(self) -> None:
        # PYTHONIOENCODING=cp932 で Windows のコンソールに近くする。UTF-8 で出していなければ decode で落ちる
        script = SKILL_DIR / "scripts" / "feedback_tool.py"
        env = {**os.environ, "PYTHONUTF8": "1", "PYTHONIOENCODING": "cp932"}
        result = subprocess.run([sys.executable, str(script), "search", "--keyword", "手数料"],
                                cwd=self.vault, capture_output=True, env=env)
        out = result.stdout.decode("utf-8")
        self.assertEqual(result.returncode, 0, result.stderr.decode("utf-8", "replace"))
        self.assertIn("# 矛盾の候補", out)
        self.assertIn("手数料は 100 円かかる。", out)

    def test_何も渡さなければ断る(self) -> None:
        code, _, _ = self.run_cli("search")
        self.assertEqual(code, 2)


class EditTests(Base):
    OLD = ("---\ncreated: 2026-01-01 09:00:00\nSearch Query: 手数料\ntags:\n  - 株\n---\n# 結論\n手数料は 100 円かかる。\n\n"
           "```dataviewjs\ndv.list()\n```\n<% tp.date.now() %>\n")

    def setUp(self) -> None:
        super().setUp()
        self.write("01_data/2026/01/01/古い.md", self.OLD)
        self.write("01_data/2026/12/12/戦略.md", "---\ncreated: 2026-12-12 09:00:00\nai_generated: claude-code\nai_reviewed: false\n---\n本文\n")

    def test_写しと印(self) -> None:
        code, out, _ = self.run_cli("snapshot", "01_data/2026/01/01/古い.md")
        self.assertEqual(code, 0)
        snap = self.vault / ".handoff/note-feedback/snapshots/20261213-090503/01_data/2026/01/01/古い.md"
        self.assertEqual(snap.read_text(encoding="utf-8"), self.OLD)
        code, out, _ = self.run_cli("mark-edited", "01_data/2026/01/01/古い.md")
        self.assertEqual(code, 0)
        text = self.read("01_data/2026/01/01/古い.md")
        self.assertIn("Search Query: 手数料\ntags:\n  - 株\nai_edited: 2026-12-13 09:05:03\nai_reviewed: false\n---\n", text)

    def test_印はtrueもfalseに戻しfrontmatterが無ければ作る(self) -> None:
        self.write("01_data/a.md", "---\ncreated: 2026-01-01 09:00:00\nai_reviewed: true\n---\n本文\n")
        self.write("01_data/b.md", "本文だけ\n")
        self.run_cli("mark-edited", "01_data/a.md", "01_data/b.md")
        self.assertIn("ai_reviewed: false\nai_edited: 2026-12-13 09:05:03\n", self.read("01_data/a.md"))
        self.assertEqual(self.read("01_data/b.md"), "---\nai_edited: 2026-12-13 09:05:03\nai_reviewed: false\n---\n本文だけ\n")

    def test_触らない場所と図は断る(self) -> None:
        self.write("01_data/図_x.excalidraw.md", "x")
        self.write("00_templates/t.md", "x")
        for rel in ("01_data/図_x.excalidraw.md", "00_templates/t.md"):
            code, _, err = self.run_cli("mark-edited", rel)
            self.assertEqual(code, 2, rel)
            self.assertIn("扱えない", err)

    def fix_old_note(self, new_body_line: str = "手数料は 0 円（2026年12月から）。") -> None:
        self.run_cli("snapshot", "01_data/2026/01/01/古い.md", "01_data/2026/12/12/戦略.md")
        text = self.read("01_data/2026/01/01/古い.md").replace("手数料は 100 円かかる。", new_body_line)
        self.write("01_data/2026/01/01/古い.md", text)
        self.run_cli("mark-edited", "01_data/2026/01/01/古い.md", "01_data/2026/12/12/戦略.md")

    def test_検査OK(self) -> None:
        self.fix_old_note()
        code, out, _ = self.run_cli("verify", "01_data/2026/01/01/古い.md", "--target", "01_data/2026/12/12/戦略.md",
                                    "--gone", "100 円かかる", "--present", "0 円", "--no-check-note")
        self.assertEqual(code, 0, out)
        self.assertIn("OK   触らない部分", out)
        self.assertIn("OK   古い記述: 無くなった", out)

    def test_検査NG_古い記述が残り触らない部分が変わりキーが消えた(self) -> None:
        self.run_cli("snapshot", "01_data/2026/01/01/古い.md")
        broken = self.OLD.replace("Search Query: 手数料\n", "").replace("dv.list()", "dv.table()")
        self.write("01_data/2026/01/01/古い.md", broken)
        code, out, _ = self.run_cli("verify", "01_data/2026/01/01/古い.md", "--gone", "100 円かかる")
        self.assertEqual(code, 1)
        self.assertIn("NG   ai_edited", out)
        self.assertIn("NG   frontmatter: 消えたキーがある: ['Search Query']", out)
        self.assertIn("NG   触らない部分: 変わっている: ['dataview のコード']", out)
        self.assertIn("NG   古い記述: まだ残っている", out)

    def test_足しただけなら警告(self) -> None:
        self.fix_old_note(new_body_line="手数料は 100 円かかる。\n→ [[戦略]] を参照")
        code, out, _ = self.run_cli("verify", "01_data/2026/01/01/古い.md", "--no-check-note")
        self.assertIn("WARN 直し方", out)

    def test_check_noteの日本語の出力をWindowsの既定の文字コードでも読む(self) -> None:
        # Windows では text=True の既定が cp932。encoding を渡さずに読むと、UTF-8 で出す check_note.py の出力で落ちる
        scripts = self.vault / ".agents" / "scripts"
        scripts.mkdir(parents=True)
        shutil.copy(SKILL_DIR.parents[1] / "scripts" / "check_note.py", scripts / "check_note.py")
        real_run = subprocess.run

        def windows_like_run(*a, **kw):
            if kw.get("text") and "encoding" not in kw:
                kw["encoding"] = "cp932"
            return real_run(*a, **kw)

        with mock.patch.object(cli.subprocess, "run", windows_like_run):
            code, out, _ = self.run_cli("verify", "--target", "01_data/2026/12/12/戦略.md")
        self.assertEqual(code, 1, out)
        self.assertIn("NG   check_note.py: 見出し", out)

    def test_未対応のコメントが残ればNG(self) -> None:
        self.write(".handoff/reviews/01_data/2026/12/12/戦略.review.md", REVIEW)
        self.fix_old_note()
        code, out, _ = self.run_cli("verify", "--target", "01_data/2026/12/12/戦略.md", "--no-check-note")
        self.assertEqual(code, 1)
        self.assertIn("NG   レビュー: 未対応のコメントが残っている: ['rv-aaa', 'rv-bbb']", out)


class RuleTests(Base):
    def setUp(self) -> None:
        super().setUp()
        self.write(".agents/skills/note-create/SKILL.md", NOTE_CREATE)

    def test_節を作って足し重複は足さない(self) -> None:
        code, out, _ = self.run_cli("add-rule", "手数料・価格は、いつ時点かを書く。", "--source", "戦略")
        self.assertEqual(code, 0, out)
        text = self.read(".agents/skills/note-create/SKILL.md")
        self.assertLess(text.index("## 指摘から足した注意点"), text.index("## してはいけないこと"))
        self.assertIn("- 手数料・価格は、いつ時点かを書く。（2026-12-13、戦略の指摘から）\n", text)
        code, out, _ = self.run_cli("add-rule", "手数料・価格は いつ時点かを書く")
        self.assertIn("もうある", out)
        code, _, _ = self.run_cli("add-rule", "表の中で別名リンクを使わない。")
        text = self.read(".agents/skills/note-create/SKILL.md")
        self.assertEqual(text.count("## 指摘から足した注意点"), 1)
        code, out, _ = self.run_cli("rules")
        self.assertIn("（2 件）", out)
        self.assertIn("- 表の中で別名リンクを使わない。（2026-12-13 の指摘から）", out)
        # 元の節は残る
        self.assertIn("## してはいけないこと\n- 上書きする。\n", text)

    def test_箇条書きの印から始まる文は断る(self) -> None:
        code, _, _ = self.run_cli("add-rule", "- 何か")
        self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main()
