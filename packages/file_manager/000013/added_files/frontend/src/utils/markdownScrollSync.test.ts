/**
 * Markdown エディタの左右スクロール同期（位置の対応づけ）のテスト
 * - 対応点（エディタの高さ位置 ↔ プレビューの高さ位置）の間を直線で補間する
 * - 対応点は両方向とも増えていく順に整える（逆戻りする点は捨てる）
 */
import { describe, expect, it } from "vitest";
import { buildScrollAnchors, mapScrollPosition } from "./markdownScrollSync";

describe("buildScrollAnchors", () => {
  it("先頭と末尾を加え、行番号から両側の位置を引いた対応点を作る", () => {
    const anchors = buildScrollAnchors({
      lineTops: [0, 20, 40, 60, 80],
      blocks: [{ line: 2, top: 100 }, { line: 4, top: 300 }],
      editorMax: 120,
      previewMax: 400,
    });
    expect(anchors).toEqual([
      { editor: 0, preview: 0 },
      { editor: 40, preview: 100 },
      { editor: 80, preview: 300 },
      { editor: 120, preview: 400 },
    ]);
  });

  it("スクロールできる上限を超える対応点は捨て、末尾は両方の上限どうしで合わせる", () => {
    const anchors = buildScrollAnchors({
      lineTops: [0, 20, 40],
      blocks: [{ line: 1, top: 100 }, { line: 2, top: 500 }],
      editorMax: 30,
      previewMax: 400,
    });
    expect(anchors).toEqual([
      { editor: 0, preview: 0 },
      { editor: 20, preview: 100 },
      { editor: 30, preview: 400 },
    ]);
  });

  it("どちらかで逆戻りする対応点は捨てる", () => {
    const anchors = buildScrollAnchors({
      lineTops: [0, 10, 20, 30],
      blocks: [{ line: 1, top: 50 }, { line: 2, top: 40 }, { line: 3, top: 90 }],
      editorMax: 1000,
      previewMax: 1000,
    });
    expect(anchors.map((a) => a.preview)).toEqual([0, 50, 90, 1000]);
  });

  it("範囲外の行番号は無視する", () => {
    const anchors = buildScrollAnchors({
      lineTops: [0, 10],
      blocks: [{ line: 5, top: 50 }],
      editorMax: 100,
      previewMax: 100,
    });
    expect(anchors).toEqual([{ editor: 0, preview: 0 }, { editor: 100, preview: 100 }]);
  });
});

describe("mapScrollPosition", () => {
  const anchors = [
    { editor: 0, preview: 0 },
    { editor: 100, preview: 300 },
    { editor: 200, preview: 400 },
  ];

  it("エディタの位置をプレビューの位置に、区間ごとに直線で対応させる", () => {
    expect(mapScrollPosition(anchors, "editor", 50)).toBe(150);
    expect(mapScrollPosition(anchors, "editor", 150)).toBe(350);
  });

  it("プレビューの位置からエディタの位置へも戻せる", () => {
    expect(mapScrollPosition(anchors, "preview", 150)).toBe(50);
    expect(mapScrollPosition(anchors, "preview", 350)).toBe(150);
  });

  it("範囲の外は端に揃える", () => {
    expect(mapScrollPosition(anchors, "editor", -10)).toBe(0);
    expect(mapScrollPosition(anchors, "editor", 999)).toBe(400);
  });

  it("対応点が足りなければ 0 を返す", () => {
    expect(mapScrollPosition([], "editor", 10)).toBe(0);
  });
});
