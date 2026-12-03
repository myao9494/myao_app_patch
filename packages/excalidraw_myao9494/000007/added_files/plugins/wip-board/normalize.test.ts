import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor, COMMON_COLOR } from './boardLayout';
import { normalizeTasks } from './normalize';
import { createTaskElements } from './taskSticky';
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

  it('ボードの外のタスクとメモは塗らない。直すものがなければ null', () => {
    const [outside] = createTaskElements({ x: -4000, y: -4000, subject: 'x', color: '#123456' });
    const [ok] = at('sato', 'todo', '#99e9f2');
    expect(normalizeTasks([...board, outside, ok], SAMPLE_CONFIG)).toBeNull();
  });

  it('コピーしたタスクは ID を外して未登録にする（元の付箋はそのまま）', () => {
    const issue = makeIssue(1301, '試験データ作成');
    const [original, originalText] = at('sato', 'todo', '#99e9f2', issue);
    const copyRect = { ...original, id: 'copied', boundElements: [{ type: 'text', id: 'copied-text' }], y: original.y + 120 };
    const copyText = { ...originalText, id: 'copied-text', containerId: 'copied', y: originalText.y + 120 };
    const result = normalizeTasks([...board, original, originalText, copyRect, copyText], SAMPLE_CONFIG)!;
    const copy = result.find((el) => el.id === 'copied')!;
    expect(copy.customData!.wip).toEqual({ kind: 'task', redmineId: null });
    expect(copy.strokeStyle).toBe('dashed');
    expect(copy.link).toBeNull();
    expect(result.find((el) => el.id === 'copied-text')!.text).toBe('未登録\n試験データ作成');
    expect(result.find((el) => el.id === original.id)).toBe(original);
  });
});
