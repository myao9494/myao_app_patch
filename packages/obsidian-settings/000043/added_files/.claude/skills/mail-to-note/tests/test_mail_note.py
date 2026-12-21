"""mail_note のテスト。実行: python -m unittest discover -s .agents/skills/mail-to-note/tests -v   (Vault のルートから)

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

    def test_依頼の言葉から_ノートの形を決める(self) -> None:
        cases = {
            "メールの内容から自分のタスクだけを抜き出してまとめて": "tasks",
            "このメールで私がやることをまとめて": "tasks",
            "全部のタスクを抜き出して": "tasks",
            "ToDo だけ": "tasks",
            "納期と金額だけノートにして": "focus",
            "添付の仕様の部分に絞って": "focus",
            "このメールをノートにして": "full",
            "メールと添付をまとめて": "full",
            "タスクも入れて全部まとめて": "full",
            "要約と、やることも": "full",
        }
        self.assertEqual({k: mn.guess_shape(k) for k in cases}, cases)

    def test_本人の名前は_人物ノートの出力から取る(self) -> None:
        out = "## 佐藤 花子 (自分 / 設計担当) [未レビュー]\n- 所属: 設計部 / 呼び方: 佐藤さん、Sato Hanako / 確かめた日: 2026-12-01\n- ノート: people/佐藤 花子.md\n\n## 自分のノートの本文\n..."
        self.assertEqual(mn.parse_self(out), ["佐藤 花子", "佐藤", "Sato Hanako"])
        self.assertEqual(mn.parse_self("自分の人物ノートがありません。/people で…"), [])

    def test_本人の立場は_宛先とCCと差出人で分ける(self) -> None:
        mail = {"from": "山田 太郎 <y@example.com>", "to": "佐藤 花子/設計部 <s@example.com>; 田中 三郎", "cc": "鈴木 一郎"}
        roles = [mn.role_of([name], mail) for name in ("佐藤花子", "鈴木 一郎", "山田 太郎", "高橋")]
        self.assertEqual(roles, ["宛先(To)", "CC", "差出人", "宛先にも CC にも名前が無い"])
        self.assertEqual(mn.parties(mail["to"]), ["佐藤 花子/設計部", "田中 三郎"])

    def test_引用は_空白と全角の違いを除いて原文と照らす(self) -> None:
        source = mn.squash("・佐藤様: 配筋検査の日程を 12 月 18 日までに\nご回答ください。")
        self.assertTrue(mn.quoted_in("根拠: 「配筋検査の日程を１２月１８日までにご回答ください」(本文)", source))
        self.assertTrue(mn.quoted_in("根拠: 「配筋検査の日程を…ご回答ください」", source))
        self.assertFalse(mn.quoted_in("根拠: 「配筋検査の日程を 12 月 20 日までに」", source))
        self.assertFalse(mn.quoted_in("根拠: 本文に書いてある", source))
        self.assertFalse(mn.quoted_in("根拠: 「回答」", source))  # 短すぎて、どこにでも当たる

    def test_行の頭の名前で_だれの担当かを見分ける(self) -> None:
        source = "・田中様: 見積を取り直してください。\n田中様への見積を、12 日までに送ってください。\n佐藤様、田中様: 日程をご回答ください。\n【鈴木】写真を整理する"
        def owner(quote: str) -> str:
            return mn.mr.other_owner(f"「{quote}」", source, ["田中 三郎", "鈴木 一郎"], ["佐藤"])
        self.assertEqual(owner("見積を取り直してください"), "田中 三郎")
        self.assertEqual(owner("写真を整理する"), "鈴木 一郎")
        self.assertEqual(owner("12 日までに送ってください"), "")  # 田中さんは相手で、担当ではない
        self.assertEqual(owner("日程をご回答ください"), "")  # 本人も名指しされている

    def test_探す語の候補は_件名と添付の名前から(self) -> None:
        terms = mn.term_candidates("RE: A社倉庫 見積と工程表の送付", ["施工手順書.docx"], "山田 太郎 <y@example.com>")
        self.assertEqual(terms[:3], ["A社倉庫", "見積", "工程表"])
        self.assertIn("施工手順書", terms)
        self.assertNotIn("送付", terms)

    def test_file_finderの出力から_Vaultの外の資料だけを取る(self) -> None:
        text = (f"全文検索: '見積' (3 件 / 方式: hybrid / 対象: C:/Docs)\n[1] C:/Docs/案件A/見積の比較.xlsx | 2026-11-02 | xlsx | 一致: 語と意味 (0.95)\n    A社の【見積】\n"
                f"[2] {mn.VAULT.as_posix()}/01_data/2026/11/07/x.md | 2026-11-07 | md | 一致: 語 (0.50)\n    抜粋\n--- ここから「意味だけ」の一致 ---\n[3] C:/Docs/b.md | 2026-01-01 | md | 一致: 意味だけ (0.40) | AI のまとめ (未レビュー)\n")
        rows = mn.parse_finder(text)
        self.assertEqual([r["path"] for r in rows], ["C:/Docs/案件A/見積の比較.xlsx", "C:/Docs/b.md"])
        self.assertEqual(rows[0]["snippet"], "A社の【見積】")
        self.assertIn("未レビュー", rows[1]["marks"])

    def test_このスクリプトは通信の部品を使わない(self) -> None:
        free, found = mn.network_free(None)
        self.assertTrue(free, found)


def fill_draft(text: str, embed: list[str]) -> str:
    """LLM が下書きの TODO を埋める代わり (テスト用)。"""
    text = text.replace("  - TODO_タグ", "  - 開発\n  - メール")
    replacements = {  # 下書きの TODO のコメントの中の語 → 埋める文
        "何のメールか": "A 社倉庫の見積と工程表を送るメールである。添付 9 個の中身と、読めなかったものを整理した。",
        "本人(": "- [ ] 工程表の 2 月の上屋の工程への意見を返す(2026年12月18日まで)\n\t- 根拠: 「12 月 18 日までにご意見をください」(本文)",
        "分かったことを 1〜3 文": "見積の有効期限は 2026年12月25日である。工程は基礎 1 月、上屋 2 月である。",
        "本文の要点": "- 見積と工程表の送付。\n- 施工手順書は社外秘。",
        "会社上の注意": "- 施工手順書は社外秘(本文に記載)。",
        "related.md": "- [[既存]] — 前回の見積の比べ方",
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


class FlowBase(unittest.TestCase):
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
        self.self_note = "自分の人物ノートがありません。/people で、自分のことのインタビューから始める (new 氏名 --self)\n"
        self.finder = (2, "エラー: 設定ファイルがありません: config.local.json")
        self.wiki = "wiki に当てはまるページはありません (探した語: 見積)\n"
        self.searched: list[list[str]] = []
        patches = [mock.patch.object(mn, "VAULT", self.vault), mock.patch.object(mn, "now", lambda: NOW), mock.patch.object(mn, "office_available", lambda: False),
                   mock.patch.object(mn, "harness_text", self.harness_text), mock.patch.object(mn, "search_vault", self.search_vault)]
        for patcher in patches:
            patcher.start()
            self.addCleanup(patcher.stop)

    def harness_text(self, skills, skill, args, cwd, log, timeout=60):
        """ハーネスの people・file-finder・llm-wiki の代わり (この PC の人物ノートや検索アプリに左右されないように)。"""
        if skill == "people":
            return 0, self.self_note
        if skill == "file-finder":
            return self.finder
        return 0, self.wiki

    def search_vault(self, queries, log):
        self.searched.append(list(queries))
        return {"queries": list(queries), "mode": "hybrid", "url": "http://127.0.0.1:8079", "notes": [], "items": [
            {"name": "既存", "link": "[[既存]]", "path": "01_data/2026/01/01/既存.md", "score": 1.0, "terms": list(queries)[:1], "match": "both", "snippet": "前回の見積", "ai_unreviewed": False}]}

    def cli(self, *argv: str) -> tuple[int, str, str]:
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = mn.main([*argv, "--skills-dir", str(SKILLS)])
        return code, out.getvalue(), err.getvalue()

    def prepare(self, *extra: str, request: str = "このメールをノートにして", related: bool = True) -> tuple[Path, dict]:
        code, out, err = self.cli("prepare", str(self.eml), "--request", request, *extra)
        self.assertEqual(code, 0, err + out)
        run = self.vault / re.search(r"作業フォルダ: (.+)", out).group(1).strip()
        if related:
            self.assertEqual(self.cli("related", str(run), "見積", "工程表")[0], 0)
        return run, json.loads((run / "manifest.json").read_text(encoding="utf-8"))


@unittest.skipUnless(SKILLS, "OpenCode のハーネスのスキル (doc-convert) が見つからない")
class FlowTests(FlowBase):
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
        self.assertEqual(manifest["shape"], "full")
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


def write_tasks_note(run: Path, tasks: str | None = None, links: str = "- [[既存]] — 前回の配筋検査の進め方", extra: str = "") -> None:
    """「自分のタスクだけ」の下書きを、LLM の代わりに埋める。"""
    draft = run / "note_draft.md"
    text = draft.read_text(encoding="utf-8").replace("  - TODO_タグ", "  - 開発")
    tasks = tasks if tasks is not None else (
        "- [ ] 配筋検査の日程を返す(期限: 12 月 18 日)\n\t- 根拠: 「配筋検査の日程を 12 月 18 日までにご回答ください」(本文)\n\t- 参考: [[既存]](前回の進め方)\n"
        "- [ ] 構造計算書を出す(期限: 12 月 25 日)\n\t- 根拠: 「構造計算書を 12 月 25 日までに提出する」(添付 1 打合せメモ.docx)")
    values = {"概要": "山田 太郎から届いた、A社倉庫の打合せの結果のメールである。", "やること": tasks, "結論": "本人がすることは 2 件で、最初の期限は 12 月 18 日である。", "確認が必要なこと": None, "リンク": links}

    def section(match: re.Match) -> str:
        name, body = match.group(1), match.group(2)
        value = values.get(name, "")
        if "<!-- TODO" not in body:
            return match.group(0)
        if value is None or (name == "やること" and not value):
            return ""
        return f"# {name}\n" + re.sub(r"<!-- TODO.*?-->", lambda _: value, body, flags=re.S)

    text = re.sub(r"^# ([^\n]+)\n(.*?)(?=^# |\Z)", section, text, flags=re.S | re.M)
    draft.write_text(text.replace("# 注意点", f"{extra}# 注意点"), encoding="utf-8")


@unittest.skipUnless(SKILLS, "OpenCode のハーネスのスキル (doc-convert) が見つからない")
class RequestTests(FlowBase):
    """「自分のタスクだけ」と頼んでも全部を書いてしまう、参考を探せていない、への対応 (2026-12-22)。"""

    ASK = "メールの内容から自分のタスクだけを抜き出してまとめて"

    def setUp(self) -> None:
        super().setUp()
        self.eml = self.inbox / "打合せ.eml"
        self.eml.write_bytes(samples.build_task_eml())
        self.self_note = "## 佐藤 花子 (自分 / 設計担当)\n- 呼び方: 佐藤さん\n- ノート: people/佐藤 花子.md\n"

    def notes(self) -> list[Path]:
        return sorted((self.vault / "01_data" / "2026" / "12" / "10").glob("*.md"))

    def test_依頼の言葉が無ければ_始めない(self) -> None:
        code, _, err = self.cli("prepare", str(self.eml))
        self.assertEqual(code, 2)
        self.assertIn("--request", err)
        self.assertFalse((self.vault / ".handoff").exists())

    def test_タスクだけの依頼では_下書きにメールの要約や添付の節が無い(self) -> None:
        run, manifest = self.prepare(request=self.ASK)
        self.assertEqual((manifest["shape"], manifest["request"]), ("tasks", self.ASK))
        self.assertEqual((manifest["me"]["names"][0], manifest["me"]["role"]), ("佐藤 花子", "宛先(To)"))
        draft = (run / "note_draft.md").read_text(encoding="utf-8")
        self.assertEqual(re.findall(r"^#+ (.+)$", draft, re.M), ["概要", "やること", "結論", "確認が必要なこと", "注意点", "リンク"])
        self.assertIn("壊れた資料.docx", draft)  # 読めなかった添付だけは残す (やることが入っているかもしれない)
        self.assertNotIn("打合せメモ.docx", draft)

    def test_digestは_依頼と本人と手がかりを先に示す(self) -> None:
        run, _ = self.prepare(request=self.ASK)
        digest = (run / "digest.md").read_text(encoding="utf-8")
        self.assertLess(digest.index(self.ASK), digest.index("### 本文"))
        self.assertIn("佐藤 花子", digest[:digest.index("### 本文")])
        clues = digest[digest.index("## やることの手がかり"):]
        self.assertRegex(clues, r"★.*配筋検査の日程を 12 月 18 日までに")
        self.assertRegex(clues, r"★.*構造計算書を 12 月 25 日までに提出する")  # 添付の中も
        self.assertRegex(clues, r"\(過去のやり取り\).*打合せの資料を 12 月 7 日までに")
        self.assertNotIn("全体の予算", clues)

    def test_タスクだけのノートを_検査OKまで作れる(self) -> None:
        run, _ = self.prepare(request=self.ASK)
        write_tasks_note(run)
        code, out, err = self.cli("finish", str(run))
        self.assertEqual(code, 0, out + err)
        self.assertRegex(out, r"OK\s+依頼に合っているか")
        self.assertIn(self.ASK, out)  # 最後に、依頼の言葉と見比べられるように
        [note] = self.notes()
        self.assertEqual(note.name, "A社倉庫 打合せの結果 やること.md")
        text = note.read_text(encoding="utf-8")
        self.assertNotIn("生コン", text)
        self.assertIn("[[A社倉庫 打合せの結果 やること.eml]]", text)

    def test_タスクだけの依頼に_ほかの節を足すと_置かずに止める(self) -> None:
        run, _ = self.prepare(request=self.ASK)
        write_tasks_note(run, extra="# 要点\n\n- 全体の予算は 460 万円。\n\n")
        code, _, err = self.cli("finish", str(run))
        self.assertEqual(code, 2)
        self.assertIn("# 要点", err)
        self.assertEqual(self.notes(), [])

    def test_原文に無い根拠や_根拠の無いやることは_止める(self) -> None:
        for tasks in ("- [ ] 予算を承認する\n\t- 根拠: 「予算の承認をお願いします」(本文)", "- [ ] 配筋検査の日程を返す(期限: 12 月 18 日)"):
            with self.subTest(tasks):
                run, _ = self.prepare(request=self.ASK)
                write_tasks_note(run, tasks=tasks)
                code, _, err = self.cli("finish", str(run))
                self.assertEqual(code, 2)
                self.assertRegex(err, r"根拠を確かめられない")
        self.assertEqual(self.notes(), [])

    def test_ほかの人の担当を_自分のやることに入れると止める(self) -> None:
        for quote, where in (("生コンの見積を 12 月 20 日までに取り直してください", "本文"), ("足場の図面を直す", "添付 1")):
            with self.subTest(quote):
                run, _ = self.prepare(request=self.ASK)
                write_tasks_note(run, tasks=f"- [ ] 対応する\n\t- 根拠: 「{quote}」({where})")
                code, _, err = self.cli("finish", str(run))
                self.assertEqual(code, 2)
                self.assertRegex(err, "田中.*の担当に見える")
        self.assertEqual(self.notes(), [])

    def test_本人のやることが無ければ_節ごと消してよい(self) -> None:
        run, _ = self.prepare(request=self.ASK)
        write_tasks_note(run, tasks="")
        code, out, err = self.cli("finish", str(run))
        self.assertEqual(code, 0, out + err)
        self.assertNotIn("# やること", self.notes()[0].read_text(encoding="utf-8"))

    def test_本人が分からなければ_変換の前に_だれかを聞かせる(self) -> None:
        self.self_note = "自分の人物ノートがありません。\n"
        code, out, err = self.cli("prepare", str(self.eml), "--request", self.ASK)
        self.assertEqual(code, 3, out + err)
        self.assertIn("佐藤 花子", err)
        self.assertIn("田中 三郎", err)
        self.assertIn("--me", err)
        _, manifest = self.prepare("--me", "田中 三郎", request=self.ASK)
        self.assertEqual((manifest["me"]["names"][0], manifest["me"]["source"]), ("田中 三郎", "--me"))

    def test_宛先が1人なら_その人を本人と推定し_推定と書く(self) -> None:
        self.self_note = "自分の人物ノートがありません。\n"
        self.eml.write_bytes(samples.build_task_eml("佐藤 花子 <sato@example.com>"))
        run, manifest = self.prepare(request=self.ASK)
        self.assertEqual(manifest["me"]["names"][0], "佐藤 花子")
        self.assertIn("推定", manifest["me"]["source"])
        self.assertIn("推定", (run / "note_draft.md").read_text(encoding="utf-8"))
        self.eml.write_bytes(samples.build_task_eml("設計部 全員 <all@example.com>"))  # 人ではなさそうな宛先は推定しない
        self.assertEqual(self.cli("prepare", str(self.eml), "--request", self.ASK)[0], 3)

    def test_参考を探していなければ_仕上げない(self) -> None:
        run, _ = self.prepare(request=self.ASK, related=False)
        write_tasks_note(run)
        code, _, err = self.cli("finish", str(run))
        self.assertEqual(code, 2)
        self.assertIn("mail_note.py related", err)

    def test_参考は2語以上で_Vaultと_Vaultの外から探し_related_mdに残す(self) -> None:
        self.finder = (0, "全文検索: '配筋' (1 件 / 方式: hybrid / 対象: /Docs)\n[1] /Docs/案件A/配筋検査 要領.pdf | 2026-10-01 | pdf | 一致: 語 (0.90)\n    【配筋】検査の手順\n")
        self.wiki = "| ページ | 種類 | 要約 | 点数 | 一致 |\n|---|---|---|---|---|\n| [[配筋]] | 教わったこと | 鉄筋を組むこと | 3 | 配筋(名前) |\n(1 件中 1 件)\n"
        run, _ = self.prepare(request=self.ASK, related=False)
        code, _, err = self.cli("related", str(run), "配筋検査")
        self.assertEqual(code, 2)
        self.assertIn("2 つ以上", err)
        code, out, err = self.cli("related", str(run), "配筋検査", "構造計算書")
        self.assertEqual(code, 0, err)
        related = (run / "related.md").read_text(encoding="utf-8")
        for text in (out, related):
            self.assertIn("[[既存]]", text)
            self.assertIn("[配筋検査 要領.pdf](file:///Docs/", text)
            self.assertIn("- [[配筋]] | 教わったこと | 鉄筋を組むこと", text)
        self.assertEqual(self.searched, [["配筋検査", "構造計算書"]])
        manifest = json.loads((run / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["related"][0]["queries"], ["配筋検査", "構造計算書"])

    def test_参考のリンクには理由が要り_無いなら探した語を書く(self) -> None:
        cases = {"- [[既存]]": "何の参考になるか", "": "見つからなかった"}
        for links, message in cases.items():
            with self.subTest(links):
                run, _ = self.prepare(request=self.ASK)
                write_tasks_note(run, links=links)
                code, _, err = self.cli("finish", str(run))
                self.assertEqual(code, 2)
                self.assertIn("合っていない", err)  # TODO の残りではなく、中身の検査で止まる
                self.assertIn(message, err)
        run, _ = self.prepare(request=self.ASK)
        write_tasks_note(run, tasks="", links="- 関連するノートは見つからなかった(探した語: 見積、工程表)。")
        self.assertEqual(self.cli("finish", str(run))[0], 0)

    def test_頼まれた点だけの依頼は_抜き出したことだけにする(self) -> None:
        run, manifest = self.prepare(request="工期と予算だけノートにして")
        self.assertEqual(manifest["shape"], "focus")
        draft = (run / "note_draft.md").read_text(encoding="utf-8")
        self.assertIn("# 抜き出したこと", draft)
        self.assertNotIn("# 添付ファイル", draft)
        self.assertIn("工期と予算だけ", draft)

    def test_形は人の言葉に合わせて選び直せる(self) -> None:
        _, manifest = self.prepare("--shape", "tasks", request="このメールをノートにして")
        self.assertEqual(manifest["shape"], "tasks")


if __name__ == "__main__":
    unittest.main()
