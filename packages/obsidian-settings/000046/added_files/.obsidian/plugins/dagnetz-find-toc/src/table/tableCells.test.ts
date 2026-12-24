/**
 * 仕様: 編集画面の表（ライブプレビュー）の中の一致を、表の行・列へ対応させる
 * - 表は1つの部品として描かれるため、ソースの位置から「何行目・何列目のセルか」を求める
 * - 行 0 は見出しの行。区切りの行（|---|）は画面に無い
 * - セルの中の一致は、表示された文字の中の同じ順番の一致に対応させる。数が違えば（記号やリンク先の中など）セル全体で示す
 */
import assert from "node:assert/strict";
import test from "node:test";
import { Text } from "@codemirror/state";
import { findMatches } from "../find/searchQuery";
import { isDelimiterRow, locateInTable, renderedMatchIndex, splitTableRow } from "./tableCells";

const cells = (line: string) => splitTableRow(line).map((c) => line.slice(c.from, c.to));

test("表の1行をセルに分ける（前後の | と空白は除く）", () => {
  assert.deepEqual(cells("| a | b  c |  |"), ["a", "b  c", ""]);
  assert.deepEqual(cells("a | b"), ["a", "b"]);
  assert.deepEqual(cells("  | a | b"), ["a", "b"]);
  assert.deepEqual(cells("|a|b|\r"), ["a", "b"]);
});

test("\\| はセルの区切りにしない。\\\\| は区切りにする", () => {
  assert.deepEqual(cells("| [[ノート\\|表示]] | `x\\|y` |"), ["[[ノート\\|表示]]", "`x\\|y`"]);
  assert.deepEqual(cells("| a\\\\| b |"), ["a\\\\", "b"]);
});

test("区切りの行を見分ける", () => {
  for (const line of ["|---|:--:|", "| --- | ---: |", "--- | ---", "|-|"]) assert.ok(isDelimiterRow(line), line);
  for (const line of ["| a | b |", "", "| - a |", "| |"]) assert.ok(!isDelimiterRow(line), line);
});

const doc = Text.of(["前 みかん", "", "| 品名 | 数 |", "|---|---|", "| りんご | 1 |", "| みかん みかん | 2 |", "", "後 みかん"]);
const HEADER = 3;
const ROWS = 3;
const at = (needle: string, nth = 0) => {
  const text = doc.toString();
  let from = -1;
  for (let i = 0; i <= nth; i++) from = text.indexOf(needle, from + 1);
  return { from, to: from + needle.length };
};

test("一致の位置から、表の行と列、セルの範囲を求める", () => {
  assert.deepEqual(locateInTable(doc, HEADER, ROWS, at("品名")), { row: 0, col: 0, cell: at("品名") });
  assert.deepEqual(locateInTable(doc, HEADER, ROWS, at("りんご")), { row: 1, col: 0, cell: at("りんご") });
  assert.deepEqual(locateInTable(doc, HEADER, ROWS, at("みかん", 2)), { row: 2, col: 0, cell: at("みかん みかん") });
  assert.deepEqual(locateInTable(doc, HEADER, ROWS, at("2")), { row: 2, col: 1, cell: at("2") });
});

test("表の外・区切りの行の一致は対象にしない", () => {
  assert.equal(locateInTable(doc, HEADER, ROWS, at("みかん")), null);
  assert.equal(locateInTable(doc, HEADER, ROWS, at("みかん", 3)), null);
  assert.equal(locateInTable(doc, HEADER, ROWS, at("---")), null);
});

test("セルの区切りをまたぐ一致は、始まりのセルにする", () => {
  assert.deepEqual(locateInTable(doc, HEADER, ROWS, at("りんご | 1")), { row: 1, col: 0, cell: at("りんご") });
  assert.deepEqual(locateInTable(doc, HEADER, ROWS, at("| りんご")), { row: 1, col: 0, cell: at("りんご") });
});

const options = { query: "a", matchCase: false, wholeWord: false, regex: false };
const pair = (source: string, rendered: string, from: number, query = "a") => {
  const opts = { ...options, query };
  return renderedMatchIndex(findMatches(source, opts).matches, findMatches(rendered, opts).matches.length, {
    from,
    to: from + query.length,
  });
};

test("セルの中の一致を、表示された文字の中の同じ順番の一致に対応させる", () => {
  assert.equal(pair("**a** と a", "a と a", 2), 0);
  assert.equal(pair("**a** と a", "a と a", 8), 1);
});

test("表示された文字と数が違う・見つからないときは対応させない", () => {
  assert.equal(pair("[b](http://a) a", "b a", 11), -1, "リンク先の中の一致は表示されない");
  assert.equal(pair("a", "a", 5), -1);
});
