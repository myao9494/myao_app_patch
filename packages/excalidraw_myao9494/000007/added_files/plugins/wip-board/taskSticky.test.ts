import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor } from './boardLayout';
import {
  convertMemoToTask,
  countWip,
  createTaskElements,
  findMemoSticky,
  isTask,
  selectedTaskOf,
  tasksOutsideBoard,
} from './taskSticky';
import { SAMPLE_CONFIG, makeIssue } from './testFixtures';

const board = buildBoardElements(SAMPLE_CONFIG);

describe('createTaskElements', () => {
  it('未登録のタスクは「未登録」の見出しと点線の枠', () => {
    const [rect, text] = createTaskElements({ x: 0, y: 0, subject: '手順書の誤記修正', color: '#99e9f2' });
    expect(isTask(rect)).toBe(true);
    expect(rect.strokeStyle).toBe('dashed');
    expect(rect.backgroundColor).toBe('#99e9f2');
    expect((text as any).text).toBe('未登録\n手順書の誤記修正');
    expect((text as any).containerId).toBe(rect.id);
    expect((rect.customData as any).wip.redmineId).toBeNull();
  });

  it('登録済みのタスクは ID から決まる要素 ID・チケットへのリンク・同期時点の値を持つ', () => {
    const issue = makeIssue(1301, '試験データ作成', 6);
    const [rect, text] = createTaskElements({ x: 0, y: 0, subject: issue.subject, color: '#fff', issue });
    expect(rect.id).toBe('wip-redmine-1301');
    expect(text.id).toBe('wip-redmine-1301-text');
    expect(rect.strokeStyle).toBe('solid');
    expect(rect.link).toBe('http://redmine.test/issues/1301');
    expect((text as any).text).toBe('#1301\n試験データ作成');
    expect((rect.customData as any).wip).toMatchObject({
      kind: 'task',
      redmineId: 1301,
      synced: { subject: '試験データ作成', assigneeId: 6, statusName: '新規', projectId: 1, member: null, column: null, reason: '' },
    });
  });
});

describe('メモからタスクへ', () => {
  const memo = createTaskElements({ x: 0, y: 0, subject: 'x', color: '#fff' }).map((el) => ({
    ...el,
    customData: null,
    strokeStyle: 'solid',
  })) as any[];
  memo[1] = { ...memo[1], text: '来週の打合せ準備', originalText: '来週の打合せ準備' };

  it('付箋（文字入りの四角）のどちらを選んでもメモとして見つかる', () => {
    expect(findMemoSticky(memo, { [memo[1].id]: true })?.id).toBe(memo[0].id);
    expect(findMemoSticky(memo, { [memo[0].id]: true })?.id).toBe(memo[0].id);
  });

  it('タスクはメモとして扱わない', () => {
    const task = createTaskElements({ x: 0, y: 0, subject: 'a', color: '#fff' });
    expect(findMemoSticky(task, { [task[0].id]: true })).toBeNull();
  });

  it('文字を残したまま未登録のタスクに変え、版を上げる', () => {
    const converted = convertMemoToTask(memo, memo[0].id, '#d0bfff');
    const rect = converted.find((el) => el.id === memo[0].id)!;
    const text = converted.find((el) => el.id === memo[1].id)! as any;
    expect(isTask(rect)).toBe(true);
    expect(rect.backgroundColor).toBe('#d0bfff');
    expect(rect.strokeStyle).toBe('dashed');
    expect(text.text).toBe('未登録\n来週の打合せ準備');
    expect(rect.version).toBe(memo[0].version + 1);
    expect(text.version).toBe(memo[1].version + 1);
  });
});

describe('countWip / tasksOutsideBoard', () => {
  const place = (member: string | null, column: any, subject: string) => {
    const cell = cellRectFor(board, member, column)!;
    return createTaskElements({ x: cell.x + 10, y: cell.y + 10, subject, color: '#fff' });
  };

  it('人ごとの WIP 列のタスク数を数える（メモは数えない）', () => {
    const memoInWip = { ...place('sato', 'wip', 'メモ')[0], customData: null };
    const elements = [...board, ...place('sato', 'wip', 'a'), ...place('sato', 'wip', 'b'), ...place('yamada', 'todo', 'c'), memoInWip];
    expect(countWip(elements)).toEqual({ yamada: 0, sato: 2 });
  });

  it('どの枠にも入っていないタスクを返す', () => {
    const outside = createTaskElements({ x: -3000, y: -3000, subject: '迷子', color: '#fff' });
    const elements = [...board, ...place('yamada', 'todo', 'c'), ...outside];
    expect(tasksOutsideBoard(elements).map((el) => el.id)).toEqual([outside[0].id]);
  });
});

describe('selectedTaskOf', () => {
  const [rect, text] = createTaskElements({ x: 0, y: 0, subject: 'a', color: '#fff' });
  const [other] = createTaskElements({ x: 400, y: 0, subject: 'b', color: '#fff' });
  const memo = { ...other, id: 'memo', customData: null };
  const elements = [rect, text, other, memo];

  it('タスクの四角か文字を 1 枚分選んでいれば、その四角', () => {
    expect(selectedTaskOf(elements, { [rect.id]: true })?.id).toBe(rect.id);
    expect(selectedTaskOf(elements, { [text.id]: true })?.id).toBe(rect.id);
    expect(selectedTaskOf(elements, { [rect.id]: true, [text.id]: true })?.id).toBe(rect.id);
  });

  it('2 枚以上やメモが混ざっていれば null', () => {
    expect(selectedTaskOf(elements, { [rect.id]: true, [other.id]: true })).toBeNull();
    expect(selectedTaskOf(elements, { [rect.id]: true, memo: true })).toBeNull();
    expect(selectedTaskOf(elements, {})).toBeNull();
  });
});
