/**
 * 仕様: ノートに貼り付けた Excalidraw の図の中の文字を検索するための、文字の取り出しのテスト
 *
 * 1. parseTextElements: 図のファイルの「## Text Elements」から、文字と ID（末尾の ^xxx）を取り出す。
 *    次の見出し（## Element Links など）や %% で終わる。Text Elements が無ければ空
 * 2. normalizeDrawingText: 図の中で折り返された改行を、両側が日本語などの全角文字なら取り除き、
 *    それ以外は空白にする（「自\n作」→「自作」、「foo\nbar」→「foo bar」）
 * 3. findEmbedLinks: ノートの本文から ![[...]] と ![...](...) の埋め込みのリンク先と位置・行を取り出す。
 *    | や # の後ろは除く。コードブロックの中は除く。画像などの拡張子のものは除く
 * 4. snippetParts: 一覧に出す、一致の前後を含めた短い文字列（前・一致・後に分ける）
 */

import test from "node:test";
import assert from "node:assert/strict";
import { findEmbedLinks, normalizeDrawingText, parseTextElements, snippetParts } from "./excalidrawText";

const drawing = [
  "---",
  "excalidraw-plugin: parsed",
  "---",
  "==⚠  Switch to EXCALIDRAW VIEW ==",
  "",
  "# Excalidraw Data",
  "",
  "## Text Elements",
  "他サーバ ^T6Bl7ZFC",
  "",
  "file_index_service自",
  "作検索サービス ^feOf9LIg",
  "",
  "hello",
  "world ^abc-12_X",
  "",
  "## Element Links",
  "xyz: [[link]]",
  "",
  "%%",
  "## Drawing",
  "```compressed-json",
  "N4Ig",
  "```",
  "%%",
].join("\n");

test("Text Elements から文字と ID を取り出す", () => {
  assert.deepEqual(parseTextElements(drawing), [
    { id: "T6Bl7ZFC", text: "他サーバ" },
    { id: "feOf9LIg", text: "file_index_service自\n作検索サービス" },
    { id: "abc-12_X", text: "hello\nworld" },
  ]);
});

test("Text Elements が %% で終わる場合と、無い場合", () => {
  assert.deepEqual(parseTextElements("## Text Elements\nA ^a1\n%%\n## Drawing\n"), [{ id: "a1", text: "A" }]);
  assert.deepEqual(parseTextElements("# note\nbody\n"), []);
});

test("CRLF でも読む", () => {
  assert.deepEqual(parseTextElements("## Text Elements\r\nA ^a1\r\n\r\nB ^b2\r\n%%"), [
    { id: "a1", text: "A" },
    { id: "b2", text: "B" },
  ]);
});

test("折り返しの改行: 両側が全角なら取り除き、それ以外は空白にする", () => {
  assert.equal(normalizeDrawingText("file_index_service自\n作検索サービス"), "file_index_service自作検索サービス");
  assert.equal(normalizeDrawingText("hello\nworld"), "hello world");
  assert.equal(normalizeDrawingText("サービス\nfoo"), "サービス foo");
  assert.equal(normalizeDrawingText("a\r\nb"), "a b");
});

test("埋め込みのリンク先・位置・行", () => {
  const text = "# T\n![[図_確定申告.excalidraw|1475]] と ![[りんご#^grp|75]]\n![図](sub/my%20draw.excalidraw.md)";
  const span = (s: string) => ({ from: text.indexOf(s), to: text.indexOf(s) + s.length });
  assert.deepEqual(findEmbedLinks(text), [
    { linkpath: "図_確定申告.excalidraw", ...span("![[図_確定申告.excalidraw|1475]]"), line: 1 },
    { linkpath: "りんご", ...span("![[りんご#^grp|75]]"), line: 1 },
    { linkpath: "sub/my draw.excalidraw.md", ...span("![図](sub/my%20draw.excalidraw.md)"), line: 2 },
  ]);
});

test("画像・PDF などの埋め込みと、コードブロックの中は除く", () => {
  const text = "![[a.png]]\n![[b.pdf|300]]\n![x](c.webp)\n```\n![[d]]\n```\n![[e]]";
  assert.deepEqual(findEmbedLinks(text).map((l) => l.linkpath), ["e"]);
});

test("一致の前後を含めた短い文字列を、前・一致・後に分ける", () => {
  assert.deepEqual(snippetParts("0123456789abcdefghij", 10, 12, 4), { before: "…6789", match: "ab", after: "cdef…" });
  assert.deepEqual(snippetParts("abc", 0, 1, 4), { before: "", match: "a", after: "bc" });
  assert.deepEqual(snippetParts("aXa", 2, 3, 4), { before: "aX", match: "a", after: "" });
});
