/** 開始日・期日・更新日時を付箋に持たせる（表示のフィルターと印に使う。書き戻しの判定には使わない） */
import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor } from './boardLayout';
import { applyImport, planImport } from './importPlan';
import { applySync, buildSyncPlan, pushUpdatesOf } from './syncPlan';
import { createTaskElements } from './taskSticky';
import { SAMPLE_CONFIG, makeIssue } from './testFixtures';
import type { WipIssue } from './types';

const board = buildBoardElements(SAMPLE_CONFIG);
const withDates = (issue: WipIssue, startDate: string | null, dueDate: string | null, updatedOn = '2026-12-01T09:00:00Z'): WipIssue => ({
  ...issue, startDate, dueDate, updatedOn,
});

describe('付箋の日付', () => {
  it('取り込んだ付箋は、開始日・期日・更新日時を持つ', () => {
    const issue = withDates(makeIssue(1, 'a', 6), '2026-12-10', '2026-12-20');
    const result = applyImport(board, planImport(board, SAMPLE_CONFIG, [issue]));
    expect(result.find((el) => el.id === 'wip-redmine-1')!.customData!.wip.dates).toEqual({
      start: '2026-12-10', due: '2026-12-20', updated: '2026-12-01T09:00:00Z',
    });
  });

  it('Redmine で日付が変わったら、同期で付箋の日付を直す（書き戻しはしない）', () => {
    const cell = cellRectFor(board, 'sato', 'todo')!;
    const issue = makeIssue(1, '件名1', 6);
    const [rect, text] = createTaskElements({
      x: cell.x + 20, y: cell.y + 20, subject: '件名1', color: '#99e9f2', issue, placed: { member: 'sato', column: 'todo' },
    });
    const elements = [...board, rect, text];
    const plan = buildSyncPlan(elements, SAMPLE_CONFIG, [], [withDates(issue, '2026-12-05', '2026-12-08', '2026-12-03T10:00:00Z')]);
    expect(pushUpdatesOf(plan)).toEqual([]);
    expect(plan.tasks.map((t) => t.id)).toEqual([1]);
    const result = applySync(elements, plan, new Set());
    expect(result.find((el) => el.id === rect.id)!.customData!.wip.dates).toEqual({
      start: '2026-12-05', due: '2026-12-08', updated: '2026-12-03T10:00:00Z',
    });
    // 変わらなければ何もしない
    expect(buildSyncPlan(result, SAMPLE_CONFIG, [], [withDates(issue, '2026-12-05', '2026-12-08', '2026-12-03T10:00:00Z')]).tasks).toEqual([]);
  });
});
