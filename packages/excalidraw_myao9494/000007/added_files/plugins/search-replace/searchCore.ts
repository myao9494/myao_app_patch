/**
 * 検索・置換の中身（Excalidraw に依存しない純粋な関数）
 *
 * - 検索の対象は図面の文字（付箋の文字・テキスト）。WIP ボードの枠の見出し・人の名前（customData.wip の label / header）は
 *   ボードの部品なので対象にしない
 * - タスクかどうかは、入れ物の四角の customData.wip.kind === 'task' で見分ける（WIP ボードの付箋の目印）。
 *   WIP ボードがなければ、すべて「その他の文字」になるだけで、このプラグインは WIP ボードに依存しない
 * - タスクの見出し（1 行目の #1301 / 未登録）は検索では当たるが、置換では書き換えない
 * - 文字は利用者が書いた元の文字（originalText）を使う（Excalidraw が折り返しで入れた改行を含まない）
 */

export interface SearchOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export type SearchFilter = 'all' | 'task' | 'text';

export interface SceneElementLike {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  version: number;
  versionNonce: number;
  isDeleted?: boolean;
  text?: string;
  originalText?: string;
  containerId?: string | null;
  customData?: Record<string, any> | null;
  link?: string | null;
  boundElements?: readonly { type: string; id: string }[] | null;
  [key: string]: any;
}

export interface SearchTarget {
  /** 文字の要素 */
  textId: string;
  /** 画面で選ぶ・移す要素（付箋なら入れ物の四角、ただの文字ならその文字） */
  rectId: string;
  kind: 'task' | 'text';
  /** タスクの見出し（#1301 / 未登録）。置換では書き換えない */
  heading: string | null;
  text: string;
  /** 誰のどの列か（WIP ボードの枠から。ボードがなければ空） */
  place: string;
  link: string | null;
}

export interface SearchResult extends SearchTarget {
  /** 当たった所（text の中の [始め, 終わり)） */
  ranges: [number, number][];
}

const HEADING = /^(#\d+|未登録)$/;
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 検索の文字と切り替えから正規表現を作る。正しくなければ理由を返す */
export const buildRegex = (query: string, options: SearchOptions): { regex: RegExp | null; error: string | null } => {
  if (!query) return { regex: null, error: null };
  let source = options.regex ? query : escapeRegex(query);
  if (options.wholeWord) {
    // 前後が文字（日本語を含む）・数字・_ でないときだけ当たる
    source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  }
  try {
    return { regex: new RegExp(source, options.caseSensitive ? 'gu' : 'giu'), error: null };
  } catch (error) {
    return { regex: null, error: `正規表現が正しくありません: ${(error as Error).message}` };
  }
};

const wipKind = (el: SceneElementLike | undefined): string | undefined => el?.customData?.wip?.kind;
const centerOf = (el: SceneElementLike) => ({ x: el.x + el.width / 2, y: el.y + el.height / 2 });

/** 図面の中の、検索の対象の文字（上から下、左から右の順） */
export const collectTargets = (elements: readonly SceneElementLike[]): SearchTarget[] => {
  const live = elements.filter((el) => !el.isDeleted);
  const byId = new Map(live.map((el) => [el.id, el]));
  const cells = live.filter((el) => wipKind(el) === 'cell');
  const labelText = (member: string | null) =>
    live.find((el) => el.type === 'text' && wipKind(el) === 'label' && el.customData!.wip.member === member)?.text ?? '';
  const headerText = (column: string) =>
    live.find((el) => el.type === 'text' && wipKind(el) === 'header' && el.customData!.wip.column === column)?.text ?? '';
  const placeOf = (el: SceneElementLike) => {
    if (!cells.length) return '';
    const { x, y } = centerOf(el);
    const cell = cells.find((c) => x >= c.x && x <= c.x + c.width && y >= c.y && y <= c.y + c.height);
    if (!cell) return 'ボードの外';
    const { member, column } = cell.customData!.wip;
    return member === null ? labelText(null) : `${labelText(member)}の ${headerText(column)}`;
  };

  return live
    .filter((el) => el.type === 'text' && wipKind(el) !== 'label' && wipKind(el) !== 'header')
    .map((el) => {
      const container = el.containerId ? byId.get(el.containerId) : undefined;
      const rect = container ?? el;
      const value = el.originalText ?? el.text ?? '';
      const kind: SearchTarget['kind'] = wipKind(container) === 'task' ? 'task' : 'text';
      const firstLine = value.split('\n')[0];
      return {
        textId: el.id,
        rectId: rect.id,
        kind,
        heading: kind === 'task' && HEADING.test(firstLine.trim()) ? firstLine : null,
        text: value,
        place: placeOf(rect),
        link: container?.link ?? el.link ?? null,
        sortY: rect.y,
        sortX: rect.x,
      };
    })
    .sort((a, b) => a.sortY - b.sortY || a.sortX - b.sortX)
    .map(({ sortY: _y, sortX: _x, ...target }) => target);
};

const freshRegex = (regex: RegExp) => new RegExp(regex.source, regex.flags);

/** 当たった所のある対象と、その位置 */
export const findMatches = (targets: readonly SearchTarget[], regex: RegExp, filter: SearchFilter): SearchResult[] =>
  targets
    .filter((target) => filter === 'all' || target.kind === filter)
    .map((target) => ({
      ...target,
      ranges: Array.from(target.text.matchAll(freshRegex(regex)))
        .filter((match) => match[0].length > 0)
        .map((match) => [match.index!, match.index! + match[0].length] as [number, number]),
    }))
    .filter((result) => result.ranges.length > 0);

/**
 * 置換した後の文字。タスクの見出しは書き換えない。
 * 正規表現のときは $1 などの後方参照が使える。ふつうの置換では $ をそのままの文字として扱う
 */
export const replaceText = (target: SearchTarget, regex: RegExp, replacement: string, regexMode: boolean): string => {
  const literal = regexMode ? replacement : replacement.replace(/\$/g, '$$$$');
  const headLength = target.heading !== null ? target.heading.length + 1 : 0;
  const head = target.text.slice(0, headLength);
  return head + target.text.slice(headLength).replace(freshRegex(regex), literal);
};

const randomInt = () => Math.floor(Math.random() * 2 ** 31);

/** 結果の文字を置換した要素の一覧（変わった文字の要素だけ版を上げる） */
export const applyReplacement = (
  elements: readonly SceneElementLike[],
  results: readonly SearchResult[],
  regex: RegExp,
  replacement: string,
  regexMode: boolean,
): { elements: SceneElementLike[]; changedTextIds: string[] } => {
  const next = new Map<string, string>();
  for (const result of results) {
    const replaced = replaceText(result, regex, replacement, regexMode);
    if (replaced !== result.text) next.set(result.textId, replaced);
  }
  return {
    elements: elements.map((el) => {
      const value = next.get(el.id);
      if (value === undefined) return el;
      return { ...el, text: value, originalText: value, version: el.version + 1, versionNonce: randomInt(), updated: Date.now() };
    }),
    changedTextIds: Array.from(next.keys()),
  };
};
