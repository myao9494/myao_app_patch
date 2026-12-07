/**
 * 仕事の流れの印（3 人とも同じものが見える。表示の絞り込みの設定で一部を切り替える）
 * - 列に入ってからの日数（WIP・ペンディング）: 付箋に列に入った日時（columnSince）を覚え、「WIP 3 日」「待ち 3 日」と出す
 * - 優先度: Redmine で既定より上の優先度（高め・急いで など）
 * - 今週の Done: 人ごとに、今週（月曜から）Done に入ったタスクの数
 */
import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor } from './boardLayout';
import { applyImport, planImport } from './importPlan';
import { normalizeTasks } from './normalize';
import { applySync, buildSyncPlan } from './syncPlan';
import { countDoneThisWeek, createTaskElements } from './taskSticky';
import { SAMPLE_CONFIG, makeIssue } from './testFixtures';
import type { CellColumn, SceneElement, WipIssue, WipTaskData } from './types';
import { DEFAULT_FILTER, computeView, type ViewFilter } from './viewFilter';

const board = buildBoardElements(SAMPLE_CONFIG);
/** 2026-12-09（水）の昼 */
const NOW = new Date(2026, 11, 9, 12).getTime();
const TODAY = '2026-12-09';
const DAY = 24 * 60 * 60 * 1000;

/** (member, column) の枠の、左から col 列目・上から row 段目に置く */
const place = (id: number, member: string | null, column: CellColumn, wip: Partial<WipTaskData> = {}, row = 0, col = 0): SceneElement[] => {
  const cell = cellRectFor(board, member, column)!;
  const [rect, text] = createTaskElements({
    x: cell.x + 20 + col * 320, y: cell.y + 20 + row * 106, subject: `件名${id}`, color: '#fff', issue: makeIssue(id, `件名${id}`, 6),
  });
  return [{ ...rect, customData: { wip: { ...(rect.customData!.wip as WipTaskData), ...wip } } }, text];
};
const wipOf = (elements: readonly SceneElement[], id: string) => elements.find((el) => el.id === id)!.customData!.wip as WipTaskData;
const view = (elements: SceneElement[], filter: Partial<ViewFilter> = {}) =>
  computeView([...board, ...elements], SAMPLE_CONFIG, { ...DEFAULT_FILTER, ...filter }, TODAY, NOW);
const chipsOf = (elements: SceneElement[], filter: Partial<ViewFilter> = {}) =>
  view(elements, filter).chips.map((c) => [c.rectId, c.items.map((i) => `${i.kind}:${i.label}`)]);

describe('列に入った日時（その場の整え）', () => {
  it('列に入ったら日時を覚え、同じ列にいる間は変えない。列を移ったら覚え直す', () => {
    const first = normalizeTasks([...board, ...place(1, 'sato', 'todo')], SAMPLE_CONFIG, undefined, NOW)!;
    expect(wipOf(first, 'wip-redmine-1').columnSince).toEqual({ column: 'todo', at: NOW });
    expect(normalizeTasks(first, SAMPLE_CONFIG, undefined, NOW + DAY)).toBeNull();

    const wipCell = cellRectFor(board, 'sato', 'wip')!;
    const moved = first.map((el) => (el.id === 'wip-redmine-1' ? { ...el, x: wipCell.x + 20 } : el));
    const again = normalizeTasks(moved, SAMPLE_CONFIG, undefined, NOW + DAY)!;
    expect(wipOf(again, 'wip-redmine-1').columnSince).toEqual({ column: 'wip', at: NOW + DAY });
  });

  it('段（人）を移っても列が同じなら日数は続く', () => {
    const first = normalizeTasks([...board, ...place(1, 'sato', 'wip')], SAMPLE_CONFIG, undefined, NOW)!;
    const yamada = cellRectFor(board, 'yamada', 'wip')!;
    const moved = first.map((el) => (el.id === 'wip-redmine-1' ? { ...el, y: yamada.y + 20 } : el));
    const before = wipOf(first, 'wip-redmine-1').columnSince;
    expect(before?.column).toBe('wip');
    expect(wipOf(normalizeTasks(moved, SAMPLE_CONFIG, undefined, NOW + DAY)!, 'wip-redmine-1').columnSince).toEqual(before);
  });

  it('覚える前からある WIP・ペンディングの付箋は、Redmine の更新日時から数える（未来の日時なら今）', () => {
    const updated = new Date(NOW - 4 * DAY).toISOString();
    const result = normalizeTasks([...board, ...place(1, 'sato', 'pending', { dates: { start: null, due: null, updated } })], SAMPLE_CONFIG, undefined, NOW)!;
    expect(wipOf(result, 'wip-redmine-1').columnSince).toEqual({ column: 'pending', at: NOW - 4 * DAY });
  });

  it('ボードの外のタスクは覚えない', () => {
    const [rect, text] = createTaskElements({ x: -5000, y: -5000, subject: 'x', color: '#fff' });
    expect(normalizeTasks([...board, rect, text], SAMPLE_CONFIG, undefined, NOW)).toBeNull();
  });
});

describe('列に入ってからの日数の印', () => {
  it('WIP・ペンディングに 1 日以上いれば「WIP 3 日」「待ち 2 日」（暦の日数）。ToDo・入った日は出さない', () => {
    const elements = [
      ...place(1, 'sato', 'wip', { columnSince: { column: 'wip', at: NOW - 3 * DAY } }),
      ...place(2, 'sato', 'pending', { columnSince: { column: 'pending', at: new Date(2026, 11, 7, 23).getTime() } }),
      ...place(3, 'yamada', 'wip', { columnSince: { column: 'wip', at: new Date(2026, 11, 9, 0, 5).getTime() } }),
      ...place(4, 'yamada', 'todo', { columnSince: { column: 'todo', at: NOW - 9 * DAY } }),
    ];
    expect(chipsOf(elements)).toEqual([
      ['wip-redmine-1', ['age:WIP 3 日']],
      ['wip-redmine-2', ['age:待ち 2 日']],
    ]);
  });

  it('「止まっている印」をオンにすると、N 日以上のものは枠の印になる（日数の札は重ねて出さない）', () => {
    const elements = [
      ...place(1, 'sato', 'wip', { columnSince: { column: 'wip', at: NOW - 6 * DAY } }),
      ...place(2, 'sato', 'pending', { columnSince: { column: 'pending', at: NOW - 5 * DAY } }),
      ...place(3, 'yamada', 'wip', { columnSince: { column: 'wip', at: NOW - 2 * DAY } }),
    ];
    const result = view(elements, { markStale: true, staleDays: 5 });
    expect(result.marks.map((m) => [m.rectId, m.kind, m.label])).toEqual([
      ['wip-redmine-1', 'stale', 'WIP 6 日'],
      ['wip-redmine-2', 'stale', '待ち 5 日'],
    ]);
    expect(result.chips.map((c) => [c.rectId, c.items.map((i) => i.label)])).toEqual([['wip-redmine-3', ['WIP 2 日']]]);
  });
});

describe('優先度', () => {
  const high = (id: number, priorityName: string, priorityHigh: boolean): WipIssue => ({ ...makeIssue(id, `件名${id}`, 6), priorityName, priorityHigh });

  it('既定より上の優先度は、取り込みで付箋に覚えて札を出す', () => {
    const imported = applyImport(board, planImport(board, SAMPLE_CONFIG, [high(1, '急いで', true), high(2, '通常', false)], TODAY));
    expect(wipOf(imported, 'wip-redmine-1').priority).toBe('急いで');
    expect(wipOf(imported, 'wip-redmine-2').priority).toBeNull();
    const result = computeView(imported, SAMPLE_CONFIG, DEFAULT_FILTER, TODAY, NOW);
    expect(result.chips.map((c) => [c.rectId, c.items.map((i) => `${i.kind}:${i.label}`)])).toEqual([['wip-redmine-1', ['priority:急いで']]]);
  });

  it('Redmine で優先度が変わったら、同期で付箋の優先度を直す（書き戻しはしない）', () => {
    const elements = [...board, ...place(1, 'sato', 'todo', { synced: { subject: '件名1', assigneeId: 6, statusName: '新規', projectId: 1, member: 'sato', column: 'todo', reason: '', due: null }, dates: { start: null, due: null, updated: '2026-12-01T09:00:00Z' }, priority: null })];
    const plan = buildSyncPlan(elements, SAMPLE_CONFIG, [], [high(1, '今すぐ', true)], NOW);
    expect(plan.tasks.map((t) => [t.id, t.describe])).toEqual([[1, []]]);
    expect(wipOf(applySync(elements, plan, new Set()), 'wip-redmine-1').priority).toBe('今すぐ');
    // 変わらなければ何もしない
    const synced = applySync(elements, plan, new Set());
    expect(buildSyncPlan(synced, SAMPLE_CONFIG, [], [high(1, '今すぐ', true)], NOW).tasks).toEqual([]);
  });
});

describe('今週の Done', () => {
  it('人ごとに、今週（月曜 0 時から）Done に入ったタスクを数える。共通の段・先週の分は数えない', () => {
    const monday = new Date(2026, 11, 7, 0, 0).getTime();
    const elements = [
      ...board,
      ...place(1, 'sato', 'done', { doneAt: monday }, 0),
      ...place(2, 'sato', 'done', { doneAt: NOW - 1000 }, 1),
      ...place(3, 'sato', 'done', { doneAt: monday - 1 }, 2),
      ...place(4, 'yamada', 'done', { doneAt: NOW }, 0),
    ];
    expect(countDoneThisWeek(elements, NOW)).toEqual({ yamada: 1, sato: 2 });
  });

  it('日曜は、その週（前の月曜から）', () => {
    const sunday = new Date(2026, 11, 13, 22).getTime();
    const elements = [...board, ...place(1, 'sato', 'done', { doneAt: new Date(2026, 11, 7, 9).getTime() })];
    expect(countDoneThisWeek(elements, sunday)).toEqual({ yamada: 0, sato: 1 });
  });
});
