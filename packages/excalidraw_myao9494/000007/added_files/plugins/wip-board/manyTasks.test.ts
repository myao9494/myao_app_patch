/**
 * 付箋が多いとき（1 人 100 件など）に、付箋が枠からはみ出して別の人の段に入らないこと
 * （はみ出すと、その人の担当と判定され、同期で Redmine の担当者まで書き換わってしまう）
 */
import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor, centerOf, findCellAt } from './boardLayout';
import { applyImport, planImport } from './importPlan';
import { resizeColumn } from './resizeBoard';
import { applySync, buildSyncPlan } from './syncPlan';
import { createTaskElements, isTask } from './taskSticky';
import { SAMPLE_CONFIG, fakeMeasure, makeIssue } from './testFixtures';
import type { SceneElement, WipIssue } from './types';

const board = buildBoardElements(SAMPLE_CONFIG);
const cellOf = (elements: readonly SceneElement[], el: SceneElement) => {
  const { x, y } = centerOf(el);
  const cell = findCellAt(elements, x, y);
  return cell ? `${cell.member}:${cell.column}` : 'outside';
};
const overlapping = (tasks: SceneElement[]) => {
  const pairs: string[] = [];
  for (let i = 0; i < tasks.length; i += 1) {
    for (let j = i + 1; j < tasks.length; j += 1) {
      const a = tasks[i];
      const b = tasks[j];
      if (a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y) pairs.push(`${a.id}/${b.id}`);
    }
  }
  return pairs;
};
const issuesFor = (from: number, count: number, assigneeId: number | null, statusName = '新規'): WipIssue[] =>
  Array.from({ length: count }, (_, i) => ({ ...makeIssue(from + i, `件名${from + i}`, assigneeId), statusName }));

describe('付箋が多いとき', () => {
  it('上の人の列に 40 件取り込んでも、全部その人の枠に収まるよう段が伸び、下の人の段は中身ごと下がる', () => {
    const [lowerTask, lowerText] = createTaskElements({
      ...{ x: cellRectFor(board, 'sato', 'todo')!.x + 20, y: cellRectFor(board, 'sato', 'todo')!.y + 20 },
      subject: '佐藤の', color: '#99e9f2', issue: makeIssue(999, '佐藤の', 6), placed: { member: 'sato', column: 'todo' },
    });
    const start = [...board, lowerTask, lowerText];
    const result = applyImport(start, planImport(start, SAMPLE_CONFIG, issuesFor(1, 40, 5)), fakeMeasure);
    const imported = result.filter((el) => isTask(el) && el.id !== lowerTask.id);
    expect(imported).toHaveLength(40);
    expect(new Set(imported.map((el) => cellOf(result, el)))).toEqual(new Set(['yamada:todo']));
    expect(overlapping(imported)).toEqual([]);
    expect(cellRectFor(result, 'yamada', 'todo')!.height).toBeGreaterThan(cellRectFor(board, 'yamada', 'todo')!.height);
    // 佐藤の付箋は佐藤の段のまま
    expect(cellOf(result, result.find((el) => el.id === lowerTask.id)!)).toBe('sato:todo');
  });

  it('1 人 100 件（列もまたがる）でも、全部その人の、ステータスに合う列に入り、重ならない', () => {
    const issues = [
      ...issuesFor(1, 50, 5), ...issuesFor(51, 25, 5, '進行中'), ...issuesFor(76, 25, 5, 'フィードバック'),
      ...issuesFor(101, 50, 6), ...issuesFor(151, 25, 6, '進行中'), ...issuesFor(176, 25, 6, 'フィードバック'),
      ...issuesFor(201, 30, null),
    ];
    const result = applyImport(board, planImport(board, SAMPLE_CONFIG, issues), fakeMeasure);
    const tasks = result.filter((el) => isTask(el));
    expect(tasks).toHaveLength(230);
    const expected = (id: number) =>
      id > 200 ? 'null:new' : `${id > 100 ? 'sato' : 'yamada'}:${[50, 75, 100].findIndex((n) => (id - 1) % 100 < n) === 0 ? 'todo' : (id - 1) % 100 < 75 ? 'wip' : 'pending'}`;
    const wrong = tasks.filter((el) => cellOf(result, el) !== expected(el.customData!.wip.redmineId));
    expect(wrong.map((el) => `${el.id}:${cellOf(result, el)}`)).toEqual([]);
    expect(overlapping(tasks)).toEqual([]);
  });

  it('広げた列には横にも並べ、それでも足りなければ段を伸ばす', () => {
    const wide = resizeColumn(board, 'todo', 400).elements;
    const result = applyImport(wide, planImport(wide, SAMPLE_CONFIG, issuesFor(1, 20, 6)), fakeMeasure);
    const tasks = result.filter((el) => isTask(el));
    expect(new Set(tasks.map((el) => el.x)).size).toBe(2); // 2 列に並ぶ
    expect(new Set(tasks.map((el) => cellOf(result, el)))).toEqual(new Set(['sato:todo']));
    expect(overlapping(tasks)).toEqual([]);
  });

  it('Redmine の変更で付箋を動かすときも、移動先がいっぱいなら段を伸ばす', () => {
    const full = applyImport(board, planImport(board, SAMPLE_CONFIG, issuesFor(1, 10, 5)), fakeMeasure);
    const cell = cellRectFor(full, 'sato', 'todo')!;
    const [moving, movingText] = createTaskElements({
      x: cell.x + 20, y: cell.y + 20, subject: '件名99', color: '#99e9f2', issue: makeIssue(99, '件名99', 6), placed: { member: 'sato', column: 'todo' },
    });
    const elements = [...full, moving, movingText];
    const remote = [...issuesFor(1, 10, 5), makeIssue(99, '件名99', 5)]; // Redmine で山田に変わった
    const plan = buildSyncPlan(elements, SAMPLE_CONFIG, [], remote);
    const result = applySync(elements, plan, new Set(), fakeMeasure);
    expect(cellOf(result, result.find((el) => el.id === moving.id)!)).toBe('yamada:todo');
    expect(overlapping(result.filter((el) => isTask(el)))).toEqual([]);
  });

  it('共通の領域に入りきらなければ、共通の領域を下へ伸ばす', () => {
    const result = applyImport(board, planImport(board, SAMPLE_CONFIG, issuesFor(1, 60, null)), fakeMeasure);
    const tasks = result.filter((el) => isTask(el));
    expect(new Set(tasks.map((el) => cellOf(result, el)))).toEqual(new Set(['null:new']));
    expect(cellRectFor(result, null, 'new')!.height).toBeGreaterThan(cellRectFor(board, null, 'new')!.height);
    expect(overlapping(tasks)).toEqual([]);
  });
});

describe('列を自動で横に広げる', () => {
  it('1 人 100 件でも段の高さは付箋 12 枚分ほどに収まり、足りない分は列を横に広げる', () => {
    const issues = [...issuesFor(1, 50, 5), ...issuesFor(51, 25, 5, '進行中'), ...issuesFor(76, 25, 5, 'フィードバック')];
    const result = applyImport(board, planImport(board, SAMPLE_CONFIG, issues), fakeMeasure);
    const todo = cellRectFor(result, 'yamada', 'todo')!;
    expect(todo.height).toBeLessThanOrEqual(12 * (90 + 16) + 60);
    expect(todo.width).toBeGreaterThanOrEqual(5 * 300); // 50 件 → 5 列分
    expect(cellRectFor(result, 'sato', 'todo')!.width).toBe(todo.width); // 列の幅は全員共通
    const tasks = result.filter((el) => isTask(el));
    expect(tasks.filter((el) => cellOf(result, el).startsWith('yamada:')).length).toBe(100);
    expect(overlapping(tasks)).toEqual([]);
  });
});

describe('整列', () => {
  it('枠の中の付箋を、今の並び順（左の列から、上から下）のまま左上から詰めて並べ直す。メモは動かさない', async () => {
    const { arrangeTasks } = await import('./arrange');
    const cell = cellRectFor(board, 'sato', 'todo')!;
    const scattered = [
      { id: 1, x: 10, y: 300 }, { id: 2, x: 15, y: 40 }, { id: 3, x: 12, y: 170 },
    ].flatMap(({ id, x, y }) => createTaskElements({
      x: cell.x + x, y: cell.y + y, subject: `t${id}`, color: '#99e9f2', issue: makeIssue(id, `t${id}`, 6), placed: { member: 'sato', column: 'todo' },
    }));
    const memo = { ...createTaskElements({ x: cell.x + 20, y: cell.y + 420, subject: 'm', color: '#fff' })[0], id: 'memo', customData: null };
    const result = arrangeTasks([...board, ...scattered, memo]);
    const ys = [2, 3, 1].map((id) => result.find((el) => el.id === `wip-redmine-${id}`)!.y);
    expect(ys).toEqual([...ys].sort((a, b) => a - b)); // 上からの順を保つ
    expect(result.find((el) => el.id === 'wip-redmine-2')!.y).toBe(cell.y + 20); // 左上に詰める
    expect(result.find((el) => el.id === 'memo')).toBe(memo);
    // 文字も付箋と一緒に動く
    const rect = result.find((el) => el.id === 'wip-redmine-1')!;
    const text = result.find((el) => el.containerId === 'wip-redmine-1')!;
    expect(text.y - rect.y).toBe(10);
  });

  it('縦 1 列に積まれた 30 件を、付箋 12 枚分の高さで折り返して並べ直す（列は横に広がる）', async () => {
    const { arrangeTasks } = await import('./arrange');
    const { resizeLane } = await import('./resizeBoard');
    const tall = resizeLane(board, 'yamada', 30 * 106).elements; // 縦 1 列に積んで段が伸びた状態
    const cell = cellRectFor(tall, 'yamada', 'todo')!;
    const stacked = Array.from({ length: 30 }, (_, i) => createTaskElements({
      x: cell.x + 20, y: cell.y + 20 + i * 106, subject: `t${i}`, color: '#d0bfff', issue: makeIssue(i + 1, `t${i}`, 5), placed: { member: 'yamada', column: 'todo' },
    })).flat();
    const result = arrangeTasks([...tall, ...stacked]);
    const tasks = result.filter((el) => isTask(el));
    expect(new Set(tasks.map((el) => el.x)).size).toBe(3); // 12 + 12 + 6
    expect(cellRectFor(result, 'yamada', 'todo')!.height).toBeLessThan(cell.height); // 段は中身に合わせて縮む
    expect(cellRectFor(result, 'yamada', 'todo')!.height).toBeGreaterThanOrEqual(12 * 106);
    expect(new Set(tasks.map((el) => cellOf(result, el)))).toEqual(new Set(['yamada:todo']));
    expect(overlapping(tasks)).toEqual([]);
    expect(cellOf(result, result.find((el) => el.id === 'wip-cell-sato-todo')!)).toBe('sato:todo');
  });
});
