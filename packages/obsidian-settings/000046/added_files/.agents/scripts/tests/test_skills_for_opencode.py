"""Vault のスキル(.agents/skills/)を、Mac の Claude Code だけでなく会社の Windows の OpenCode でも使えることのテスト。

実行: python -m unittest discover -s .agents/scripts/tests -v   (Vault のルートから)

2026-12-21 のレビューで見つかったことを、また入らないように確かめる。
- OpenCode は Vault の .agents/skills/ も読む(Windows の v2.2.6 で確かめた)。会社の PC のシェルは PowerShell なので、
  Mac・Linux だけで動くコマンド(`TZ=… date`、`/tmp`)を手順に書かない(AGENTS.md の「Mac でも Windows でもそのまま動くように書く」)。
- 説明文(description)は、OpenCode では毎回すべて読み込まれる。会社のモデルは小さいので、1 つ 100 文字・合計 600 文字までにする。
- 日時は推測させず、どの PC でも動く now_jst.py で取る。
- 会話で教わった知識の置き場所(OpenCode では LLM wiki)と、ノートに残すとき(頼まれたときだけ)を取り違えない。
"""
from __future__ import annotations

import re
import subprocess
import sys
import unittest
from pathlib import Path

VAULT = Path(__file__).resolve().parents[3]
SKILLS = VAULT / ".agents" / "skills"
SCRIPTS = VAULT / ".agents" / "scripts"

DESCRIPTION_MAX = 100
DESCRIPTIONS_TOTAL_MAX = 600
UNIX_ONLY = [r"\bTZ=", r"\bdate '\+", r"(?<![\w.])/tmp/"]


def skill_files() -> list[Path]:
    return sorted(SKILLS.glob("*/SKILL.md"))


def description(path: Path) -> str:
    text = path.read_text(encoding="utf-8")
    front = re.match(r"---\n(.*?)\n---\n", text, re.S).group(1)
    return re.search(r"^description:\s*(.*)$", front, re.M).group(1).strip().strip('"')


class SkillsForOpenCodeTests(unittest.TestCase):
    def test_手順にMacとLinuxだけのコマンドを書かない(self) -> None:
        for path in skill_files():
            for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
                for pattern in UNIX_ONLY:
                    self.assertNotRegex(line, pattern, f"{path.relative_to(VAULT)}:{number}: Windows(PowerShell)で動きません")

    def test_説明文は短く_合計も上限まで(self) -> None:
        total = 0
        for path in skill_files():
            desc = description(path)
            total += len(desc)
            self.assertLessEqual(len(desc), DESCRIPTION_MAX, f"{path.parent.name} の説明文が {len(desc)} 文字です")
        self.assertLessEqual(total, DESCRIPTIONS_TOTAL_MAX, f"説明文の合計が {total} 文字です")

    def test_文字は必ずUTF8で読み書きする(self) -> None:
        """2026-12-24、利用者「すべての文字は UTF-8 になるように。特に Windows の Shift-JIS には気をつけて」。
        Windows PowerShell 5.1 の「>」は UTF-16、Set-Content は Shift-JIS で書く。日本語の Windows の Python も、既定は Shift-JIS。"""
        section = (VAULT / "AGENTS.md").read_text(encoding="utf-8").split("## コードを書く・直すとき", 1)[1].split("\n## ", 1)[0]
        self.assertRegex(section, r"必ず UTF-8")
        self.assertIn("python -X utf8", section)
        self.assertRegex(section, r"`>`・`Set-Content`.{0,30}使わない")

    def test_日時はnow_jstで取る(self) -> None:
        for name in ("note-create", "tag-organizer"):
            self.assertIn("now_jst.py", (SKILLS / name / "SKILL.md").read_text(encoding="utf-8"), name)

    def test_now_jstはJSTの日時を決まりの形で出す(self) -> None:
        result = subprocess.run([sys.executable, str(SCRIPTS / "now_jst.py")], capture_output=True, text=True, encoding="utf-8", timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertRegex(result.stdout.strip(), r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$")

    def test_ノートに残すのは頼まれたときだけ_教わった知識はOpenCodeではwiki(self) -> None:
        self.assertIn("頼まれたときだけ", description(SKILLS / "knowledge-capture" / "SKILL.md"))
        agents = (VAULT / "AGENTS.md").read_text(encoding="utf-8")
        self.assertRegex(agents, r"OpenCode.{0,80}教わった.{0,60}`llm-wiki`")

    def test_判断の相談は聞き方に寄せない_どのAIツールでも(self) -> None:
        # 2026-12-22: 「入れるべきですよね?」に引かれて答えが変わった。決まりが OpenCode のハーネスにしか無かった
        agents = (VAULT / "AGENTS.md").read_text(encoding="utf-8")
        section = agents.split("## 判断を聞かれたとき", 1)[1].split("\n## ", 1)[0]
        for words in ("聞き方に寄せ", "結論が変わる条件", "新しい事実が無ければ", "1問", "前提で変わります"):
            self.assertIn(words, section)
        # 2026-12-24: 「最初に結論」が先にあると、小さいモデルは聞き方に寄った結論を先に書いた。前提を考えるのを先にする
        self.assertLess(section.index("最後に聞きたくなる前提"), section.index("最初に結論"))
        # 「確かめる」と書いても、確かめずに「逆に聞かれても同じです」と書くだけだった(OpenCode で測った)
        self.assertNotIn("逆の聞き方でも", section)

    def test_指摘が根拠と食い違うときは直す前に伝える(self) -> None:
        text = (SKILLS / "note-feedback" / "SKILL.md").read_text(encoding="utf-8")
        self.assertRegex(text, r"指摘.{0,40}(出典|根拠).{0,40}食い違う.{0,80}直す前に")
        self.assertIn("start_windows.bat", text)

    def test_見本のai_generatedを写し間違えない(self) -> None:
        # 見本が claude-code だけだと、OpenCode の小さいモデルがそのまま写す
        for path in (VAULT / "AGENTS.md", *skill_files()):
            text = path.read_text(encoding="utf-8")
            self.assertNotRegex(text, r"(?m)^\s*ai_generated: claude-code\s*$", path.name)
            self.assertNotIn("--ai-generated claude-code", text, str(path.relative_to(VAULT)))

    def test_頼まれた範囲だけを書く決まりが_メールのスキルとAGENTSにある(self) -> None:
        # 「自分のタスクだけ」と頼んでも、メールの全部を書いていた (2026-12-22)
        skill = (SKILLS / "mail-to-note" / "SKILL.md").read_text(encoding="utf-8")
        self.assertIn("自分のタスクだけ", description(SKILLS / "mail-to-note" / "SKILL.md"))
        for text in ("--request", "MN related", "--me"):
            self.assertIn(text, skill)
        self.assertIn("頼まれた範囲だけを書く", (VAULT / "AGENTS.md").read_text(encoding="utf-8"))

    def test_関連ノートは_複数の語で探す例にする(self) -> None:
        # 1 つの引用符に語を並べると「全部を含む」になり、参考のノートを取りこぼす
        for path in (VAULT / "AGENTS.md", SKILLS / "note-create" / "SKILL.md", SKILLS / "knowledge-capture" / "SKILL.md"):
            self.assertRegex(path.read_text(encoding="utf-8"), r'rag_search\.py "[^"]+" "[^"]+"', path.name)

    def test_新しいタグは_新しいノートなら報告_既存のノートなら了承(self) -> None:
        # 2026-12-22: AGENTS.md・note-create は「作って報告」、tag-organizer は「了承の後」で、どちらに従うか分からなかった
        section = (VAULT / "AGENTS.md").read_text(encoding="utf-8").split("## タグ", 1)[1].split("\n## ", 1)[0]
        self.assertRegex(section, r"新しく作るノート.{0,40}報告")
        self.assertRegex(section, r"既存のノート.{0,40}了承")
        self.assertRegex((SKILLS / "tag-organizer" / "SKILL.md").read_text(encoding="utf-8"), r"既存のノート.{0,40}了承")

    def test_検索アプリが止まっていても_新しいノートは進めて報告する(self) -> None:
        # mail-to-note は「進めて報告」、note-create は「聞く」だった。過去のノートを直す note-feedback は、漏れるので聞く
        text = (SKILLS / "note-create" / "SKILL.md").read_text(encoding="utf-8")
        self.assertRegex(text, r"終了コード 2.{0,120}--fallback.{0,120}報告")
        self.assertNotIn("で探してよいかを聞く", text)
        self.assertIn("依頼者に聞く", (SKILLS / "note-feedback" / "SKILL.md").read_text(encoding="utf-8"))

    def test_図のPNGは_会社では入れずに点検だけにする(self) -> None:
        # 会社では pip 以外の導入が禁止で、描画の部品も外部サイト (esm.sh) から読むので、PNG に描けない
        text = (SKILLS / "excalidraw-diagram" / "SKILL.md").read_text(encoding="utf-8")
        self.assertRegex(text, r"会社の PC.{0,120}入れない.{0,160}`check`")
        self.assertNotIn("A・B とも必ず行う", text)

    def test_コードはテストを先に書く_どのAIツールでも(self) -> None:
        # 2026-12-24: 利用者「スクリプトを書く時、必ず TDD にして検証する」。手順が「直す → テスト」の順だった
        agents = (VAULT / "AGENTS.md").read_text(encoding="utf-8")
        section = agents.split("## コードを書く・直すとき", 1)[1].split("\n## ", 1)[0]
        for words in ("先に失敗するテスト", "使い捨て", "失敗の理由", "テストを変えず", "docs/testing.md"):
            self.assertIn(words, section)
        steps = (SKILLS / "obsidian-plugin-dev" / "SKILL.md").read_text(encoding="utf-8").split("## 手順", 1)[1]
        self.assertLess(steps.index("失敗するテスト"), steps.index("実装を直す"))
        self.assertNotIn("直す → テスト", steps)
        check = next(line for line in (SKILLS / "note-feedback" / "SKILL.md").read_text(encoding="utf-8").splitlines() if "機械で確かめられるもの" in line and "check_note.py" in line)
        self.assertLess(check.index("テストを先に"), check.index("`check()` に検査を1つ足す"))

    def test_会社のPCではnpmで取得しない(self) -> None:
        # 会社は npm の取得が禁止。node_modules は Git に無いので、プラグインのテストとビルドはできない
        for path in (SKILLS / "obsidian-plugin-dev" / "SKILL.md", VAULT / "docs" / "testing.md"):
            self.assertRegex(path.read_text(encoding="utf-8"), r"会社の PC.{0,60}`npm install`.{0,20}しない", path.name)


if __name__ == "__main__":
    unittest.main()
