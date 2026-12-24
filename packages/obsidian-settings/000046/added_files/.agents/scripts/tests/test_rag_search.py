"""rag_search.py（関連ノートを探す）のテスト。
実行: python -m unittest discover -s .agents/scripts/tests -v   (Vault のルートから)

Local-fulltext-search は、語を空白で並べると「全部を含む」で探すので、語を足すほど結果が減る（「自作アプリ」6 件 →
「自作アプリ サーバー 起動」1 件。2026-12-22 に Mac で確かめた）。1 回の検索で済ませると参考のノートを取りこぼすので、
複数の語をまとめて探して合わせること、少ないときは語を分けて探し直すことを確かめる。
"""
from __future__ import annotations

import contextlib
import http.server
import io
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import rag_search as rs  # noqa: E402

AI_NOTE = "---\ncreated: 2026-11-07 10:00:00\nai_generated: opencode\nai_reviewed: false\ntags:\n  - 開発\n---\n# 概要\n\nまとめ。\n"
HUMAN_NOTE = "---\ncreated: 2026-11-07 10:00:00\ntags:\n  - 開発\n---\n# 概要\n\n倉庫の見積の比べ方。\n"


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


class RagSearchTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.vault = Path(tmp.name).resolve() / "vault"
        self.day = self.vault / "01_data" / "2026" / "11" / "07"
        self.day.mkdir(parents=True)
        for name in ("見積の比べ方", "倉庫の工程", "生コンの単価", "倉庫 全般"):
            self.write(f"{name}.md", HUMAN_NOTE)
        self.write("AI のまとめ.md", AI_NOTE)
        patcher = mock.patch.object(rs, "VAULT", str(self.vault))
        patcher.start()
        self.addCleanup(patcher.stop)
        self.asked: list[str] = []
        self.answers: dict[str, list[dict]] = {}

    def write(self, name: str, text: str) -> Path:
        path = self.day / name
        path.write_text(text, encoding="utf-8")
        return path

    def item(self, name: str, score: float, match: str = "both", sep: str = "/") -> dict:
        return {"full_path": str(self.day / f"{name}.md").replace("/", sep), "hybrid_score": score, "match_type": match, "salient_sentence": f"<mark>{name}</mark>の文"}

    def fetch(self, query: str, scope: str, limit: int) -> dict:
        self.asked.append(query)
        return {"items": self.answers.get(query, [])[:limit], "search_type": "hybrid"}

    def search(self, *queries: str, **options) -> dict:
        return rs.search(list(queries), fetch=self.fetch, **options)

    def cli(self, *argv: str) -> tuple[int, str, str]:
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err), mock.patch.object(rs, "fetch", self.fetch):
            code = rs.main([*argv])
        return code, out.getvalue(), err.getvalue()

    def test_プロキシの環境変数があっても_この_PC_の検索アプリへ直接つなぐ(self) -> None:
        """会社の PC に HTTP_PROXY があると、127.0.0.1 への問い合わせまで中継に送られて失敗する (2026-12-24)。"""
        server = answering_server(b'{"items": [{"full_path": "C:/x.md"}]}')
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        with mock.patch.dict(os.environ, PROXY), mock.patch.object(urllib.request, "_opener", None), \
                mock.patch.object(rs, "BASE_URL", f"http://127.0.0.1:{server.server_address[1]}"):
            self.assertEqual(rs.fetch("見積", str(self.vault), 5)["items"], [{"full_path": "C:/x.md"}])

    def test_複数の語で探し_両方に出たノートを先にする(self) -> None:
        self.answers = {"見積": [self.item("生コンの単価", 0.9), self.item("見積の比べ方", 0.8)], "倉庫": [self.item("見積の比べ方", 0.7), self.item("倉庫の工程", 0.6)]}
        result = self.search("見積", "倉庫")
        self.assertEqual([i["name"] for i in result["items"]], ["見積の比べ方", "生コンの単価", "倉庫の工程"])
        self.assertEqual(result["items"][0]["terms"], ["見積", "倉庫"])

    def test_語を並べて少ししか出ないときは_語を分けて探し直す(self) -> None:
        self.answers = {"倉庫 見積 単価": [self.item("倉庫 全般", 1.0)], "倉庫": [self.item("倉庫の工程", 0.9)], "見積": [self.item("見積の比べ方", 0.9)], "単価": [self.item("生コンの単価", 0.9)]}
        result = self.search("倉庫 見積 単価")
        self.assertEqual(self.asked, ["倉庫 見積 単価", "倉庫", "見積", "単価"])
        self.assertEqual(result["items"][0]["name"], "倉庫 全般")  # 全部を含むノートが先
        self.assertEqual(len(result["items"]), 4)
        self.assertTrue(any("語を分けて" in n for n in result["notes"]))

    def test_十分に出ているときは_語を分けない(self) -> None:
        self.answers = {"倉庫 見積": [self.item("倉庫 全般", 1.0), self.item("倉庫の工程", 0.9), self.item("見積の比べ方", 0.8)]}
        self.search("倉庫 見積")
        self.assertEqual(self.asked, ["倉庫 見積"])

    def test_意味だけの一致は_少ないと数える(self) -> None:
        self.answers = {"倉庫 見積": [self.item(n, 0.5, "vector_only") for n in ("倉庫 全般", "倉庫の工程", "見積の比べ方")]}
        self.search("倉庫 見積")
        self.assertIn("倉庫", self.asked)

    def test_AIの未確認のノートと_もう無いノートを見分ける(self) -> None:
        self.answers = {"まとめ": [self.item("AI のまとめ", 0.9), self.item("消したノート", 0.8), self.item("倉庫 全般", 0.7)]}
        result = self.search("まとめ")
        self.assertEqual([(i["name"], i["ai_unreviewed"]) for i in result["items"]], [("AI のまとめ", True), ("倉庫 全般", False)])
        self.assertTrue(any("もう無い" in n for n in result["notes"]))

    def test_同名のノートはフォルダつきのリンクにする(self) -> None:
        other = self.vault / "01_data" / "2026" / "11" / "08"
        other.mkdir()
        (other / "倉庫の工程.md").write_text(HUMAN_NOTE, encoding="utf-8")
        self.answers = {"倉庫": [self.item("倉庫の工程", 0.9), self.item("倉庫 全般", 0.8)]}
        links = [i["link"] for i in self.search("倉庫")["items"]]
        self.assertEqual(links, ["[[01_data/2026/11/07/倉庫の工程]]", "[[倉庫 全般]]"])

    def test_図は_同じくらい一致したノートより後にする(self) -> None:
        self.write("図_倉庫.excalidraw.md", HUMAN_NOTE)
        self.answers = {"倉庫": [self.item("図_倉庫.excalidraw", 0.9), self.item("倉庫の工程", 0.8)]}
        self.assertEqual([i["name"] for i in self.search("倉庫")["items"]], ["倉庫の工程", "図_倉庫.excalidraw"])

    def test_JSONで出せる(self) -> None:
        self.answers = {"見積": [self.item("見積の比べ方", 0.9)]}
        code, out, err = self.cli("見積", "--json")
        self.assertEqual(code, 0, err)
        data = json.loads(out)
        self.assertEqual(data["items"][0]["path"], "01_data/2026/11/07/見積の比べ方.md")
        self.assertEqual(data["queries"], ["見積"])
        self.assertNotIn("<mark>", data["items"][0]["snippet"])

    def test_画面の出力にも_語と未確認の印が出る(self) -> None:
        self.answers = {"まとめ": [self.item("AI のまとめ", 0.9)], "倉庫": [self.item("倉庫 全般", 0.4, "vector_only")]}
        _, out, _ = self.cli("まとめ", "倉庫")
        self.assertRegex(out, r"1\. \[\[AI のまとめ\]\].*AI が書いた・未確認")
        self.assertRegex(out, r"\[\[倉庫 全般\]\].*意味だけ")

    def test_つながらないときは止まり_頼まれたときだけ語の一致で探す(self) -> None:
        def refuse(query: str, scope: str, limit: int) -> dict:
            raise rs.SearchUnavailable("接続できない")

        self.fetch = refuse
        code, _, err = self.cli("見積")
        self.assertEqual(code, 2)
        self.assertIn("RAG（Local-fulltext-search）に接続できない", err)
        code, out, _ = self.cli("見積", "倉庫 比べ方", "--fallback", "--json")
        self.assertEqual(code, 0)
        data = json.loads(out)
        self.assertEqual(data["mode"], "keyword-scan")
        self.assertEqual(data["items"][0]["name"], "見積の比べ方")
        self.assertTrue(any("接続できない" in n for n in data["notes"]))


if __name__ == "__main__":
    unittest.main()
