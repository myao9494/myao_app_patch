/**
 * テキスト差分の「変更のない行を畳む」と「変更箇所へ移動」（git/textDiffFolding.js）の単体テスト。
 */

import test from "node:test";
import assert from "node:assert/strict";
import { changeHunkStarts, foldUnchangedRows, nextHunkIndex } from "../src/git/textDiffFolding.js";

const eq = { kind: "equal" };
const ch = { kind: "replace" };
const fm = { kind: "format" };

function describe(items) {
  return items.map((item) => (item.type === "row" ? item.index : `fold:${item.start}-${item.end}`)).join(",");
}

test("変更の前後3行を残し、間の変更なしを畳む（短い並びは畳まない）", () => {
  const rows = [...Array(10).fill(eq), ch, ...Array(10).fill(eq), ch, ...Array(5).fill(eq)];
  // 0..9 equal, 10 change, 11..20 equal, 21 change, 22..26 equal
  assert.equal(describe(foldUnchangedRows(rows)), "fold:0-7,7,8,9,10,11,12,13,fold:14-18,18,19,20,21,22,23,24,25,26");
});

test("コメントのある行は畳まず、開いた畳みはそのまま見せる、畳まない設定では全部", () => {
  const rows = [...Array(20).fill(eq), ch];
  assert.equal(describe(foldUnchangedRows(rows, { keep: new Set([5]) })), "0,1,2,3,4,5,6,7,8,fold:9-17,17,18,19,20");
  assert.equal(describe(foldUnchangedRows(rows, { expanded: new Set([0]) })), Array.from({ length: 21 }, (_, i) => i).join(","));
  assert.equal(foldUnchangedRows(rows, { foldEnabled: false }).length, 21);
});

test("書式だけの違いの行は畳み、その件数を畳みに持たせる", () => {
  const rows = [ch, eq, eq, eq, fm, eq, fm, eq, eq, eq, eq];
  const fold = foldUnchangedRows(rows).find((item) => item.type === "fold");
  assert.deepEqual([fold.start, fold.end, fold.count, fold.formatCount], [4, 11, 7, 2]);
});

test("変更箇所の先頭と、次／前の移動（端では回る）", () => {
  const rows = [eq, ch, ch, eq, eq, ch, eq, fm, ch];
  const starts = changeHunkStarts(rows);
  assert.deepEqual(starts, [1, 5, 8]);
  assert.equal(nextHunkIndex(starts, 0, 1), 1);
  assert.equal(nextHunkIndex(starts, 1, 1), 5);
  assert.equal(nextHunkIndex(starts, 8, 1), 1);
  assert.equal(nextHunkIndex(starts, 5, -1), 1);
  assert.equal(nextHunkIndex(starts, 1, -1), 8);
  assert.equal(nextHunkIndex([], 0, 1), null);
});
