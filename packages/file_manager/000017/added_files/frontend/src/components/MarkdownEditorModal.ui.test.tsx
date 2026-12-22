// @vitest-environment jsdom
/**
 * MarkdownEditorModal の画面操作テスト
 * - Mermaid（```mermaid）をプレビューで図にする。mermaid は重いので、図があるときだけ読み込む
 * - 図にできない文は、元の文とエラーを出す
 * - 上に重なった別の画面（画像プレビューなど）で Esc を押しても、エディタは閉じない（確認も出さない）
 * - リストで Enter を押した直後に打った文字は、カーソル位置に入る（末尾に飛ばない）
 * - 開いたファイルは先頭にカーソルを置く。その前に自分で入力を始めていたら、カーソルを動かさない
 * - 編集欄: 行番号と Markdown の色分けを、テキストエリアの後ろに重ねて出す（検索の該当箇所も）
 * - 目次: 見出しが2つ以上あれば左に出し、押すとその見出しへ移動する。表示は「目次」ボタンで切り替える
 */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const mermaidRender = vi.fn(async (_id: string, source: string) => {
  if (source.includes("壊れた")) throw new Error("Parse error on line 1");
  return { svg: `<svg data-testid="mermaid-svg"><text>${source.length}</text></svg>` };
});
const mermaidInitialize = vi.fn();
vi.mock("mermaid", () => ({ default: { initialize: mermaidInitialize, render: mermaidRender } }));

import { MarkdownEditorModal } from "./MarkdownEditorModal";

// jsdom には要素の scrollTo / scrollIntoView がない
Element.prototype.scrollTo = function scrollTo(this: Element, options?: ScrollToOptions | number) {
  if (typeof options === "object" && options.top !== undefined) this.scrollTop = options.top;
} as Element["scrollTo"];
Element.prototype.scrollIntoView = () => {};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
});

function renderEditor(initialContent: string, overrides: Partial<Parameters<typeof MarkdownEditorModal>[0]> = {}) {
  const onClose = vi.fn();
  const user = userEvent.setup();
  vi.spyOn(window, "confirm").mockReturnValue(false);
  render(
    <MarkdownEditorModal
      isOpen
      onClose={onClose}
      onSave={vi.fn()}
      fileName="note.md"
      filePath="/root/note.md"
      initialContent={initialContent}
      {...overrides}
    />,
  );
  return { onClose, user };
}

describe("開いた直後のカーソル", () => {
  const waitForInitialFocus = () => new Promise((resolve) => setTimeout(resolve, 100));

  it("何もしなければ、入力欄にフォーカスして先頭にカーソルを置く", async () => {
    renderEditor("1 行目\n2 行目");
    const textarea = document.querySelector<HTMLTextAreaElement>(".markdown-editor-textarea")!;

    await waitFor(() => expect(textarea).toHaveFocus());
    expect(textarea.selectionStart).toBe(0);
  });

  it("開いてすぐ自分で打ち始めたら、カーソルを先頭へ戻さない（文字の順番が入れ替わるため）", async () => {
    renderEditor("本文");
    const textarea = document.querySelector<HTMLTextAreaElement>(".markdown-editor-textarea")!;
    textarea.focus();
    textarea.setSelectionRange(2, 2);

    await waitForInitialFocus();

    expect(textarea.selectionStart).toBe(2);
  });

  it("開いてすぐ検索欄を選んだら、フォーカスを奪わない", async () => {
    renderEditor("本文");
    const search = screen.getByPlaceholderText(/検索/);
    search.focus();

    await waitForInitialFocus();

    expect(search).toHaveFocus();
  });

  it("入力欄にいるまま別のファイルに切り替わったら、先頭へ戻す", async () => {
    const props = { isOpen: true, onClose: vi.fn(), onSave: vi.fn(), fileName: "note.md", filePath: "/root/note.md" };
    const { rerender } = render(<MarkdownEditorModal {...props} initialContent="本文" />);
    const textarea = document.querySelector<HTMLTextAreaElement>(".markdown-editor-textarea")!;
    await waitFor(() => expect(textarea).toHaveFocus());

    rerender(<MarkdownEditorModal {...props} initialContent="別のファイルの本文" />);
    textarea.setSelectionRange(5, 5);
    await waitForInitialFocus();

    expect(textarea).toHaveValue("別のファイルの本文");
    expect(textarea.selectionStart).toBe(0);
  });
});

describe("Mermaid の図", () => {
  it("```mermaid を図にし、同じ図は描き直さない", async () => {
    const { user } = renderEditor("```mermaid\ngraph TD\n  A --> B\n```\n\n本文");
    expect(await screen.findByTestId("mermaid-svg")).toBeInTheDocument();
    expect(mermaidRender).toHaveBeenCalledTimes(1);

    // 図と関係のない所を書き換えても、同じ図はキャッシュから出す
    await user.type(screen.getByDisplayValue(/本文/), "を追記");
    await waitFor(() => expect(document.querySelector(".markdown-editor-preview")).toHaveTextContent("本文を追記"));
    expect(await screen.findByTestId("mermaid-svg")).toBeInTheDocument();
    expect(mermaidRender).toHaveBeenCalledTimes(1);
  });

  it("内容と関係のない再描画（保存状態の変化など）で、描いた図が消えない", async () => {
    const { user } = renderEditor("```mermaid\ngraph TD\n  A --> B\n```\n\n# 題\n## 節");
    expect(await screen.findByTestId("mermaid-svg")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "目次" }));
    expect(screen.getByTestId("mermaid-svg")).toBeInTheDocument();
  });

  it("図にできない文は、元の文とエラーを表示する", async () => {
    renderEditor("```mermaid\n壊れた図\n```");
    expect(await screen.findByText(/図を描けませんでした/)).toBeInTheDocument();
    expect(document.querySelector(".markdown-mermaid-source")).toHaveTextContent("壊れた図");
  });

  it("図がなければ mermaid を読み込まない", async () => {
    renderEditor("# 図なし");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mermaidInitialize).not.toHaveBeenCalled();
  });
});

describe("キー操作", () => {
  it("上に重なった別の画面で Esc を押しても、エディタは閉じず確認も出さない", async () => {
    const { onClose, user } = renderEditor("# a");
    await user.type(screen.getByDisplayValue("# a"), "b");
    const overlay = document.createElement("div");
    overlay.tabIndex = -1;
    overlay.className = "image-preview-overlay";
    document.body.appendChild(overlay);
    overlay.focus();

    await user.keyboard("{Escape}");

    expect(window.confirm).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    overlay.remove();
  });

  it("エディタで Esc を押すと、未保存なら確認する", async () => {
    const { onClose, user } = renderEditor("# a");
    await user.type(screen.getByDisplayValue("# a"), "b");
    await user.keyboard("{Escape}");
    expect(window.confirm).toHaveBeenCalledWith("変更を破棄しますか？");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("リストで Enter を押した直後に打った文字は、カーソル位置に入る", async () => {
    const { user } = renderEditor("- a\n\n末尾の段落");
    const textarea = screen.getByDisplayValue(/末尾の段落/) as HTMLTextAreaElement;
    await user.click(textarea);
    textarea.setSelectionRange(3, 3);
    await user.keyboard("{Enter}b");
    expect(textarea.value).toBe("- a\n- b\n\n末尾の段落");
  });
});

describe("元に戻せる書式操作", () => {
  it("Enter でのリスト継続は、ブラウザの元に戻せる入力（insertText）として入れる", async () => {
    const { user } = renderEditor("- a\n\n末尾");
    const textarea = screen.getByDisplayValue(/末尾/) as HTMLTextAreaElement;
    const exec = vi.fn((command: string, _ui?: boolean, value?: string) => {
      const { selectionStart, selectionEnd } = textarea;
      const inserted = command === "insertText" ? value ?? "" : "";
      const next = textarea.value.slice(0, selectionStart) + inserted + textarea.value.slice(selectionEnd);
      // ブラウザと同じく、値を変えて input イベントを出す（React の onChange が走る）
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setter?.call(textarea, next);
      textarea.setSelectionRange(selectionStart + inserted.length, selectionStart + inserted.length);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    });
    Object.defineProperty(document, "execCommand", { configurable: true, value: exec });
    try {
      await user.click(textarea);
      textarea.setSelectionRange(3, 3);
      await user.keyboard("{Enter}b");
      // 差分の取り方で "\n- " と "- \n" のどちらにもなりうる（結果は同じ）
      expect(exec).toHaveBeenCalledWith("insertText", false, expect.stringMatching(/^(\n- |- \n)$/));
      expect(textarea.value).toBe("- a\n- b\n\n末尾");
    } finally {
      Object.defineProperty(document, "execCommand", { configurable: true, value: undefined });
    }
  });
});

describe("編集欄の行番号と色分け", () => {
  it("1行ずつ行番号を付けて色分けし、入力すると描き直す", async () => {
    const { user } = renderEditor("# 題\n\n- 項目");
    const lines = document.querySelectorAll(".md-src-overlay .md-src-line");
    expect([...lines].map((line) => line.getAttribute("data-ln"))).toEqual(["1", "2", "3"]);
    expect(document.querySelector(".md-src-overlay .md-src-h1")).toHaveTextContent("# 題");
    expect(document.querySelector(".md-src-overlay .md-src-list")).toHaveTextContent("-");

    await user.type(screen.getByDisplayValue(/項目/), "\n**強調**");
    await waitFor(() => expect(document.querySelector(".md-src-overlay .md-src-bold")).toHaveTextContent("**強調**"));
  });

  it("検索の該当箇所を編集欄にも重ねて出す", async () => {
    const { user } = renderEditor("りんご と みかん と りんご");
    await user.type(screen.getByPlaceholderText(/検索/), "りんご");
    await waitFor(() => expect(document.querySelectorAll(".md-src-overlay .md-src-match")).toHaveLength(2));
    expect(document.querySelector(".md-src-overlay .md-src-match.active")).toHaveTextContent("りんご");
    // Split では今の該当は編集欄だけで示す（プレビューと番号がずれて別の所を指さないように）
    expect(document.querySelectorAll(".markdown-editor-preview .md-search-highlight")).toHaveLength(2);
    expect(document.querySelector(".markdown-editor-preview .md-search-highlight.active")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Preview" }));
    await waitFor(() => expect(document.querySelector(".markdown-editor-preview .md-search-highlight.active")).toBeInTheDocument());
  });
});

describe("目次", () => {
  const doc = "# 題\n\n本文\n\n## 使い方\n\n手順\n\n```\n# コードの中\n```\n\n## 注意 **大事**";

  it("見出しを目次に並べる（コードブロックの中は除く）", () => {
    renderEditor(doc);
    const outline = screen.getByRole("navigation", { name: "目次" });
    expect(within(outline).getAllByRole("button").map((b) => b.textContent)).toEqual(["題", "使い方", "注意 大事"]);
  });

  it("見出しが1つ以下なら目次を出さない", () => {
    renderEditor("# 題だけ\n本文");
    expect(screen.queryByRole("navigation", { name: "目次" })).not.toBeInTheDocument();
  });

  it("Split 表示で押すと、カーソルをその見出しの行へ移し、今の見出しとして示す", async () => {
    const { user } = renderEditor(doc);
    const outline = screen.getByRole("navigation", { name: "目次" });
    await user.click(within(outline).getByRole("button", { name: "使い方" }));
    const textarea = screen.getByDisplayValue(/本文/) as HTMLTextAreaElement;
    expect(textarea.selectionStart).toBe(doc.indexOf("## 使い方"));
    expect(within(outline).getByRole("button", { name: "使い方" })).toHaveAttribute("aria-current", "true");
  });

  it("Preview 表示で押すと、プレビューのその見出しへ移動して目立たせる", async () => {
    const { user } = renderEditor(doc);
    await user.click(screen.getByRole("button", { name: "Preview" }));
    const outline = screen.getByRole("navigation", { name: "目次" });
    await user.click(within(outline).getByRole("button", { name: "注意 大事" }));
    const heading = document.querySelector(".markdown-editor-preview h2:last-of-type");
    expect(heading).toHaveClass("md-outline-target");
  });

  it("「目次」ボタンで隠し、次に開いたときも隠したままにする", async () => {
    const { user } = renderEditor(doc);
    const toggle = screen.getByRole("button", { name: "目次" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    await user.click(toggle);
    expect(screen.queryByRole("navigation", { name: "目次" })).not.toBeInTheDocument();
    expect(localStorage.getItem("markdownEditor.outline")).toBe("false");
    cleanup();
    renderEditor(doc);
    expect(screen.queryByRole("navigation", { name: "目次" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "目次" }));
    expect(screen.getByRole("navigation", { name: "目次" })).toBeInTheDocument();
  });
});
