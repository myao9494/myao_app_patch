/**
 * 仕様: 一致の間の移動と件数の表示（VS Code に合わせる）のテスト
 *
 * 1. 選択が一致とちょうど重なっていれば、その一致が「現在の一致」
 * 2. 次: 選択の後ろの最初の一致。最後を過ぎたら先頭へ折り返す。今の一致は飛ばす
 * 3. 前: 選択の前の最後の一致。先頭より前なら最後へ折り返す
 * 4. 件数: 「3 / 12」。現在の一致が無ければ「? / 12」。0件は「結果なし」。上限を超えたら「+」
 */

import test from "node:test";
import assert from "node:assert/strict";
import { currentMatchIndex, formatMatchCount, nextMatchIndex, prevMatchIndex } from "./navigation";

const m = [
  { from: 0, to: 3 },
  { from: 10, to: 13 },
  { from: 20, to: 23 },
];

test("選択と重なる一致を現在の一致とする", () => {
  assert.equal(currentMatchIndex(m, 10, 13), 1);
  assert.equal(currentMatchIndex(m, 10, 12), -1);
  assert.equal(currentMatchIndex(m, 5, 5), -1);
});

test("次の一致: カーソルの後ろ、最後を過ぎたら折り返す", () => {
  assert.equal(nextMatchIndex(m, 5, 5), 1);
  assert.equal(nextMatchIndex(m, 10, 13), 2);
  assert.equal(nextMatchIndex(m, 20, 23), 0);
  assert.equal(nextMatchIndex(m, 25, 25), 0);
  assert.equal(nextMatchIndex(m, 0, 0), 0);
});

test("次の一致: 空の一致の上にいるときはそれを飛ばす", () => {
  const z = [
    { from: 0, to: 0 },
    { from: 3, to: 3 },
  ];
  assert.equal(nextMatchIndex(z, 0, 0), 1);
  assert.equal(nextMatchIndex(z, 3, 3), 0);
});

test("前の一致: カーソルの前、先頭より前なら最後へ", () => {
  assert.equal(prevMatchIndex(m, 15, 15), 1);
  assert.equal(prevMatchIndex(m, 10, 13), 0);
  assert.equal(prevMatchIndex(m, 0, 3), 2);
  assert.equal(prevMatchIndex(m, 0, 0), 2);
});

test("一致が無ければ -1", () => {
  assert.equal(nextMatchIndex([], 0, 0), -1);
  assert.equal(prevMatchIndex([], 0, 0), -1);
});

test("件数の表示", () => {
  assert.equal(formatMatchCount(2, 12, false), "3 / 12");
  assert.equal(formatMatchCount(-1, 12, false), "? / 12");
  assert.equal(formatMatchCount(-1, 0, false), "結果なし");
  assert.equal(formatMatchCount(0, 19999, true), "1 / 19999+");
});
