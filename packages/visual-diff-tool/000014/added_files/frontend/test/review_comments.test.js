/**
 * レビューのコメント（lib/reviewComments.js と memoModel の memoPins）の単体テスト。
 * - 画像メモ・テキストのメモ・3D注記の件数の数え方（変更一覧のバッジ）
 * - 3D注記の保存と読み込み（ファイルと版ごとに分ける・壊れた値は捨てる）
 * - メイン画面のピンの位置（HTML出力の画像と同じ換算で、引出線の先を指す）
 * - クリックで付けるメモの引出線が、クリックした点を指すこと
 * - 行コメントの場所（変更後の行／削除行は変更前の行）と、行がずれたときの置き直し・置けないもの
 * - 件数は未解決（open）だけ数える
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  createLineComment,
  gitFileCommentCounts,
  lineCommentLabel,
  placeLineComments,
  imageMemoCommentCount,
  loadThreeAnnotations,
  saveThreeAnnotations,
  textMemoCommentCount,
  threeAnnotationKey,
} from "../src/lib/reviewComments.js";
import { gitImageMemoId, gitMemoKey } from "../src/lib/memoStore.js";
import { createPointNote, memoPins, normalizeMemoNotes, normalizeStickyNotes } from "../src/memo/memoModel.js";

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
  };
}

test("画像メモはメモと付箋を数え、テキストのメモは書いてあれば1件", () => {
  assert.equal(imageMemoCommentCount(null), 0);
  assert.equal(imageMemoCommentCount({ notes: [{ id: "a" }, null], stickies: [{ id: "s" }] }), 2);
  assert.equal(textMemoCommentCount("  "), 0);
  assert.equal(textMemoCommentCount("確認"), 1);
});

test("3D注記はファイルと版ごとに保存し、座標の壊れたものは捨てる", () => {
  const storage = memoryStorage();
  const key = threeAnnotationKey("/repo", "part.step");
  assert.notEqual(key, threeAnnotationKey("/repo", "part.step", "abc123"));
  saveThreeAnnotations(key, [
    { id: "a1", point: { x: 1, y: 2, z: 3 }, text: "穴位置" },
    { id: "bad", point: { x: "x" } },
  ], storage);
  assert.deepEqual(loadThreeAnnotations(key, storage).map((item) => item.id), ["a1"]);
  assert.deepEqual(loadThreeAnnotations(threeAnnotationKey("/repo", "other.step"), storage), []);
  saveThreeAnnotations(key, [], storage);
  assert.deepEqual(loadThreeAnnotations(key, storage), []);
});

test("変更一覧の件数は本文のメモ・画像メモ・Excalidraw図・3D表示・3D注記を合わせる", async () => {
  const repo = "/repo";
  const storage = memoryStorage();
  // 解決済みの3Dのコメントは数えない
  saveThreeAnnotations(threeAnnotationKey(repo, "part.step"), [
    { id: "a", point: { x: 0, y: 0, z: 0 } },
    { id: "b", point: { x: 1, y: 0, z: 0 }, status: "resolved" },
  ], storage);
  const memos = {
    [gitImageMemoId(repo, "fig.png")]: { notes: [{ id: "n1" }, { id: "n2" }], stickies: [] },
    [gitImageMemoId(repo, "note.md#excalidraw")]: { notes: [], stickies: [{ id: "s1" }] },
    [gitImageMemoId(repo, "note.md#cad-view:base")]: { notes: [{ id: "n3" }] },
  };
  const counts = await gitFileCommentCounts({
    repoRoot: repo,
    files: [
      { path: "fig.png", kind: "image" },
      { path: "note.md", kind: "text", embedded_excalidraw: true, cad_views: [{ key: "base" }] },
      { path: "plain.txt", kind: "text" },
      { path: "part.step", kind: "3d" },
    ],
    textMemos: { [gitMemoKey(repo, "note.md")]: "本文の確認" },
    readMemo: async (id) => memos[id] ?? null,
    storage,
  });
  assert.deepEqual(counts, { "fig.png": 2, "note.md": 3, "part.step": 1 });
});

test("ピンはメモの引出線の先と付箋の左上を、画像に対する % で指す", () => {
  const notes = normalizeMemoNotes([{ id: "n", x: 10, y: 20, leaderEndX: 100, leaderEndY: 50 }]);
  const stickies = normalizeStickyNotes([{ id: "s", x: 30, y: 40 }]);
  // ステージ 1000x500 のときの引出線 100px は、画像 2000x1000 でも幅の 10% にあたる
  const pins = memoPins(notes, stickies, { width: 2000, height: 1000 }, { width: 1000, height: 500 });
  assert.equal(pins[0].kind, "note");
  assert.ok(Math.abs(pins[0].x - 20) < 1e-9);
  assert.ok(Math.abs(pins[0].y - 30) < 1e-9);
  assert.deepEqual([pins[1].kind, pins[1].x, pins[1].y], ["sticky", 30, 40]);
  // はみ出す引出線は画像の端に留める
  const edge = memoPins(normalizeMemoNotes([{ id: "e", x: 88, y: 0, leaderEndX: 600, leaderEndY: -200 }]), [], { width: 1000, height: 500 }, { width: 1000, height: 500 });
  assert.deepEqual([edge[0].x, edge[0].y], [100, 0]);
});

test("解決済みのコメントは件数に入れず、状態は保存しても残る", async () => {
  assert.equal(imageMemoCommentCount({ notes: [{ id: "a", status: "resolved" }, { id: "b" }], stickies: [{ id: "s", status: "resolved" }] }), 1);
  assert.equal(normalizeMemoNotes([{ id: "a", status: "resolved" }])[0].status, "resolved");
  assert.equal(normalizeMemoNotes([{ id: "a", status: "???" }])[0].status, "open");
  const repo = "/repo";
  const counts = await gitFileCommentCounts({
    repoRoot: repo,
    files: [{ path: "a.md", kind: "text" }],
    lineComments: { [gitMemoKey(repo, "a.md")]: [
      { id: "1", side: "new", index: 0, lineText: "x", text: "要確認" },
      { id: "2", side: "new", index: 1, lineText: "y", text: "済", status: "resolved" },
    ] },
    readMemo: async () => null,
    storage: memoryStorage(),
  });
  assert.deepEqual(counts, { "a.md": 1 });
});

test("クリックで付けるメモは、引出線の先がクリックした点を指す（端でも）", () => {
  for (const point of [{ x: 40, y: 50 }, { x: 98, y: 3 }, { x: 2, y: 99 }]) {
    const note = createPointNote(point, "ここ", [], { width: 1200, height: 800 }, null, "n1");
    const [pin] = memoPins([note], [], { width: 1200, height: 800 });
    assert.ok(Math.abs(pin.x - point.x) < 1e-6 && Math.abs(pin.y - point.y) < 1e-6, JSON.stringify({ point, pin }));
    assert.equal(note.text, "ここ");
    assert.equal(note.status, "open");
  }
});

test("行コメントは変更後の行（削除行は変更前の行）に付き、行がずれても内容で追いかける", () => {
  const rows = [
    { kind: "equal", old: "# 仕様", new: "# 仕様", old_index: 0, new_index: 0 },
    { kind: "delete", old: "- 古い行", new: null, old_index: 1, new_index: null },
    { kind: "replace", old: "- 寸法 100", new: "- 寸法 120", old_index: 2, new_index: 1 },
  ];
  const onReplace = createLineComment(rows[2], "図面と一致？", { id: "c1", now: 1 });
  const onDelete = createLineComment(rows[1], "消してよい？", { id: "c2", now: 1 });
  assert.deepEqual([onReplace.side, onReplace.index, onReplace.lineText], ["new", 1, "- 寸法 120"]);
  assert.deepEqual([onDelete.side, onDelete.index], ["old", 1]);
  assert.equal(lineCommentLabel(onReplace), "変更後のファイル 2行目");
  assert.equal(lineCommentLabel(onDelete, { withNumber: false }), "変更前の行（削除された行）");

  const placed = placeLineComments(rows, [onReplace, onDelete]);
  assert.deepEqual(placed.byRow.get(2).map((c) => c.id), ["c1"]);
  assert.deepEqual(placed.byRow.get(1).map((c) => c.id), ["c2"]);

  // 上に1行足されて、同じ内容の行が1つ下へずれた
  const shifted = [
    { kind: "insert", old: null, new: "追加", old_index: null, new_index: 0 },
    { kind: "equal", old: "# 仕様", new: "# 仕様", old_index: 0, new_index: 1 },
    { kind: "replace", old: "- 寸法 100", new: "- 寸法 120", old_index: 2, new_index: 2 },
  ];
  assert.deepEqual(placeLineComments(shifted, [onReplace]).byRow.get(2).map((c) => c.id), ["c1"]);

  // 行の内容が変わって見つからないものは「行が変わったコメント」
  const edited = [{ kind: "replace", old: "- 寸法 100", new: "- 寸法 150", old_index: 2, new_index: 1 }];
  const result = placeLineComments(edited, [onReplace]);
  assert.equal(result.byRow.size, 0);
  assert.deepEqual(result.outdated.map((c) => c.id), ["c1"]);
});
