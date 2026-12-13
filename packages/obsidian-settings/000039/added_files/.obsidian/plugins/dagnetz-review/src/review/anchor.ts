/**
 * コメントの対象（ノートから切り出した文字列）を、今のノートの本文の中で探し直す。
 * ノートは人や AI が書き換えるので、位置ではなく文字列で探す。同じ文字列が複数あるときは、
 * 前に見つかった行に一番近いものを選ぶ。見つからなければ null（パネルに「見つからない」と出す）。
 */

export interface TextRange {
  from: number;
  to: number;
}

/** 文字の位置から行（1始まり） */
export function lineAt(text: string, pos: number): number {
  let line = 1;
  const end = Math.min(pos, text.length);
  for (let i = 0; i < end; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

export function findAnchor(text: string, target: string, hintLine: number): TextRange | null {
  if (!target) return null;
  let best: TextRange | null = null;
  let bestDist = Infinity;
  let from = text.indexOf(target);
  // 行を数え直さないよう、前から順に進めながら行を足していく
  let line = 1;
  let scanned = 0;
  while (from !== -1) {
    for (; scanned < from; scanned++) if (text.charCodeAt(scanned) === 10) line++;
    const dist = Math.abs(line - hintLine);
    if (dist < bestDist) {
      bestDist = dist;
      best = { from, to: from + target.length };
    }
    from = text.indexOf(target, from + 1);
  }
  return best;
}

/** pos より前にある一番近い見出し（`# 概要` の形。フロントマターとコードブロックは見ない） */
export function headingAt(text: string, pos: number): string {
  const lines = text.slice(0, pos).split("\n");
  let inFront = lines[0] === "---";
  let fence: string | null = null;
  let heading = "";
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (inFront) {
      if (i > 0 && (l === "---" || l === "...")) inFront = false;
      continue;
    }
    const f = /^\s*(`{3,}|~{3,})/.exec(l);
    if (f) {
      if (!fence) fence = f[1];
      else if (l.trim().startsWith(fence)) fence = null;
      continue;
    }
    if (fence) continue;
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(l);
    if (h) heading = `${h[1]} ${h[2]}`;
  }
  return heading;
}

/**
 * 行の中から、pos を含む（または一番近い）埋め込み `![[...]]` を探す。
 * 図にコメントを付けるとき、図の要素から本文の埋め込みのリンクを取るのに使う。
 */
export function embedNear(text: string, pos: number, linkpath?: string): TextRange | null {
  const lineStart = text.lastIndexOf("\n", Math.max(0, pos - 1)) + 1;
  let lineEnd = text.indexOf("\n", pos);
  if (lineEnd === -1) lineEnd = text.length;
  const line = text.slice(lineStart, lineEnd);
  let best: TextRange | null = null;
  let bestDist = Infinity;
  for (const m of line.matchAll(/!\[\[([^\]]+)\]\]/g)) {
    if (linkpath && !matchesLink(m[1], linkpath)) continue;
    const from = lineStart + (m.index ?? 0);
    const to = from + m[0].length;
    const dist = pos < from ? from - pos : pos > to ? pos - to : 0;
    if (dist < bestDist) {
      bestDist = dist;
      best = { from, to };
    }
  }
  return best;
}

/** 本文全体から、リンク先が linkpath の埋め込みを探す（閲覧モードや位置が取れないとき） */
export function findEmbed(text: string, linkpath: string, hintLine = 1): TextRange | null {
  let best: TextRange | null = null;
  let bestDist = Infinity;
  for (const m of text.matchAll(/!\[\[([^\]]+)\]\]/g)) {
    if (!matchesLink(m[1], linkpath)) continue;
    const from = m.index ?? 0;
    const dist = Math.abs(lineAt(text, from) - hintLine);
    if (dist < bestDist) {
      bestDist = dist;
      best = { from, to: from + m[0].length };
    }
  }
  return best;
}

/** `図_x.excalidraw|1475` と `図_x.excalidraw` / `01_data/.../図_x.excalidraw.md` が同じ図か */
export function matchesLink(inner: string, linkpath: string): boolean {
  const norm = (s: string) =>
    s
      .split("|")[0]
      .split("#")[0]
      .trim()
      .replace(/\.md$/i, "")
      .split("/")
      .pop() ?? "";
  return norm(inner) !== "" && norm(inner) === norm(linkpath);
}
