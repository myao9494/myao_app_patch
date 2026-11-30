/**
 * グリッドの行（場所ごと）の組み立てのテスト
 **/
import { describe, expect, it } from 'vitest';
import type { Occurrence, Task } from '../../types/gantt';
import { buildGridRows, type GridRow } from './gridRows';

function makeTask(id: number, overrides: Partial<Task> = {}): Task {
  return {
    id, text: `T${id}`, start_date: '2026-11-24 00:00:00', end_date: '2026-11-26 00:00:00', duration: 2,
    progress: 0, parent: 0, kind_task: 1, owner_id: 0, sortorder: id, ...overrides,
  };
}

const tasks = [
  makeTask(1, { kind_task: 2, sortorder: 0 }),
  makeTask(2, { kind_task: 2, sortorder: 1 }),
  makeTask(3, { kind_task: 4, parent: 1, sortorder: 0 }),
  makeTask(4, { parent: 3, sortorder: 0 }),
  makeTask(7, { parent: 1, sortorder: 1 }),
];
const occurrences: Occurrence[] = [
  { id: 13, parent_id: 1, child_id: 3, sortorder: 0, find_no: null, note: null, is_primary: true },
  { id: 34, parent_id: 3, child_id: 4, sortorder: 0, find_no: null, note: null, is_primary: true },
  { id: 17, parent_id: 1, child_id: 7, sortorder: 1, find_no: '10', note: null, is_primary: true },
  { id: 27, parent_id: 2, child_id: 7, sortorder: 0, find_no: '20', note: null, is_primary: false },
];

/** 行の場所（親 > タスク） */
const place = (row: GridRow) => `${row.parentId}>${row.task.id}`;

describe('buildGridRows', () => {
  it('場所ごとに1行ずつ、すべて開いた状態で、工程も1工程1行で並べること', () => {
    const rows = buildGridRows(tasks, occurrences, null);

    expect(rows.map(place)).toEqual(['0>1', '1>3', '3>4', '1>7', '0>2', '2>7']);
    expect(rows.map((row) => row.task.indent)).toEqual([0, 1, 2, 1, 0, 1]);
    expect(rows[0].task.open).toBe(true); // 子があれば開いたアイコン
  });

  it('各行にその場所の親子の関係と親を持つこと', () => {
    const rows = buildGridRows(tasks, occurrences, null);

    expect(rows.find((row) => place(row) === '2>7')).toMatchObject({ parentId: 2, occurrence: { id: 27, find_no: '20' } });
    expect(rows.find((row) => place(row) === '0>1')).toMatchObject({ parentId: 0, occurrence: null });
  });

  it('絞り込みで親が消えても、条件に合う子は出すこと', () => {
    const rows = buildGridRows(tasks, occurrences, new Set([7]));

    expect(rows.map(place)).toEqual(['1>7', '2>7']);
  });
});
