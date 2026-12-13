/**
 * Markdown プレビューの描画（markdown-it を使う）
 * - CommonMark + GFM の表・取り消し線・URL の自動リンク。段落内の改行は <br>（Obsidian と同じ）
 * - 生の HTML は描画せずエスケープする（html: false）。javascript: などのリンクは作らない
 * - ブロック要素に 0 始まりの元の行番号 data-source-line を付ける（左右のスクロール同期に使う）
 * - 見出しに GitHub と同じ規則の id を付ける（[x](#見出し) のページ内リンク用）
 * - 表は横スクロールできる枠 .markdown-table-wrapper で包む
 * - リンク: http(s)/mailto は新しいタブ。# はページ内。それ以外はローカルファイルとして
 *   Markdown の場所から解決したパスを data-local-path に持たせる（クリック時の処理はエディタ側）
 * - Obsidian 拡張: ![[画像|幅]]・![[ノート]] の埋め込み、[[wikilink|表示名]]、==ハイライト==、
 *   > [!type] タイトル のコールアウト、先頭の --- で囲んだ YAML フロントマター
 * - タスクリスト（- [ ] / 1. [x]）はチェックボックスにし、元の行番号を data-task-line に持たせる
 * - ```mermaid は .markdown-mermaid の枠に元の文を入れて出す（図にするのはエディタ側。mermaid は重いので必要なときだけ読み込む）
 */
import MarkdownIt from "markdown-it";
import type { Renderer, StateBlock, StateCore, StateInline, Token } from "markdown-it";
import { getImageViewUrl, isImageFile } from "./imageUtils";
import { isAbsolutePath, resolvePath } from "./pathUtils";

export interface MarkdownPreviewOptions {
  /** 相対パスを解決するための基準ディレクトリ（Markdownファイルの親ディレクトリ） */
  baseDir?: string;
}

interface RenderEnv {
  baseDir?: string;
  /** 見出し id の重複を避けるための使用回数 */
  slugCounts: Map<string, number>;
}

export function resolveMarkdownImageUrl(src: string, baseDir?: string): string {
  if (!src) return "";
  const trimmed = src.trim();

  // 外部URLまたはData URIはそのまま
  if (/^(https?:\/\/|data:image\/)/i.test(trimmed)) {
    return trimmed;
  }

  // <url> 形式の解除（もし存在する場合）
  const cleanSrc = trimmed.replace(/^<([^>]+)>$/, "$1");

  // ローカルパスの解決
  let fullPath = cleanSrc;
  if (baseDir && !isAbsolutePath(cleanSrc)) {
    fullPath = resolvePath(baseDir, cleanSrc);
  }

  return getImageViewUrl(fullPath);
}

/** markdown-it が %XX にしたパスを元の文字に戻す（壊れた % を含むときはそのまま） */
function safeDecode(value: string): string {
  try {
    return decodeURI(value);
  } catch {
    return value;
  }
}

/** GitHub と同じ規則で見出しの id を作る（小文字化・記号を除く・空白を - に） */
export function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

const md = new MarkdownIt({ html: false, linkify: true, breaks: true });
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
const escapeHtml = md.utils.escapeHtml;

// ---- 元の行番号（スクロール同期用） ----
md.core.ruler.push("source_line", (state: StateCore) => {
  for (const token of state.tokens) {
    if (token.map && (token.nesting === 1 || token.type === "fence" || token.type === "code_block" || token.type === "hr")) {
      token.attrSet("data-source-line", String(token.map[0]));
    }
  }
});

// ---- 先頭の YAML フロントマター ----
md.block.ruler.before("hr", "front_matter", (state: StateBlock, startLine: number, endLine: number, silent: boolean) => {
  if (startLine !== 0 || state.blkIndent !== 0) return false;
  const lineText = (line: number) => state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);
  if (lineText(0).trim() !== "---") return false;
  let closeLine = 1;
  while (closeLine < endLine && lineText(closeLine).trim() !== "---") closeLine += 1;
  if (closeLine >= endLine) return false;
  if (silent) return true;
  const token = state.push("front_matter", "pre", 0);
  token.map = [0, closeLine + 1];
  token.content = state.getLines(1, closeLine, 0, false).replace(/\n$/, "");
  token.block = true;
  state.line = closeLine + 1;
  return true;
});

md.renderer.rules.front_matter = (tokens: Token[], idx: number) =>
  `<pre class="markdown-frontmatter" data-source-line="0"><code>${escapeHtml(tokens[idx].content)}</code></pre>\n`;

// ---- コールアウト（> [!type] タイトル） ----
md.core.ruler.after("block", "callout", (state: StateCore) => {
  const tokens = state.tokens;
  for (let i = 0; i < tokens.length - 2; i += 1) {
    if (tokens[i].type !== "blockquote_open" || tokens[i + 1].type !== "paragraph_open" || tokens[i + 2].type !== "inline") {
      continue;
    }
    const inline = tokens[i + 2];
    const [firstLine, ...rest] = inline.content.split("\n");
    const match = firstLine.match(/^\[!([a-zA-Z0-9_-]+)\][+-]?\s*(.*)$/);
    if (!match) continue;

    tokens[i].meta = { calloutType: match[1].toLowerCase(), calloutTitle: match[2] || match[1] };
    // 対応する blockquote_close にも印を付ける
    let depth = 0;
    for (let j = i; j < tokens.length; j += 1) {
      if (tokens[j].type === "blockquote_open") depth += 1;
      if (tokens[j].type === "blockquote_close") {
        depth -= 1;
        if (depth === 0) {
          tokens[j].meta = { calloutType: match[1].toLowerCase() };
          break;
        }
      }
    }
    if (rest.length > 0) {
      inline.content = rest.join("\n");
    } else {
      // タイトルだけのコールアウトは、空の段落を消す
      tokens.splice(i + 1, 3);
    }
  }
});

md.renderer.rules.blockquote_open = (tokens: Token[], idx: number, options, env: RenderEnv, self: Renderer) => {
  const token = tokens[idx];
  const meta = token.meta as { calloutType?: string; calloutTitle?: string } | null;
  if (!meta?.calloutType) return self.renderToken(tokens, idx, options);
  const line = token.attrGet("data-source-line");
  const lineAttr = line !== null ? ` data-source-line="${line}"` : "";
  return `<div class="markdown-callout markdown-callout-${escapeHtml(meta.calloutType)}"${lineAttr}>`
    + `<div class="markdown-callout-title">${md.renderInline(meta.calloutTitle ?? "", env)}</div>`
    + `<div class="markdown-callout-body">`;
};

md.renderer.rules.blockquote_close = (tokens: Token[], idx: number, options, _env, self: Renderer) => {
  const meta = tokens[idx].meta as { calloutType?: string } | null;
  return meta?.calloutType ? "</div></div>\n" : self.renderToken(tokens, idx, options);
};

// ---- タスクリスト ----
md.core.ruler.after("inline", "task_list", (state: StateCore) => {
  const tokens = state.tokens;
  for (let i = 2; i < tokens.length; i += 1) {
    const inline = tokens[i];
    const listItem = tokens[i - 2];
    if (inline.type !== "inline" || tokens[i - 1].type !== "paragraph_open" || listItem.type !== "list_item_open") continue;
    const first = inline.children?.[0];
    const match = first?.type === "text" ? first.content.match(/^\[( |x|X)\](?:\s+|$)/) : null;
    if (!first || !match || !inline.children || !listItem.map) continue;

    const line = listItem.map[0];
    const checked = match[1].toLowerCase() === "x";
    first.content = first.content.slice(match[0].length);
    listItem.attrJoin("class", "task-list-item");
    listItem.attrSet("data-task-line", String(line));

    const open = new state.Token("html_inline", "", 0);
    open.content = `<label><input type="checkbox" data-task-line="${line}"${checked ? " checked" : ""} /><span>`;
    const close = new state.Token("html_inline", "", 0);
    close.content = "</span></label>";
    inline.children.unshift(open);
    inline.children.push(close);

    // 包んでいるリストに印を付ける
    for (let j = i - 3; j >= 0; j -= 1) {
      const candidate = tokens[j];
      if ((candidate.type === "bullet_list_open" || candidate.type === "ordered_list_open") && candidate.level === listItem.level - 1) {
        if (!(candidate.attrGet("class") ?? "").includes("contains-task-list")) candidate.attrJoin("class", "contains-task-list");
        break;
      }
    }
  }
});

// ---- 見出しの id ----
md.core.ruler.after("inline", "heading_ids", (state: StateCore) => {
  const env = state.env as Partial<RenderEnv>;
  const counts = env.slugCounts ?? new Map<string, number>();
  const tokens = state.tokens;
  for (let i = 0; i < tokens.length - 1; i += 1) {
    if (tokens[i].type !== "heading_open") continue;
    const text = (tokens[i + 1].children ?? [])
      .filter((child) => child.type === "text" || child.type === "code_inline")
      .map((child) => child.content)
      .join("");
    const base = slugifyHeading(text);
    if (!base) continue;
    const used = counts.get(base) ?? 0;
    counts.set(base, used + 1);
    tokens[i].attrSet("id", used === 0 ? base : `${base}-${used}`);
  }
});

// ---- ==ハイライト== ----
md.inline.ruler.before("emphasis", "highlight_mark", (state: StateInline, silent: boolean) => {
  const start = state.pos;
  const src = state.src;
  if (src.charCodeAt(start) !== 0x3d || src.charCodeAt(start + 1) !== 0x3d) return false;
  const end = src.indexOf("==", start + 2);
  if (end < 0 || end > state.posMax - 2) return false;
  const inner = src.slice(start + 2, end);
  if (!inner || /^\s|\s$/.test(inner)) return false;
  if (!silent) {
    state.push("mark_open", "mark", 1);
    const oldMax = state.posMax;
    state.pos = start + 2;
    state.posMax = end;
    state.md.inline.tokenize(state);
    state.posMax = oldMax;
    state.push("mark_close", "mark", -1);
  }
  state.pos = end + 2;
  return true;
});

// ---- Obsidian の埋め込み ![[...]] と wikilink [[...]] ----
function parseWikiTarget(state: StateInline, offset: number): { target: string; option?: string; end: number } | null {
  const src = state.src;
  const start = state.pos + offset;
  if (src.charCodeAt(start) !== 0x5b || src.charCodeAt(start + 1) !== 0x5b) return null;
  const close = src.indexOf("]]", start + 2);
  if (close < 0 || close > state.posMax - 2) return null;
  const body = src.slice(start + 2, close);
  if (!body.trim() || body.includes("\n") || body.includes("[")) return null;
  const pipe = body.indexOf("|");
  return pipe >= 0
    ? { target: body.slice(0, pipe).trim(), option: body.slice(pipe + 1).trim(), end: close + 2 }
    : { target: body.trim(), end: close + 2 };
}

md.inline.ruler.before("image", "obsidian_embed", (state: StateInline, silent: boolean) => {
  if (state.src.charCodeAt(state.pos) !== 0x21) return false;
  const parsed = parseWikiTarget(state, 1);
  if (!parsed) return false;
  if (!silent) {
    const token = state.push("obsidian_embed", "", 0);
    token.meta = { target: parsed.target, option: parsed.option };
  }
  state.pos = parsed.end;
  return true;
});

md.inline.ruler.before("link", "wikilink", (state: StateInline, silent: boolean) => {
  const parsed = parseWikiTarget(state, 0);
  if (!parsed) return false;
  if (!silent) {
    const token = state.push("wikilink", "", 0);
    token.meta = { target: parsed.target, option: parsed.option };
  }
  state.pos = parsed.end;
  return true;
});

md.renderer.rules.obsidian_embed = (tokens: Token[], idx: number, _options, env: RenderEnv) => {
  const { target, option } = tokens[idx].meta as { target: string; option?: string };
  if (!isImageFile(target)) {
    return `<div class="markdown-embed-card" data-target="${escapeHtml(target)}">📄 ${escapeHtml(option || target)}</div>`;
  }
  let sizeAttrs = "";
  let alt = target;
  const dimension = option?.match(/^(\d+)(?:x(\d+))?$/);
  if (dimension) {
    sizeAttrs = dimension[2] ? ` width="${dimension[1]}" height="${dimension[2]}"` : ` width="${dimension[1]}"`;
  } else if (option) {
    alt = option;
  }
  const src = resolveMarkdownImageUrl(target, env.baseDir);
  return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" class="markdown-preview-image" loading="lazy"${sizeAttrs} />`;
};

md.renderer.rules.wikilink = (tokens: Token[], idx: number) => {
  const { target, option } = tokens[idx].meta as { target: string; option?: string };
  return `<span class="markdown-wikilink" data-target="${escapeHtml(target)}">${escapeHtml(option || target)}</span>`;
};

// ---- 画像 ----
md.renderer.rules.image = (tokens: Token[], idx: number, options, env: RenderEnv, self: Renderer) => {
  const token = tokens[idx];
  const rawSrc = token.attrGet("src") ?? "";
  const src = resolveMarkdownImageUrl(/^data:/i.test(rawSrc) ? rawSrc : safeDecode(rawSrc), env.baseDir);
  const alt = self.renderInlineAsText(token.children ?? [], options, env);
  const title = token.attrGet("title");
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
  return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${titleAttr} class="markdown-preview-image" loading="lazy" />`;
};

// ---- リンク ----
md.renderer.rules.link_open = (tokens: Token[], idx: number, options, env: RenderEnv, self: Renderer) => {
  const token = tokens[idx];
  const href = token.attrGet("href") ?? "";
  if (/^(https?:|mailto:)/i.test(href)) {
    token.attrSet("target", "_blank");
    token.attrSet("rel", "noreferrer");
  } else if (href.startsWith("#")) {
    token.attrSet("href", safeDecode(href));
  } else if (href) {
    const decoded = safeDecode(href).replace(/[?#].*$/, "");
    const localPath = env.baseDir && !isAbsolutePath(decoded) ? resolvePath(env.baseDir, decoded) : decoded;
    token.attrJoin("class", "markdown-local-link");
    token.attrSet("data-local-path", localPath);
    token.attrSet("title", localPath);
  }
  return self.renderToken(tokens, idx, options);
};

// ---- コードブロック ----
function renderCodeBlock(code: string, language: string, line: string | null): string {
  const escapedLang = escapeHtml(language);
  const className = escapedLang ? ` language-${escapedLang}` : "";
  const dataAttr = escapedLang ? ` data-language="${escapedLang}"` : "";
  const lineAttr = line !== null ? ` data-source-line="${line}"` : "";
  return `<pre class="markdown-code-block${className}"${dataAttr}${lineAttr}><code>${escapeHtml(code.replace(/\n$/, ""))}</code></pre>\n`;
}

md.renderer.rules.fence = (tokens: Token[], idx: number) => {
  const token = tokens[idx];
  const language = token.info.trim().split(/\s+/)[0] ?? "";
  const line = token.attrGet("data-source-line");
  if (language.toLowerCase() === "mermaid") {
    const lineAttr = line !== null ? ` data-source-line="${line}"` : "";
    return `<div class="markdown-mermaid"${lineAttr}><pre class="markdown-mermaid-source">${escapeHtml(token.content.replace(/\n$/, ""))}</pre></div>\n`;
  }
  return renderCodeBlock(token.content, language, line);
};

md.renderer.rules.code_block = (tokens: Token[], idx: number) =>
  renderCodeBlock(tokens[idx].content, "", tokens[idx].attrGet("data-source-line"));

// ---- 表（横スクロールの枠で包む） ----
md.renderer.rules.table_open = (tokens: Token[], idx: number, options, _env, self: Renderer) => {
  const token = tokens[idx];
  const line = token.attrGet("data-source-line");
  const lineAttr = line !== null ? ` data-source-line="${line}"` : "";
  token.attrs = (token.attrs ?? []).filter(([name]) => name !== "data-source-line");
  return `<div class="markdown-table-wrapper"${lineAttr}>${self.renderToken(tokens, idx, options)}`;
};

md.renderer.rules.table_close = (tokens: Token[], idx: number, options, _env, self: Renderer) =>
  `${self.renderToken(tokens, idx, options)}</div>\n`;

export function renderMarkdownToHtml(markdown: string, options?: MarkdownPreviewOptions): string {
  const env: RenderEnv = { baseDir: options?.baseDir, slugCounts: new Map() };
  return md.render(markdown, env).trimEnd();
}
