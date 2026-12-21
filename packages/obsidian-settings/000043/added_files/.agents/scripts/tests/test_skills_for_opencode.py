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

    def test_日時はnow_jstで取る(self) -> None:
        for name in ("note-create", "tag-organizer"):
            self.assertIn("now_jst.py", (SKILLS / name / "SKILL.md").read_text(encoding="utf-8"), name)

    def test_now_jstはJSTの日時を決まりの形で出す(self) -> None:
        result = subprocess.run([sys.executable, str(SCRIPTS / "now_jst.py")], capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertRegex(result.stdout.strip(), r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$")

    def test_ノートに残すのは頼まれたときだけ_教わった知識はOpenCodeではwiki(self) -> None:
        self.assertIn("頼まれたときだけ", description(SKILLS / "knowledge-capture" / "SKILL.md"))
        agents = (VAULT / "AGENTS.md").read_text(encoding="utf-8")
        self.assertRegex(agents, r"OpenCode.{0,80}教わった.{0,60}`llm-wiki`")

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


if __name__ == "__main__":
    unittest.main()
