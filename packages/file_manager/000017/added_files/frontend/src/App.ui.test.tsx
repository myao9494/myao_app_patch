// @vitest-environment jsdom
/**
 * アプリ全体のキー操作のテスト
 * - 何も重なっていなければ、左右の矢印キーでペインを切り替える
 * - 重なった画面（画像プレビュー・モーダル）が開いているあいだは、背後のペインを動かさない
 */
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { resetConfigCacheForTesting } from "./config";
import { FakeBackend } from "./test/fakeBackend";

vi.mock("./components/ServerTerminal", () => ({ ServerTerminal: () => <div>ターミナル</div> }));

const IMAGES = ["p1.png", "p2.png", "p3.png", "p4.png", "p5.png"];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function renderApp() {
  const tree = Object.fromEntries(IMAGES.map((name) => [`/root/${name}`, "image"]));
  resetConfigCacheForTesting();
  vi.stubGlobal("fetch", vi.fn(new FakeBackend(tree).fetch));
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.setItem("file_manager_left_path", "/root");
  localStorage.setItem("file_manager_center_path", "/root");
  const user = userEvent.setup();
  const { container } = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <App />
    </QueryClientProvider>,
  );
  const leftPane = await waitFor(() => {
    const pane = container.querySelector<HTMLElement>(".left-pane");
    expect(pane?.querySelectorAll(".file-table tbody tr")).toHaveLength(IMAGES.length);
    return pane!;
  });
  const focusedPane = () => container.querySelector(".pane.focused")?.className.match(/(left|center|search)-pane/)?.[0];
  return { user, leftPane, focusedPane };
}

describe("左右の矢印キー", () => {
  it("何も重なっていなければ、ペインを切り替える", async () => {
    const { user, leftPane, focusedPane } = await renderApp();
    await user.click(leftPane);

    await user.keyboard("{ArrowRight}");
    expect(focusedPane()).toBe("center-pane");
    await user.keyboard("{ArrowLeft}");
    expect(focusedPane()).toBe("left-pane");
  });

  it("画像プレビュー中は画像だけを送り、背後のペインは動かさない。Esc は 1 回で閉じる", async () => {
    const { user, leftPane, focusedPane } = await renderApp();
    await user.dblClick(leftPane.querySelector(".file-table tbody tr .name-info-wrapper span")!);
    const overlay = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(".image-preview-overlay");
      expect(found).toBeInTheDocument();
      return found!;
    });

    for (const name of IMAGES.slice(1)) {
      await user.keyboard("{ArrowRight}");
      expect(overlay).toHaveTextContent(name);
      expect(focusedPane()).toBe("left-pane");
    }
    await user.keyboard("{Escape}");

    expect(document.querySelector(".image-preview-overlay")).not.toBeInTheDocument();
    expect(focusedPane()).toBe("left-pane");
  });

  it("モーダルが開いているあいだも、背後のペインを動かさない", async () => {
    const { user, leftPane, focusedPane } = await renderApp();
    await user.click(leftPane);
    await user.click(document.querySelector(".menu-trigger")!);
    await user.click(screen.getByText(/リンク置換設定の編集/));
    const closeButton = await waitFor(() => {
      const button = document.querySelector<HTMLElement>(".modal-overlay button");
      expect(button).toBeInTheDocument();
      return button!;
    });
    closeButton.focus();

    await user.keyboard("{ArrowRight}");

    expect(focusedPane()).toBe("left-pane");
  });
});
