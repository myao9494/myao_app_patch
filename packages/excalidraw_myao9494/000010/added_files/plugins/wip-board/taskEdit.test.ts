/**
 * 「タスクの編集」画面で Redmine に保存した後、付箋を Redmine の値にそろえる（taskEdit.ts）
 *
 * - 題名・期日の行・見出しを書き直し、同期時点の値（synced）・日付・優先度を Redmine の値にする（次の同期で書き戻さない）
 * - 担当者が変われば段を、ステータスが変われば列を移す（同期で Redmine の変更を取り込むときと同じ置き方）
 * - ボードで動かしたまま同期していなかった付箋は、Redmine の値の所へ置き直す（編集画面が Redmine を正として保存したため）
 * - 前回の同期で付いた「反映できなかった」の印は消す
 */
import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor, centerOf, findCellAt } from './boardLayout';
import { addMonthBlock, findMonthAt, monthBoxFor } from './recurring';
import { pendingChanges } from './syncStatus';
import { createTaskElements } from './taskSticky';
import { applyIssueEdit, editableTaskOf, pendingBoardChangesOf } from './taskEdit';
import { SAMPLE_CONFIG, fakeMeasure, makeIssue } from './testFixtures';
import type { CellColumn, SceneElement, TaskSnapshot, WipIssue, WipTaskData } from './types';

const board = addMonthBlock(buildBoardElements(SAMPLE_CONFIG)) as SceneElement[];
const NOW = new Date(2026, 11, 6, 12).getTime(); // 2026-12-06（日）
const SATO = 6;
const YAMADA = 5;

type Where = { month: number } | { member: string | null; column: CellColumn };

const placeTask = (id: number, where: Where, text: string, snapshot: Partial<TaskSnapshot> = {}, extra: Partial<WipTaskData> = {}) => {
  const box = 'month' in where ? monthBoxFor(board, where.month)! : cellRectFor(board, where.member, where.column)!;
  const [rect, label] = createTaskElements({ x: box.x + 20, y: box.y + 50, subject: `件名${id}`, color: '#fff', issue: makeIssue(id, `件名${id}`, SATO) });
  const synced: TaskSnapshot = {
    subject: `件名${id}`, assigneeId: SATO, statusName: '新規', projectId: 1, member: 'sato', column: 'todo', reason: '', due: null,
    ...snapshot,
  };
  return [
    { ...rect, customData: { wip: { kind: 'task', redmineId: id, synced, dates: { start: null, due: synced.due ?? null, updated: '2026-12-01T09:00:00Z' }, ...extra } } },
    { ...label, text, originalText: text },
  ] as SceneElement[];
};

const issue = (id: number, fields: Partial<WipIssue> = {}): WipIssue => ({ ...makeIssue(id, `件名${id}`, SATO), ...fields });
const edit = (elements: SceneElement[], updated: WipIssue) =>
  applyIssueEdit([...board, ...elements], `wip-redmine-${updated.id}`, updated, SAMPLE_CONFIG, fakeMeasure, NOW);
const rectOf = (elements: readonly SceneElement[], id: number) => elements.find((el) => el.id === `wip-redmine-${id}`)!;
const wipOf = (elements: readonly SceneElement[], id: number) => rectOf(elements, id).customData!.wip as WipTaskData;
const textOf = (elements: readonly SceneElement[], id: number) =>
  elements.find((el) => el.containerId === `wip-redmine-${id}` && !el.isDeleted)?.originalText;
const placeOf = (elements: readonly SceneElement[], id: number) => {
  const { x, y } = centerOf(rectOf(elements, id));
  const month = findMonthAt(elements, x, y);
  return month !== null ? { month } : findCellAt(elements, x, y);
};

describe('applyIssueEdit: 保存した後の付箋', () => {
  it('題名・期日の行を書き直し、同期時点の値を Redmine の値にする（次の同期で書き戻すものがない）', () => {
    const elements = placeTask(1, { member: 'sato', column: 'todo' }, '#1\n件名1');
    const updated = issue(1, { subject: '新しい題名', startDate: '2026-12-07', dueDate: '2026-12-11', updatedOn: '2026-12-06T03:00:00Z' });
    const result = edit(elements, updated);
    expect(textOf(result, 1)).toBe('#1\n新しい題名\n期日: 12/11(金)');
    expect(wipOf(result, 1).synced).toMatchObject({ subject: '新しい題名', due: '2026-12-11', member: 'sato', column: 'todo' });
    expect(wipOf(result, 1).dates).toEqual({ start: '2026-12-07', due: '2026-12-11', updated: '2026-12-06T03:00:00Z' });
    expect(placeOf(result, 1)).toMatchObject({ member: 'sato', column: 'todo' });
    expect(pendingChanges(result, SAMPLE_CONFIG, NOW)).toEqual([]);
  });

  it('期日をなくしたら期日の行を消す', () => {
    const elements = placeTask(1, { member: 'sato', column: 'todo' }, '#1\n件名1\n期日: 12/11(金)', { due: '2026-12-11' });
    const result = edit(elements, issue(1, { dueDate: null }));
    expect(textOf(result, 1)).toBe('#1\n件名1');
    expect(wipOf(result, 1).synced?.due).toBeNull();
  });

  it('ステータスを変えたら列を、担当者を変えたら段を移す', () => {
    const elements = [
      ...placeTask(1, { member: 'sato', column: 'todo' }, '#1\n件名1'),
      ...placeTask(2, { member: 'sato', column: 'todo' }, '#2\n件名2'),
      ...placeTask(3, { member: 'sato', column: 'todo' }, '#3\n件名3'),
    ];
    let result = edit(elements, issue(1, { statusName: '進行中' }));
    result = applyIssueEdit(result, 'wip-redmine-2', issue(2, { assigneeId: YAMADA }), SAMPLE_CONFIG, fakeMeasure, NOW);
    result = applyIssueEdit(result, 'wip-redmine-3', issue(3, { assigneeId: null }), SAMPLE_CONFIG, fakeMeasure, NOW);
    expect(placeOf(result, 1)).toMatchObject({ member: 'sato', column: 'wip' });
    expect(placeOf(result, 2)).toMatchObject({ member: 'yamada', column: 'todo' });
    expect(rectOf(result, 2).backgroundColor).toBe('#d0bfff'); // 山田の色
    expect(placeOf(result, 3)).toMatchObject({ member: null, column: 'new' });
    expect(wipOf(result, 1).synced).toMatchObject({ statusName: '進行中', column: 'wip' });
    expect(wipOf(result, 2).synced).toMatchObject({ assigneeId: YAMADA, member: 'yamada' });
    expect(pendingChanges(result, SAMPLE_CONFIG, NOW)).toEqual([]);
  });

  it('メンバー以外を担当にしたら、付箋は動かさない', () => {
    const elements = placeTask(1, { member: 'sato', column: 'wip' }, '#1\n件名1', { column: 'wip', statusName: '進行中' });
    const result = edit(elements, issue(1, { assigneeId: 99, assigneeName: '他チームの人', statusName: '進行中' }));
    expect(placeOf(result, 1)).toMatchObject({ member: 'sato', column: 'wip' });
  });

  it('説明・進捗率だけを変えたときは付箋を動かさない（列に当たらない「誰でもできる」の付箋も）', () => {
    const elements = placeTask(1, { member: 'sato', column: 'pool' }, '#1\n件名1', { column: 'pool' });
    const result = edit(elements, issue(1));
    expect(placeOf(result, 1)).toMatchObject({ member: 'sato', column: 'pool' });
  });

  it('ボードで動かして同期していなかった付箋は、Redmine の値の所へ置き直す', () => {
    // 前回そろえたのは佐藤の ToDo。ボードで WIP へ動かしたが同期していない。Redmine のステータスは新規のまま
    const elements = placeTask(1, { member: 'sato', column: 'wip' }, '#1\n件名1');
    const result = edit(elements, issue(1, { subject: '題名だけ変えた' }));
    expect(placeOf(result, 1)).toMatchObject({ member: 'sato', column: 'todo' });
    expect(pendingChanges(result, SAMPLE_CONFIG, NOW)).toEqual([]);
  });

  it('定期タスクの枠の付箋は、枠に置いたまま', () => {
    const elements = placeTask(1, { month: 4 }, '#1\n件名1', { column: 'month', month: 4, statusName: '新規' });
    const result = edit(elements, issue(1, { statusName: '進行中', assigneeId: YAMADA }));
    expect(placeOf(result, 1)).toEqual({ month: 4 });
    expect(wipOf(result, 1).synced).toMatchObject({ column: 'month', month: 4, statusName: '進行中', assigneeId: YAMADA });
  });

  it('待ちの理由の行は残す', () => {
    const elements = placeTask(1, { member: 'sato', column: 'pending' }, '#1\n件名1\n待ち: 部品の入荷',
      { column: 'pending', statusName: 'フィードバック', reason: '部品の入荷' });
    const result = edit(elements, issue(1, { statusName: 'フィードバック', dueDate: '2026-12-11' }));
    // 行の並びは付箋の決まった形（formatTaskText: 見出し・件名・期日・待ち）
    expect(textOf(result, 1)).toBe('#1\n件名1\n期日: 12/11(金)\n待ち: 部品の入荷');
  });

  it('優先度の札と「反映できなかった」の印をそろえる', () => {
    const elements = placeTask(1, { member: 'sato', column: 'todo' }, '#1\n件名1', {}, { syncError: '書き戻せませんでした', priority: null });
    const result = edit(elements, issue(1, { priorityName: '急いで', priorityHigh: true }));
    expect(wipOf(result, 1).syncError).toBeUndefined();
    expect(wipOf(result, 1).priority).toBe('急いで');
  });

  it('付箋の高さを文字に合わせる', () => {
    const elements = placeTask(1, { member: 'sato', column: 'todo' }, '#1\n件名1');
    const result = edit(elements, issue(1, { dueDate: '2026-12-11' }));
    // 3 行 × 25 + 余白（fakeMeasure）。少なくとも 2 行のときより高い
    expect(rectOf(result, 1).height).toBeGreaterThanOrEqual(75);
  });

  it('付箋がなければ何も変えない', () => {
    const elements = placeTask(1, { member: 'sato', column: 'todo' }, '#1\n件名1');
    const before = [...board, ...elements];
    expect(applyIssueEdit(before, 'wip-redmine-999', issue(999), SAMPLE_CONFIG, fakeMeasure, NOW)).toEqual(before);
  });
});

describe('editableTaskOf: 右クリックの「タスクの編集」を出す付箋', () => {
  it('Redmine とつながったタスクを 1 枚だけ選んでいれば、その付箋とチケット番号', () => {
    const elements = [...board, ...placeTask(7, { member: 'sato', column: 'todo' }, '#7\n件名7')];
    const textId = elements.find((el) => el.containerId === 'wip-redmine-7')!.id;
    expect(editableTaskOf(elements, { 'wip-redmine-7': true })).toEqual({ rectId: 'wip-redmine-7', redmineId: 7 });
    expect(editableTaskOf(elements, { [textId]: true })).toEqual({ rectId: 'wip-redmine-7', redmineId: 7 }); // 文字を選んでいても
  });

  it('未登録のタスク・メモ・何枚も選んでいるときは出さない（新しいチケットは作らない）', () => {
    const [rect, label] = createTaskElements({ x: 0, y: 0, subject: '下書き', color: '#fff' });
    const elements = [...board, rect, label, ...placeTask(7, { member: 'sato', column: 'todo' }, '#7\n件名7'), ...placeTask(8, { member: 'sato', column: 'todo' }, '#8\n件名8')];
    expect(editableTaskOf(elements, { [rect.id]: true })).toBeNull();
    expect(editableTaskOf(elements, { 'wip-redmine-7': true, 'wip-redmine-8': true })).toBeNull();
    expect(editableTaskOf(elements, {})).toBeNull();
    expect(editableTaskOf(board, { [board[0].id]: true })).toBeNull();
  });
});

describe('pendingBoardChangesOf: 編集画面に出す、この付箋の未同期の変更', () => {
  it('ボードで動かしたまま同期していなければ、その説明を返す', () => {
    const elements = [...board, ...placeTask(1, { member: 'sato', column: 'wip' }, '#1\n件名1'), ...placeTask(2, { member: 'sato', column: 'wip' }, '#2\n件名2')];
    expect(pendingBoardChangesOf(elements, 1, SAMPLE_CONFIG, NOW)).toEqual(['状態 ToDo → WIP（進行中）']);
  });

  it('なければ空', () => {
    const elements = [...board, ...placeTask(1, { member: 'sato', column: 'todo' }, '#1\n件名1')];
    expect(pendingBoardChangesOf(elements, 1, SAMPLE_CONFIG, NOW)).toEqual([]);
  });
});
