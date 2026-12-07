import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor } from './boardLayout';
import {
  convertMemoToTask,
  countWip,
  createTaskElements,
  findMemoSticky,
  findMemoStickies,
  convertMemosToTasks,
  isTask,
  selectedTaskOf,
  tasksOutsideBoard,
} from './taskSticky';
import { TASK_FONT_FAMILY } from './elements';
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

  it('付箋の文字は読みやすい字（手書き風ではない。#7 と #1 を見分けられる）', () => {
    const [, text] = createTaskElements({ x: 0, y: 0, subject: 'x', color: '#fff' });
    expect(text.fontFamily).toBe(TASK_FONT_FAMILY);
    expect(TASK_FONT_FAMILY).not.toBe(1);
  });

  it('プロジェクト名を渡すと見出しに出す', () => {
    const issue = makeIssue(26, '出図', 6);
    const [, text] = createTaskElements({ x: 0, y: 0, subject: issue.subject, color: '#fff', issue, projectLabel: '設計チーム' });
    expect(text.text).toBe('#26 ・ 設計チーム\n出図');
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

describe('選んだメモをまとめてタスクへ（右クリックの「タスクに切り替え」）', () => {
  const memoAt = (x: number, y: number, text: string) => {
    const [rect, label] = createTaskElements({ x, y, subject: 'x', color: '#fff' });
    return [
      { ...rect, customData: null, strokeStyle: 'solid' },
      { ...label, text, originalText: text },
    ] as any[];
  };

  it('選んだメモの付箋をすべて、重ねずに返す（四角と文字の両方を選んでいても 1 枚。タスク・文字のない四角は除く）', () => {
    const a = memoAt(0, 0, 'A');
    const b = memoAt(400, 0, 'B');
    const task = createTaskElements({ x: 800, y: 0, subject: 't', color: '#fff' });
    const bare = { ...a[0], id: 'bare', boundElements: null };
    const elements = [...a, ...b, ...task, bare];
    const selected = { [a[0].id]: true, [a[1].id]: true, [b[1].id]: true, [task[0].id]: true, bare: true };
    expect(findMemoStickies(elements, selected).map((el) => el.id)).toEqual([a[0].id, b[0].id]);
    expect(findMemoStickies(elements, {})).toEqual([]);
  });

  it('それぞれ文字を残したまま未登録のタスクに変え、置いてある枠の人の色にする', () => {
    const todo = cellRectFor(board, 'yamada', 'todo')!;
    const a = memoAt(todo.x + 10, todo.y + 10, '見積もり');
    const b = memoAt(-5000, -5000, 'ボードの外');
    const converted = convertMemosToTasks([...board, ...a, ...b], [a[0].id, b[0].id], SAMPLE_CONFIG);
    const rectA = converted.find((el) => el.id === a[0].id)!;
    const rectB = converted.find((el) => el.id === b[0].id)!;
    expect(isTask(rectA) && isTask(rectB)).toBe(true);
    expect(rectA.backgroundColor).toBe(SAMPLE_CONFIG.members.find((m) => m.key === 'yamada')!.color);
    expect(rectB.backgroundColor).toBe('#e9ecef');
    expect((converted.find((el) => el.id === a[1].id) as any).text).toBe('未登録\n見積もり');
    expect((converted.find((el) => el.id === b[1].id) as any).text).toBe('未登録\nボードの外');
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
