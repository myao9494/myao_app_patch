/**
 * 一致の間の移動と件数の表示（VS Code に合わせる）。
 */
import type { TextRange } from "./searchQuery";

/** 選択とちょうど重なる一致の番号。無ければ -1 */
export function currentMatchIndex(matches: TextRange[], selFrom: number, selTo: number): number {
  return matches.findIndex((m) => m.from === selFrom && m.to === selTo);
}

/** 選択の後ろの最初の一致（今の一致は飛ばす）。最後を過ぎたら先頭へ */
export function nextMatchIndex(matches: TextRange[], selFrom: number, selTo: number): number {
  if (matches.length === 0) return -1;
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    if (m.from === selFrom && m.to === selTo) continue;
    if (m.from >= selTo) return i;
  }
  return 0;
}

/** 選択の前の最後の一致。先頭より前なら最後へ */
export function prevMatchIndex(matches: TextRange[], selFrom: number, _selTo: number): number {
  if (matches.length === 0) return -1;
  for (let i = matches.length - 1; i >= 0; i--) {
    if (matches[i].from < selFrom) return i;
  }
  return matches.length - 1;
}

export function formatMatchCount(current: number, total: number, limitHit: boolean): string {
  if (total === 0) return "結果なし";
  const totalLabel = limitHit ? `${total}+` : String(total);
  return `${current >= 0 ? current + 1 : "?"} / ${totalLabel}`;
}
