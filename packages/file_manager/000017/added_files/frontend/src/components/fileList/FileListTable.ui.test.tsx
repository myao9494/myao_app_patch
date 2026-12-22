// @vitest-environment jsdom
/**
 * ファイル一覧の描き直しのテスト
 * - 件数の多いフォルダでもカーソル移動が遅くならないよう、変わった行だけを描き直すこと
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import { renderFileList } from "../../test/renderFileList";

/** 行のアイコンが描かれるたびに名前を記録する */
const rendered = vi.hoisted(() => ({ names: [] as string[] }));
vi.mock("../FileIcon", () => ({
  FileIcon: ({ name }: { name: string }) => {
    rendered.names.push(name);
    return null;
  },
}));

const TREE = Object.fromEntries([
  ...Array.from({ length: 5 }, (_, i) => [`/root/dir${i}`, "dir"]),
  ...Array.from({ length: 60 }, (_, i) => [`/root/file${String(i).padStart(2, "0")}.txt`, "x"]),
]);

describe("一覧の描き直し", () => {
  it("カーソルを動かしたら、前の行と次の行だけを描き直す", async () => {
    const ui = await renderFileList(TREE);
    await waitFor(() => expect(ui.names()).toHaveLength(65));
    await ui.press("{ArrowDown}");

    for (const expected of [["dir1", "dir2"], ["dir2", "dir3"]]) {
      rendered.names = [];
      await ui.press("{ArrowDown}");
      expect([...new Set(rendered.names)].sort()).toEqual(expected);
    }
  });

  it("1 件を選んでも、ほかの行は描き直さない", async () => {
    const ui = await renderFileList(TREE);
    await waitFor(() => expect(ui.names()).toHaveLength(65));
    rendered.names = [];

    fireEvent.click(ui.row("file30.txt").querySelector("input[type=checkbox]")!);

    expect(ui.row("file30.txt")).toHaveClass("selected");
    expect([...new Set(rendered.names)]).toEqual(["file30.txt"]);
  });
});
