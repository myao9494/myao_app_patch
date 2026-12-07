/**
 * @vitest-environment jsdom
 * キーボードでの行の移動（Alt + 矢印）の、動かす先の決め方のテスト
 */
import { describe, expect, it } from 'vitest';
import type { Task } from '../../../types/gantt';
import { buildChildrenMap } from '../../../utils/filterUtils';
import { buildProcessRowStates } from '../../../utils/processRows';
import { planKeyboardMove, type KeyboardMoveResult } from '../rowKeyboardMove';
import { buildOccurrenceTree, buildRows } from '../rowModel';

function makeTask(id: number, overrides: Partial<Task> = {}): Task {
  return {
    id, text: `T${id}`, start_date: '2026-11-02 00:00:00', end_date: '2026-11-03 00:00:00', duration: 1,
    progress: 0, parent: 0, kind_task: 1, owner_id: 0, sortorder: id, ...overrides,
  };
}

// 1 プロジェクト A
//   3, 4, 5 タスク（4 には子 6 がある）
// 2 プロジェクト B（子なし）
const tasks = [
  makeTask(1, { kind_task: 2, sortorder: 0 }),
  makeTask(2, { kind_task: 2, sortorder: 1 }),
  makeTask(3, { parent: 1, sortorder: 0 }),
  makeTask(4, { parent: 1, sortorder: 1, kind_task: 2 }),
  makeTask(5, { parent: 1, sortorder: 2 }),
  makeTask(6, { parent: 4, sortorder: 0 }),
];
const tree = buildOccurrenceTree(tasks, []);
const rows = buildRows(tree, {
  visibleTaskIds: null,
  expandedOverrides: new Map(),
  defaultExpanded: true,
  processRowStates: buildProcessRowStates(tasks, buildChildrenMap(tasks)),
});
const row = (key: string) => rows.find((item) => item.key === key)!;

function plan(direction: Parameters<typeof planKeyboardMove>[0], ...keys: string[]): KeyboardMoveResult {
  return planKeyboardMove(direction, keys.map(row), tree);
}

describe('planKeyboardMove', () => {
  it('↑: 1つ上の兄弟の前へ。先頭ならそれ以上動かさないこと', () => {
    const result = plan('up', '1/4');
    expect(result).toMatchObject({ plan: { toParentId: 1, beforeChildId: 3, newKeys: ['1/4'] } });
    expect(plan('up', '1/3')).toEqual({ reason: expect.stringContaining('これ以上上へ') });
  });

  it('↓: 1つ下の兄弟の、さらに次の前へ。末尾ならそれ以上動かさないこと', () => {
    expect(plan('down', '1/3')).toMatchObject({ plan: { toParentId: 1, beforeChildId: 5 } });
    expect(plan('down', '1/4')).toMatchObject({ plan: { toParentId: 1, beforeChildId: null } });
    expect(plan('down', '1/5')).toEqual({ reason: expect.stringContaining('これ以上下へ') });
  });

  it('複数選択は、まとめて1つ上 / 下へ動かすこと', () => {
    expect(plan('up', '1/4', '1/5')).toMatchObject({ plan: { beforeChildId: 3, newKeys: ['1/4', '1/5'] } });
    expect(plan('down', '1/3', '1/4')).toMatchObject({ plan: { beforeChildId: null } });
  });

  it('→: すぐ上の兄弟がプロジェクト（または子を持つ行）なら、その末尾の子にすること', () => {
    // 5 のすぐ上の 4 は子を持つ
    expect(plan('indent', '1/5')).toMatchObject({ plan: { toParentId: 4, beforeChildId: null, newKeys: ['1/4/5'] } });
  });

  it('→: すぐ上が子を持てないふつうのタスクなら字下げしない（工程行にしてしまわない）こと', () => {
    expect(plan('indent', '1/4')).toEqual({ reason: expect.stringContaining('子を持てる行ではない') });
    expect(plan('indent', '1/3')).toEqual({ reason: expect.stringContaining('すぐ上に兄弟の行がありません') });
  });

  it('←: 親の次（親の兄弟の並びの、親のすぐ後ろ）へ出すこと。最上位は出せない', () => {
    expect(plan('outdent', '1/4/6')).toMatchObject({ plan: { toParentId: 1, beforeChildId: 5, newKeys: ['1/6'] } });
    // 親 1 は最上位: 1 の次（2）の前
    expect(plan('outdent', '1/3')).toMatchObject({ plan: { toParentId: 0, beforeChildId: 2, newKeys: ['3'] } });
    expect(plan('outdent', '1')).toEqual({ reason: expect.stringContaining('最上位') });
  });

  it('親が違う行をまとめては動かせず、何も選んでいなければ知らせること', () => {
    expect(plan('up', '1/3', '1/4/6')).toEqual({ reason: expect.stringContaining('親が違う') });
    expect(planKeyboardMove('up', [], tree)).toEqual({ reason: expect.stringContaining('選んでください') });
  });
});
