/**
 * 同期の確認画面で、変更を見比べて「戻す」（git の変更の取り消しと同じ）
 *
 * - 書き戻す変更（ボード → Redmine）: 項目ごとに Redmine の今の値とボードの値を並べる（差分）。件ごとに「戻す」を選ぶと、
 *   Redmine には書き戻さず、付箋を Redmine の今の状態（段・列・件名・期日・待ちの理由）に合わせ直す
 * - Redmine の変更（Redmine → ボード）: 項目ごとにボードの値と Redmine の値を並べる。件ごとに「戻す」を選ぶと、
 *   付箋は動かさず、Redmine の変更を取り消す（ボードの値を Redmine に書き戻す）
 * - 取り込み: 件ごとに「取り込まない」を選べる（次の同期でまた候補に出る）
 */
import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor, centerOf, findCellAt } from './boardLayout';
import { addMonthBlock, findMonthAt, monthBoxFor } from './recurring';
import { applySync, buildSyncPlan, pushUpdatesOf, withChoices, withReverts } from './syncPlan';
import { pendingChanges } from './syncStatus';
import { createTaskElements } from './taskSticky';
import { SAMPLE_CONFIG, makeIssue } from './testFixtures';
import type { CellColumn, SceneElement, TaskSnapshot, WipIssue } from './types';

const board = addMonthBlock(buildBoardElements(SAMPLE_CONFIG)) as SceneElement[];
/** 2026-12-06（日）の昼 */
const NOW = new Date(2026, 11, 6, 12).getTime();
const USER = { yamada: 5, sato: 6 } as const;

type Where = { month: number } | { member: string | null; column: CellColumn };

/** 登録済みのタスクを置く。snapshot は「前回そろえた時点」（既定は佐藤の ToDo） */
const placeTask = (id: number, where: Where, text: string, snapshot: Partial<TaskSnapshot> = {}): SceneElement[] => {
  const box = 'month' in where ? monthBoxFor(board, where.month)! : cellRectFor(board, where.member, where.column)!;
  const [rect, label] = createTaskElements({ x: box.x + 20, y: box.y + 50, subject: `件名${id}`, color: '#fff', issue: makeIssue(id, `件名${id}`, 6) });
  const synced: TaskSnapshot = {
    subject: `件名${id}`, assigneeId: USER.sato, statusName: '新規', projectId: 1, member: 'sato', column: 'todo', reason: '', due: null,
    ...snapshot,
  };
  return [
    { ...rect, customData: { wip: { kind: 'task', redmineId: id, synced, dates: { start: null, due: synced.due ?? null, updated: '2026-12-01T09:00:00Z' } } } },
    { ...label, text, originalText: text },
  ];
};

const remote = (id: number, fields: Partial<WipIssue> = {}): WipIssue => ({ ...makeIssue(id, `件名${id}`, USER.sato), ...fields });
const plan = (elements: SceneElement[], issues: WipIssue[]) => buildSyncPlan([...board, ...elements], SAMPLE_CONFIG, [], issues, NOW);
const revertAll = (elements: SceneElement[], issues: WipIssue[]) => {
  const p = withReverts(plan(elements, issues), new Set(issues.map((i) => i.id)));
  return { plan: p, applied: applySync([...board, ...elements], p, new Set()) };
};
const placeOf = (elements: readonly SceneElement[], id: number) => {
  const rect = elements.find((el) => el.id === `wip-redmine-${id}`)!;
  const { x, y } = centerOf(rect);
  const month = findMonthAt(elements, x, y);
  return month !== null ? { month } : findCellAt(elements, x, y);
};
const textOf = (elements: readonly SceneElement[], id: number) =>
  elements.find((el) => el.containerId === `wip-redmine-${id}` && !el.isDeleted)?.originalText;
const syncedOf = (elements: readonly SceneElement[], id: number) =>
  (elements.find((el) => el.id === `wip-redmine-${id}`)!.customData!.wip as { synced: TaskSnapshot }).synced;

describe('差分: Redmine の今の値とボードの値を項目ごとに並べる', () => {
  it('列・段・件名・期日・注記', () => {
    const elements = [
      ...placeTask(1, { member: 'sato', column: 'wip' }, '#1\n件名1'),
      ...placeTask(2, { member: 'yamada', column: 'todo' }, '#2\n新しい件名\n期日: 12/10(木)'),
      ...placeTask(3, { member: 'sato', column: 'pending' }, '#3\n件名3\n待ち: 部品の入荷', { column: 'pending', statusName: 'フィードバック' }),
    ];
    const result = plan(elements, [remote(1), remote(2, { dueDate: '2026-12-08' }), remote(3, { statusName: 'フィードバック' })]);
    const diffOf = (id: number) => result.tasks.find((t) => t.id === id)!.diff;
    expect(diffOf(1)).toEqual([{ label: '状態', redmine: '新規', board: '進行中（WIP）' }]);
    expect(diffOf(2)).toEqual([
      { label: '担当', redmine: '佐藤', board: '山田' },
      { label: '件名', redmine: '件名2', board: '新しい件名' },
      { label: '期日', redmine: '12/8(火)', board: '12/10(木)' },
    ]);
    expect(diffOf(3)).toEqual([{ label: '注記', redmine: '（なし）', board: '待ち: 部品の入荷' }]);
  });
});

describe('戻す: 書き戻さずに、付箋を Redmine の今の状態に合わせる', () => {
  it('列を移した付箋は元の列へ戻し、Redmine には何も送らない。未反映もなくなる', () => {
    const { plan: p, applied } = revertAll(placeTask(1, { member: 'sato', column: 'wip' }, '#1\n件名1'), [remote(1)]);
    expect(pushUpdatesOf(p)).toEqual([]);
    expect(placeOf(applied, 1)).toEqual({ member: 'sato', column: 'todo' });
    expect(syncedOf(applied, 1)).toMatchObject({ column: 'todo', statusName: '新規' });
    expect(pendingChanges(applied, SAMPLE_CONFIG, NOW)).toEqual([]);
  });

  it('段を移した付箋は元の人の段へ戻し、その人の色に塗り直す', () => {
    const { applied } = revertAll(placeTask(1, { member: 'yamada', column: 'todo' }, '#1\n件名1'), [remote(1)]);
    expect(placeOf(applied, 1)).toEqual({ member: 'sato', column: 'todo' });
    expect(applied.find((el) => el.id === 'wip-redmine-1')!.backgroundColor).toBe('#99e9f2');
  });

  it('件名・期日の行・待ちの理由は Redmine の値（理由は前回の値）に書き戻す', () => {
    const { applied } = revertAll(
      [
        ...placeTask(1, { member: 'sato', column: 'todo' }, '#1\n新しい件名\n期日: 12/10(木)'),
        ...placeTask(2, { member: 'sato', column: 'pending' }, '#2\n件名2\n待ち: 部品の入荷', { column: 'pending', statusName: 'フィードバック' }),
      ],
      [remote(1, { dueDate: '2026-12-08' }), remote(2, { statusName: 'フィードバック' })],
    );
    expect(textOf(applied, 1)).toBe('#1\n件名1\n期日: 12/8(火)');
    expect(textOf(applied, 2)).toBe('#2\n件名2');
    expect(pendingChanges(applied, SAMPLE_CONFIG, NOW)).toEqual([]);
  });

  it('期日の行を書き足しただけなら、行を消す（Redmine に期日がない）', () => {
    const { applied } = revertAll(placeTask(1, { member: 'sato', column: 'todo' }, '#1\n件名1\n期日: 12/10(木)'), [remote(1)]);
    expect(textOf(applied, 1)).toBe('#1\n件名1');
  });

  it('Redmine 側も変わっていたら、Redmine の今の状態の所へ置く（例: Redmine で進行中になった → WIP）', () => {
    const { applied } = revertAll(placeTask(1, { member: 'sato', column: 'pending' }, '#1\n件名1'), [remote(1, { statusName: '進行中' })]);
    expect(placeOf(applied, 1)).toEqual({ member: 'sato', column: 'wip' });
    expect(syncedOf(applied, 1)).toMatchObject({ column: 'wip', statusName: '進行中' });
  });

  it('選んだ件だけ戻し、ほかは書き戻す', () => {
    const elements = [
      ...placeTask(1, { member: 'sato', column: 'wip' }, '#1\n件名1'),
      ...placeTask(2, { member: 'sato', column: 'wip' }, '#2\n件名2'),
    ];
    const p = withReverts(plan(elements, [remote(1), remote(2)]), new Set([1]));
    expect(pushUpdatesOf(p)).toEqual([{ id: 2, statusName: '進行中' }]);
    const applied = applySync([...board, ...elements], p, new Set());
    expect(placeOf(applied, 1)).toEqual({ member: 'sato', column: 'todo' });
    expect(placeOf(applied, 2)).toEqual({ member: 'sato', column: 'wip' });
  });

  it('定期タスクの箱に入れた付箋は、開始日・期日を変えずに元の列へ戻す', () => {
    const elements = placeTask(1, { month: 3 }, '#1\n件名1\n期日: 3/20(金)', { column: 'done', statusName: '終了', due: '2026-03-20' });
    const issue = remote(1, { statusName: '終了', startDate: '2026-03-02', dueDate: '2026-03-20' });
    expect(pushUpdatesOf(plan(elements, [issue]))).not.toEqual([]);
    const { plan: p, applied } = revertAll(elements, [issue]);
    expect(pushUpdatesOf(p)).toEqual([]);
    expect(placeOf(applied, 1)).toEqual({ member: 'sato', column: 'done' });
    expect(textOf(applied, 1)).toBe('#1\n件名1\n期日: 3/20(金)');
  });

  it('別の月の箱へ移した付箋は、元の月の箱へ戻す（箱の名前に重ねない）', () => {
    const elements = placeTask(1, { month: 4 }, '#1\n件名1\n期日: 3/19(金)', { column: 'month', month: 3, due: '2027-03-19' });
    const issue = remote(1, { startDate: '2027-03-01', dueDate: '2027-03-19' });
    const { applied } = revertAll(elements, [issue]);
    expect(placeOf(applied, 1)).toEqual({ month: 3 });
    const rect = applied.find((el) => el.id === 'wip-redmine-1')!;
    expect(rect.y).toBeGreaterThanOrEqual(monthBoxFor(applied, 3)!.y + 44);
  });

  it('書き戻すものがない件（Redmine の変更の反映だけ）には「戻す」がない', () => {
    const result = plan(placeTask(1, { member: 'sato', column: 'todo' }, '#1\n件名1'), [remote(1, { statusName: '進行中' })]);
    expect(result.tasks[0].revert).toBeUndefined();
  });
});

describe('Redmine の変更の差分と「戻す」（Redmine の変更を取り消し、ボードの値を書き戻す）', () => {
  const keep = (elements: SceneElement[], issues: WipIssue[], ids = issues.map((i) => i.id)) => {
    const p = withChoices(plan(elements, issues), { keepBoard: new Set(ids) });
    return { plan: p, applied: applySync([...board, ...elements], p, new Set()) };
  };

  it('差分は「ボードの今の値 → Redmine の値」。担当・状態・件名・期日', () => {
    const result = plan(placeTask(1, { member: 'sato', column: 'todo' }, '#1\n件名1'), [
      remote(1, { assigneeId: USER.yamada, statusName: '進行中', subject: '新しい題名', dueDate: '2026-12-10' }),
    ]);
    expect(result.tasks[0].remoteDiff).toEqual([
      { label: '担当', board: '佐藤', redmine: '山田' },
      { label: '状態', board: '新規（ToDo）', redmine: '進行中' },
      { label: '件名', board: '件名1', redmine: '新しい題名' },
      { label: '期日', board: 'なし', redmine: '12/10(木)' },
    ]);
    expect(result.tasks[0].keepBoard).toBeDefined();
  });

  it('戻すと付箋は動かさず、前回の値を Redmine に書き戻す。未反映も残らない', () => {
    const { plan: p, applied } = keep(placeTask(1, { member: 'sato', column: 'todo' }, '#1\n件名1'), [
      remote(1, { assigneeId: USER.yamada, statusName: '進行中', subject: '新しい題名', dueDate: '2026-12-10' }),
    ]);
    expect(pushUpdatesOf(p)).toEqual([{ id: 1, assigneeId: USER.sato, statusName: '新規', subject: '件名1', dueDate: null }]);
    expect(placeOf(applied, 1)).toEqual({ member: 'sato', column: 'todo' });
    expect(textOf(applied, 1)).toBe('#1\n件名1');
    expect(syncedOf(applied, 1)).toMatchObject({ assigneeId: USER.sato, statusName: '新規', subject: '件名1', due: null, member: 'sato', column: 'todo' });
    expect(pendingChanges(applied, SAMPLE_CONFIG, NOW)).toEqual([]);
  });

  it('ボードの変更と Redmine の変更が両方ある件は、両方ともボードの値で書き戻す', () => {
    const { plan: p } = keep(placeTask(1, { member: 'sato', column: 'wip' }, '#1\n件名1'), [remote(1, { subject: '新しい題名' })]);
    expect(pushUpdatesOf(p)).toEqual([{ id: 1, subject: '件名1', statusName: '進行中' }]);
  });

  it('選んだ件だけ戻し、ほかは反映する', () => {
    const elements = [
      ...placeTask(1, { member: 'sato', column: 'todo' }, '#1\n件名1'),
      ...placeTask(2, { member: 'sato', column: 'todo' }, '#2\n件名2'),
    ];
    const { plan: p, applied } = keep(elements, [remote(1, { statusName: '進行中' }), remote(2, { statusName: '進行中' })], [1]);
    expect(pushUpdatesOf(p)).toEqual([{ id: 1, statusName: '新規' }]);
    expect(placeOf(applied, 1)).toEqual({ member: 'sato', column: 'todo' });
    expect(placeOf(applied, 2)).toEqual({ member: 'sato', column: 'wip' });
  });

  it('ボードの変更を戻すと Redmine の変更を戻すを両方選んだら、ボードの変更を戻す方にする', () => {
    const elements = placeTask(1, { member: 'sato', column: 'wip' }, '#1\n件名1');
    const p = withChoices(plan(elements, [remote(1, { subject: '新しい題名' })]), { revert: new Set([1]), keepBoard: new Set([1]) });
    expect(pushUpdatesOf(p)).toEqual([]);
  });

  it('Redmine の変更がない件（書き戻しだけ）には、Redmine の変更の「戻す」がない', () => {
    expect(plan(placeTask(1, { member: 'sato', column: 'wip' }, '#1\n件名1'), [remote(1)]).tasks[0].keepBoard).toBeUndefined();
  });
});

describe('取り込み: 件ごとに「取り込まない」を選べる', () => {
  it('取り込まないを選んだチケットは付箋にしない（次の同期でまた候補に出る）', () => {
    const issues = [remote(11, { subject: '新しい仕事 1' }), remote(12, { subject: '新しい仕事 2' })];
    const built = buildSyncPlan(board, SAMPLE_CONFIG, issues, [], NOW);
    const p = withChoices(built, { skipImports: new Set([12]) });
    expect(p.imports.items.map((item) => item.issue.id)).toEqual([11]);
    const applied = applySync(board, p, new Set());
    expect(applied.some((el) => el.id === 'wip-redmine-11')).toBe(true);
    expect(applied.some((el) => el.id === 'wip-redmine-12')).toBe(false);
    expect(buildSyncPlan(applied, SAMPLE_CONFIG, issues, [remote(11, { subject: '新しい仕事 1' })], NOW).imports.items.map((item) => item.issue.id)).toEqual([12]);
  });
});
