/**
 * 検索パネル（F キー）の検索。VS Code の検索と同じく、大文字小文字の区別・単語単位・正規表現を切り替えられる。
 *
 * - すべてのタスクの名前から探す（ツールバーの絞り込みや行の開け閉めには関係しない）。
 *   語が数字だけなら、そのIDのタスクも見つける。
 * - 結果は主の親ごとにまとめ、タスクリストの並び（主の親をたどった順）に並べる。
 */
import type { Task } from '../../types/gantt';
import type { OccurrenceTree } from './rowModel';

export interface SearchOptions {
  matchCase: boolean;
  wholeWord: boolean;
  regex: boolean;
}

/** 名前の中で一致した所（[始まり, 終わり)） */
export type MatchRange = readonly [number, number];

export interface SearchHit {
  task: Task;
  ranges: MatchRange[];
}

export interface SearchGroup {
  /** 主の親のID（最上位は 0） */
  parentId: number;
  /** 主の親までの道筋（最上位から。最上位のグループは空） */
  path: Task[];
  hits: SearchHit[];
}

export interface SearchResult {
  groups: SearchGroup[];
  /** 見つかったタスクの数 */
  count: number;
  /** 正規表現が正しくないときの知らせ */
  error: string | null;
}

/** これより多く見つかったら、表示はここまでにする（重くならないように） */
export const MAX_SEARCH_HITS = 500;

const EMPTY_RESULT: SearchResult = { groups: [], count: 0, error: null };

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 検索語から正規表現を作る（正しくなければエラーの文） */
export function buildSearchPattern(query: string, options: SearchOptions): RegExp | string {
  const source = options.regex ? query : escapeRegExp(query);
  // 単語単位: 前後が英数字・アンダースコアでないこと（日本語の文の中でも使えるよう \b ではなく前後を見る）
  const wrapped = options.wholeWord ? `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])` : source;
  try {
    return new RegExp(wrapped, `gu${options.matchCase ? '' : 'i'}`);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** 名前の中の一致した所 */
export function findRanges(text: string, pattern: RegExp): MatchRange[] {
  const ranges: MatchRange[] = [];
  pattern.lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (match[0].length === 0) continue; // 空の一致（^ など）は印を付けない
    ranges.push([start, start + match[0].length]);
  }
  return ranges;
}

/** タスクリストの並び（主の親をたどった順）での順位 */
function treeOrder(tree: OccurrenceTree): Map<number, number> {
  const order = new Map<number, number>();
  const visit = (parentId: number) => {
    for (const entry of tree.children.get(parentId) ?? []) {
      if (order.has(entry.task.id)) continue;
      order.set(entry.task.id, order.size);
      visit(entry.task.id);
    }
  };
  visit(0);
  // 親が見つからない（壊れた）タスクも末尾に並べる
  for (const id of tree.taskMap.keys()) if (!order.has(id)) order.set(id, order.size);
  return order;
}

function pathOf(parentId: number, taskMap: ReadonlyMap<number, Task>): Task[] {
  const path: Task[] = [];
  const seen = new Set<number>();
  let current = taskMap.get(parentId);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    path.unshift(current);
    current = current.parent ? taskMap.get(current.parent) : undefined;
  }
  return path;
}

export function searchTasks(tree: OccurrenceTree, query: string, options: SearchOptions): SearchResult {
  if (!query.trim()) return EMPTY_RESULT;
  const pattern = buildSearchPattern(query, options);
  if (typeof pattern === 'string') return { ...EMPTY_RESULT, error: pattern };
  const idQuery = /^\s*\d+\s*$/.test(query) ? Number(query) : null;

  const hits: SearchHit[] = [];
  for (const task of tree.taskMap.values()) {
    const ranges = findRanges(task.text ?? '', pattern);
    if (ranges.length > 0 || task.id === idQuery) hits.push({ task, ranges });
  }
  const order = treeOrder(tree);
  hits.sort((a, b) => (order.get(a.task.id) ?? 0) - (order.get(b.task.id) ?? 0));
  const shown = hits.slice(0, MAX_SEARCH_HITS);

  const groups: SearchGroup[] = [];
  const groupByParent = new Map<number, SearchGroup>();
  for (const hit of shown) {
    const parentId = hit.task.parent && tree.taskMap.has(hit.task.parent) ? hit.task.parent : 0;
    let group = groupByParent.get(parentId);
    if (!group) {
      group = { parentId, path: pathOf(parentId, tree.taskMap), hits: [] };
      groupByParent.set(parentId, group);
      groups.push(group);
    }
    group.hits.push(hit);
  }
  return { groups, count: hits.length, error: null };
}
