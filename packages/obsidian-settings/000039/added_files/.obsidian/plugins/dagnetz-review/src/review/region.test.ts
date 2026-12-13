import assert from "node:assert/strict";
import { test } from "node:test";
import { cropRect, formatImageInfo, formatRegion, outputScale, parseImageInfo, parseRegion, regionFromDrag } from "./region";

test("ドラッグは四角、ほとんど動かさなければピンになる。範囲は画像の割合で持つ", () => {
  const box = { width: 400, height: 200 };
  assert.deepEqual(regionFromDrag({ x: 300, y: 150 }, { x: 100, y: 50 }, box), { shape: "rect", x: 25, y: 25, w: 50, h: 50 });
  assert.deepEqual(regionFromDrag({ x: 100, y: 50 }, { x: 103, y: 52 }, box), { shape: "pin", x: 25, y: 25, w: 0, h: 0 });
  // 画像の外へはみ出したドラッグは、画像の端で止める
  assert.deepEqual(regionFromDrag({ x: -20, y: 100 }, { x: 500, y: 300 }, box), { shape: "rect", x: 0, y: 50, w: 100, h: 50 });
});

test("範囲は書いて読み戻せる。壊れた書き方は null", () => {
  const rect = { shape: "rect" as const, x: 12.3, y: 40, w: 20, h: 15.5 };
  assert.equal(formatRegion(rect), "四角 x=12.3% y=40% w=20% h=15.5%");
  assert.deepEqual(parseRegion(formatRegion(rect)), rect);
  assert.deepEqual(parseRegion("ピン x=50% y=20%"), { shape: "pin", x: 50, y: 20, w: 0, h: 0 });
  assert.deepEqual(parseRegion("rect x=90 y=0 w=30 h=10"), { shape: "rect", x: 90, y: 0, w: 10, h: 10 });
  assert.equal(parseRegion("四角 x=1%"), null);
  assert.equal(parseRegion("丸 x=1% y=2%"), null);
});

test("画像の大きさと容量は書いて読み戻せる", () => {
  const info = { width: 1200, height: 800, bytes: 12345 };
  assert.deepEqual(parseImageInfo(`/v/a.png（${formatImageInfo(info)}）`), info);
  assert.equal(parseImageInfo("（画像が見つからない）"), null);
});

test("切り出しは範囲のまわりに余白を付け、画像の中に収める", () => {
  // 1000×500 の画像の 10%〜30% × 20%〜60%（px で 100〜300 × 100〜300）
  const c = cropRect({ shape: "rect", x: 10, y: 20, w: 20, h: 40 }, 1000, 500);
  assert.deepEqual(c, { x: 70, y: 70, w: 260, h: 260 });
  // 端の範囲は画像の外へ出ない
  const edge = cropRect({ shape: "rect", x: 0, y: 0, w: 5, h: 5 }, 1000, 500);
  assert.equal(edge.x, 0);
  assert.equal(edge.y, 0);
  // ピンは点を中心にした正方形（短い辺の 1/4、最低 120px）
  assert.deepEqual(cropRect({ shape: "pin", x: 50, y: 50, w: 0, h: 0 }, 1000, 500), { x: 437, y: 187, w: 126, h: 126 });
});

test("書き出しの倍率: 大きすぎれば縮め、小さすぎれば拡大する", () => {
  assert.equal(outputScale(4000, 1000, 2000), 0.5);
  assert.equal(outputScale(200, 100, 2000, 400), 2);
  assert.equal(outputScale(800, 600, 2000, 400), 1);
});
