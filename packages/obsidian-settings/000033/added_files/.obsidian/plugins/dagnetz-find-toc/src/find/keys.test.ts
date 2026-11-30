/**
 * 仕様: 検索欄・置換欄のキー操作（VS Code に合わせる）のテスト
 *
 * Mac: Cmd+Option+C/W/R/P/L で切り替え、Cmd+G / Cmd+Shift+G で次・前、Cmd+Shift+1 で置換、Cmd+Option+Enter ですべて置換
 * Windows: Alt+C/W/R/P/L、F3 / Shift+F3、Ctrl+Shift+1、Ctrl+Alt+Enter
 * 共通: 検索欄の Enter / Shift+Enter で次・前、置換欄の Enter で置換、置換欄の Cmd/Ctrl+Enter ですべて置換、
 *       検索欄の Ctrl+Enter で改行、Esc で閉じる。日本語の変換中は何もしない
 */

import test from "node:test";
import assert from "node:assert/strict";
import { findWidgetKeyAction, type KeyLike } from "./keys";

const k = (o: Partial<KeyLike>): KeyLike => ({
  key: "",
  code: "",
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  isComposing: false,
  keyCode: 0,
  ...o,
});
const mac = (e: Partial<KeyLike>, field: "find" | "replace" = "find") => findWidgetKeyAction(k(e), field, true);
const win = (e: Partial<KeyLike>, field: "find" | "replace" = "find") => findWidgetKeyAction(k(e), field, false);

test("検索欄の Enter / Shift+Enter で次・前", () => {
  assert.equal(mac({ key: "Enter", code: "Enter" }), "next");
  assert.equal(win({ key: "Enter", code: "Enter", shiftKey: true }), "prev");
});

test("日本語の変換中の Enter は何もしない", () => {
  assert.equal(mac({ key: "Enter", code: "Enter", isComposing: true }), null);
  assert.equal(mac({ key: "Process", code: "Enter", keyCode: 229 }), null);
});

test("Mac: Cmd+G / Cmd+Shift+G、F3 も使える", () => {
  assert.equal(mac({ key: "g", code: "KeyG", metaKey: true }), "next");
  assert.equal(mac({ key: "G", code: "KeyG", metaKey: true, shiftKey: true }), "prev");
  assert.equal(mac({ key: "F3", code: "F3" }), "next");
});

test("Windows: F3 / Shift+F3", () => {
  assert.equal(win({ key: "F3", code: "F3" }), "next");
  assert.equal(win({ key: "F3", code: "F3", shiftKey: true }), "prev");
});

test("Mac: Cmd+Option+C/W/R/P/L で切り替え（Option で変わる文字ではなく物理キーで判定）", () => {
  assert.equal(mac({ key: "ç", code: "KeyC", metaKey: true, altKey: true }), "toggleCase");
  assert.equal(mac({ key: "∑", code: "KeyW", metaKey: true, altKey: true }), "toggleWord");
  assert.equal(mac({ key: "®", code: "KeyR", metaKey: true, altKey: true }), "toggleRegex");
  assert.equal(mac({ key: "π", code: "KeyP", metaKey: true, altKey: true }), "togglePreserveCase");
  assert.equal(mac({ key: "¬", code: "KeyL", metaKey: true, altKey: true }), "toggleInSelection");
});

test("Windows: Alt+C/W/R/P/L で切り替え", () => {
  assert.equal(win({ key: "c", code: "KeyC", altKey: true }), "toggleCase");
  assert.equal(win({ key: "w", code: "KeyW", altKey: true }), "toggleWord");
  assert.equal(win({ key: "r", code: "KeyR", altKey: true }), "toggleRegex");
  assert.equal(win({ key: "p", code: "KeyP", altKey: true }), "togglePreserveCase");
  assert.equal(win({ key: "l", code: "KeyL", altKey: true }), "toggleInSelection");
  assert.equal(win({ key: "c", code: "KeyC", altKey: true, ctrlKey: true }), null);
});

test("置換: Cmd/Ctrl+Shift+1、すべて置換: Cmd+Option+Enter / Ctrl+Alt+Enter", () => {
  assert.equal(mac({ key: "!", code: "Digit1", metaKey: true, shiftKey: true }), "replaceOne");
  assert.equal(win({ key: "!", code: "Digit1", ctrlKey: true, shiftKey: true }), "replaceOne");
  assert.equal(mac({ key: "Enter", code: "Enter", metaKey: true, altKey: true }), "replaceAll");
  assert.equal(win({ key: "Enter", code: "Enter", ctrlKey: true, altKey: true }), "replaceAll");
});

test("置換欄の Enter で置換、Cmd/Ctrl+Enter ですべて置換", () => {
  assert.equal(mac({ key: "Enter", code: "Enter" }, "replace"), "replaceOne");
  assert.equal(mac({ key: "Enter", code: "Enter", metaKey: true }, "replace"), "replaceAll");
  assert.equal(win({ key: "Enter", code: "Enter", ctrlKey: true }, "replace"), "replaceAll");
});

test("検索欄の Ctrl+Enter で改行", () => {
  assert.equal(mac({ key: "Enter", code: "Enter", ctrlKey: true }), "insertNewline");
  assert.equal(win({ key: "Enter", code: "Enter", ctrlKey: true }), "insertNewline");
});

test("Esc で閉じる", () => {
  assert.equal(mac({ key: "Escape", code: "Escape" }), "close");
  assert.equal(win({ key: "Escape", code: "Escape" }, "replace"), "close");
});

test("関係ないキーは何もしない", () => {
  assert.equal(mac({ key: "a", code: "KeyA" }), null);
  assert.equal(win({ key: "c", code: "KeyC", ctrlKey: true }), null);
});
