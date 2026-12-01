/**
 * レビューの進み具合（lib/reviewProgress.js）の単体テスト。
 * - 確認済みの付け外しと保存
 * - 確認したあとにファイルが変わったら（版が違えば）確認済みを外す
 * - 進み具合と、変更一覧の絞り込み（すべて / 未確認 / コメントあり）
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  filterReviewFiles,
  isFileReviewed,
  loadReviewedMap,
  reviewProgress,
  saveReviewedMap,
  setFileReviewed,
} from "../src/lib/reviewProgress.js";

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
  };
}

const repo = "/repo";
const a = { path: "a.png", version: "10:1" };
const b = { path: "b.md", version: "20:1" };
const c = { path: "c.step", version: "deleted" };

test("確認済みは付け外しでき、保存して読み直せる", () => {
  const storage = memoryStorage();
  let map = setFileReviewed({}, repo, a, true, 5);
  assert.equal(isFileReviewed(map, repo, a), true);
  assert.equal(isFileReviewed(map, repo, b), false);
  saveReviewedMap(map, storage);
  map = loadReviewedMap(storage);
  assert.equal(isFileReviewed(map, repo, a), true);
  map = setFileReviewed(map, repo, a, false);
  assert.equal(isFileReviewed(map, repo, a), false);
});

test("確認したあとにファイルが変わったら確認済みではなくなる（版を返さないサーバーでは見ない）", () => {
  const map = setFileReviewed({}, repo, a, true);
  assert.equal(isFileReviewed(map, repo, { ...a, version: "11:2" }), false);
  assert.equal(isFileReviewed(map, repo, { path: "a.png" }), true);
});

test("進み具合と絞り込み", () => {
  const map = setFileReviewed({}, repo, a, true);
  const files = [a, b, c];
  assert.deepEqual(reviewProgress(files, map, repo), { reviewed: 1, total: 3 });
  assert.deepEqual(filterReviewFiles(files, "all", { map, repoRoot: repo }).map((f) => f.path), ["a.png", "b.md", "c.step"]);
  assert.deepEqual(filterReviewFiles(files, "unreviewed", { map, repoRoot: repo }).map((f) => f.path), ["b.md", "c.step"]);
  assert.deepEqual(
    filterReviewFiles(files, "commented", { map, repoRoot: repo, commentCounts: { "c.step": 2, "a.png": 0 } }).map((f) => f.path),
    ["c.step"],
  );
});
