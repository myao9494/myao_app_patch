/**
 * ノート内検索（VS Code のエディタ内検索に合わせる）。Obsidian に依存しない純粋関数。
 *
 * - 正規表現は JavaScript の RegExp（フラグ g m u、大文字小文字を区別しないときは i）
 * - 単語単位は VS Code の editor.wordSeparators の既定値で前後を判定する
 * - 選択範囲内は、範囲の文字列を切り出して探す（VS Code と同じく範囲の先頭が ^ の行頭になる）
 */

export interface FindOptions {
  query: string;
  matchCase: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export interface TextRange {
  from: number;
  to: number;
}

export interface FindMatch extends TextRange {
  /** 正規表現のときだけ: [一致全体, $1, $2, ...] */
  groups?: (string | undefined)[];
}

export interface FindResult {
  matches: FindMatch[];
  error: string | null;
  limitHit: boolean;
}

/** VS Code の FindModel の MATCHES_LIMIT と同じ */
export const MATCH_LIMIT = 19999;

/** VS Code の editor.wordSeparators の既定値 */
export const WORD_SEPARATORS = "`~!@#$%^&*()-=+[{]}\\|;:'\",.<>/?";

const SEPARATOR_SET = new Set(WORD_SEPARATORS.split(""));

function isBoundaryChar(ch: string): boolean {
  return SEPARATOR_SET.has(ch) || ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

/** VS Code の escapeRegExpCharacters と同じ（u フラグでも不正にならない文字だけを escape する） */
export function escapeRegExpCharacters(value: string): string {
  return value.replace(/[\\{}*+?|^$.[\]()]/g, "\\$&");
}

export function buildSearchRegExp(options: FindOptions): RegExp {
  const source = options.regex ? options.query : escapeRegExpCharacters(options.query);
  const flags = "gmu" + (options.matchCase ? "" : "i");
  return new RegExp(source, flags);
}

function isWholeWordMatch(text: string, start: number, end: number): boolean {
  const leftOk =
    start === 0 || isBoundaryChar(text[start - 1]) || (end > start && isBoundaryChar(text[start]));
  const rightOk =
    end === text.length || isBoundaryChar(text[end]) || (end > start && isBoundaryChar(text[end - 1]));
  return leftOk && rightOk;
}

function advanceCodePoint(text: string, index: number): number {
  const code = text.charCodeAt(index);
  if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
    const next = text.charCodeAt(index + 1);
    if (next >= 0xdc00 && next <= 0xdfff) return index + 2;
  }
  return index + 1;
}

function collect(
  text: string,
  offset: number,
  re: RegExp,
  options: FindOptions,
  out: FindMatch[],
  limit: number,
): boolean {
  re.lastIndex = 0;
  while (re.lastIndex <= text.length) {
    const m = re.exec(text);
    if (!m) break;
    const start = m.index;
    const end = start + m[0].length;
    if (m[0].length === 0) re.lastIndex = advanceCodePoint(text, start);
    if (options.wholeWord && !isWholeWordMatch(text, start, end)) continue;
    if (out.length >= limit) return true;
    const match: FindMatch = { from: start + offset, to: end + offset };
    if (options.regex) match.groups = Array.from(m);
    out.push(match);
  }
  return false;
}

/** limit は一致の上限（既定は VS Code と同じ 19,999 件。すべて置換では Infinity） */
export function findMatches(
  text: string,
  options: FindOptions,
  scopes?: TextRange[],
  limit: number = MATCH_LIMIT,
): FindResult {
  if (!options.query) return { matches: [], error: null, limitHit: false };
  let re: RegExp;
  try {
    re = buildSearchRegExp(options);
  } catch (e) {
    return { matches: [], error: e instanceof Error ? e.message : String(e), limitHit: false };
  }
  const matches: FindMatch[] = [];
  let limitHit = false;
  if (scopes && scopes.length > 0) {
    const sorted = [...scopes].sort((a, b) => a.from - b.from);
    for (const scope of sorted) {
      if (collect(text.slice(scope.from, scope.to), scope.from, re, options, matches, limit)) {
        limitHit = true;
        break;
      }
    }
  } else {
    limitHit = collect(text, 0, re, options, matches, limit);
  }
  return { matches, error: null, limitHit };
}
