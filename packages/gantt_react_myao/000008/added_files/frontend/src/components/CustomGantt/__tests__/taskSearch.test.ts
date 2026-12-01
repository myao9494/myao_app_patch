/**
 * 検索パネルの検索（大文字小文字・単語単位・正規表現、主の親ごとのまとめ）のテスト
 */
import { describe, expect, it } from 'vitest';
import type { Occurrence, Task } from '../../../types/gantt';
import { buildOccurrenceTree } from '../rowModel';
import { searchTasks, type SearchOptions } from '../taskSearch';

function makeTask(id: number, overrides: Partial<Task> = {}): Task {
  return {
    id, text: `T${id}`, start_date: '2026-11-24 00:00:00', end_date: '2026-11-26 00:00:00', duration: 2,
    progress: 0, parent: 0, kind_task: 1, owner_id: 0, sortorder: id, ...overrides,
  };
}

const tasks: Task[] = [
  makeTask(1, { text: '設計', kind_task: 2, sortorder: 0 }),
  makeTask(2, { text: 'Bolt 部品', kind_task: 2, sortorder: 1 }),
  makeTask(3, { text: '図面 bolt', parent: 1, sortorder: 0 }),
  makeTask(4, { text: 'bolts の発注', parent: 2, sortorder: 0 }),
  makeTask(5, { text: '設計レビュー', parent: 1, sortorder: 1 }),
];
const occurrences: Occurrence[] = [
  { id: 1, parent_id: 1, child_id: 3, sortorder: 0, find_no: null, note: null, is_primary: true },
  { id: 2, parent_id: 2, child_id: 4, sortorder: 0, find_no: null, note: null, is_primary: true },
  { id: 3, parent_id: 1, child_id: 5, sortorder: 1, find_no: null, note: null, is_primary: true },
  // 3 は 2 の下にもある（主の親は 1 のまま）
  { id: 4, parent_id: 2, child_id: 3, sortorder: 1, find_no: null, note: null, is_primary: false },
];
const tree = buildOccurrenceTree(tasks, occurrences);
const plain: SearchOptions = { matchCase: false, wholeWord: false, regex: false };
const ids = (query: string, options: Partial<SearchOptions> = {}) =>
  searchTasks(tree, query, { ...plain, ...options }).groups.flatMap((group) => group.hits.map((hit) => hit.task.id));

describe('searchTasks', () => {
  it('ふつうは大文字小文字を区別せず、名前に含むものをタスクリストの並びで探すこと', () => {
    expect(ids('bolt')).toEqual([3, 2, 4]);
    expect(ids('')).toEqual([]);
  });

  it('大文字小文字の区別・単語単位・正規表現を切り替えられること', () => {
    expect(ids('Bolt', { matchCase: true })).toEqual([2]);
    expect(ids('bolt', { wholeWord: true })).toEqual([3, 2]); // bolts は単語として別
    expect(ids('^設計', { regex: true })).toEqual([1, 5]);
    expect(ids('^設計', { regex: false })).toEqual([]);
  });

  it('正規表現が正しくなければ、結果を出さずに知らせること', () => {
    const result = searchTasks(tree, '(', { ...plain, regex: true });
    expect(result.groups).toEqual([]);
    expect(result.error).toBeTruthy();
  });

  it('数字だけの語は、そのIDのタスクも見つけること', () => {
    expect(ids('4')).toEqual([4]);
  });

  it('主の親ごとにまとめ、親までの道筋と一致した所を返すこと', () => {
    const result = searchTasks(tree, 'bolt', plain);
    expect(result.count).toBe(3);
    expect(result.groups.map((group) => [group.parentId, group.path.map((task) => task.id), group.hits.map((hit) => hit.task.id)])).toEqual([
      [1, [1], [3]],
      [0, [], [2]],
      [2, [2], [4]],
    ]);
    expect(result.groups[0].hits[0].ranges).toEqual([[3, 7]]);
  });
});
