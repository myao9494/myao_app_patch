// @vitest-environment jsdom
/**
 * 元に戻せる（Cmd/Ctrl+Z が効く）テキストの置き換えのテスト
 * - 変更前後の文から、置き換える最小の範囲と文字を求める
 * - ブラウザの insertText で入れられたら true。使えない・結果が合わないときは false（呼び出し側が直接書き換える）
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyUndoableReplacement, computeTextReplacement } from "./textReplacement";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("computeTextReplacement", () => {
  it("前後の共通部分を除いた、置き換える範囲と文字を返す", () => {
    expect(computeTextReplacement("- a\n本文", "- a\n- \n本文")).toEqual({ start: 4, end: 4, text: "- \n" });
    expect(computeTextReplacement("abc", "aXc")).toEqual({ start: 1, end: 2, text: "X" });
    expect(computeTextReplacement("abc", "ac")).toEqual({ start: 1, end: 2, text: "" });
  });

  it("同じ文なら何もしない（null）", () => {
    expect(computeTextReplacement("abc", "abc")).toBeNull();
  });

  it("同じ文字が続く所でも、範囲が重ならない", () => {
    expect(computeTextReplacement("aa", "aaa")).toEqual({ start: 2, end: 2, text: "a" });
    expect(computeTextReplacement("aaa", "aa")).toEqual({ start: 2, end: 3, text: "" });
  });
});

describe("applyUndoableReplacement", () => {
  function setup(value: string) {
    const textarea = document.createElement("textarea");
    textarea.value = value;
    document.body.appendChild(textarea);
    return textarea;
  }

  it("変わった範囲を選んで insertText で入れる（文字を消すだけなら delete）", () => {
    const textarea = setup("abc");
    const exec = vi.fn((command: string, _ui?: boolean, value?: string) => {
      const { selectionStart, selectionEnd } = textarea;
      const inserted = command === "insertText" ? value ?? "" : "";
      textarea.value = textarea.value.slice(0, selectionStart) + inserted + textarea.value.slice(selectionEnd);
      return true;
    });
    Object.defineProperty(document, "execCommand", { configurable: true, value: exec });

    expect(applyUndoableReplacement(textarea, "aXYc")).toBe(true);
    expect(exec).toHaveBeenLastCalledWith("insertText", false, "XY");
    expect(applyUndoableReplacement(textarea, "ac")).toBe(true);
    expect(exec).toHaveBeenLastCalledWith("delete", false, undefined);
    expect(textarea.value).toBe("ac");
  });

  it("insertText が使えないときや、結果が合わないときは false", () => {
    const textarea = setup("abc");
    Object.defineProperty(document, "execCommand", { configurable: true, value: undefined });
    expect(applyUndoableReplacement(textarea, "abcd")).toBe(false);

    Object.defineProperty(document, "execCommand", { configurable: true, value: vi.fn(() => true) });
    expect(applyUndoableReplacement(textarea, "abcd")).toBe(false);
  });
});
