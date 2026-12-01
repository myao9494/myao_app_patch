/**
 * ノートに貼り付けた Excalidraw の図の中の文字を検索するための、文字の取り出し。Obsidian に依存しない純粋関数。
 *
 * 図の文字は、図のファイルの「## Text Elements」に「文字 ^ID」の形で、空行で区切って書かれている。
 * 図の中で自動で折り返された文字には改行が入っているため、検索の前に normalizeDrawingText で整える。
 */

export interface DrawingTextElement {
  id: string | null;
  text: string;
}

export interface EmbedLink {
  /** リンク先（| と # の後ろを除いたもの） */
  linkpath: string;
  /** 埋め込みの記法の本文中の位置 */
  from: number;
  to: number;
  /** 0 始まりの行番号 */
  line: number;
}

const BLOCK_ID_RE = /\s\^([A-Za-z0-9_-]+)$/;
const NON_DRAWING_EXT_RE = /\.(png|jpe?g|gif|bmp|svg|webp|avif|pdf|mp4|webm|mov|mp3|wav|m4a|ogg|canvas|base|step|stp|obj|stl|fcstd)$/i;

export function parseTextElements(fileText: string): DrawingTextElement[] {
  const lines = fileText.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === "## Text Elements");
  if (start < 0) return [];
  const elements: DrawingTextElement[] = [];
  let chunk: string[] = [];
  const flush = () => {
    const raw = chunk.join("\n").trim();
    chunk = [];
    if (!raw) return;
    const m = BLOCK_ID_RE.exec(raw);
    elements.push(m ? { id: m[1], text: raw.slice(0, m.index) } : { id: null, text: raw });
  };
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^#{1,2} /.test(line) || line.trim() === "%%") break;
    if (line.trim() === "") flush();
    else chunk.push(line);
  }
  flush();
  return elements;
}

/** 全角（日本語など）の文字か */
function isWide(ch: string | undefined): boolean {
  if (!ch) return false;
  const code = ch.codePointAt(0) ?? 0;
  return code >= 0x2e80;
}

/** 折り返しの改行を、両側が全角なら取り除き、それ以外は空白にする */
export function normalizeDrawingText(text: string): string {
  const t = text.replace(/\r\n?/g, "\n");
  let out = "";
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch !== "\n") {
      out += ch;
      continue;
    }
    out += isWide(t[i - 1]) && isWide(t[i + 1]) ? "" : " ";
  }
  return out;
}

const EMBED_RE = /!\[\[([^\]\n]+?)\]\]|!\[[^\]\n]*\]\(([^)\n]+)\)/g;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;

function cleanLinkpath(raw: string, markdownLink: boolean): string {
  let path = raw.trim();
  if (markdownLink) {
    path = path.replace(/^<|>$/g, "");
    try {
      path = decodeURI(path);
    } catch {
      // そのまま使う
    }
  } else {
    path = path.split("|")[0];
  }
  return path.split("#")[0].trim();
}

/** ノートの本文から埋め込み（![[...]] と ![...](...)）を取り出す。画像などの拡張子のものとコードブロックの中は除く */
export function findEmbedLinks(text: string): EmbedLink[] {
  const links: EmbedLink[] = [];
  const lines = text.split("\n");
  let offset = 0;
  let fence: { char: string; length: number } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineStart = offset;
    offset += line.length + 1;
    const fenceMatch = FENCE_RE.exec(line);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence.char && fenceMatch[1].length >= fence.length) fence = null;
      continue;
    }
    if (fenceMatch) {
      fence = { char: fenceMatch[1][0], length: fenceMatch[1].length };
      continue;
    }
    EMBED_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = EMBED_RE.exec(line))) {
      const linkpath = cleanLinkpath(m[1] ?? m[2], m[1] == null);
      if (!linkpath || NON_DRAWING_EXT_RE.test(linkpath) || /^[a-z]+:\/\//i.test(linkpath)) continue;
      links.push({ linkpath, from: lineStart + m.index, to: lineStart + m.index + m[0].length, line: i });
    }
  }
  return links;
}

/** 一覧に出す、一致の前後を含めた短い文字列（前・一致・後に分けたもの） */
export function snippetParts(
  text: string,
  from: number,
  to: number,
  context = 16,
): { before: string; match: string; after: string } {
  const start = Math.max(0, from - context);
  const end = Math.min(text.length, to + context);
  return {
    before: (start > 0 ? "…" : "") + text.slice(start, from),
    match: text.slice(from, to),
    after: text.slice(to, end) + (end < text.length ? "…" : ""),
  };
}
