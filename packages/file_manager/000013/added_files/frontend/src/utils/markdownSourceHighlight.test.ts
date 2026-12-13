/**
 * Markdown エディタ（編集欄）の色分けのテスト
 * - 1行ずつ <div class="md-src-line" data-ln="行番号"> にする（行番号は文字にせず属性で持つ）
 * - 文字はそのまま（幅を変えないよう、色を付ける span で囲むだけ）。HTML はエスケープする
 * - 見出し・リスト・タスク・引用・表・コード・リンク・強調・フロントマターを色分けする
 * - 検索の該当箇所を <mark> で重ねる（色分けの span をまたいでも崩れない）
 * - 目次用に、コードブロックやフロントマターの中を除いた見出しを取り出す
 */
import { describe, expect, it } from "vitest";
import { extractMarkdownHeadings, renderMarkdownSourceLines } from "./markdownSourceHighlight";

const textOf = (html: string) => html.replace(/<[^>]+>/g, "").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&").replaceAll("​", "");

describe("renderMarkdownSourceLines", () => {
  it("1行ずつ行番号つきの行にし、文字は元のまま残す", () => {
    const source = "# 見出し\n\n本文 <b> & **強調**";
    const html = renderMarkdownSourceLines(source);
    expect(html.match(/class="md-src-line"/g)).toHaveLength(3);
    expect(html).toContain('data-ln="1"');
    expect(html).toContain('data-ln="3"');
    expect(textOf(html)).toBe("# 見出し本文 <b> & **強調**");
    expect(html).not.toContain("<b>");
  });

  it("空の行も高さを持つ（ゼロ幅の文字を入れる）", () => {
    expect(renderMarkdownSourceLines("a\n\nb")).toContain('data-ln="2">​</div>');
  });

  it("見出し・リスト・タスク・引用・表を色分けする", () => {
    const html = renderMarkdownSourceLines("## 節\n- [x] 済み\n1. 番号\n> [!note] メモ\n| a | b |\n| --- | --- |");
    expect(html).toMatch(/<span class="md-src-heading md-src-h2"><span class="md-src-mark">##<\/span> 節<\/span>/);
    expect(html).toContain('<span class="md-src-list">-</span>');
    expect(html).toContain('<span class="md-src-task md-src-task-done">[x]</span>');
    expect(html).toContain('<span class="md-src-list">1.</span>');
    expect(html).toContain('<span class="md-src-mark">&gt; </span>');
    expect(html).toContain('<span class="md-src-callout">[!note]</span>');
    expect(html).toContain('<span class="md-src-pipe">|</span>');
    expect(html).toContain('<span class="md-src-mark">| --- | --- |</span>');
  });

  it("インラインのコード・リンク・URL・強調を色分けし、コード内は強調しない", () => {
    const html = renderMarkdownSourceLines("`**x**` と **太字** と [文](a.md) と <https://e.com>");
    expect(html).toContain('<span class="md-src-code-inline">`**x**`</span>');
    expect(html).toContain('<span class="md-src-bold">**太字**</span>');
    expect(html).toContain('<span class="md-src-link">[文](a.md)</span>');
    expect(html).toContain('<span class="md-src-url">&lt;https://e.com&gt;</span>');
  });

  it("コードブロックとフロントマターの中は、見出しやリストとして扱わない", () => {
    const html = renderMarkdownSourceLines("---\ntitle: x\n---\n```\n# コメント\n- a\n```");
    expect(html).toContain('<span class="md-src-meta">title: x</span>');
    expect(html).toContain('<span class="md-src-fence">```</span>');
    expect(html).toContain('<span class="md-src-code"># コメント</span>');
    expect(html).not.toContain("md-src-heading");
    expect(html).not.toContain("md-src-list");
  });

  it("検索の該当箇所を <mark> で重ね、今の該当だけ active にする", () => {
    const source = "**大事** な大事";
    const html = renderMarkdownSourceLines(source, [{ start: 2, end: 4, text: "大事" }, { start: 8, end: 10, text: "大事" }], 1);
    expect(html).toContain('<span class="md-src-bold">**<mark class="md-src-match">大事</mark>**</span>');
    expect(html).toContain('<mark class="md-src-match active">大事</mark>');
    expect(textOf(html)).toBe(source);
  });

  it("行をまたぐ該当箇所も行ごとに分けて重ねる", () => {
    const html = renderMarkdownSourceLines("ab\ncd", [{ start: 1, end: 4, text: "b\nc" }], 0);
    expect(html).toContain('a<mark class="md-src-match active">b</mark>');
    expect(html).toContain('<mark class="md-src-match active">c</mark>d');
  });
});

describe("extractMarkdownHeadings", () => {
  it("見出しの段階・文字・0 始まりの行番号を返す（コードブロック・フロントマターの中は除く）", () => {
    const source = "---\ntitle: x\n---\n# 一\n```\n# 偽物\n```\n## 二 **太字** ##\n本文\n### 三";
    expect(extractMarkdownHeadings(source)).toEqual([
      { level: 1, text: "一", line: 3 },
      { level: 2, text: "二 太字", line: 7 },
      { level: 3, text: "三", line: 9 },
    ]);
  });
});
