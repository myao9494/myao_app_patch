/**
 * Markdown エディタ（編集欄）の色分けと見出しの取り出し
 * - 編集欄は透明な文字のテキストエリアの後ろに、この HTML を重ねて表示する
 *   （FileEditorModal と同じ方式。日本語入力やショートカットはテキストエリアのまま使える）
 * - 1行ずつ <div class="md-src-line" data-ln="行番号"> にする。行番号は文字にせず属性で持ち、CSS で表示する
 *   （検索で行番号に当たらないように）。空の行はゼロ幅の文字で高さを持たせる
 * - 文字の幅を変えると、重ねた文字とカーソルがずれる。ここでは span で囲むだけにし、CSS でも色・背景だけを変える
 * - 色分け: 見出し・リスト・タスク・引用・コールアウト・表・水平線・コードブロック・フロントマター、
 *   行の中のコード・リンク・URL・強調・ハイライト・取り消し線
 * - 検索の該当箇所を <mark class="md-src-match"> で重ねる（色分けの span をまたいでも、span ごとに分けて囲む）
 * - extractMarkdownHeadings: 目次用に見出しを取り出す（コードブロック・フロントマターの中は除く）
 */
import type { TextMatch } from "./markdownSearch";

interface SourceNode {
  cls?: string;
  children: (SourceNode | string)[];
}

export interface MarkdownHeading {
  level: number;
  text: string;
  /** 0 始まりの行番号 */
  line: number;
}

type LineKind =
  | { kind: "frontmatter" }
  | { kind: "frontmatter-edge" }
  | { kind: "fence" }
  | { kind: "code" }
  | { kind: "text" };

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

/** 各行が、フロントマター・コードブロックの中かを判定する */
function classifyLines(lines: string[]): LineKind[] {
  const kinds: LineKind[] = lines.map(() => ({ kind: "text" }));
  let index = 0;

  if (lines[0]?.trim() === "---") {
    const close = lines.findIndex((line, i) => i > 0 && line.trim() === "---");
    if (close > 0) {
      kinds[0] = { kind: "frontmatter-edge" };
      for (let i = 1; i < close; i += 1) kinds[i] = { kind: "frontmatter" };
      kinds[close] = { kind: "frontmatter-edge" };
      index = close + 1;
    }
  }

  let fence: { char: string; length: number } | null = null;
  for (; index < lines.length; index += 1) {
    const line = lines[index];
    if (fence) {
      const close = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) {
        kinds[index] = { kind: "fence" };
        fence = null;
      } else {
        kinds[index] = { kind: "code" };
      }
      continue;
    }
    const open = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (open) {
      fence = { char: open[1][0], length: open[1].length };
      kinds[index] = { kind: "fence" };
    }
  }
  return kinds;
}

const INLINE_PATTERN = new RegExp(
  [
    "(`+)(?:(?!\\1)[^\\n])+?\\1", // インラインコード
    "!?\\[\\[[^\\]\\n]+\\]\\]", // wikilink・埋め込み
    "!?\\[[^\\]\\n]*\\]\\([^)\\n]*\\)", // リンク・画像
    "<https?:\\/\\/[^>\\s]+>", // <URL>
    "https?:\\/\\/[^\\s<>()]+", // URL
    "\\*\\*(?=\\S)[^*\\n]+?\\*\\*", // 太字
    "__(?=\\S)[^_\\n]+?__",
    "==(?=\\S)[^=\\n]+?==", // ハイライト
    "~~(?=\\S)[^~\\n]+?~~", // 取り消し線
    "\\*(?=[^\\s*])[^*\\n]+?\\*", // 斜体
  ].join("|"),
  "g",
);

function inlineClass(token: string): string {
  if (token.startsWith("`")) return "md-src-code-inline";
  if (token.startsWith("[") || token.startsWith("![")) return "md-src-link";
  if (token.startsWith("<") || token.startsWith("http")) return "md-src-url";
  if (token.startsWith("**") || token.startsWith("__")) return "md-src-bold";
  if (token.startsWith("==")) return "md-src-highlight";
  if (token.startsWith("~~")) return "md-src-strike";
  return "md-src-italic";
}

function inlineNodes(text: string): (SourceNode | string)[] {
  const nodes: (SourceNode | string)[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE_PATTERN)) {
    const index = match.index ?? 0;
    if (index > last) nodes.push(text.slice(last, index));
    nodes.push({ cls: inlineClass(match[0]), children: [match[0]] });
    last = index + match[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/** 表の行: | を区切りの色にし、セルの中は行内の色分けをする（\| は区切りにしない） */
function tableRowNodes(line: string): (SourceNode | string)[] {
  const nodes: (SourceNode | string)[] = [];
  let cell = "";
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === "|" && line[i - 1] !== "\\") {
      if (cell) nodes.push(...inlineNodes(cell));
      cell = "";
      nodes.push({ cls: "md-src-pipe", children: ["|"] });
    } else {
      cell += char;
    }
  }
  if (cell) nodes.push(...inlineNodes(cell));
  return nodes;
}

/** リスト・タスクの記号を色分けし、残りは行内の色分け */
function listOrInlineNodes(text: string): (SourceNode | string)[] {
  const list = text.match(/^(\s*)([-*+]|\d{1,9}[.)])(\s+)(\[[ xX]\](?=\s|$))?/);
  if (!list) return inlineNodes(text);
  const nodes: (SourceNode | string)[] = [];
  if (list[1]) nodes.push(list[1]);
  nodes.push({ cls: "md-src-list", children: [list[2]] }, list[3]);
  if (list[4]) {
    const done = list[4][1].toLowerCase() === "x";
    nodes.push({ cls: done ? "md-src-task md-src-task-done" : "md-src-task", children: [list[4]] });
  }
  nodes.push(...inlineNodes(text.slice(list[0].length)));
  return nodes;
}

function lineNode(line: string, kind: LineKind): SourceNode {
  if (kind.kind === "frontmatter") return { children: [{ cls: "md-src-meta", children: [line] }] };
  if (kind.kind === "frontmatter-edge") return { children: [{ cls: "md-src-mark", children: [line] }] };
  if (kind.kind === "fence") return { children: [{ cls: "md-src-fence", children: [line] }] };
  if (kind.kind === "code") return { children: line ? [{ cls: "md-src-code", children: [line] }] : [] };

  const heading = line.match(/^(\s{0,3})(#{1,6})(?=\s|$)/);
  if (heading) {
    const level = heading[2].length;
    return {
      children: [{
        cls: `md-src-heading md-src-h${level}`,
        children: [heading[1], { cls: "md-src-mark", children: [heading[2]] }, ...inlineNodes(line.slice(heading[0].length))]
          .filter((child) => child !== ""),
      }],
    };
  }

  if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
    return { children: [{ cls: "md-src-mark", children: [line] }] };
  }

  const quote = line.match(/^(\s*(?:>\s?)+)/);
  if (quote) {
    const rest = line.slice(quote[0].length);
    const callout = rest.match(/^\[![\w-]+\][+-]?/);
    const children: (SourceNode | string)[] = [{ cls: "md-src-mark", children: [quote[0]] }];
    if (callout) {
      children.push({ cls: "md-src-callout", children: [callout[0]] }, ...inlineNodes(rest.slice(callout[0].length)));
    } else {
      children.push(...listOrInlineNodes(rest));
    }
    return { children: [{ cls: "md-src-quote", children }] };
  }

  if (/^\s*\|/.test(line)) {
    if (/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(line)) {
      return { children: [{ cls: "md-src-mark", children: [line] }] };
    }
    return { children: tableRowNodes(line) };
  }

  return { children: listOrInlineNodes(line) };
}

interface RenderContext {
  /** 今の文字の、文書の先頭からの位置 */
  pos: number;
  matches: TextMatch[];
  /** 次に見る該当箇所の番号 */
  matchIndex: number;
  activeMatchIndex: number;
}

function renderText(text: string, ctx: RenderContext): string {
  let html = "";
  let i = 0;
  while (i < text.length) {
    const abs = ctx.pos + i;
    while (ctx.matchIndex < ctx.matches.length && ctx.matches[ctx.matchIndex].end <= abs) ctx.matchIndex += 1;
    const match = ctx.matches[ctx.matchIndex];
    if (match && match.start <= abs) {
      const end = Math.min(text.length, match.end - ctx.pos);
      const active = ctx.matchIndex === ctx.activeMatchIndex ? " active" : "";
      html += `<mark class="md-src-match${active}">${escapeHtml(text.slice(i, end))}</mark>`;
      i = end;
    } else {
      const end = match ? Math.min(text.length, match.start - ctx.pos) : text.length;
      html += escapeHtml(text.slice(i, end));
      i = end;
    }
  }
  ctx.pos += text.length;
  return html;
}

function renderNode(node: SourceNode, ctx: RenderContext): string {
  const inner = node.children.map((child) => (typeof child === "string" ? renderText(child, ctx) : renderNode(child, ctx))).join("");
  return node.cls ? `<span class="${node.cls}">${inner}</span>` : inner;
}

/** 編集欄の後ろに重ねる HTML（1行ずつ）。matches は start の順に並んでいること */
export function renderMarkdownSourceLines(text: string, matches: TextMatch[] = [], activeMatchIndex = -1): string {
  const lines = text.split("\n");
  const kinds = classifyLines(lines);
  const ctx: RenderContext = { pos: 0, matches, matchIndex: 0, activeMatchIndex };
  return lines.map((line, index) => {
    const inner = renderNode(lineNode(line, kinds[index]), ctx);
    ctx.pos += 1; // 改行の分
    return `<div class="md-src-line" data-ln="${index + 1}">${inner || "​"}</div>`;
  }).join("");
}

/** 見出しの文字から Markdown の記号を除く（目次の表示用） */
function plainHeadingText(text: string): string {
  return text
    .replace(/\s+#+\s*$/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/(\*\*|__|==|~~|`)/g, "")
    .trim();
}

export function extractMarkdownHeadings(text: string): MarkdownHeading[] {
  const lines = text.split("\n");
  const kinds = classifyLines(lines);
  const headings: MarkdownHeading[] = [];
  lines.forEach((line, index) => {
    if (kinds[index].kind !== "text") return;
    const match = line.match(/^\s{0,3}(#{1,6})\s+(.+)$/);
    if (!match) return;
    const headingText = plainHeadingText(match[2]);
    if (headingText) headings.push({ level: match[1].length, text: headingText, line: index });
  });
  return headings;
}
