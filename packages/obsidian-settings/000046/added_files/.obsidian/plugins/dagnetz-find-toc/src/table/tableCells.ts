/**
 * 編集画面の表（ライブプレビュー）の中の一致を、表の行・列へ対応させる。Obsidian に依存しない純粋関数。
 *
 * - 編集画面の表は1つの部品として描かれ、ソースに付けた色も位置も見えないため、画面のセルを探すのに使う
 * - 行 0 は見出しの行。区切りの行（|---|）は画面に無いので、行 1 はソースの見出しの2行下
 */
import type { Text } from "@codemirror/state";
import type { TextRange } from "../find/searchQuery";

export interface TableLocation {
  row: number;
  col: number;
  /** セルの文字の範囲（前後の空白は除く。ノートの先頭からの位置） */
  cell: TextRange;
}

/** 表の1行をセルに分ける。`\|` は区切りにしない（`\\|` は区切り） */
export function splitTableRow(line: string): TextRange[] {
  const end = line.trimEnd().length;
  let start = line.length - line.trimStart().length;
  if (line[start] === "|") start++;
  const cells: TextRange[] = [];
  const push = (from: number, to: number): void => {
    while (from < to && /\s/.test(line[from])) from++;
    while (to > from && /\s/.test(line[to - 1])) to--;
    cells.push({ from, to });
  };
  for (let i = start; i < end; i++) {
    if (line[i] === "\\") i++;
    else if (line[i] === "|") {
      push(start, i);
      start = i + 1;
    }
  }
  if (start < end) push(start, end);
  return cells;
}

export function isDelimiterRow(line: string): boolean {
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(line.slice(c.from, c.to)));
}

/**
 * 一致のあるセルを求める。表の外・区切りの行なら null。
 * @param headerLine 見出しの行の行番号（1 始まり）
 * @param rowCount 画面の表の行数（見出しを含む）
 */
export function locateInTable(doc: Text, headerLine: number, rowCount: number, match: TextRange): TableLocation | null {
  const line = doc.lineAt(match.from);
  const offset = line.number - headerLine;
  if (offset < 0 || offset === 1) return null;
  const row = offset === 0 ? 0 : offset - 1;
  if (row >= rowCount) return null;
  const cells = splitTableRow(line.text);
  if (cells.length === 0) return null;
  const inLine = match.from - line.from;
  const found = cells.findIndex((c) => inLine <= c.to);
  const col = found >= 0 ? found : cells.length - 1;
  return { row, col, cell: { from: line.from + cells[col].from, to: line.from + cells[col].to } };
}

/**
 * セルのソースの中の一致が、表示された文字の中の何番目の一致か。
 * 記号やリンク先の中の一致は表示されないため、数が違うときは -1（セル全体で示す）
 */
export function renderedMatchIndex(sourceMatches: TextRange[], renderedCount: number, match: TextRange): number {
  if (sourceMatches.length !== renderedCount) return -1;
  return sourceMatches.findIndex((m) => m.from === match.from && m.to === match.to);
}
