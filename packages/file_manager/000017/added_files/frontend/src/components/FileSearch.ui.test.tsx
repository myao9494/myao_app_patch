// @vitest-environment jsdom
/**
 * FileSearch（検索ペイン）の画面操作テスト
 * - 実際の FileSearch を jsdom 上に描画し、偽バックエンド（src/test/fakeBackend.ts）に対して操作する
 * - 検索結果から開いた Markdown エディタでも、ファイルの場所を基準に相対パスのリンク・画像を解決し、
 *   リンク先の Markdown を同じエディタで開けること
 */
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileSearch } from "./FileSearch";
import { FolderHistoryProvider } from "../contexts/FolderHistoryContext";
import { OperationHistoryProvider } from "../contexts/OperationHistoryContext";
import { ToastProvider } from "../contexts/ToastContext";
import { FakeBackend } from "../test/fakeBackend";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const TREE = {
  "/root/guide": "dir",
  "/root/guide/README.md": {
    type: "file" as const,
    content: "# 説明\n\n詳しくは [API の説明](API_GUIDE.md) を読む\n\n![図](img/fig.png)",
  },
  "/root/guide/API_GUIDE.md": { type: "file" as const, content: "# API の使い方" },
};

async function renderSearch() {
  const backend = new FakeBackend(TREE);
  vi.stubGlobal("fetch", vi.fn(backend.fetch));
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const user = userEvent.setup();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <OperationHistoryProvider>
        <FolderHistoryProvider>
          <ToastProvider>
            <FileSearch initialPath="/root" leftPanePath="/root/guide" rightPanePath="/root" isFocused />
          </ToastProvider>
        </FolderHistoryProvider>
      </OperationHistoryProvider>
    </QueryClientProvider>,
  );
  return { backend, user };
}

const openSmartCalls = (backend: FakeBackend) => backend.callsTo("/api/open/smart").map((c) => c.body);

describe("検索方式を選んだ直後の入力", () => {
  it("ペインへフォーカスを移す前に検索欄を選んでいたら、フォーカスを奪わない（打った文字が消えるため）", async () => {
    const { user } = await renderSearch();
    await user.click(screen.getByRole("button", { name: /Live\(L\)/ }));
    const input = screen.getByPlaceholderText("キーワードを入力（例：確定申告）");

    act(() => input.focus());
    await act(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));

    expect(input).toHaveFocus();
  });
});

describe("検索結果から開いた Markdown エディタ", () => {
  it("相対パスの画像を Markdown の場所から解決し、リンク先の Markdown を同じエディタで開く", async () => {
    const { backend, user } = await renderSearch();
    await user.click(screen.getByRole("button", { name: /Live\(L\)/ }));
    await user.type(screen.getByPlaceholderText("キーワードを入力（例：確定申告）"), "README");

    // 検索は入力から 800ms 待って実行される。並列実行で遅くなっても落ちないよう長めに待つ
    const result = await screen.findByText("README.md", {}, { timeout: 8000 });
    await user.dblClick(result);
    await waitFor(() => expect(screen.getByTitle("Markdown編集: README.md")).toBeInTheDocument());

    const image = document.querySelector<HTMLImageElement>(".markdown-editor-preview img");
    expect(image?.getAttribute("src")).toContain(encodeURIComponent("/root/guide/img/fig.png"));

    await user.click(screen.getByRole("link", { name: "API の説明" }));
    await waitFor(() => expect(screen.getByTitle("Markdown編集: API_GUIDE.md")).toBeInTheDocument());
    expect(openSmartCalls(backend).at(-1)).toEqual({ path: "/root/guide/API_GUIDE.md", prefer_embedded: true });

    await user.click(screen.getByRole("button", { name: "前のファイルに戻る" }));
    await waitFor(() => expect(screen.getByTitle("Markdown編集: README.md")).toBeInTheDocument());
  }, 20000);
});
