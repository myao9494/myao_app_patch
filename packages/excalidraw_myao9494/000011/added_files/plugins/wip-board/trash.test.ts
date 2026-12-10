import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor, centerOf } from './boardLayout';
import { applySync, buildSyncPlan, pushUpdatesOf } from './syncPlan';
import { createTaskElements, tasksOutsideBoard } from './taskSticky';
import { SAMPLE_CONFIG, makeIssue } from './testFixtures';
import { TRASH_ID, TRASH_NOTE, addTrash, findTrash, hasTrash, isInTrash } from './trash';
import type { SceneElement, WipIssue } from './types';

const board = buildBoardElements(SAMPLE_CONFIG);
const NOW = Date.UTC(2026, 11, 3);

/** ゴミ箱の中に置いた付箋（id が null なら未登録） */
const inTrash = (elements: readonly SceneElement[], id: number | null, subject = `件名${id}`) => {
  const box = findTrash(elements)!;
  const [rect, label] = createTaskElements({
    x: box.x + 20,
    y: box.y + 60,
    subject,
    color: '#fff',
    ...(id === null ? {} : { issue: makeIssue(id, subject, 6), placed: { member: 'sato', column: 'todo' } }),
  });
  return [rect, label] as SceneElement[];
};
const remote = (id: number, statusName = '新規'): WipIssue => ({ ...makeIssue(id, `件名${id}`, 6), statusName });

describe('ゴミ箱の箱', () => {
  it('ボードを描くと、左の共通の領域の上に同じ幅で置く（付箋の中心が入っていればゴミ箱の中）', () => {
    expect(hasTrash(board)).toBe(true);
    const box = findTrash(board)!;
    const common = cellRectFor(board, null, 'new')!;
    expect(box.id).toBe(TRASH_ID);
    expect({ x: box.x, width: box.width }).toEqual({ x: common.x, width: common.width });
    expect(box.y + box.height).toBeLessThan(common.y);
    expect(box.locked).toBeFalsy(); // 共通の領域と同じく、マウスで大きさを変えられる
    const center = centerOf(box);
    expect(isInTrash(board, center.x, center.y)).toBe(true);
    expect(isInTrash(board, common.x + 10, common.y + 100)).toBe(false);
  });

  it('前に描いたボードには足せる（もうあれば何もしない）', () => {
    const old = board.filter((el) => el.id !== TRASH_ID && el.containerId !== TRASH_ID);
    expect(hasTrash(old)).toBe(false);
    const added = addTrash(old);
    expect(findTrash(added)).toMatchObject({ x: findTrash(board)!.x, y: findTrash(board)!.y });
    expect(addTrash(added)).toBe(added);
  });

  it('ゴミ箱の中のタスクは「ボードの外のタスク」に数えない', () => {
    expect(tasksOutsideBoard([...board, ...inTrash(board, 1)])).toEqual([]);
  });
});

describe('ゴミ箱に入れたタスクの同期', () => {
  it('登録済みなら「不要になったため完了」の注記を付けて Done のステータスにし、付箋を消す', () => {
    const task = inTrash(board, 1);
    const plan = buildSyncPlan([...board, ...task], SAMPLE_CONFIG, [], [remote(1)], NOW);
    expect(pushUpdatesOf(plan)).toEqual([{ id: 1, statusName: '終了', notes: TRASH_NOTE }]);
    expect(TRASH_NOTE).toBe('不要になったため完了');
    expect(plan.trash).toEqual([{ rectId: task[0].id, id: 1, subject: '件名1' }]);
    const applied = applySync([...board, ...task], plan, new Set());
    expect(applied.filter((el) => task.some((t) => t.id === el.id)).every((el) => el.isDeleted)).toBe(true);
  });

  it('書き戻せなければ付箋を残して理由の印を付ける（次の同期でやり直す）', () => {
    const task = inTrash(board, 1);
    const plan = buildSyncPlan([...board, ...task], SAMPLE_CONFIG, [], [remote(1)], NOW);
    const applied = applySync([...board, ...task], plan, new Map([[1, '終了にできませんでした']]));
    const rect = applied.find((el) => el.id === task[0].id)!;
    expect(rect.isDeleted).toBeFalsy();
    expect(rect.customData!.wip.syncError).toBe('終了にできませんでした');
  });

  it('Redmine でもう完了・見つからないチケットは、書き戻さずに付箋だけ消す', () => {
    const done = inTrash(board, 1);
    const gone = inTrash(board, 2).map((el) => ({ ...el, y: el.y + 100 }));
    const plan = buildSyncPlan([...board, ...done, ...gone], SAMPLE_CONFIG, [], [remote(1, '終了')], NOW);
    expect(pushUpdatesOf(plan)).toEqual([]);
    expect(plan.missing).toEqual([]);
    expect(plan.trash.map((t) => t.id)).toEqual([1, 2]);
    const applied = applySync([...board, ...done, ...gone], plan, new Set());
    expect(applied.filter((el) => [...done, ...gone].some((t) => t.id === el.id)).every((el) => el.isDeleted)).toBe(true);
  });

  it('未登録のタスクは登録せず、付箋だけ消す', () => {
    const draft = inTrash(board, null, '要らないメモ');
    const plan = buildSyncPlan([...board, ...draft], SAMPLE_CONFIG, [], [], NOW);
    expect(plan.registrations).toEqual([]);
    expect(plan.skipped).toEqual([]);
    expect(plan.trash).toEqual([{ rectId: draft[0].id, id: null, subject: '要らないメモ' }]);
    const applied = applySync([...board, ...draft], plan, new Set());
    expect(applied.find((el) => el.id === draft[0].id)!.isDeleted).toBe(true);
  });
});
