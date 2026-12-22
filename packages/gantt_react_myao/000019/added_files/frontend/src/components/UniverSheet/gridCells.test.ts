import { describe, expect, it } from 'vitest';
import type { GridDiffItem, Link, Task } from '../../types/gantt';
import { createHeaderRow, createRowsFromGridRows, createRowsFromLinks, toStagingValue } from './gridCells';
import type { GridRow } from './gridRows';
import { LINK_COLUMN_DEFINITIONS, TASK_COLUMN_DEFINITIONS } from './gridColumns';
import { buildTaskNamePrefix } from './gridTaskName';

function makeTask(id: number, overrides: Partial<Task> = {}): Task {
  return {
    id,
    text: `Task ${id}`,
    start_date: '2026-03-10 00:00:00',
    end_date: '2026-03-13 00:00:00',
    duration: 3,
    progress: 0.4,
    parent: 0,
    kind_task: 1,
    owner_id: 0,
    sortorder: 0,
    ...overrides,
  };
}

/** 最上位の場所の行にする */
const asRows = (tasks: Task[]): GridRow[] => tasks.map((task) => ({ key: String(task.id), task, occurrence: null, parentId: 0 }));
const createRowsFromTasks = (tasks: Task[], diffs: GridDiffItem[], isDark: boolean) => createRowsFromGridRows(asRows(tasks), diffs, isDark);

const columnIndex = (field: string) => TASK_COLUMN_DEFINITIONS.findIndex((column) => column.field === field);
const diffItem = (overrides: Partial<GridDiffItem>): GridDiffItem => ({
  id: 1, table: 'tasks', field: 'text', original: 'a', current: 'b', ...overrides,
});

describe('createHeaderRow', () => {
  it('列名を1行目のセルにすること', () => {
    const header = createHeaderRow(LINK_COLUMN_DEFINITIONS);

    expect(Object.values(header).map((cell) => cell.v)).toEqual(LINK_COLUMN_DEFINITIONS.map((column) => column.name));
  });
});

describe('createRowsFromGridRows', () => {
  it('2行目から、タスクの順に行を作ること（1行目はヘッダー用に空ける）', () => {
    const rows = createRowsFromTasks([makeTask(7), makeTask(8)], [], false);

    expect(Object.keys(rows)).toEqual(['1', '2']);
    expect(rows[1][columnIndex('id')].v).toBe('7');
    expect(rows[2][columnIndex('id')].v).toBe('8');
  });

  it('タスク名には階層のアイコンを付け、進捗は%、日付は年月日だけで表示すること', () => {
    const task = makeTask(1);
    const row = createRowsFromTasks([task], [], false)[1];

    expect(row[columnIndex('text')].v).toBe(`${buildTaskNamePrefix(task)}Task 1`);
    expect(row[columnIndex('progress')].v).toBe(40);
    expect(row[columnIndex('start_date')].v).toBe('2026-03-10');
  });

  it('差分のあるセルはステージングの値で表示し、背景色を付けること', () => {
    const task = makeTask(1);
    const diffs = [diffItem({ field: 'progress', current: '0.75' })];

    const light = createRowsFromTasks([task], diffs, false)[1];
    const dark = createRowsFromTasks([task], diffs, true)[1];

    expect(light[columnIndex('progress')].v).toBe(75);
    expect(light[columnIndex('progress')].s).toMatchObject({ bg: { rgb: '#FFF3CD' } });
    expect(dark[columnIndex('progress')].s).toMatchObject({ bg: { rgb: '#5C4B00' } });
    expect(light[columnIndex('text')].s).not.toHaveProperty('bg');
  });

  it('他のテーブルや他のタスクの差分は反映しないこと', () => {
    const diffs = [diffItem({ table: 'links', id: 1 }), diffItem({ id: 2, field: 'memo', current: 'x' })];

    const row = createRowsFromTasks([makeTask(1)], diffs, false)[1];

    expect(Object.values(row).every((cell) => !(cell.s && 'bg' in cell.s))).toBe(true);
  });

  it('場所の列に、その行の親・メモを出し（番号の列はない）、親子の関係の差分はその行だけに出すこと', () => {
    const task = makeTask(3, { parent: 1 });
    const rows: GridRow[] = [
      { task, parentId: 1, occurrence: { id: 21, parent_id: 1, child_id: 3, sortorder: 0, find_no: '10', note: null, is_primary: true } },
      { task, parentId: 2, occurrence: { id: 22, parent_id: 2, child_id: 3, sortorder: 0, find_no: '20', note: 'メモ', is_primary: false } },
      { task: makeTask(5), parentId: 0, occurrence: null },
    ];
    const diffs = [diffItem({ table: 'occurrences', id: 22, field: 'note', original: 'メモ', current: '新しいメモ' })];

    const sheet = createRowsFromGridRows(rows, diffs, false);
    const cells = (row: number) => ['occ:parent_id', 'occ:note'].map((field) => sheet[row][columnIndex(field)].v);

    expect(columnIndex('occ:find_no')).toBe(-1);
    expect(cells(1)).toEqual([1, '']);
    expect(cells(2)).toEqual([2, '新しいメモ']);
    expect(cells(3)).toEqual(['', '']); // 最上位の行には親子の関係がない
    expect(sheet[2][columnIndex('occ:note')].s).toMatchObject({ bg: { rgb: '#FFF3CD' } });
    expect(sheet[1][columnIndex('occ:note')].s).not.toHaveProperty('bg');
  });
});

describe('打ったとおりに受け取る列の書式', () => {
  const task = makeTask(1);

  it('文字の列と進捗率は「文字列」の書式にし、打ち込んだ値を Univer に日付や数（30% → 0.3）へ変えさせないこと', () => {
    const row = createRowsFromTasks([task], [diffItem({ field: 'memo', current: '12/24' })], false)[1];

    for (const field of ['text', 'memo', 'ToDo', 'folder', 'occ:note', 'progress']) {
      expect(row[columnIndex(field)].s, field).toMatchObject({ n: { pattern: '@' } });
    }
    expect(row[columnIndex('memo')].s).toMatchObject({ bg: { rgb: '#FFF3CD' } });
    const linkRow = createRowsFromLinks([{ id: 5, source: 1, target: 2, type: 0 }], [], false)[1];
    expect(linkRow[LINK_COLUMN_DEFINITIONS.findIndex((column) => column.field === 'label')].s).toMatchObject({ n: { pattern: '@' } });
  });

  it('日付とそのほかの数の列には付けないこと', () => {
    const row = createRowsFromTasks([task], [], false)[1];

    for (const field of ['start_date', 'end_date', 'duration', 'parent', 'owner_id']) {
      expect(row[columnIndex(field)].s, field).not.toHaveProperty('n');
    }
  });
});

describe('createRowsFromLinks', () => {
  const link: Link = { id: 5, source: 1, target: 2, type: 0 };

  it('リンクの値を行にし、差分のあるセルはステージングの値と背景色にすること', () => {
    const diffs = [diffItem({ table: 'links', id: 5, field: 'type', current: '2' })];

    const row = createRowsFromLinks([link], diffs, false)[1];

    expect(row[0].v).toBe(5);
    expect(row[1].v).toBe(1);
    expect(row[3].v).toBe('2');
    expect(row[3].s).toMatchObject({ bg: { rgb: '#FFF3CD' } });
  });
});

describe('toStagingValue', () => {
  const task = makeTask(1);

  it('空文字は null にすること', () => {
    expect(toStagingValue('memo', '', task)).toBeNull();
  });

  it('タスク名は、表示用の装飾を取り除くこと', () => {
    expect(toStagingValue('text', `${buildTaskNamePrefix(task)}New name`, task)).toBe('New name');
  });

  it('進捗率は 0〜100(%) を 0.0〜1.0 に戻し、空欄は 0 にすること', () => {
    expect(toStagingValue('progress', 50, task)).toBe(0.5);
    expect(toStagingValue('progress', '', task)).toBe(0);
  });

  it('進捗率は、打ったとおりの文字（50、30%）を受け取り、読めない文字はそのまま返して断らせること', () => {
    expect(toStagingValue('progress', '50', task)).toBe(0.5);
    expect(toStagingValue('progress', '30%', task)).toBe(0.3);
    expect(toStagingValue('progress', '100%', task)).toBe(1);
    expect(toStagingValue('progress', 'はんぶん', task)).toBe('はんぶん');
  });

  it('場所の列（番号・メモ）は文字列にし、空なら空文字（なし）にすること', () => {
    expect(toStagingValue('occ:find_no', 12, task)).toBe('12');
    expect(toStagingValue('occ:note', '', task)).toBe('');
    expect(toStagingValue('occ:note', null, task)).toBe('');
  });

  it('日付の列は、通し番号や文字の日付をタスクの日付の形にすること', () => {
    expect(toStagingValue('start_date', 46387, task)).toBe('2026-12-31 00:00:00');
    expect(toStagingValue('end_date', '2026/4/1', task)).toBe('2026-04-01 00:00:00');
    expect(toStagingValue('end_date', null, task)).toBeNull();
  });

  it('今と同じ日を入れ直したら、時刻も含めて元の値のままにすること', () => {
    const finished = makeTask(1, { end_date: '2026-03-13 11:29:01' });

    expect(toStagingValue('end_date', '2026-03-13', finished)).toBe('2026-03-13 11:29:01');
  });

  it('日付として読めない値は undefined（保存しない）にすること', () => {
    expect(toStagingValue('start_date', 'あした', task)).toBeUndefined();
    expect(toStagingValue('start_date', 5, task)).toBeUndefined();
  });

  it('文字の列は、数だけの値も文字にすること', () => {
    expect(toStagingValue('text', 2026, task)).toBe('2026');
    expect(toStagingValue('memo', 0, task)).toBe('0');
    expect(toStagingValue('label', 12, { id: 5, source: 1, target: 2, type: 0 })).toBe('12');
  });

  it('それ以外の値はそのまま返すこと', () => {
    expect(toStagingValue('sortorder', 3, task)).toBe(3);
  });
});
