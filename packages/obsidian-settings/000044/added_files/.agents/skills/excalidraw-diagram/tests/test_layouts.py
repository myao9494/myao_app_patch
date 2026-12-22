"""コンテナ図・時系列・比較・シーケンス・4象限の配置と、描く前に確認する流れのテスト。

実行: python -m unittest discover -s .agents/skills/excalidraw-diagram/tests -v   (Vault のルートから)

きっかけ (2026-12-22): 部 → 課 → プロジェクトのコンテナ図で、プロジェクトを課の中の箱にしてほしかったのに、課の中の行の 1 つに
書いてしまった。どの段までを箱にするか (levels) を仕様に書かせ、いちばん内側の箱が無ければ止める。
"""
from __future__ import annotations

import io
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path

SKILL_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SKILL_DIR / "scripts"))

import excalidraw_check as reader  # noqa: E402
import excalidraw_cli as cli  # noqa: E402
import excalidraw_core as core  # noqa: E402

NEW_TYPES = ("container", "timeline", "compare", "sequence", "matrix")

ORG = {"type": "container", "title": "体制", "levels": ["部", "課", "プロジェクト"], "boxes": [
    {"label": "設計部", "children": [
        {"label": "第一課", "children": [{"label": "プロジェクトA", "rows": ["担当: 山田", "納期: 3月"]}, {"label": "プロジェクトB"}]},
        {"label": "第二課", "children": [{"label": "プロジェクトC", "rows": ["担当: 鈴木"]}]}]},
    {"label": "製造部", "children": [{"label": "製造課", "children": [{"label": "プロジェクトD"}]}]}]}


def build(spec: dict) -> tuple[core.Spec, dict]:
    return core.build_from_spec(json.loads(json.dumps(spec)))


def box(n: core.Node) -> tuple[float, float, float, float]:
    return (n.x, n.y, n.w, n.h)


def overlap(a: core.Node, b: core.Node) -> bool:
    return min(a.x + a.w, b.x + b.w) - max(a.x, b.x) > 1 and min(a.y + a.h, b.y + b.h) - max(a.y, b.y) > 1


class ContainerTests(unittest.TestCase):
    def assert_nested(self, spec: core.Spec) -> None:
        for n in spec.nodes:
            if n.parent is not None:
                self.assertTrue(reader.contains(box(spec.nodes[n.parent]), box(n), 0), f"{n.label} が親の中にありません")
            for m in spec.nodes[n.idx + 1:]:
                if m.parent == n.parent:
                    self.assertFalse(overlap(n, m), f"{n.label} と {m.label} が重なっています")

    def test_部の中に課の箱_課の中にプロジェクトの箱(self) -> None:
        spec, doc = build(ORG)
        self.assert_nested(spec)
        by = {n.label: n for n in spec.nodes}
        self.assertEqual(spec.nodes[by["プロジェクトA"].parent].label, "第一課")
        self.assertEqual(spec.nodes[by["第一課"].parent].label, "設計部")
        rects = [e for e in doc["elements"] if e["type"] == "rectangle"]
        self.assertEqual(len(rects), 9)  # 部 2 + 課 3 + プロジェクト 4。どれも箱
        self.assertEqual(reader.check_doc(doc), ([], []))

    def test_見出しと行は箱の中で_子の箱と重ならない(self) -> None:
        spec = {"type": "container", "levels": ["部", "課"], "boxes": [
            {"label": "とても長い名前の設計開発本部 第二開発部", "rows": ["部長: 佐藤", "人数: 30"], "children": [{"label": "一課"}, {"label": "二課"}]}]}
        parsed, doc = build(spec)
        self.assert_nested(parsed)
        outer, kids = parsed.nodes[0], parsed.nodes[1:]
        texts = [e for e in doc["elements"] if e["type"] == "text"]
        for t in texts:
            self.assertTrue(reader.contains(box(outer), reader.bbox(t), 0), t["text"])
            if "課" in t["text"] or "部長" not in t["text"] and "本部" not in t["text"]:
                continue
            self.assertTrue(all(t["y"] + t["height"] <= k.y for k in kids), t["text"])

    def test_何段でも入れ子にできる(self) -> None:
        item: dict = {"label": "段6", "rows": ["行"]}
        for i in range(5, 0, -1):
            item = {"label": f"段{i}", "children": [item, {"label": f"段{i + 1}の別"}] if i == 5 else [item]}
        spec, doc = build({"type": "container", "levels": [f"段{i}" for i in range(1, 7)], "boxes": [item]})
        self.assertEqual(max(n.level for n in spec.nodes), 5)
        self.assert_nested(spec)
        self.assertEqual(reader.check_doc(doc), ([], []))

    def test_たくさんあっても横に伸びすぎない(self) -> None:
        for count in (2, 7, 12, 24):
            spec, doc = build({"type": "container", "levels": ["部", "課"], "boxes": [{"label": "部", "children": [{"label": f"第{i}課"} for i in range(count)]}]})
            self.assert_nested(spec)
            self.assertLess(spec.nodes[0].w / spec.nodes[0].h, 4.5, count)
            self.assertLess(spec.nodes[0].w, 1500, count)

    def test_いちばん内側の段の箱が無ければ止める(self) -> None:
        # 2026-12-22 の失敗: プロジェクトを、課の中の行に書いた
        wrong = {"type": "container", "levels": ["部", "課", "プロジェクト"], "boxes": [
            {"label": "設計部", "children": [{"label": "第一課", "rows": ["プロジェクトA", "プロジェクトB"]}]}]}
        with self.assertRaisesRegex(core.SpecError, "プロジェクト.*箱が 1 つもありません.*children"):
            build(wrong)

    def test_途中の段に行があれば知らせる(self) -> None:
        mixed = json.loads(json.dumps(ORG))
        mixed["boxes"][1]["children"][0] = {"label": "製造課", "rows": ["プロジェクトD"]}
        spec, _ = build(mixed)
        self.assertTrue(any("製造課" in m and "プロジェクト" in m for m in spec.memos), spec.memos)
        self.assertEqual(build(ORG)[0].memos, [])

    def test_levelsが無い_深すぎる仕様は断る(self) -> None:
        with self.assertRaisesRegex(core.SpecError, "levels"):
            build({k: v for k, v in ORG.items() if k != "levels"})
        with self.assertRaisesRegex(core.SpecError, "プロジェクトA.*3 段目.*levels"):
            build({**ORG, "levels": ["部", "課"]})

    def test_箱どうしを矢印でつなげる(self) -> None:
        spec, doc = build({**ORG, "edges": [{"from": "プロジェクトA", "to": "プロジェクトB", "label": "引き継ぎ"}, {"from": "第一課", "to": "製造部"}]})
        arrows = [e for e in doc["elements"] if e["type"] == "arrow"]
        self.assertEqual(len(arrows), 2)
        self.assertTrue(all(a["startBinding"] and a["endBinding"] for a in arrows))
        self.assertEqual(reader.check_doc(doc)[0], [])
        with self.assertRaisesRegex(core.SpecError, "中にある"):
            build({**ORG, "edges": [{"from": "設計部", "to": "第一課"}]})
        with self.assertRaisesRegex(core.SpecError, "ありません"):
            build({**ORG, "edges": [{"from": "第一課", "to": "無い課"}]})

    def test_離れた箱への矢印は_間の箱と見出しを横切らない(self) -> None:
        boxes = [{"label": f"部{d}", "rows": ["部長: 佐藤"], "children": [{"label": f"課{d}{k}", "children": [
            {"label": f"案件{d}{k}{p}", "rows": ["担当: 山田"]} for p in range(3)]} for k in range(2)]} for d in range(3)]
        pairs = [("案件000", "案件212"), ("案件012", "案件100"), ("案件202", "案件001"), ("課00", "課21"), ("部0", "案件210")]
        spec, doc = build({"type": "container", "levels": ["部", "課", "案件"], "boxes": boxes, "edges": [{"from": a, "to": b} for a, b in pairs]})
        self.assertEqual(reader.check_doc(doc), ([], []))
        texts = [reader.bbox(e) for e in doc["elements"] if e["type"] == "text"]
        for arrow in (e for e in doc["elements"] if e["type"] == "arrow"):
            pts = reader.arrow_points(arrow)
            for rect in texts:
                self.assertFalse(any(reader._segment_hits_box(p, q, rect, 1) for p, q in zip(pts, pts[1:])), rect)

    def test_同じ名前の箱はidで区別する(self) -> None:
        same = {"type": "container", "levels": ["部", "課"], "boxes": [{"label": "設計部", "children": [{"label": "総務", "id": "a"}]}, {"label": "製造部", "children": [{"label": "総務", "id": "b"}]}]}
        with self.assertRaisesRegex(core.SpecError, "同じ名前"):
            build({**same, "edges": [{"from": "総務", "to": "製造部"}]})
        build({**same, "edges": [{"from": "a", "to": "b"}]})

    def test_外の箱を動かすと中身も動く(self) -> None:
        # Excalidraw のグループ (内側から外側の順)。箱と、その文字・行・中の箱が、同じグループに入る
        spec, doc = build(ORG)
        by_text = {e["text"]: e for e in doc["elements"] if e["type"] == "text"}
        dept, proj = by_text["設計部"]["groupIds"], by_text["プロジェクトA"]["groupIds"]
        self.assertEqual(len(dept), 1)
        self.assertEqual(proj[-1], dept[0])
        self.assertEqual(len(proj), 3)


class TimelineTests(unittest.TestCase):
    EVENTS = [{"when": f"{m}月", "label": name} for m, name in ((4, "構想設計"), (6, "詳細設計"), (9, "出図"), (12, "試作"))]

    def test_横向きは左から右_縦向きは上から下(self) -> None:
        for direction, axis in (("LR", "cx"), ("TB", "cy")):
            spec, doc = build({"type": "timeline", "direction": direction, "events": self.EVENTS})
            whens = [getattr(n, axis) for n in spec.nodes if n.label.endswith("月")]
            self.assertEqual(whens, sorted(whens))
            self.assertEqual(reader.check_doc(doc), ([], []), direction)

    def test_多いときは縦向きにする(self) -> None:
        many = [{"when": f"{i}日", "label": f"作業{i}", "detail": "説明の文が入る"} for i in range(1, 13)]
        spec, doc = build({"type": "timeline", "events": many})
        self.assertEqual(spec.direction, "TB")
        self.assertEqual(reader.check_doc(doc), ([], []))
        self.assertEqual(build({"type": "timeline", "events": self.EVENTS})[0].direction, "LR")

    def test_いつが無ければ断る(self) -> None:
        with self.assertRaisesRegex(core.SpecError, r"events\[0\]\.when"):
            build({"type": "timeline", "events": [{"label": "出図"}]})


class CompareTests(unittest.TestCase):
    SPEC = {"type": "compare", "title": "案の比較", "columns": ["案A", "案B", "案C"], "best": "案B",
            "rows": [{"label": "費用", "cells": ["100万円", "80万円", "120万円"]}, {"label": "納期", "cells": ["3か月", "2か月。ただし、外注の手配が先に要る", "4か月"]}]}

    def test_列と行がそろう(self) -> None:
        spec, doc = build(self.SPEC)
        self.assertEqual(reader.check_doc(doc), ([], []))
        by = {n.label: n for n in spec.nodes}
        self.assertEqual(by["案A"].x, by["100万円"].x)
        self.assertEqual(by["費用"].y, by["80万円"].y)
        self.assertEqual({n.h for n in spec.nodes if n.y == by["納期"].y}, {by["納期"].h})
        self.assertNotEqual(by["案B"].color, by["案A"].color)

    def test_数が合わない_bestが無い(self) -> None:
        with self.assertRaisesRegex(core.SpecError, "費用.*2 個.*3 個"):
            build({**self.SPEC, "rows": [{"label": "費用", "cells": ["1", "2"]}]})
        with self.assertRaisesRegex(core.SpecError, "best"):
            build({**self.SPEC, "best": "案D"})


class SequenceTests(unittest.TestCase):
    SPEC = {"type": "sequence", "title": "出図の依頼", "actors": ["営業", "設計", "製造"], "messages": [
        {"from": "営業", "to": "設計", "label": "仕様を渡す"}, {"from": "設計", "to": "設計", "label": "図面を描く"},
        {"from": "設計", "to": "製造", "label": "出図する"}, {"from": "製造", "to": "営業", "label": "納期を回答する", "dashed": True}]}

    def test_上から順に_相手の線まで矢印が届く(self) -> None:
        spec, doc = build(self.SPEC)
        self.assertEqual(reader.check_doc(doc), ([], []))
        actors = {n.label: n.cx for n in spec.nodes}
        arrows = [e for e in doc["elements"] if e["type"] == "arrow"]
        self.assertEqual([a["y"] for a in arrows], sorted(a["y"] for a in arrows))
        for a, m in zip(arrows, self.SPEC["messages"]):
            pts = reader.arrow_points(a)
            self.assertAlmostEqual(pts[0][0], actors[m["from"]], delta=1)
            self.assertAlmostEqual(pts[-1][0], actors[m["to"]], delta=1)
        self.assertEqual(arrows[3]["strokeStyle"], "dashed")

    def test_題名は真ん中(self) -> None:
        spec, doc = build(self.SPEC)
        title = next(e for e in doc["elements"] if e["type"] == "text" and e["text"] == "出図の依頼")
        self.assertAlmostEqual(title["x"] + title["width"] / 2, (spec.nodes[0].x + spec.nodes[-1].x + spec.nodes[-1].w) / 2, delta=30)

    def test_順番の番号が付く(self) -> None:
        _, doc = build(self.SPEC)
        texts = "\n".join(e["text"].replace("\n", "") for e in doc["elements"] if e["type"] == "text")
        self.assertIn("1. 仕様を渡す", texts)
        self.assertIn("4. 納期を回答する", texts)

    def test_登場していない相手は断る(self) -> None:
        with self.assertRaisesRegex(core.SpecError, r"messages\[0\]\.to"):
            build({**self.SPEC, "messages": [{"from": "営業", "to": "経理", "label": "請求"}]})


class MatrixTests(unittest.TestCase):
    SPEC = {"type": "matrix", "title": "仕事の優先順位", "x": {"label": "緊急度", "low": "低い", "high": "高い"}, "y": {"label": "重要度", "low": "低い", "high": "高い"},
            "quadrants": ["計画する", "すぐやる", "やめる", "人に任せる"],
            "items": [{"label": "出図の遅れ", "x": "high", "y": "high"}, {"label": "手順書の見直し", "x": "low", "y": "high"}, {"label": "問い合わせ", "x": "high", "y": "low"}]}

    def test_項目が正しい区画に入る(self) -> None:
        spec, doc = build(self.SPEC)
        self.assertEqual(reader.check_doc(doc), ([], []))
        by = {n.label: n for n in spec.nodes}
        for item, quadrant in (("出図の遅れ", "すぐやる"), ("手順書の見直し", "計画する"), ("問い合わせ", "人に任せる")):
            self.assertTrue(reader.contains(box(by[quadrant]), box(by[item]), 0), item)
        self.assertLess(by["計画する"].cx, by["すぐやる"].cx)
        self.assertLess(by["すぐやる"].cy, by["人に任せる"].cy)  # 縦の「高い」は上

    def test_高低以外は断る(self) -> None:
        with self.assertRaisesRegex(core.SpecError, r"items\[0\]\.x.*low.*high"):
            build({**self.SPEC, "items": [{"label": "a", "x": "中", "y": "high"}]})


class CommandTests(unittest.TestCase):
    def run_cli(self, *args: str, cwd: Path | None = None) -> tuple[int, str, str]:
        out, err = io.StringIO(), io.StringIO()
        code = cli.main(list(args), out, err, cwd)
        return code, out.getvalue(), err.getvalue()

    def test_typesで選べる図の一覧(self) -> None:
        code, out, _ = self.run_cli("types")
        self.assertEqual(code, 0)
        for kind in core.TYPES:
            self.assertIn(kind, out)
        self.assertEqual(set(NEW_TYPES) - set(core.TYPES), set())

    def test_templateはどの種類も_聞くことと_そのまま作れる見本を出す(self) -> None:
        for kind in core.TYPES:
            code, out, _ = self.run_cli("template", kind)
            self.assertEqual(code, 0, kind)
            self.assertIn("粒度の質問", out)
            spec = json.loads(re.search(r"```json\n(.*?)```", out, re.S).group(1))
            self.assertEqual(spec["type"], kind)
            self.assertEqual(reader.check_doc(build(spec)[1]), ([], []), kind)
        self.assertIn("箱にするもの", self.run_cli("template", "container")[1])

    def test_dry_runは見取り図を出す(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp).resolve()
            (work / "s.json").write_text(json.dumps(ORG, ensure_ascii=False), encoding="utf-8")
            code, out, err = self.run_cli("build", "s.json", "--out", "図.excalidraw", "--dry-run", cwd=work)
        self.assertEqual((code, err), (0, ""))
        self.assertIn("[部] 設計部\n", out)
        self.assertIn("  [課] 第一課\n", out)
        self.assertIn("    [プロジェクト] プロジェクトA\n", out)
        self.assertIn("      ・担当: 山田\n", out)


class ProcedureTests(unittest.TestCase):
    """描く前に、種類 → 粒度の順に利用者へ確認する (利用者の決まり)。"""

    def text(self, *parts: str) -> str:
        return (SKILL_DIR.joinpath(*parts)).read_text(encoding="utf-8")

    def test_種類と粒度を聞いて_返事を待つ(self) -> None:
        skill = self.text("SKILL.md")
        steps = skill.split("## 手順", 1)[1].split("\n## ", 1)[0]
        kind, grain, write = steps.index("種類を聞く"), steps.index("粒度を聞く"), steps.index("仕様を書く")
        self.assertLess(kind, grain)
        self.assertLess(grain, write)
        self.assertRegex(steps[:write], r"返事.{0,20}(描かない|作らない|待つ)")
        for word in ("箱にするもの", "行にするもの", "入れ子", "どこまで"):
            self.assertIn(word, steps[grain:write])

    def test_失敗の例を残す(self) -> None:
        self.assertRegex(self.text("SKILL.md"), r"(?s)失敗の例.{0,200}部.{0,40}課.{0,80}プロジェクト.{0,200}行")

    def test_ノートを作るスキルとAGENTSも_先に聞く(self) -> None:
        self.assertRegex((SKILL_DIR.parent / "note-create" / "SKILL.md").read_text(encoding="utf-8"), r"図.{0,120}種類と粒度")
        self.assertRegex((SKILL_DIR.parents[2] / "AGENTS.md").read_text(encoding="utf-8"), r"図を作る.{0,40}種類と粒度")

    def test_手引きも_会社ではPNGに描かない(self) -> None:
        text = self.text("references", "design-methodology.md")
        self.assertNotIn("(MANDATORY)", text)
        self.assertNotIn("you MUST render", text)
        self.assertRegex(text, r"会社の PC.{0,80}`check`")

    def test_種類の説明がそろっている(self) -> None:
        skill = self.text("SKILL.md")
        for kind in core.TYPES:
            self.assertIn(f"`{kind}`", skill)


if __name__ == "__main__":
    unittest.main()
