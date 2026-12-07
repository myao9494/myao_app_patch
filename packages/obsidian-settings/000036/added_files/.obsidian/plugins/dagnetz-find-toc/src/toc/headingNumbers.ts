/**
 * 見出しの手書きの番号（`## 1. 概要`、`### 1.2 詳細` など）を取り除く。Obsidian に依存しない純粋関数。
 *
 * 1. 対象は見出しの行だけ（フロントマター・コードブロックの中は除く。parseHeadings と同じ判断）。本文の番号付きリストは変えない。
 * 2. 番号の形
 *    - 区切りの付いた番号: `1.` `1．` `1)` `1）` `1.2.` `1-2.` など（区切りの後の空白は無くてもよい: `## 1.概要`）
 *    - 区切りの無い階層の番号: `1.2` `1.2.3`（後ろに空白が必要。`## 1.2 詳細`）
 *    - 数字は半角・全角。番号の後の空白（半角・全角）もまとめて取り除く。
 * 3. 番号だけの見出し（`## 1.`）、区切りも階層も無い数字（`## 2026 年度`）、小数のように見える数字の後に空白が無いもの（`## 1.5倍`）は変えない。
 * 4. `#` と見出しの本文の間の空白は1つにそろえる（`##  1. 概要` → `## 概要`）。
 */
import { parseHeadings } from "./headings";

export interface HeadingNumberEdit {
  /** 本文中の位置（取り除く範囲） */
  from: number;
  to: number;
  /** 0 始まりの行番号 */
  line: number;
  /** 取り除く番号（表示用） */
  number: string;
}

const DIGITS = "[0-9０-９]+";
const SEP = "[.．\\-－]";
/** 見出しの記号（#）と、その後の空白、番号、番号の後の空白 */
const HEADING_NUMBER_RE = new RegExp(
  `^( {0,3}#{1,6}[ \\t]+)(` +
    // 区切りの付いた番号: 1. / 1.2. / 1) / 1-2.（区切りの直後が数字なら小数・階層の途中とみなす）
    `${DIGITS}(?:${SEP}${DIGITS})*[.．)）](?![0-9０-９])` +
    `|` +
    // 区切りの無い階層の番号: 1.2 / 1.2.3（後ろに空白が必要）
    `${DIGITS}(?:${SEP}${DIGITS})+(?=[ \\t　])` +
    `)([ \\t　]*)(?=\\S)`,
);

/** 見出しの行から、取り除く番号の範囲（行の中の位置）を求める。番号が無ければ null */
export function findHeadingNumberInLine(line: string): { from: number; to: number; number: string } | null {
  const m = HEADING_NUMBER_RE.exec(line);
  if (!m) return null;
  const marks = m[1];
  // 見出しの本文が番号の後に残ること（`## 1.` だけの見出しは変えない）
  const rest = line.slice(m[0].length);
  if (!/\S/.test(rest.replace(/[ \t]+#+[ \t]*$/, ""))) return null;
  // # の後の空白を1つにそろえる（# と空白1つは残す）
  const keep = marks.replace(/[ \t]+$/, "").length + 1;
  return { from: keep, to: m[0].length, number: m[2] };
}

/** ノートの本文から、見出しの手書きの番号を取り除く範囲を求める（本文の順） */
export function findHeadingNumberEdits(text: string): HeadingNumberEdit[] {
  const lines = text.split("\n");
  const edits: HeadingNumberEdit[] = [];
  for (const heading of parseHeadings(text)) {
    const line = lines[heading.line].replace(/\r$/, "");
    const found = findHeadingNumberInLine(line);
    if (!found) continue;
    edits.push({ from: heading.from + found.from, to: heading.from + found.to, line: heading.line, number: found.number });
  }
  return edits;
}

/** 範囲を取り除いた本文（テスト・確認用） */
export function removeHeadingNumbers(text: string): string {
  let result = text;
  for (const edit of [...findHeadingNumberEdits(text)].reverse()) {
    result = result.slice(0, edit.from) + result.slice(edit.to);
  }
  return result;
}
