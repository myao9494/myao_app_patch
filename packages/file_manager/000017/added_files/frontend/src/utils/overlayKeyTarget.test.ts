// @vitest-environment jsdom
/**
 * 重なった画面のキー操作の振り分けのテスト
 */
import { describe, expect, it } from "vitest";
import { isKeyEventInOtherOverlay, isOverlayOpen } from "./overlayKeyTarget";

function build() {
  document.body.innerHTML = `
    <div id="list"><button id="behind">背後</button></div>
    <div class="modal-overlay" id="own"><div class="modal-container"><textarea id="inside"></textarea>
      <div role="dialog" id="nested"><button id="nestedButton">中の確認</button></div></div></div>
    <div class="image-preview-overlay" id="image"><button id="imageButton">画像</button></div>`;
  return document.getElementById("own");
}

describe("isKeyEventInOtherOverlay", () => {
  it("自分以外の重なった画面の中で押されたキーだけ true", () => {
    const own = build();
    expect(isKeyEventInOtherOverlay(document.getElementById("imageButton"), own)).toBe(true);
    expect(isKeyEventInOtherOverlay(document.getElementById("inside"), own)).toBe(false);
    expect(isKeyEventInOtherOverlay(document.getElementById("nestedButton"), own)).toBe(false);
  });

  it("背後の要素や body で押されたキーは自分の操作として扱う", () => {
    const own = build();
    expect(isKeyEventInOtherOverlay(document.getElementById("behind"), own)).toBe(false);
    expect(isKeyEventInOtherOverlay(document.body, own)).toBe(false);
    expect(isKeyEventInOtherOverlay(null, own)).toBe(false);
  });
});

describe("isOverlayOpen", () => {
  it("モーダルか画像プレビューが 1 つでも開いていれば true", () => {
    build();
    expect(isOverlayOpen()).toBe(true);

    document.body.innerHTML = '<div id="list"><button>一覧</button></div>';
    expect(isOverlayOpen()).toBe(false);
  });
});
