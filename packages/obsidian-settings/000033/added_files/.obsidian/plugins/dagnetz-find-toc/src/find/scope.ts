import type { TextRange } from "./searchQuery";

function lineRange(text: string, pos: number): TextRange {
  const start = text.lastIndexOf("\n", pos - 1) + 1;
  const nl = text.indexOf("\n", pos);
  return { from: start, to: nl < 0 ? text.length : nl };
}

/** 「選択範囲内」をオンにしたときの検索範囲 */
export function selectionScopes(
  selections: TextRange[],
  text: string,
  currentMatch: TextRange | null,
): TextRange[] {
  const scopes: TextRange[] = [];
  for (const sel of selections) {
    if (sel.to <= sel.from) continue;
    if (currentMatch && sel.from === currentMatch.from && sel.to === currentMatch.to) continue;
    let to = sel.to;
    const multiLine = text.slice(sel.from, sel.to).includes("\n");
    if (multiLine && text[to - 1] === "\n") to--;
    scopes.push({ from: sel.from, to });
  }
  if (scopes.length > 0) return scopes;
  const head = selections[0]?.from ?? 0;
  return [lineRange(text, head)];
}
