/** 期日の同期: 付箋の「期日: 12/10(木)」の行と Redmine の期日を行き来させる（両方で変わったらボードを優先） */
import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor } from './boardLayout';
import { applyImport, planImport } from './importPlan';
import { applySync, buildSyncPlan, createItemsOf, pushUpdatesOf, type CreateResult } from './syncPlan';
import { createTaskElements } from './taskSticky';
import { SAMPLE_CONFIG, makeIssue } from './testFixtures';
import type { SceneElement, TaskSnapshot, WipIssue } from './types';

const board = buildBoardElements(SAMPLE_CONFIG);
/** 2026-12-06（日）の昼 */
const NOW = new Date(2026, 11, 6, 12).getTime();

const remote = (id: number, dueDate: string | null): WipIssue => ({ ...makeIssue(id, `件名${id}`, 6), dueDate });

/** 佐藤の ToDo に登録済みのタスクを置く。due は前回そろえた時点の期日（undefined なら古い付箋で、期日を覚えていない） */
const placeTask = (id: number, text: string, due: string | null | undefined): SceneElement[] => {
  const cell = cellRectFor(board, 'sato', 'todo')!;
  const [rect, label] = createTaskElements({ x: cell.x + 20, y: cell.y + 20, subject: `件名${id}`, color: '#99e9f2', issue: makeIssue(id, `件名${id}`, 6) });
  const synced: TaskSnapshot = {
    subject: `件名${id}`, assigneeId: 6, statusName: '新規', projectId: 1, member: 'sato', column: 'todo', reason: '',
    ...(due !== undefined ? { due } : {}),
  };
  return [
    { ...rect, customData: { wip: { kind: 'task', redmineId: id, synced, dates: { start: null, due: due ?? null, updated: '2026-12-01T09:00:00Z' } } } },
    { ...label, text, originalText: text },
  ];
};

const plan = (elements: SceneElement[], boardIssues: WipIssue[], issues: WipIssue[] = []) =>
  buildSyncPlan([...board, ...elements], SAMPLE_CONFIG, issues, boardIssues, NOW);

const textOf = (elements: readonly SceneElement[], rectId: string) =>
  elements.find((el) => el.containerId === rectId && !el.isDeleted)?.originalText;

describe('ボード → Redmine', () => {
  it('期日の行を書き換えたら、期日を書き戻す', () => {
    const result = plan(placeTask(1, '#1\n件名1\n期日: 12/20', '2026-12-10'), [remote(1, '2026-12-10')]);
    expect(pushUpdatesOf(result)).toEqual([{ id: 1, dueDate: '2026-12-20' }]);
    expect(result.tasks[0].describe).toEqual(['期日 → 12/20(日)']);
    expect(result.tasks[0].next.due).toBe('2026-12-20');
  });

  it('期日の行を消したら（空にしたら）、期日を消す', () => {
    expect(pushUpdatesOf(plan(placeTask(1, '#1\n件名1', '2026-12-10'), [remote(1, '2026-12-10')]))).toEqual([{ id: 1, dueDate: null }]);
    const emptied = plan(placeTask(1, '#1\n件名1\n期日:', '2026-12-10'), [remote(1, '2026-12-10')]);
    expect(pushUpdatesOf(emptied)).toEqual([{ id: 1, dueDate: null }]);
    expect(emptied.tasks[0].describe).toEqual(['期日を消す']);
  });

  it('付箋に期日を新しく書いたら書き戻す', () => {
    expect(pushUpdatesOf(plan(placeTask(1, '#1\n件名1\n期日: 1/5', null), [remote(1, null)]))).toEqual([{ id: 1, dueDate: '2027-01-05' }]);
  });

  it('読めない期日は書き戻さず、確認画面で知らせる', () => {
    const result = plan(placeTask(1, '#1\n件名1\n期日: あさって', '2026-12-10'), [remote(1, '2026-12-10')]);
    expect(pushUpdatesOf(result)).toEqual([]);
    expect(result.warnings).toEqual(['#1 期日「あさって」を読めません（例: 期日: 12/10）。期日は書き戻しません']);
  });

  it('書き方が違うだけ（曜日の有無・年付き）なら書き戻さない', () => {
    expect(pushUpdatesOf(plan(placeTask(1, '#1\n件名1\n期日: 2026/12/10', '2026-12-10'), [remote(1, '2026-12-10')]))).toEqual([]);
    expect(plan(placeTask(1, '#1\n件名1\n期日: 12/10(木)', '2026-12-10'), [remote(1, '2026-12-10')]).tasks).toEqual([]);
  });
});

describe('Redmine → ボード', () => {
  it('Redmine で期日が変わったら、付箋の期日の行を書き換える', () => {
    const elements = placeTask(1, '#1\n件名1\n期日: 12/10(木)', '2026-12-10');
    const result = plan(elements, [remote(1, '2026-12-15')]);
    expect(pushUpdatesOf(result)).toEqual([]);
    expect(result.tasks[0].remoteNotes).toEqual(['Redmine で期日が 12/15(火) に変わりました']);
    const applied = applySync([...board, ...elements], result, new Set());
    expect(textOf(applied, 'wip-redmine-1')).toBe('#1\n件名1\n期日: 12/15(火)');
    expect(applied.find((el) => el.id === 'wip-redmine-1')!.customData!.wip.synced.due).toBe('2026-12-15');
  });

  it('Redmine で期日が消えたら、期日の行を消す', () => {
    const elements = placeTask(1, '#1\n件名1\n期日: 12/10(木)', '2026-12-10');
    const applied = applySync([...board, ...elements], plan(elements, [remote(1, null)]), new Set());
    expect(textOf(applied, 'wip-redmine-1')).toBe('#1\n件名1');
  });

  it('両方で変わっていたらボードを優先する', () => {
    const result = plan(placeTask(1, '#1\n件名1\n期日: 12/20', '2026-12-10'), [remote(1, '2026-12-15')]);
    expect(pushUpdatesOf(result)).toEqual([{ id: 1, dueDate: '2026-12-20' }]);
    expect(result.tasks[0].remoteNotes).toEqual([]);
  });

  it('期日を覚えていない古い付箋: 行がなければ Redmine の期日を書き足す（Redmine の期日は消さない）', () => {
    const elements = placeTask(1, '#1\n件名1', undefined);
    const result = plan(elements, [remote(1, '2026-12-10')]);
    expect(pushUpdatesOf(result)).toEqual([]);
    const applied = applySync([...board, ...elements], result, new Set());
    expect(textOf(applied, 'wip-redmine-1')).toBe('#1\n件名1\n期日: 12/10(木)');
    expect(applied.find((el) => el.id === 'wip-redmine-1')!.customData!.wip.synced.due).toBe('2026-12-10');
  });

  it('期日を覚えていない古い付箋でも、期日の行を書いていれば書き戻す。期日がどちらにもなければ何もしない', () => {
    expect(pushUpdatesOf(plan(placeTask(1, '#1\n件名1\n期日: 12/20', undefined), [remote(1, null)]))).toEqual([{ id: 1, dueDate: '2026-12-20' }]);
    expect(plan(placeTask(1, '#1\n件名1', undefined), [remote(1, null)]).tasks).toEqual([]);
  });

  it('書き戻しに失敗したら、付箋の行も同期時点の期日も変えない', () => {
    const elements = placeTask(1, '#1\n件名1\n期日: 12/20', '2026-12-10');
    const result = plan(elements, [remote(1, '2026-12-10')]);
    const applied = applySync([...board, ...elements], result, new Map([[1, '期日を変えられませんでした']]));
    expect(textOf(applied, 'wip-redmine-1')).toBe('#1\n件名1\n期日: 12/20');
    expect(applied.find((el) => el.id === 'wip-redmine-1')!.customData!.wip.synced.due).toBe('2026-12-10');
  });

  it('書き戻した期日は、付箋の日付（期日の印に使う）にも入れる', () => {
    const elements = placeTask(1, '#1\n件名1\n期日: 12/20', '2026-12-10');
    const applied = applySync([...board, ...elements], plan(elements, [remote(1, '2026-12-10')]), new Set());
    expect(applied.find((el) => el.id === 'wip-redmine-1')!.customData!.wip.dates.due).toBe('2026-12-20');
  });
});

describe('取り込みと登録', () => {
  it('取り込んだ付箋には期日の行を書き、同期時点の期日を覚える', () => {
    const issue = { ...makeIssue(1, '治具の手配', 6), dueDate: '2026-12-10' };
    const result = applyImport(board, planImport(board, SAMPLE_CONFIG, [issue], '2026-12-06'));
    expect(textOf(result, 'wip-redmine-1')).toBe('#1\n治具の手配\n期日: 12/10(木)');
    expect(result.find((el) => el.id === 'wip-redmine-1')!.customData!.wip.synced.due).toBe('2026-12-10');
  });

  it('未登録のタスクの期日の行は、登録のときに期日にする。読めなければ登録しない', () => {
    const cell = cellRectFor(board, 'sato', 'todo')!;
    const make = (text: string, x: number): SceneElement[] => {
      const [rect, label] = createTaskElements({ x: cell.x + x, y: cell.y + 20, subject: '', color: '#99e9f2' });
      return [rect, { ...label, text, originalText: text }];
    };
    const ok = make('未登録\n治具の手配\n期日: 12/10', 20);
    const bad = make('未登録\n手順書\n期日: そのうち', 340);
    const result = plan([...ok, ...bad], []);
    expect(createItemsOf(result)).toEqual([
      expect.objectContaining({ elementId: ok[0].id, subject: '治具の手配', dueDate: '2026-12-10' }),
    ]);
    expect(result.skipped).toEqual([{ rectId: bad[0].id, reason: '期日を読めません（例: 期日: 12/10）' }]);

    const created: CreateResult[] = [{ elementId: ok[0].id, ok: true, existed: false, error: null, issue: { id: 77, subject: '治具の手配', assigneeId: 6, statusName: '新規', dueDate: '2026-12-10' } }];
    const applied = applySync([...board, ...ok, ...bad], result, new Set(), undefined, created);
    expect(textOf(applied, 'wip-redmine-77')).toBe('#77\n治具の手配\n期日: 12/10(木)');
    expect(applied.find((el) => el.id === 'wip-redmine-77')!.customData!.wip.synced.due).toBe('2026-12-10');
  });
});

