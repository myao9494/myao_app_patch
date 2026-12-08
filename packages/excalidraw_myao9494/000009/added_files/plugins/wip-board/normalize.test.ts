import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor, COMMON_COLOR } from './boardLayout';
import { normalizeTasks } from './normalize';
import { addMonthBlock, monthBoxFor } from './recurring';
import { createTaskElements } from './taskSticky';
import { TASK_FONT_FAMILY, TASK_LINE_HEIGHT } from './elements';
import { SAMPLE_CONFIG, makeIssue } from './testFixtures';

const board = buildBoardElements(SAMPLE_CONFIG);
const at = (member: string | null, column: any, color = '#ffffff', issue?: ReturnType<typeof makeIssue>) => {
  const cell = cellRectFor(board, member, column)!;
  return createTaskElements({ x: cell.x + 20, y: cell.y + 20, subject: issue?.subject ?? 'x', color, issue });
};

describe('normalizeTasks（その場の整え）', () => {
  it('段を移したタスクをその人の色に塗り直す。共通の段は共通の色', () => {
    const [toSato] = at('sato', 'wip', '#d0bfff');
    const [toCommon] = at(null, 'new', '#d0bfff');
    const result = normalizeTasks([...board, toSato, toCommon], SAMPLE_CONFIG)!;
    expect(result.find((el) => el.id === toSato.id)!.backgroundColor).toBe('#99e9f2');
    expect(result.find((el) => el.id === toCommon.id)!.backgroundColor).toBe(COMMON_COLOR);
  });

  it('設定で人の色を変えたら、段の名前の四角もその色に塗り直す（名前の文字と、ほかの人の名前は触らない）', () => {
    const recolored = { ...SAMPLE_CONFIG, members: SAMPLE_CONFIG.members.map((m) => (m.key === 'sato' ? { ...m, color: '#ff8787' } : m)) };
    const [task] = at('sato', 'todo', '#99e9f2');
    const result = normalizeTasks([...board, task], recolored)!;
    const satoLabel = result.find((el) => el.id === 'wip-label-sato')!;
    expect(satoLabel.backgroundColor).toBe('#ff8787');
    expect(satoLabel.version).toBeGreaterThan(board.find((el) => el.id === 'wip-label-sato')!.version!);
    expect(result.find((el) => el.id === task.id)!.backgroundColor).toBe('#ff8787');
    expect(result.find((el) => el.id === 'wip-label-sato-text')).toBe(board.find((el) => el.id === 'wip-label-sato-text'));
    const other = SAMPLE_CONFIG.members.find((m) => m.key !== 'sato')!;
    expect(result.find((el) => el.id === `wip-label-${other.key}`)!.backgroundColor).toBe(other.color);
    // 塗り直したあとは、直すものがない（onChange の繰り返しを起こさない）
    expect(normalizeTasks(result, recolored)).toBeNull();
  });

  it('設定に無い人の段の名前の四角は、色を変えない', () => {
    const removed = { ...SAMPLE_CONFIG, members: SAMPLE_CONFIG.members.filter((m) => m.key !== 'sato') };
    const result = normalizeTasks(board, removed);
    const before = board.find((el) => el.id === 'wip-label-sato')!;
    expect((result ?? board).find((el) => el.id === 'wip-label-sato')!.backgroundColor).toBe(before.backgroundColor);
  });

  it('ボードの外のタスクとメモは塗らない。直すものがなければ null', () => {
    const [outside] = createTaskElements({ x: -4000, y: -4000, subject: 'x', color: '#123456' });
    const [ok] = at('sato', 'todo', '#99e9f2');
    // 1 回目は列に入った日時を覚える。2 回目は直すものがない
    const once = normalizeTasks([...board, outside, ok], SAMPLE_CONFIG)!;
    expect(once.find((el) => el.id === outside.id)).toBe(outside);
    expect(normalizeTasks(once, SAMPLE_CONFIG)).toBeNull();
  });

  it('コピーしたタスクは ID を外して未登録にする（元の付箋はそのまま）', () => {
    const issue = makeIssue(1301, '試験データ作成');
    const [original, originalText] = at('sato', 'todo', '#99e9f2', issue);
    const copyRect = { ...original, id: 'copied', boundElements: [{ type: 'text', id: 'copied-text' }], y: original.y + 120 };
    const copyText = { ...originalText, id: 'copied-text', containerId: 'copied', y: originalText.y + 120 };
    const result = normalizeTasks([...board, original, originalText, copyRect, copyText], SAMPLE_CONFIG)!;
    const copy = result.find((el) => el.id === 'copied')!;
    expect(copy.customData!.wip).toEqual({ kind: 'task', redmineId: null, columnSince: { column: 'todo', at: expect.any(Number) } });
    expect(copy.strokeStyle).toBe('dashed');
    expect(copy.link).toBeNull();
    expect(result.find((el) => el.id === 'copied-text')!.text).toBe('未登録\n試験データ作成');
    // 元の付箋は ID・リンクのまま（列に入った日時を覚えるだけ）
    const kept = result.find((el) => el.id === original.id)!;
    expect(kept.customData!.wip.redmineId).toBe(1301);
    expect(kept.link).toBe(original.link);
    expect(kept.strokeStyle).toBe('solid');
  });

  it('前の手書き風の字のタスクは、読みやすい字にする（メモの字は変えない）', () => {
    const [rect, text] = at('sato', 'todo', '#99e9f2');
    const old = { ...text, fontFamily: 1, lineHeight: 1.25 };
    const memo = { ...old, id: 'memo-text', containerId: null };
    const result = normalizeTasks([...board, rect, old, memo], SAMPLE_CONFIG)!;
    expect(result.find((el) => el.id === text.id)).toMatchObject({ fontFamily: TASK_FONT_FAMILY, lineHeight: TASK_LINE_HEIGHT });
    expect(result.find((el) => el.id === 'memo-text')).toBe(memo);
  });

  it('コピーしたタスクは、反映できなかった印（理由）も外す', () => {
    const issue = makeIssue(1301, '試験データ作成');
    const [original, originalText] = at('sato', 'todo', '#99e9f2', issue);
    const marked = { ...original, customData: { wip: { ...original.customData!.wip, syncError: '「進行中」にできませんでした' } } };
    const copyRect = { ...marked, id: 'copied', boundElements: [{ type: 'text', id: 'copied-text' }], y: original.y + 120 };
    const copyText = { ...originalText, id: 'copied-text', containerId: 'copied', y: originalText.y + 120 };
    const result = normalizeTasks([...board, marked, originalText, copyRect, copyText], SAMPLE_CONFIG)!;
    expect(result.find((el) => el.id === 'copied')!.customData!.wip.syncError).toBeUndefined();
    expect(result.find((el) => el.id === original.id)!.customData!.wip.syncError).toBe('「進行中」にできませんでした');
  });
});

describe('normalizeTasks: 始める時期の塗り（開始日の N 日前までは斜線、それからはベタ塗り）', () => {
  /** 2026-12-09（水）の昼 */
  const NOW = new Date(2026, 11, 9, 12).getTime();
  const withStart = (member: string | null, column: any, startDate: string | null, id = 1) => {
    const cell = cellRectFor(board, member, column)!;
    const issue = { ...makeIssue(id, `件名${id}`, 6), startDate };
    return createTaskElements({ x: cell.x + 20, y: cell.y + 20 + (id % 4) * 110, subject: issue.subject, color: '#99e9f2', issue });
  };
  const fillOf = (elements: readonly any[] | null, id: number) => elements?.find((el) => el.id === `wip-redmine-${id}`)?.fillStyle;

  it('ToDo で、開始日が 7 日より先なら斜線（hachure）。7 日以内・過ぎた・開始日なしはベタ塗り', () => {
    const elements = [
      ...board,
      ...withStart('sato', 'todo', '2026-12-17', 1), // 8 日先
      ...withStart('sato', 'todo', '2026-12-16', 2), // 7 日先
      ...withStart('sato', 'todo', '2026-12-01', 3),
      ...withStart('sato', 'todo', null, 4),
    ];
    const result = normalizeTasks(elements, SAMPLE_CONFIG, undefined, NOW)!;
    expect([1, 2, 3, 4].map((id) => fillOf(result, id))).toEqual(['hachure', 'solid', 'solid', 'solid']);
  });

  it('日がたって開始日の 7 日前になったら、ベタ塗りに戻す', () => {
    const once = normalizeTasks([...board, ...withStart('sato', 'todo', '2026-12-17')], SAMPLE_CONFIG, undefined, NOW)!;
    expect(fillOf(once, 1)).toBe('hachure');
    expect(normalizeTasks(once, SAMPLE_CONFIG, undefined, NOW)).toBeNull();
    expect(fillOf(normalizeTasks(once, SAMPLE_CONFIG, undefined, NOW + 24 * 60 * 60 * 1000), 1)).toBe('solid');
  });

  it('WIP・ペンディング・Done のタスクは、開始日が先でもベタ塗り（もう始めている）', () => {
    const elements = [
      ...board,
      ...withStart('sato', 'wip', '2027-03-01', 1),
      ...withStart('sato', 'pending', '2027-03-01', 2),
      ...withStart('sato', 'done', '2027-03-01', 3),
      ...withStart('sato', 'pool', '2027-03-01', 4),
      ...withStart(null, 'new', '2027-03-01', 5),
    ];
    const result = normalizeTasks(elements, SAMPLE_CONFIG, undefined, NOW)!;
    expect([1, 2, 3, 4, 5].map((id) => fillOf(result, id))).toEqual(['solid', 'solid', 'solid', 'hachure', 'hachure']);
  });

  it('WIP へ動かしたら、開始日が先でもベタ塗りに戻す', () => {
    const once = normalizeTasks([...board, ...withStart('sato', 'todo', '2027-03-01')], SAMPLE_CONFIG, undefined, NOW)!;
    const wip = cellRectFor(board, 'sato', 'wip')!;
    const moved = once.map((el) => (el.id === 'wip-redmine-1' ? { ...el, x: wip.x + 20 } : el));
    expect(fillOf(normalizeTasks(moved, SAMPLE_CONFIG, undefined, NOW), 1)).toBe('solid');
  });

  it('定期タスクの枠の箱のタスク（開始日は来年）は斜線', () => {
    const withMonths = addMonthBlock(board);
    const box = monthBoxFor(withMonths, 3)!;
    const issue = { ...makeIssue(9, '棚卸し', 6), startDate: '2027-03-01' };
    const task = createTaskElements({ x: box.x + 20, y: box.y + 60, subject: issue.subject, color: '#99e9f2', issue });
    expect(fillOf(normalizeTasks([...withMonths, ...task], SAMPLE_CONFIG, undefined, NOW), 9)).toBe('hachure');
  });

  it('ボードの外のタスクは塗りを変えない', () => {
    const issue = { ...makeIssue(8, '外', 6), startDate: '2027-03-01' };
    const outside = createTaskElements({ x: -4000, y: -4000, subject: issue.subject, color: '#123456', issue });
    expect(normalizeTasks([...board, ...outside], SAMPLE_CONFIG, undefined, NOW)).toBeNull();
  });

  it('何日前からベタ塗りにするかは設定（startSoonDays）で変えられる', () => {
    const elements = [...board, ...withStart('sato', 'todo', '2026-12-13', 1)]; // 4 日先
    expect(fillOf(normalizeTasks(elements, SAMPLE_CONFIG, undefined, NOW), 1)).toBe('solid');
    expect(fillOf(normalizeTasks(elements, { ...SAMPLE_CONFIG, startSoonDays: 3 }, undefined, NOW), 1)).toBe('hachure');
  });
});
