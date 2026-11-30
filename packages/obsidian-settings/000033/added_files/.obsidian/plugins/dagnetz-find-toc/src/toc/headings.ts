/**
 * 目次: 本文から見出しを取り出す。Obsidian に依存しない純粋関数。
 */

export interface Heading {
  level: number;
  /** 表示名（リンク・強調の記号を取り除いたもの） */
  text: string;
  /** 0 始まりの行番号 */
  line: number;
  /** 行頭の本文中の位置 */
  from: number;
}

const HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;

export function headingDisplayText(raw: string): string {
  return raw
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
    .replace(/\[\[([^\]]*)\]\]/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|==|~~)(.+?)\1/g, "$2")
    .replace(/(\*|_)(.+?)\1/g, "$2")
    .replace(/`([^`]*)`/g, "$1")
    .trim();
}

export function parseHeadings(text: string): Heading[] {
  const headings: Heading[] = [];
  const lines = text.split("\n");
  let offset = 0;
  let fence: { char: string; length: number } | null = null;
  let inFrontmatter = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, "");
    const lineStart = offset;
    offset += lines[i].length + 1;

    if (i === 0 && line === "---") {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (line === "---" || line === "...") inFrontmatter = false;
      continue;
    }

    const fenceMatch = FENCE_RE.exec(line);
    if (fence) {
      if (
        fenceMatch &&
        fenceMatch[1][0] === fence.char &&
        fenceMatch[1].length >= fence.length &&
        line.trim() === fenceMatch[1]
      ) {
        fence = null;
      }
      continue;
    }
    if (fenceMatch) {
      fence = { char: fenceMatch[1][0], length: fenceMatch[1].length };
      continue;
    }

    const m = HEADING_RE.exec(line);
    if (!m) continue;
    headings.push({ level: m[1].length, text: headingDisplayText(m[2] ?? ""), line: i, from: lineStart });
  }
  return headings;
}

/** 指定した行より前（その行を含む）で最後の見出しの番号。無ければ -1 */
export function currentHeadingIndex(headings: Heading[], line: number): number {
  let index = -1;
  for (let i = 0; i < headings.length; i++) {
    if (headings[i].line <= line) index = i;
    else break;
  }
  return index;
}

/** 見出しごとに、その見出しから次の見出しまでにある一致の数 */
export function countMatchesPerHeading(headings: Heading[], matchFroms: number[]): number[] {
  const counts = headings.map(() => 0);
  let h = -1;
  for (const from of matchFroms) {
    while (h + 1 < headings.length && headings[h + 1].from <= from) h++;
    if (h >= 0) counts[h]++;
  }
  return counts;
}
