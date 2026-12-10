"""mail_note のテスト。実行: python3 -m unittest discover -s .agents/skills/mail-to-note/tests -v   (Vault のルートから)

- 単体: 名前の整え方、種類の判定、メールの Markdown の読み方など (標準ライブラリだけ)。
- 通し: 一時的な Vault で、サンプルのメール (samples.py) を prepare → 下書きを埋める → finish → verify する。
  OpenCode のハーネスのスキル (doc-convert) が要る。見つからなければ飛ばす (OPENCODE_SKILLS_DIR か ~/.config/opencode/skills)。
  Office (Word・PowerPoint) は使わない。PDF にする経路は、偽の office-pdf の結果で確かめる。本物は会社の PC で確かめる (SKILL.md)。
"""
from __future__ import annotations

import contextlib
import datetime as dt
import hashlib
import io
import json
import os
import re
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SKILL_DIR = Path(__file__).resolve().parents[1]
REAL_VAULT = SKILL_DIR.parents[2]
sys.path.insert(0, str(SKILL_DIR / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import mail_note as mn  # noqa: E402
import samples  # noqa: E402

NOW = dt.datetime(2026, 12, 10, 9, 15, 0, tzinfo=mn.JST)


def find_skills() -> Path | None:
    raw = os.environ.get("OPENCODE_SKILLS_DIR") or str(Path.home() / ".config" / "opencode" / "skills")
    path = Path(raw).expanduser()
    return path if (path / "doc-convert" / "scripts" / "convert_cli.py").is_file() else None


SKILLS = find_skills()


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class UnitTests(unittest.TestCase):
    def test_名前は件名から_返信の印_日付_使えない文字を除く(self) -> None:
        self.assertEqual(mn.clean_name("RE: Fw: [外部] A社 見積 #123"), "外部 A社 見積 123")
        self.assertEqual(mn.clean_name("ＲＥ：転送: 打合せ 2026/12/08 の件"), "打合せ の件")
        self.assertEqual(mn.clean_name("工程の確認【107】"), "工程の確認")
        self.assertEqual(mn.clean_name("a:b*c?d"), "a b c d")
        self.assertEqual(mn.clean_name("RE:"), "")

    def test_種類は拡張子で決め_中身の形が違えば注意(self) -> None:
        self.assertEqual([mn.kind_of(n) for n in ("a.MSG", "b.pptx", "c.xls", "d.xlsx", "e.txt")], ["mail", "powerpoint", "legacy_excel", "excel", "other"])
        with tempfile.TemporaryDirectory() as tmp:
            bad = Path(tmp) / "x.docx"
            bad.write_bytes(b"not zip")
            self.assertIn("中身がその形ではない", mn.magic_problem(bad, "word"))
            good = Path(tmp) / "y.docx"
            good.write_bytes(samples.docx())
            self.assertEqual(mn.magic_problem(good, "word"), "")

    def test_メールのMarkdownから見出しと本文を取り出す(self) -> None:
        text = "<!-- 変換元 -->\n\n# 件名です\n\n- 差出人: 山田\n- 宛先: 佐藤\n- 日時: 2026-12-08 10:30\n\n## 本文\n\n本文の 1 行目\n\n## 添付ファイル\n\n| # |\n"
        info = mn.parse_mail_markdown(text)
        self.assertEqual((info["subject"], info["from"], info["to"], info["cc"], info["date"]), ("件名です", "山田", "佐藤", "", "2026-12-08 10:30"))
        self.assertEqual(info["body"], "本文の 1 行目")

    def test_オプションの形(self) -> None:
        self.assertEqual(mn.parse_sheet_options(["見積.xlsx=集計, 明細", "3=単価"]), {"見積.xlsx": ["集計", "明細"], "3": ["単価"]})
        with self.assertRaises(mn.MailNoteError):
            mn.parse_sheet_options(["見積.xlsx"])
        self.assertEqual(mn.parse_image_options(["a4_s002.png=工程表 / 2月"]), {"a4_s002.png": "工程表 2月"})
        with self.assertRaises(mn.MailNoteError):
            mn.parse_image_options(["a.png="])

    def test_自動で書く文の井桁は全角にする(self) -> None:
        self.assertEqual(mn.safe("件名 #123"), "件名 ＃123")

    def test_同名は末尾に番号(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            (folder / "見積.md").write_text("x", encoding="utf-8")
            (folder / "見積 1.md").write_text("x", encoding="utf-8")
            self.assertEqual(mn.unique_in(folder, "見積", ".md").name, "見積 2.md")

    def test_このスクリプトは通信の部品を使わない(self) -> None:
        free, found = mn.network_free(None)
        self.assertTrue(free, found)


def fill_draft(text: str, embed: list[str]) -> str:
    """LLM が下書きの TODO を埋める代わり (テスト用)。"""
    text = text.replace("  - TODO_タグ", "  - 開発\n  - メール")
    replacements = {  # 下書きの TODO のコメントの中の語 → 埋める文
        "何のメールか": "A 社倉庫の見積と工程表を送るメールである。添付 9 個の中身と、読めなかったものを整理した。",
        "利用者本人": "- [ ] 工程表の 2 月の上屋の工程への意見を返す(2026年12月18日まで)",
        "分かったことを 1〜3 文": "見積の有効期限は 2026年12月25日である。工程は基礎 1 月、上屋 2 月である。",
        "本文の要点": "- 見積と工程表の送付。\n- 施工手順書は社外秘。",
        "会社上の注意": "- 施工手順書は社外秘(本文に記載)。",
        "rag_search": "",
    }
    def replace(match: re.Match) -> str:
        comment = match.group(0)
        for key, value in replacements.items():
            if key in comment:
                return value
        lines = ["- 内容を読んだ。"]
        for name in embed:
            if name in comment:
                lines.append(f"![[{name}|600]]")
        return "\n".join(lines)
    return re.sub(r"<!-- TODO:.*?-->", replace, text, flags=re.S)


@unittest.skipUnless(SKILLS, "OpenCode のハーネスのスキル (doc-convert) が見つからない")
class FlowTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        self.vault = root / "vault"
        (self.vault / ".obsidian").mkdir(parents=True)
        (self.vault / ".agents" / "scripts").mkdir(parents=True)
        shutil.copy2(REAL_VAULT / ".agents" / "scripts" / "check_note.py", self.vault / ".agents" / "scripts" / "check_note.py")
        (self.vault / "01_data" / "2026" / "01" / "01").mkdir(parents=True)
        (self.vault / "01_data" / "2026" / "01" / "01" / "既存.md").write_text("---\ntags:\n  - 開発\n  - メール\n---\n# 概要\n", encoding="utf-8")
        self.inbox = root / "受信"
        self.inbox.mkdir()
        self.eml = self.inbox / "見積の件.eml"
        self.eml.write_bytes(samples.build_eml())
        patches = [mock.patch.object(mn, "VAULT", self.vault), mock.patch.object(mn, "now", lambda: NOW), mock.patch.object(mn, "office_available", lambda: False)]
        for patcher in patches:
            patcher.start()
            self.addCleanup(patcher.stop)

    def cli(self, *argv: str) -> tuple[int, str, str]:
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = mn.main([*argv] + (["--skills-dir", str(SKILLS)] if argv[0] in ("prepare", "finish", "verify") else []))
        return code, out.getvalue(), err.getvalue()

    def prepare(self, *extra: str) -> tuple[Path, dict]:
        code, out, err = self.cli("prepare", str(self.eml), *extra)
        self.assertEqual(code, 0, err + out)
        run = self.vault / re.search(r"作業フォルダ: (.+)", out).group(1).strip()
        return run, json.loads((run / "manifest.json").read_text(encoding="utf-8"))

    def test_通しで_ノートと原本と画像が今日のフォルダに並び_検査がOK(self) -> None:
        before = sha(self.eml)
        run, manifest = self.prepare()
        statuses = {a["name"]: a["status"] for a in manifest["attachments"]}
        self.assertEqual(statuses, {
            "施工手順書.docx": "読めた", "見積.xlsx": "指定待ち", "単価表.xlsx": "読めた", "工程表.pptx": "読めた", "現場写真.png": "読めた",
            "仕様書.pdf": "読めた", "RE 工程の確認.eml": "読めた", "壊れた資料.docx": "読めなかった", "古い集計.xls": "読めなかった",
        })
        pptx = next(a for a in manifest["attachments"] if a["name"] == "工程表.pptx")
        self.assertIn("Windows でないので PDF にしていない", pptx["notes"][0])  # 代わりの経路は注記に回す
        self.assertEqual(pptx["images"], ["a4_s002_image1.png"])
        self.assertTrue((run / "log.txt").read_text(encoding="utf-8").count("コマンド ") >= 9)
        self.assertIn("本文", (run / "digest.md").read_text(encoding="utf-8"))
        # TODO が残っていれば finish しない
        code, _, err = self.cli("finish", str(run))
        self.assertEqual(code, 2)
        self.assertIn("TODO が残っている", err)
        draft = run / "note_draft.md"
        draft.write_text(fill_draft(draft.read_text(encoding="utf-8"), ["a4_s002_image1.png", "a5_現場写真.png"]), encoding="utf-8")
        code, out, err = self.cli("finish", str(run), "--name", "A社倉庫 見積と工程表", "--image", "a4_s002_image1.png=工程表 現場の配置")
        self.assertEqual(code, 0, out + err)
        folder = self.vault / "01_data" / "2026" / "12" / "10"
        self.assertEqual(sorted(p.name for p in folder.iterdir()), ["A社倉庫 見積と工程表 画像2.png", "A社倉庫 見積と工程表.eml", "A社倉庫 見積と工程表.md", "工程表 現場の配置.png"])
        note = (folder / "A社倉庫 見積と工程表.md").read_text(encoding="utf-8")
        self.assertIn("created: 2026-12-10 09:15:00", note)
        self.assertIn("[[A社倉庫 見積と工程表.eml]]", note)
        self.assertIn("![[工程表 現場の配置.png|600]]", note)
        self.assertIn("RE: [外部] A社倉庫 見積と工程表の送付 ＃123", note)  # 件名の # はタグにしない
        self.assertTrue(out.rstrip().splitlines()[-1].startswith("検査: OK"), out)
        self.assertEqual(sha(folder / "A社倉庫 見積と工程表.eml"), before)
        self.assertEqual(sha(self.eml), before)  # 元のファイルは変わらない
        verify = json.loads((run / "verify.json").read_text(encoding="utf-8"))
        self.assertEqual(verify["ng"], 0)
        items = {r["item"] for r in verify["rows"]}
        self.assertTrue({"元のファイル", "添付の取り出し", "原本", "置き場所", "check_note.py", "原本へのリンク", "添付の一覧", "画像の埋め込み", "書き残し", "外部送信"} <= items)
        # もう一度 finish しても、ノートは増えない
        code, out, _ = self.cli("finish", str(run))
        self.assertEqual(code, 0)
        self.assertIn("作成済み", out)
        self.assertEqual(len(list(folder.glob("*.md"))), 1)

    def test_シートを指定してやり直すと_別の作業フォルダで読む(self) -> None:
        run1, _ = self.prepare()
        run2, manifest = self.prepare("--sheets", "見積.xlsx=集計")
        self.assertNotEqual(run1, run2)
        self.assertTrue((run1 / "manifest.json").is_file())  # 前の結果は消さない
        estimate = next(a for a in manifest["attachments"] if a["name"] == "見積.xlsx")
        self.assertEqual(estimate["status"], "読めた")
        text = (self.vault / estimate["markdown"]).read_text(encoding="utf-8")
        self.assertIn("1,200,000", text)
        self.assertNotIn("生コン", text)  # 明細は読んでいない

    def test_検査は_ノートが壊れたら_NGを出す(self) -> None:
        run, _ = self.prepare()
        draft = run / "note_draft.md"
        draft.write_text(fill_draft(draft.read_text(encoding="utf-8"), ["a5_現場写真.png"]), encoding="utf-8")
        self.assertEqual(self.cli("finish", str(run))[0], 0)
        note = next((self.vault / "01_data" / "2026" / "12" / "10").glob("*.md"))
        text = note.read_text(encoding="utf-8")
        note.write_text(text.replace("壊れた資料.docx", "（消した）").replace("![[", "![[無い画像.png|600]] ![["), encoding="utf-8")
        code, out, _ = self.cli("verify", str(run))
        self.assertEqual(code, 1)
        self.assertRegex(out, r"NG\s+添付の一覧")
        self.assertRegex(out, r"NG\s+画像の埋め込み")

    def test_知らない画像の埋め込みは_置かずに止める(self) -> None:
        run, _ = self.prepare()
        draft = run / "note_draft.md"
        draft.write_text(fill_draft(draft.read_text(encoding="utf-8"), []).replace("# リンク", "![[どこにも無い.png|600]]\n\n# リンク"), encoding="utf-8")
        code, _, err = self.cli("finish", str(run))
        self.assertEqual(code, 2)
        self.assertIn("どこにも無い.png", err)
        self.assertFalse(list((self.vault / "01_data" / "2026" / "12" / "10").glob("*.md")))

    def test_Office_でPDFにできたときは_PDFの文字を読み_少なければ直接読む(self) -> None:
        real = mn.call_skill
        pdf_bytes = samples.pdf(["Kouji no tejun", "Kiso no dasetsu no mae ni haikin kensa wo ukeru"])
        calls = []

        def fake(skills, skill, args, cwd, log):
            if skill != "office-pdf":
                return real(skills, skill, args, cwd, log)
            calls.append(args)
            target = cwd / ".handoff" / "pdf" / (Path(args[1]).name + ".pdf")
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(pdf_bytes)
            few = Path(args[1]).suffix == ".pptx"  # PowerPoint は「文字がほとんど無い PDF」として返す
            return {"exit_code": 0, "pdf": target.relative_to(cwd).as_posix(), "app": "Word", "pages": 1, "text_chars": 5 if few else 400, "empty_pages": [], "slides": []}

        with mock.patch.object(mn, "office_available", lambda: True), mock.patch.object(mn, "call_skill", fake):
            _, manifest = self.prepare()
        by_name = {a["name"]: a for a in manifest["attachments"]}
        self.assertTrue(by_name["施工手順書.docx"]["route"].startswith("office-pdf"))
        self.assertTrue(by_name["施工手順書.docx"]["pdf"].endswith(".pdf"))
        self.assertEqual(by_name["施工手順書.docx"]["images"], ["a1_image1.png"])  # 文書の中の画像も候補に
        self.assertIn("文書から直接", by_name["工程表.pptx"]["route"])
        self.assertIn("PDF に文字がほとんど残っていない", by_name["工程表.pptx"]["notes"][0])
        self.assertIn(["pdf", ".handoff/converted/mail.eml_添付/工程表.pptx", "--slides-png"], calls)

    @unittest.skipUnless(SKILLS and (SKILLS / "doc-convert" / "tests" / "mail_builder.py").is_file(), "テスト用の .msg の組み立てが無い")
    def test_msgでも同じに読める(self) -> None:
        data = samples.build_msg(SKILLS / "doc-convert" / "tests")
        msg = self.inbox / "見積の件.msg"
        msg.write_bytes(data)
        self.eml = msg
        run, manifest = self.prepare()
        self.assertEqual(manifest["mail"]["subject"], "RE: [外部] A社倉庫 見積と工程表の送付 #123")
        self.assertEqual(len(manifest["attachments"]), 8)
        self.assertTrue((run / "mail.msg").read_bytes().startswith(mn.MSG_MAGIC))


if __name__ == "__main__":
    unittest.main()
