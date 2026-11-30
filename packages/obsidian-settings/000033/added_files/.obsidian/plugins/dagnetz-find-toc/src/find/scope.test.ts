/**
 * 仕様: 「選択範囲内」をオンにしたときの検索範囲のテスト
 *
 * 1. 空でない選択を範囲にする（複数の選択も）
 * 2. 複数行の選択が次の行の行頭で終わっていれば、その行は含めない（VS Code と同じ）
 * 3. 現在の一致と同じ選択（検索で選ばれた一致）は範囲にしない
 * 4. 使える選択が無ければ、カーソルのある行を範囲にする
 */

import test from "node:test";
import assert from "node:assert/strict";
import { selectionScopes } from "./scope";

const text = "line1\nline2\nline3";

test("空でない選択を範囲にする", () => {
  assert.deepEqual(selectionScopes([{ from: 1, to: 9 }], text, null), [{ from: 1, to: 9 }]);
});

test("次の行の行頭で終わる複数行の選択は、その行を含めない", () => {
  assert.deepEqual(selectionScopes([{ from: 0, to: 12 }], text, null), [{ from: 0, to: 11 }]);
});

test("現在の一致と同じ選択は使わず、その行を範囲にする", () => {
  assert.deepEqual(selectionScopes([{ from: 6, to: 8 }], text, { from: 6, to: 8 }), [{ from: 6, to: 11 }]);
});

test("選択が空ならカーソルの行", () => {
  assert.deepEqual(selectionScopes([{ from: 14, to: 14 }], text, null), [{ from: 12, to: 17 }]);
  assert.deepEqual(selectionScopes([{ from: 0, to: 0 }], "", null), [{ from: 0, to: 0 }]);
});
