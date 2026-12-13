import assert from "node:assert/strict";
import { test } from "node:test";
import { embedNear, findAnchor, findEmbed, headingAt, lineAt, matchesLink } from "./anchor";

const text = ["---", "tags:", "  - 株", "---", "# 概要", "同じ文", "# 結論", "```", "# コード", "```", "同じ文", "![[図_a.excalidraw|1475]] と ![[b.png|500]]"].join("\n");

test("行を数える", () => {
  assert.equal(lineAt(text, 0), 1);
  assert.equal(lineAt(text, text.indexOf("# 概要")), 5);
});

test("同じ文字列が複数あれば、前の行に近い方を選ぶ", () => {
  const first = text.indexOf("同じ文");
  const second = text.lastIndexOf("同じ文");
  assert.deepEqual(findAnchor(text, "同じ文", 5), { from: first, to: first + 3 });
  assert.deepEqual(findAnchor(text, "同じ文", 11), { from: second, to: second + 3 });
  assert.equal(findAnchor(text, "無い文", 1), null);
  assert.equal(findAnchor(text, "", 1), null);
});

test("見出しはフロントマターとコードブロックの中を見ない", () => {
  assert.equal(headingAt(text, text.lastIndexOf("同じ文")), "# 結論");
  assert.equal(headingAt(text, text.indexOf("# 概要")), "");
});

test("埋め込みのリンクを探す", () => {
  const pos = text.indexOf("b.png");
  const r = embedNear(text, pos);
  assert.equal(r && text.slice(r.from, r.to), "![[b.png|500]]");
  const r2 = embedNear(text, pos, "01_data/x/図_a.excalidraw.md");
  assert.equal(r2 && text.slice(r2.from, r2.to), "![[図_a.excalidraw|1475]]");
  const r3 = findEmbed(text, "図_a.excalidraw");
  assert.equal(r3 && text.slice(r3.from, r3.to), "![[図_a.excalidraw|1475]]");
  assert.ok(matchesLink("図_a.excalidraw|1475", "図_a.excalidraw.md"));
  assert.ok(!matchesLink("図_a.excalidraw", "図_b.excalidraw"));
});
