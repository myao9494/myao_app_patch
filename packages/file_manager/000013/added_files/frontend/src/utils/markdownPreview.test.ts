/**
 * Markdownプレビュー描画のテスト
 * Obsidian風プレビューで必要な基本構文と安全なエスケープを検証する
 */
import { describe, expect, it } from "vitest";

import { renderMarkdownToHtml } from "./markdownPreview";

describe("renderMarkdownToHtml", () => {
  it("renders headings, paragraphs, emphasis and links", () => {
    const html = renderMarkdownToHtml("# Title\n\nHello **world** and [site](https://example.com).");

    expect(html).toMatch(/<h1[^>]*>Title<\/h1>/);
    expect(html).toMatch(/<p[^>]*>Hello <strong>world<\/strong> and <a href="https:\/\/example.com"/);
  });

  it("renders task lists and unordered lists", () => {
    const html = renderMarkdownToHtml("- [ ] todo\n- [x] done\n- plain");

    expect(html).toContain("contains-task-list");
    expect(html).toContain("type=\"checkbox\"");
    expect(html).toContain("data-task-line=\"0\"");
    expect(html).toMatch(/<li[^>]*>plain<\/li>/);
  });

  it("renders fenced code blocks and inline code safely", () => {
    const html = renderMarkdownToHtml("```ts\nconst value = 1 < 2;\n```\n\nUse `code`.");

    expect(html).toContain("markdown-code-block");
    expect(html).toContain('data-language="ts"');
    expect(html).toContain("const value = 1 &lt; 2;");
    expect(html).toContain("<code>code</code>");
  });

  it("renders callouts and wikilinks", () => {
    const html = renderMarkdownToHtml("> [!note] Memo\n> body\n\nSee [[Daily Note|today]].");

    expect(html).toContain("markdown-callout");
    expect(html).toContain("markdown-callout-title");
    expect(html).toContain("<span class=\"markdown-wikilink\" data-target=\"Daily Note\">today</span>");
    expect(html).toContain("body");
  });

  it("escapes raw html to avoid injection", () => {
    const html = renderMarkdownToHtml("<script>alert(1)</script>");

    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
  });

  describe("image rendering", () => {
    it("renders markdown image with relative path using baseDir", () => {
      const markdown = "eratl\n\n![alt text](image.png)";
      const html = renderMarkdownToHtml(markdown, {
        baseDir: "/Users/mine/000_work/temp/test",
      });

      expect(html).toContain('<img ');
      expect(html).toContain('src="/api/view-image?path=%2FUsers%2Fmine%2F000_work%2Ftemp%2Ftest%2Fimage.png"');
      expect(html).toContain('alt="alt text"');
      expect(html).toContain('class="markdown-preview-image"');
    });

    it("renders markdown image with ./ relative path", () => {
      const markdown = "![photo](./images/pic.png)";
      const html = renderMarkdownToHtml(markdown, {
        baseDir: "/Users/mine/projects",
      });

      expect(html).toContain('src="/api/view-image?path=%2FUsers%2Fmine%2Fprojects%2Fimages%2Fpic.png"');
      expect(html).toContain('alt="photo"');
    });

    it("renders markdown image with external http/https URL as-is", () => {
      const markdown = "![web logo](https://example.com/logo.png)";
      const html = renderMarkdownToHtml(markdown, {
        baseDir: "/Users/mine/projects",
      });

      expect(html).toContain('src="https://example.com/logo.png"');
      expect(html).toContain('alt="web logo"');
    });

    it("renders markdown image with data URI as-is", () => {
      const markdown = "![pixel](data:image/png;base64,iVBORw0KGgo=)";
      const html = renderMarkdownToHtml(markdown);

      expect(html).toContain('src="data:image/png;base64,iVBORw0KGgo="');
      expect(html).toContain('alt="pixel"');
    });

    it("renders Obsidian style image embed ![[image.png]]", () => {
      const markdown = "![[diagram.png]]";
      const html = renderMarkdownToHtml(markdown, {
        baseDir: "/Users/mine/docs",
      });

      expect(html).toContain('<img ');
      expect(html).toContain('src="/api/view-image?path=%2FUsers%2Fmine%2Fdocs%2Fdiagram.png"');
      expect(html).toContain('alt="diagram.png"');
    });

    it("renders Obsidian style image embed with width ![[image.png|300]]", () => {
      const markdown = "![[diagram.png|300]]";
      const html = renderMarkdownToHtml(markdown, {
        baseDir: "/Users/mine/docs",
      });

      expect(html).toContain('<img ');
      expect(html).toContain('width="300"');
    });

    it("renders markdown image with title attribute", () => {
      const markdown = '![alt](image.png "Image Title")';
      const html = renderMarkdownToHtml(markdown, {
        baseDir: "/Users/mine/docs",
      });

      expect(html).toContain('title="Image Title"');
    });
  });
});


describe("renderMarkdownToHtml: ハング防止", () => {
  it("```の後ろに日本語が続いてもハングせずコードブロックになる", () => {
    const html = renderMarkdownToHtml("```例文\n改行\nfujiii<>fuji@ddd.co.jp>\n```");
    expect(html).toContain("<pre");
    expect(html).toContain("fujiii&lt;&gt;fuji@ddd.co.jp&gt;");
  });

  it("閉じていない```でもハングしない", () => {
    expect(renderMarkdownToHtml("```例文\nabc")).toContain("abc");
  });

  it("どんな行頭の記号でも必ず処理が進む", () => {
    expect(renderMarkdownToHtml("a\n```\n```x\n#\n-\n>")).toBeTypeOf("string");
  });
});


describe("renderMarkdownToHtml: GFM と CommonMark の構文", () => {
  const TABLE = [
    "| ログイン | パスワード | 役割 |",
    "| :--- | :---: | ---: |",
    "| `admin` | `admin` | **管理者** |",
    "| taro | testpass123 | 開発者 |",
  ].join("\n");

  it("表を <table> にし、見出し・本文・揃え・セル内の装飾を描画する", () => {
    const html = renderMarkdownToHtml(TABLE);

    expect(html).toContain("<table");
    expect(html).toMatch(/<th[^>]*style="text-align:left"[^>]*>ログイン<\/th>/);
    expect(html).toMatch(/<th[^>]*style="text-align:center"[^>]*>パスワード<\/th>/);
    expect(html).toMatch(/<td[^>]*style="text-align:right"[^>]*><strong>管理者<\/strong><\/td>/);
    expect(html).toContain("<code>admin</code>");
    expect(html).not.toContain("| ---");
  });

  it("横に長い表がはみ出さないよう、スクロールできる枠で包む", () => {
    expect(renderMarkdownToHtml(TABLE)).toMatch(/<div class="markdown-table-wrapper"[^>]*><table/);
  });

  it("番号付きリストを <ol> にする", () => {
    const html = renderMarkdownToHtml("1. 一つ目\n2. 二つ目");
    expect(html).toContain("<ol");
    expect(html).toMatch(/<li[^>]*>一つ目<\/li>/);
  });

  it("見出しの大きさを段階ごとに分ける（h1〜h3）", () => {
    const html = renderMarkdownToHtml("# A\n## B\n### C");
    expect(html).toMatch(/<h1[^>]*>A<\/h1>/);
    expect(html).toMatch(/<h2[^>]*>B<\/h2>/);
    expect(html).toMatch(/<h3[^>]*>C<\/h3>/);
  });

  it("見出しに GitHub と同じ規則でリンク用の id を付ける（同じ見出しは -1 を付ける）", () => {
    const html = renderMarkdownToHtml("## はじめに（clone したあと）\n## Setup\n## Setup");
    expect(html).toMatch(/<h2[^>]*id="はじめにclone-したあと"/);
    expect(html).toMatch(/<h2[^>]*id="setup"/);
    expect(html).toMatch(/<h2[^>]*id="setup-1"/);
  });

  it("先頭の YAML フロントマターは見出しにせず、そのまま表示する", () => {
    const html = renderMarkdownToHtml("---\ntitle: メモ\n---\n本文");
    expect(html).toContain('<pre class="markdown-frontmatter"');
    expect(html).toContain("title: メモ");
    expect(html).not.toContain("<h2");
  });

  it("<URL> 形式と、行の中の http(s) の URL をリンクにする", () => {
    const html = renderMarkdownToHtml("URL: <http://127.0.0.1:3000>（この Mac から）\n\n詳細 https://example.com/a を見る");
    expect(html).toContain('<a href="http://127.0.0.1:3000" target="_blank" rel="noreferrer">http://127.0.0.1:3000</a>');
    expect(html).toContain('<a href="https://example.com/a" target="_blank" rel="noreferrer">');
  });

  it("相対パスのリンクは、Markdown の場所から解決したパスを持つローカルリンクにする", () => {
    const html = renderMarkdownToHtml("[API_GUIDE.md](API_GUIDE.md) と [設定](../conf/設定.md#手順)", {
      baseDir: "/Users/mine/redmine_test",
    });
    expect(html).toContain('class="markdown-local-link"');
    expect(html).toContain('data-local-path="/Users/mine/redmine_test/API_GUIDE.md"');
    expect(html).toContain('data-local-path="/Users/mine/conf/設定.md"');
    expect(html).toContain(">API_GUIDE.md</a>");
  });

  it("# だけのリンクはページ内リンクにする", () => {
    expect(renderMarkdownToHtml("[上へ](#はじめに)")).toContain('href="#はじめに"');
  });

  it("javascript: のリンクは作らない", () => {
    const html = renderMarkdownToHtml("[x](javascript:alert(1))");
    expect(html).not.toMatch(/href="javascript:/i);
    expect(html).not.toContain("<a");
  });

  it("インラインコードの中の ** は太字にしない", () => {
    expect(renderMarkdownToHtml("`**raw**` と **bold**")).toContain("<code>**raw**</code> と <strong>bold</strong>");
  });

  it("段落の中の改行は <br> にする（Obsidian と同じ）", () => {
    expect(renderMarkdownToHtml("一行目\n二行目")).toMatch(/一行目<br\s*\/?>\n?二行目/);
  });

  it("==ハイライト== を <mark> にする", () => {
    expect(renderMarkdownToHtml("ここは ==大事== です")).toContain("<mark>大事</mark>");
  });

  it("画像以外の Obsidian 埋め込みはカードにする", () => {
    expect(renderMarkdownToHtml("![[メモ.md]]")).toContain('<div class="markdown-embed-card" data-target="メモ.md">');
  });

  it("コールアウトの本文の Markdown も描画する", () => {
    const html = renderMarkdownToHtml("> [!warning] 注意\n> **消さない**こと");
    expect(html).toContain("markdown-callout-warning");
    expect(html).toContain("<strong>消さない</strong>");
  });
});

describe("renderMarkdownToHtml: 元の行番号（スクロール同期用）", () => {
  it("ブロック要素に 0 始まりの元の行番号 data-source-line を付ける", () => {
    const md = ["# 見出し", "", "段落", "", "| a | b |", "| - | - |", "| 1 | 2 |", "", "```", "code", "```"].join("\n");
    const html = renderMarkdownToHtml(md);
    expect(html).toMatch(/<h1[^>]*data-source-line="0"/);
    expect(html).toMatch(/<p[^>]*data-source-line="2"/);
    expect(html).toMatch(/<div class="markdown-table-wrapper" data-source-line="4"/);
    expect(html).toMatch(/<pre[^>]*data-source-line="8"/);
  });

  it("後ろのリストのチェックボックスにも正しい行番号を付ける", () => {
    const html = renderMarkdownToHtml("# T\n\n- [ ] a\n  - [x] b\n\n1. [ ] c");
    expect(html).toContain('data-task-line="2"');
    expect(html).toContain('data-task-line="3"');
    expect(html).toMatch(/data-task-line="3"[^>]*checked/);
    expect(html).toContain('data-task-line="5"');
  });
});

describe("renderMarkdownToHtml: Mermaid", () => {
  it("```mermaid はコードブロックにせず、図にするための枠に元の文を入れる", () => {
    const html = renderMarkdownToHtml("段落\n\n```mermaid\ngraph TD\n  A --> B\n```");
    expect(html).toMatch(/<div class="markdown-mermaid" data-source-line="2"><pre class="markdown-mermaid-source">graph TD\n {2}A --&gt; B<\/pre><\/div>/);
    expect(html).not.toContain("markdown-code-block");
  });
});
