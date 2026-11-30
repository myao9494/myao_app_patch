/**
 * 仕様: 検索語の履歴（検索欄の ↑↓）のテスト
 *
 * 1. 新しい語を最後に足す。同じ語は前のものを消して最後へ移す。空の語は足さない。最大 50 件
 * 2. ↑ で1つ前、↓ で1つ後。端では止まる（↓で最後を過ぎたら空欄に戻らず、そのまま）
 */

import test from "node:test";
import assert from "node:assert/strict";
import { SearchHistory } from "./history";

test("足す・重複は最後へ・空は足さない", () => {
  const h = new SearchHistory(["a", "b"]);
  h.add("c");
  h.add("a");
  h.add("");
  assert.deepEqual(h.items, ["b", "c", "a"]);
});

test("最大 50 件", () => {
  const h = new SearchHistory();
  for (let i = 0; i < 60; i++) h.add(String(i));
  assert.equal(h.items.length, 50);
  assert.equal(h.items[0], "10");
});

test("↑↓で前後へ移り、端で止まる", () => {
  const h = new SearchHistory(["a", "b", "c"]);
  assert.equal(h.previous("x"), "c");
  assert.equal(h.previous("c"), "b");
  assert.equal(h.previous("b"), "a");
  assert.equal(h.previous("a"), null);
  assert.equal(h.next("a"), "b");
  assert.equal(h.next("b"), "c");
  assert.equal(h.next("c"), null);
});

test("今の語が履歴にあれば、その位置から移る", () => {
  const h = new SearchHistory(["a", "b", "c"]);
  assert.equal(h.previous("b"), "a");
});
