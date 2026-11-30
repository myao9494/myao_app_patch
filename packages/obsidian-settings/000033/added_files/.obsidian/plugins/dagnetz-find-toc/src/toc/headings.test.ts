/**
 * 仕様: 目次（見出しの一覧）のテスト
 *
 * 1. # 〜 ###### の見出しを、レベル・表示名・行・行頭の位置とともに取り出す（先頭の空白は3つまで）
 * 2. フロントマター、コードブロック（``` / ~~~、閉じる記号は開いた長さ以上）の中の # は見出しにしない
 * 3. # の直後に空白が無いもの（#タグ）は見出しにしない。末尾の # は取り除く
 * 4. 表示名: [[a|b]] は b、[[a]] は a、[t](url) は t、強調の記号・` を取り除く
 * 5. 今いる見出し: 指定した行より前で最後の見出し
 * 6. 見出しごとの一致の数: その見出しから次の見出しまでの一致を数える
 */

import test from "node:test";
import assert from "node:assert/strict";
import { countMatchesPerHeading, currentHeadingIndex, headingDisplayText, parseHeadings } from "./headings";

test("見出しのレベル・名前・行・位置", () => {
  const text = "# A\nbody\n## B ##\n   ### C\n    # not\n";
  assert.deepEqual(parseHeadings(text), [
    { level: 1, text: "A", line: 0, from: 0 },
    { level: 2, text: "B", line: 2, from: 9 },
    { level: 3, text: "C", line: 3, from: 17 },
  ]);
});

test("# の後に空白が無いもの（タグ）は見出しにしない。7個以上も見出しにしない", () => {
  assert.deepEqual(parseHeadings("#tag\n####### x\n#\n"), [{ level: 1, text: "", line: 2, from: 15 }]);
});

test("フロントマターの中は見出しにしない", () => {
  const text = "---\ntitle: x\n# y\n---\n# Real";
  assert.deepEqual(parseHeadings(text).map((h) => h.text), ["Real"]);
});

test("コードブロックの中は見出しにしない", () => {
  const text = "```js\n# no\n```\n# yes\n~~~~\n# no\n~~~\n# no\n~~~~\n## yes2";
  assert.deepEqual(parseHeadings(text).map((h) => h.text), ["yes", "yes2"]);
});

test("CRLF でも読む", () => {
  assert.deepEqual(parseHeadings("# A\r\n## B\r\n").map((h) => h.text), ["A", "B"]);
});

test("表示名からリンク・強調の記号を取り除く", () => {
  assert.equal(headingDisplayText("[[Note|別名]] と [[Other]]"), "別名 と Other");
  assert.equal(headingDisplayText("[link](http://x) **bold** _it_ `code` ==mark=="), "link bold it code mark");
});

test("今いる見出し", () => {
  const hs = parseHeadings("intro\n# A\nx\n## B\ny");
  assert.equal(currentHeadingIndex(hs, 0), -1);
  assert.equal(currentHeadingIndex(hs, 1), 0);
  assert.equal(currentHeadingIndex(hs, 2), 0);
  assert.equal(currentHeadingIndex(hs, 4), 1);
});

test("見出しごとの一致の数", () => {
  const text = "foo\n# A\nfoo foo\n## B\nbar\n# C\nfoo";
  const hs = parseHeadings(text);
  const froms = [0, 8, 12, 29];
  assert.deepEqual(countMatchesPerHeading(hs, froms), [2, 0, 1]);
});
