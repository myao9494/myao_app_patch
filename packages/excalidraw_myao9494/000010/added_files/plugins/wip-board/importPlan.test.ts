import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor, findCellAt } from './boardLayout';
import { applyImport, planImport } from './importPlan';
import { buildSyncPlan, pushUpdatesOf } from './syncPlan';
import { createTaskElements, isTask } from './taskSticky';
import { SAMPLE_CONFIG, makeIssue } from './testFixtures';

const board = buildBoardElements(SAMPLE_CONFIG);
const centerCell = (elements: readonly any[], id: string) => {
  const el = elements.find((e) => e.id === id)!;
  return findCellAt(elements, el.x + el.width / 2, el.y + el.height / 2);
};

describe('planImport', () => {
  it('担当者ありは担当者の ToDo、担当者なしは Redmine 新規へ', () => {
    const plan = planImport(board, SAMPLE_CONFIG, [makeIssue(1, 'a', 6), makeIssue(2, 'b', null)]);
    expect(plan.items.map((item) => [item.issue.id, item.member?.key ?? null, item.column])).toEqual([
      [1, 'sato', 'todo'],
      [2, null, 'new'],
    ]);
  });

  it('担当者ありはステータスに合う列へ（進行中 → WIP）。合う列がなければ ToDo', () => {
    const plan = planImport(board, SAMPLE_CONFIG, [
      { ...makeIssue(1, 'a', 6), statusName: '進行中' },
      { ...makeIssue(2, 'b', 6), statusName: '解決' },
    ]);
    expect(plan.items.map((item) => item.column)).toEqual(['wip', 'todo']);
  });

  it('取り込んだ付箋には、置いた段と列を同期時点の値として残す', () => {
    const result = applyImport(board, planImport(board, SAMPLE_CONFIG, [makeIssue(1, 'a', 6)]));
    expect(result.find((el) => el.id === 'wip-redmine-1')!.customData!.wip.synced).toMatchObject({ member: 'sato', column: 'todo' });
  });

  it('ボードにすでにあるチケットは取り込まない', () => {
    const existing = createTaskElements({ x: 0, y: 0, subject: 'a', color: '#fff', issue: makeIssue(1, 'a', 6) });
    const plan = planImport([...board, ...existing], SAMPLE_CONFIG, [makeIssue(1, 'a', 6), makeIssue(2, 'b', 5)]);
    expect(plan.items.map((item) => item.issue.id)).toEqual([2]);
  });

  it('ボードで消したチケットも、Redmine で未完了なら戻す', () => {
    const deleted = createTaskElements({ x: 0, y: 0, subject: 'a', color: '#fff', issue: makeIssue(1, 'a', 6) }).map(
      (el) => ({ ...el, isDeleted: true }),
    );
    const plan = planImport([...board, ...deleted], SAMPLE_CONFIG, [makeIssue(1, 'a', 6)]);
    expect(plan.items.map((item) => item.issue.id)).toEqual([1]);
  });

  it('メインのプロジェクトで、ボードの人以外が担当のチケットは共通の領域に取り込む（scope がない古いサーバーもメイン扱い）', () => {
    const plan = planImport(board, SAMPLE_CONFIG, [{ ...makeIssue(9, '他人', 99), scope: 'main' }, makeIssue(8, '他人', 99)]);
    expect(plan.items.map((item) => [item.issue.id, item.member, item.column])).toEqual([[9, null, 'new'], [8, null, 'new']]);
    expect(plan.ignored).toBe(0);
  });

  it('サブのプロジェクトで、ボードの人以外が担当のチケットは取り込まない', () => {
    const plan = planImport(board, SAMPLE_CONFIG, [{ ...makeIssue(9, '他人', 99), scope: 'sub' }]);
    expect(plan.items).toEqual([]);
    expect(plan.ignored).toBe(1);
  });

  it('共通の領域に取り込んだ他人の担当のチケットは、次の同期で担当を書き戻さない', () => {
    const imported = applyImport(board, planImport(board, SAMPLE_CONFIG, [{ ...makeIssue(9, '他人', 99), scope: 'main' }]));
    const sync = buildSyncPlan(imported, SAMPLE_CONFIG, [], [{ ...makeIssue(9, '他人', 99), scope: 'main' }]);
    expect(pushUpdatesOf(sync)).toEqual([]);
    expect(sync.tasks.flatMap((task) => (task.move ? [task.move] : []))).toEqual([]);
  });
});

describe('applyImport', () => {
  it('付箋を予定の枠に置き、人の色で塗る', () => {
    const plan = planImport(board, SAMPLE_CONFIG, [makeIssue(1, 'a', 6), makeIssue(2, 'b', null)]);
    const result = applyImport(board, plan);
    expect(centerCell(result, 'wip-redmine-1')).toEqual({ member: 'sato', column: 'todo' });
    expect(centerCell(result, 'wip-redmine-2')).toEqual({ member: null, column: 'new' });
    expect(result.find((el) => el.id === 'wip-redmine-1')!.backgroundColor).toBe('#99e9f2');
  });

  it('同じ列に入れるときは、すでにある付箋の下に重ならないよう並べる', () => {
    const plan = planImport(board, SAMPLE_CONFIG, [makeIssue(1, 'a', 6), makeIssue(2, 'b', 6), makeIssue(3, 'c', 6)]);
    const result = applyImport(board, plan);
    const tasks = result.filter((el) => isTask(el)).sort((a, b) => a.y - b.y);
    expect(tasks.map((el) => el.id)).toEqual(['wip-redmine-1', 'wip-redmine-2', 'wip-redmine-3']);
    for (let i = 1; i < tasks.length; i += 1) {
      expect(tasks[i].y).toBeGreaterThanOrEqual(tasks[i - 1].y + tasks[i - 1].height);
    }
  });

  it('列の中は上から下へ詰め、下まで来たら（付箋 12 枚分）右へ進む', async () => {
    const { resizeColumn } = await import('./resizeBoard');
    const wide = resizeColumn(board, 'todo', 400).elements; // 幅 740 = 付箋 2 枚分
    const result = applyImport(wide, planImport(wide, SAMPLE_CONFIG, Array.from({ length: 13 }, (_, i) => makeIssue(i + 1, `t${i + 1}`, 6))));
    const at = (id: number) => result.find((el) => el.id === `wip-redmine-${id}`)!;
    expect(at(2).x).toBe(at(1).x);
    expect(at(2).y).toBeGreaterThanOrEqual(at(1).y + at(1).height);
    expect(at(12).x).toBe(at(1).x);
    expect(at(13).x).toBeGreaterThanOrEqual(at(1).x + at(1).width); // 13 枚目から右の列
    expect(at(13).y).toBe(at(1).y);
  });

  it('共通の領域を広げたら、その幅に合わせて横に並べる', async () => {
    const wide = board.map((el) => (el.id === 'wip-cell-common-new' ? { ...el, x: el.x - 700, width: el.width + 700 } : el));
    const issues = [1, 2, 3, 4].map((id) => makeIssue(id, `n${id}`));
    const result = applyImport(wide, planImport(wide, SAMPLE_CONFIG, issues));
    const ys = new Set(issues.map((i) => result.find((el) => el.id === `wip-redmine-${i.id}`)!.y));
    expect(ys.size).toBe(1); // 4 枚とも 1 行に並ぶ
    for (const i of issues) expect(centerCell(result, `wip-redmine-${i.id}`)).toEqual({ member: null, column: 'new' });
  });

  it('共通の枠では横に並べる', () => {
    const plan = planImport(board, SAMPLE_CONFIG, [makeIssue(1, 'a'), makeIssue(2, 'b')]);
    const result = applyImport(board, plan);
    const a = result.find((el) => el.id === 'wip-redmine-1')!;
    const b = result.find((el) => el.id === 'wip-redmine-2')!;
    expect(b.y).toBe(a.y);
    expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);
  });

  it('消してあった同じ ID の要素は、版を上げて置き換える（同時編集のマージで復活が勝つ）', () => {
    const issue = makeIssue(1, 'a', 6);
    const deleted = createTaskElements({ x: 0, y: 0, subject: 'a', color: '#fff', issue }).map((el) => ({
      ...el,
      isDeleted: true,
      version: 7,
    }));
    const elements = [...board, ...deleted];
    const result = applyImport(elements, planImport(elements, SAMPLE_CONFIG, [issue]));
    const rects = result.filter((el) => el.id === 'wip-redmine-1');
    expect(rects).toHaveLength(1);
    expect(rects[0].isDeleted).toBe(false);
    expect(rects[0].version).toBe(8);
    expect(result.filter((el) => el.id === 'wip-redmine-1-text')).toHaveLength(1);
  });

  it('枠がない段（設定から消えた人など）は共通の枠に置く', () => {
    const noSato = board.filter((el) => !el.id.startsWith('wip-cell-sato'));
    const result = applyImport(noSato, planImport(noSato, SAMPLE_CONFIG, [makeIssue(1, 'a', 6)]));
    expect(centerCell(result, 'wip-redmine-1')).toEqual({ member: null, column: 'new' });
    expect(cellRectFor(result, 'sato', 'todo')).toBeNull();
  });
});
