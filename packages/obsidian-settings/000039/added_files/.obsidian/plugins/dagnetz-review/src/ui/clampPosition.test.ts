import assert from "node:assert/strict";
import { test } from "node:test";
import { clampPosition } from "./clampPosition";

const vp = { width: 1200, height: 800 };

test("窓の位置は画面の中に収める（端の一部が見えていればよい）", () => {
  assert.deepEqual(clampPosition(100, 100, 500, vp), { left: 100, top: 100 });
  assert.deepEqual(clampPosition(-1000, -50, 500, vp), { left: -420, top: 0 });
  assert.deepEqual(clampPosition(5000, 5000, 500, vp), { left: 1120, top: 760 });
});
