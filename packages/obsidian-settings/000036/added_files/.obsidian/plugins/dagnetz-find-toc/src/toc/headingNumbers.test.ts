/**
 * 仕様: 見出しの手書きの番号を取り除く処理のテスト
 *
 * 1. `## 1. 概要` → `## 概要`。`1.2`、`1.2.3.`、`1)`、`1）`、全角の数字・区切り・空白、区切りの後に空白の無い `1.概要` も取り除く
 * 2. 見出しの行だけが対象。本文の番号付きリスト、フロントマター・コードブロックの中は変えない
 * 3. 番号だけの見出し、区切りも階層も無い数字（`2026 年度`）、空白の無い小数（`1.5倍`）は変えない
 * 4. `#` と本文の間の空白は1つにそろえ、末尾の `#` や CRLF の行末は保つ
 * 5. 取り除く範囲は本文中の位置（from / to）と行番号で返す
 */

import test from "node:test";
import assert from "node:assert/strict";
import { findHeadingNumberEdits, findHeadingNumberInLine, removeHeadingNumbers } from "./headingNumbers";

test("会社の AI がよく付ける番号を取り除く", () => {
  const text = ["# 1. はじめに", "## 1.1 背景", "### 1.1.1. 詳細", "## 2) 方針", "## 3）まとめ", "#### 10. 付録"].join("\n");
  assert.equal(removeHeadingNumbers(text), ["# はじめに", "## 背景", "### 詳細", "## 方針", "## まとめ", "#### 付録"].join("\n"));
});

test("全角の数字・区切り・空白、区切りの後に空白の無い番号も取り除く", () => {
  assert.equal(removeHeadingNumbers("## １．概要"), "## 概要");
  assert.equal(removeHeadingNumbers("## 1.概要"), "## 概要");
  assert.equal(removeHeadingNumbers("## 2.　概要"), "## 概要");
  assert.equal(removeHeadingNumbers("## 1-2. 手順"), "## 手順");
});

test("見出しの行だけを変える（本文の番号付きリスト、フロントマター、コードブロックは変えない）", () => {
  const text = ["---", "title: 1. x", "---", "## 1. 概要", "1. リスト", "```", "# 1. コメント", "```", "## 2. 次"].join("\n");
  assert.equal(
    removeHeadingNumbers(text),
    ["---", "title: 1. x", "---", "## 概要", "1. リスト", "```", "# 1. コメント", "```", "## 次"].join("\n"),
  );
});

test("番号でない数字や、番号だけの見出しは変えない", () => {
  for (const line of ["## 2026 年度の計画", "## 1.5倍の速さ", "## 1.", "## 3つの理由", "## v1.2 の変更", "#1. タグ", "## **1. 太字**"]) {
    assert.equal(findHeadingNumberInLine(line), null, line);
  }
});

test("# と本文の間の空白を1つにそろえ、末尾の # と CRLF を保つ", () => {
  assert.equal(removeHeadingNumbers("##   1. 概要 ##"), "## 概要 ##");
  assert.equal(removeHeadingNumbers("## 1. 概要\r\n本文\r\n## 2. 次\r\n"), "## 概要\r\n本文\r\n## 次\r\n");
});

test("取り除く範囲を本文中の位置と行番号で返す", () => {
  assert.deepEqual(findHeadingNumberEdits("本文\n## 1. 概要\n### 1.2 詳細"), [
    { from: 6, to: 9, line: 1, number: "1." },
    { from: 16, to: 20, line: 2, number: "1.2" },
  ]);
});
