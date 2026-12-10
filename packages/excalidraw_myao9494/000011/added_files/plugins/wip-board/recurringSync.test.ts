/**
 * 定期タスクの枠（1月〜12月）に入れたタスクの同期
 *
 * 箱に入れたら Done にせず、開始日を「今の開始日の 1 年後の、その月の 1 日」に、期日を同じだけずらし、ステータスを ToDo に戻す。
 * 箱に入れたら担当を外す（担当者なし）。箱の中のタスクは Redmine の変更で動かさない
 */
import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor } from './boardLayout';
import { addMonthBlock, monthBoxFor } from './recurring';
import { applySync, buildSyncPlan, pushUpdatesOf } from './syncPlan';
import { pendingChanges } from './syncStatus';
import { createTaskElements } from './taskSticky';
import { SAMPLE_CONFIG, makeIssue } from './testFixtures';
import type { SceneElement, TaskSnapshot, WipIssue } from './types';

const board = addMonthBlock(buildBoardElements(SAMPLE_CONFIG)) as SceneElement[];
/** 2026-12-06（日）の昼 */
const NOW = new Date(2026, 11, 6, 12).getTime();

const remote = (id: number, fields: Partial<WipIssue> = {}): WipIssue => ({
  ...makeIssue(id, `件名${id}`, 6),
  statusName: '終了',
  startDate: '2026-03-02',
  dueDate: '2026-03-20',
  ...fields,
});

type Where = { month: number } | { member: string | null; column: 'todo' | 'done' | 'pool' };

/** 付箋を置く。synced は前回そろえた時点（既定は佐藤の Done、開始 3/2・期日 3/20） */
const placeTask = (id: number | null, where: Where, text: string, synced: Partial<TaskSnapshot> = {}, start = '2026-03-02'): SceneElement[] => {
  const box = 'month' in where ? monthBoxFor(board, where.month)! : cellRectFor(board, where.member, where.column)!;
  const [rect, label] = createTaskElements({ x: box.x + 20, y: box.y + 40, subject: `件名${id}`, color: '#99e9f2', issue: makeIssue(id ?? 0, `件名${id}`, 6) });
  const snapshot: TaskSnapshot = {
    subject: `件名${id}`, assigneeId: 6, statusName: '終了', projectId: 1, member: 'sato', column: 'done', reason: '', due: '2026-03-20',
    ...synced,
  };
  const wip = id === null
    ? { kind: 'task', redmineId: null }
    : { kind: 'task', redmineId: id, synced: snapshot, dates: { start, due: snapshot.due ?? null, updated: '2026-12-01T09:00:00Z' } };
  return [{ ...rect, customData: { wip } }, { ...label, text, originalText: text }];
};

const plan = (elements: SceneElement[], boardIssues: WipIssue[]) =>
  buildSyncPlan([...board, ...elements], SAMPLE_CONFIG, [], boardIssues, NOW);

const rectOf = (elements: readonly SceneElement[], id: string) => elements.find((el) => el.id === id)!;
const textOf = (elements: readonly SceneElement[], rectId: string) =>
  elements.find((el) => el.containerId === rectId && !el.isDeleted)?.originalText;

describe('箱に入れたタスク → Redmine', () => {
  it('Done から 3月の箱へ: 開始日を来年の 3/1、期日を同じだけずらし、ステータスを ToDo に戻し、担当を外す', () => {
    const elements = placeTask(1, { month: 3 }, '#1\n件名1\n期日: 3/20(金)');
    const result = plan(elements, [remote(1)]);
    expect(pushUpdatesOf(result)).toEqual([{ id: 1, statusName: '新規', assigneeId: null, startDate: '2027-03-01', dueDate: '2027-03-19' }]);
    expect(result.tasks[0].describe).toEqual(['状態 Done → 定期 3月（新規）', '担当 佐藤 → 担当者なし', '開始日 → 3/1(月)', '期日 → 3/19(金)']);
    expect(result.tasks[0].diff).toContainEqual({ label: '担当', redmine: '佐藤', board: '担当者なし' });
    expect(result.tasks[0].move).toBeNull();

    const applied = applySync([...board, ...elements], result, new Set());
    const rect = rectOf(applied, 'wip-redmine-1');
    // 付箋は箱に置いたまま。期日の行と同期時点の値を新しい日付にする
    expect(rect.x).toBe(elements[0].x);
    expect(textOf(applied, 'wip-redmine-1')).toBe('#1\n件名1\n期日: 3/19(金)');
    expect(rect.customData!.wip.synced).toMatchObject({ column: 'month', month: 3, member: null, assigneeId: null, statusName: '新規', due: '2027-03-19' });
    expect(rect.customData!.wip.dates).toMatchObject({ start: '2027-03-01', due: '2027-03-19' });

    // 次の同期では何もしない（Redmine も新しい日付になっている）
    const updated = remote(1, { statusName: '新規', startDate: '2027-03-01', dueDate: '2027-03-19', assigneeId: null });
    expect(buildSyncPlan(applied, SAMPLE_CONFIG, [], [updated], NOW).tasks).toEqual([]);
    expect(pendingChanges(applied, SAMPLE_CONFIG, NOW)).toEqual([]);
  });

  it('箱に入れただけで「未反映」に数える', () => {
    expect(pendingChanges([...board, ...placeTask(1, { month: 3 }, '#1\n件名1\n期日: 3/20(金)')], SAMPLE_CONFIG, NOW)).toEqual([
      '#1 件名1：状態 Done → 定期 3月（新規）、担当 佐藤 → 担当者なし、開始日 → 3/1(月)、期日 → 3/19(金)',
    ]);
  });

  it('期日がなければ開始日だけ。ToDo の状態のままなら、ステータスは書き戻さない', () => {
    const elements = placeTask(1, { month: 12 }, '#1\n件名1', { column: 'todo', statusName: '新規', due: null });
    const result = plan(elements, [remote(1, { statusName: '新規', dueDate: null, assigneeId: null })]);
    expect(pushUpdatesOf(result)).toEqual([{ id: 1, startDate: '2027-12-01' }]);
  });

  it('担当者なしのチケットを箱に入れたら、担当は書き戻さない', () => {
    const elements = placeTask(1, { month: 3 }, '#1\n件名1', { member: null, column: 'new', assigneeId: null, statusName: '新規', due: null });
    expect(pushUpdatesOf(plan(elements, [remote(1, { statusName: '新規', dueDate: null, assigneeId: null })]))).toEqual([
      { id: 1, startDate: '2027-03-01' },
    ]);
  });

  it('別の月の箱へ移したら、開始日の月を変える（年はそのまま）。期日も同じだけずらす', () => {
    const elements = placeTask(
      1, { month: 4 }, '#1\n件名1\n期日: 3/19(金)',
      { column: 'month', month: 3, statusName: '新規', due: '2027-03-19' }, '2027-03-01',
    );
    const result = plan(elements, [remote(1, { statusName: '新規', startDate: '2027-03-01', dueDate: '2027-03-19' })]);
    expect(pushUpdatesOf(result)).toEqual([{ id: 1, startDate: '2027-04-01', dueDate: '2027-04-19' }]);
    expect(result.tasks[0].describe).toEqual(['定期 3月 → 4月', '開始日 → 4/1(木)', '期日 → 4/19(月)']);
  });

  it('箱から人の ToDo へ出すと、その人の担当にする（開始日はそのまま）', () => {
    const elements = placeTask(
      1, { member: 'yamada', column: 'todo' }, '#1\n件名1\n期日: 3/19(金)',
      { column: 'month', month: 3, statusName: '新規', due: '2027-03-19' }, '2027-03-01',
    );
    const result = plan(elements, [remote(1, { statusName: '新規', startDate: '2027-03-01', dueDate: '2027-03-19' })]);
    expect(pushUpdatesOf(result)).toEqual([{ id: 1, assigneeId: 5 }]);
  });

  it('未登録の付箋は箱では登録しない（ToDo などで登録してから入れる）', () => {
    const result = plan(placeTask(null, { month: 5 }, '未登録\n固定資産税'), []);
    expect(result.registrations).toEqual([]);
    expect(result.skipped).toEqual([{ rectId: expect.any(String), reason: '定期タスクの枠では登録しません。ToDo などで登録してから入れてください' }]);
  });
});

describe('Redmine → 箱の中のタスク', () => {
  const inBox = () =>
    placeTask(1, { month: 3 }, '#1\n件名1\n期日: 3/19(金)', { column: 'month', month: 3, statusName: '新規', due: '2027-03-19' }, '2027-03-01');

  it('Redmine で担当が変わっても、付箋は箱に置いたまま（同期時点の担当だけ変える）', () => {
    const elements = inBox();
    const result = plan(elements, [remote(1, { statusName: '新規', startDate: '2027-03-01', dueDate: '2027-03-19', assigneeId: 5 })]);
    expect(pushUpdatesOf(result)).toEqual([]);
    expect(result.tasks[0].move).toBeNull();
    expect(result.tasks[0].remoteNotes).toEqual(['Redmine で担当が 山田 に変わりました（定期タスクの枠に置いたまま）']);
    expect(result.tasks[0].next).toMatchObject({ member: 'yamada', assigneeId: 5, column: 'month', month: 3 });
  });

  it('Redmine でステータスが変わっても動かさない', () => {
    const result = plan(inBox(), [remote(1, { statusName: '進行中', startDate: '2027-03-01', dueDate: '2027-03-19' })]);
    expect(pushUpdatesOf(result)).toEqual([]);
    expect(result.tasks[0].move).toBeNull();
    expect(result.tasks[0].remoteNotes).toEqual(['Redmine でステータスが 進行中 に変わりました（定期タスクの枠に置いたまま）']);
  });
});
