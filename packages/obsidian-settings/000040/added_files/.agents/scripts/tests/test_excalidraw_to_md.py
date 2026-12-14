""".agents/scripts/excalidraw_to_md.py のテスト（テキストの id を8文字にそろえる）。
実行: python -m unittest discover -s .agents/scripts/tests -v   (Vault のルートから)

Excalidraw プラグインは「## Text Elements」の ` ^id` を、ちょうど8文字のものだけ読み、8文字の id は
ひとつ前の8文字の id の後ろからそこまでを自分の文字とみなす。ここでは、そのプラグインの読み方を真似て、
書いた .excalidraw.md の各テキストが自分の文字だけを読まれることを確かめる。
"""
from __future__ import annotations

import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
import urllib.parse
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "excalidraw_to_md.py"
spec = importlib.util.spec_from_file_location("excalidraw_to_md", SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def plugin_reads(md: str) -> dict[str, str]:
    """Excalidraw プラグインの読み方（/\\s\\^(.{8})[\\n]+/g で区切る）を真似て、id → 読まれる文字 を返す"""
    t = md.split("## Text Elements\n", 1)[1]
    out: dict[str, str] = {}
    c = 0
    for m in re.finditer(r"\s\^(.{8})[\n]+", t):
        out[m.group(1)] = t[c:m.start()]
        c = m.end()
    return out


def drawing() -> dict:
    # 8文字の id（box_text）と、それ以外の id（t1、title など）が混ざった図。矢印のラベルも付ける
    return {"type": "excalidraw", "elements": [
        {"id": "title", "type": "text", "text": "題名"},
        {"id": "box1", "type": "rectangle", "boundElements": [{"type": "text", "id": "t1"}, {"type": "arrow", "id": "a1"}]},
        {"id": "t1", "type": "text", "text": "箱の文字", "containerId": "box1"},
        {"id": "box2", "type": "rectangle", "boundElements": [{"type": "text", "id": "box_text"}]},
        {"id": "box_text", "type": "text", "text": "8文字の id", "containerId": "box2"},
        {"id": "a1", "type": "arrow", "startBinding": {"elementId": "box1"}, "endBinding": {"elementId": "lbl"},
         "boundElements": [{"type": "text", "id": "a1_lbl"}]},
        {"id": "a1_lbl", "type": "text", "text": "矢印のラベル", "containerId": "a1"},
        {"id": "lbl", "type": "text", "text": "矢印の先の文字"},
    ]}


class NormalizeTests(unittest.TestCase):
    def test_テキストのidをすべて8文字にし_参照も直す(self) -> None:
        data = drawing()
        mapping = mod.normalize_text_ids(data)
        els = {e["id"]: e for e in data["elements"]}
        texts = [e for e in data["elements"] if e["type"] == "text"]
        self.assertTrue(all(len(e["id"]) == 8 for e in texts))
        self.assertEqual(len({e["id"] for e in data["elements"]}), len(data["elements"]))  # 重ならない
        self.assertNotIn("box_text", mapping)  # もともと8文字なら変えない
        self.assertEqual(els[mapping["t1"]]["containerId"], "box1")
        self.assertIn({"type": "text", "id": mapping["t1"]}, els["box1"]["boundElements"])
        self.assertIn({"type": "text", "id": mapping["a1_lbl"]}, els["a1"]["boundElements"])
        self.assertEqual(els["a1"]["endBinding"]["elementId"], mapping["lbl"])
        self.assertEqual(els["a1"]["startBinding"]["elementId"], "box1")  # テキストでない要素の id は変えない
        self.assertEqual(mapping, mod.normalize_text_ids(drawing()))  # 同じ入力なら同じ id

    def test_8文字の要素に他の文字が積み重ならない(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "図.excalidraw"
            src.write_text(json.dumps(drawing(), ensure_ascii=False), encoding="utf-8")
            dest = Path(tmp) / "図_混在.excalidraw.md"
            result = subprocess.run([sys.executable, str(SCRIPT), str(src), str(dest)], capture_output=True,
                                    env={**os.environ, "PYTHONUTF8": "1"})
            self.assertEqual(result.returncode, 0, result.stderr.decode("utf-8"))
            self.assertIn("テキストの id を8文字にそろえた: 4 個", result.stdout.decode("utf-8"))
            md = dest.read_text(encoding="utf-8")
            reads = plugin_reads(md)
            body = json.loads(md.split("```json\n", 1)[1].split("\n```", 1)[0])
            texts = {e["id"]: e["text"] for e in body["elements"] if e["type"] == "text"}
            self.assertEqual(set(reads), set(texts))  # すべてのテキストが読まれる
            for tid, text in texts.items():
                self.assertEqual(reads[tid].strip(), text)  # 自分の文字だけ（前の要素の文字が混ざらない）



class OpenUrlTests(unittest.TestCase):
    """ノートに貼る Excalidraw アプリのリンクは、Mac でも Windows でも開ける形（ホームの下なら ~/…）にする"""

    def test_ホームの下はチルダからのパスにする(self) -> None:
        home = Path(tempfile.gettempdir()) / "home_mine"
        dest = home / "000_work" / "vault" / "01_data" / "図_話題.excalidraw.md"
        url = mod.open_url(str(dest), home=str(home))
        self.assertEqual(
            url,
            "http://localhost:3001/?filepath=" + urllib.parse.quote("~/000_work/vault/01_data/図_話題.excalidraw.md"),
        )
        self.assertNotIn(urllib.parse.quote(str(home)), url)  # このマシンのホームの場所を書かない

    def test_ホームの外は絶対パスのまま(self) -> None:
        home = Path(tempfile.gettempdir()) / "home_mine"
        dest = Path(tempfile.gettempdir()) / "shared" / "図_共有.excalidraw.md"
        url = mod.open_url(str(dest), home=str(home))
        self.assertEqual(url, "http://localhost:3001/?filepath=" + urllib.parse.quote(os.path.abspath(dest)))

    def test_スクリプトの表示もチルダのリンクになる(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / "home"
            src = Path(tmp) / "図.excalidraw"
            src.write_text(json.dumps(drawing(), ensure_ascii=False), encoding="utf-8")
            dest = home / "vault" / "図_場所.excalidraw.md"
            env = {**os.environ, "PYTHONUTF8": "1", "HOME": str(home), "USERPROFILE": str(home)}
            result = subprocess.run([sys.executable, str(SCRIPT), str(src), str(dest)], capture_output=True, env=env)
            self.assertEqual(result.returncode, 0, result.stderr.decode("utf-8"))
            out = result.stdout.decode("utf-8")
            self.assertIn("?filepath=" + urllib.parse.quote("~/vault/図_場所.excalidraw.md") + ")", out)


if __name__ == "__main__":
    unittest.main()
