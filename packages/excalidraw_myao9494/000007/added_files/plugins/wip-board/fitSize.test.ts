import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor } from './boardLayout';
import { applyImport, planImport } from './importPlan';
import { normalizeTasks } from './normalize';
import { applySync, buildSyncPlan } from './syncPlan';
import { BOUND_TEXT_PADDING, convertMemoToTask, createTaskElements, fitTaskToText, TASK_HEIGHT } from './taskSticky';
import { SAMPLE_CONFIG, fakeMeasure, makeIssue } from './testFixtures';
import type { SceneElement } from './types';

const board = buildBoardElements(SAMPLE_CONFIG);
const textOf = (elements: readonly SceneElement[], rect: SceneElement) => elements.find((el) => el.containerId === rect.id)!;
const longSubject = '一行目\n二行目\n三行目\n四行目';

describe('fitTaskToText（付箋の高さを文字に合わせる。文字の大きさは変えない）', () => {
  it('文字が増えたら付箋を高くし、文字を付箋の左上に置く', () => {
    const [rect, text] = createTaskElements({ x: 100, y: 200, subject: longSubject, color: '#fff' });
    const [fitted, fittedText] = fitTaskToText(rect, text, fakeMeasure);
    expect(fitted.height).toBe(5 * 25 + BOUND_TEXT_PADDING * 2);
    expect(fitted.version).toBe(rect.version + 1);
    expect(fittedText.height).toBe(5 * 25);
    expect(fittedText.x).toBe(100 + BOUND_TEXT_PADDING);
    expect(fittedText.y).toBe(200 + BOUND_TEXT_PADDING);
    expect(fittedText.fontSize).toBe(text.fontSize);
  });

  it('文字が少なければ標準の高さに戻す（それより低くはしない）', () => {
    const [rect, text] = createTaskElements({ x: 0, y: 0, subject: '短い', color: '#fff' });
    const tall = { ...rect, height: 300 };
    expect(fitTaskToText(tall, text, fakeMeasure)[0].height).toBe(TASK_HEIGHT);
  });
});

describe('各処理で高さを合わせる', () => {
  it('取り込み: 長い題名の付箋は高くなり、下に積む付箋と重ならない', () => {
    const plan = planImport(board, SAMPLE_CONFIG, [makeIssue(1, longSubject, 6), makeIssue(2, '短い', 6)]);
    const result = applyImport(board, plan, fakeMeasure);
    const first = result.find((el) => el.id === 'wip-redmine-1')!;
    const second = result.find((el) => el.id === 'wip-redmine-2')!;
    expect(first.height).toBeGreaterThan(TASK_HEIGHT);
    expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
    expect(textOf(result, first).y).toBe(first.y + BOUND_TEXT_PADDING);
  });

  it('同期: Redmine で題名が長くなったら付箋も高くする', () => {
    const cell = cellRectFor(board, 'sato', 'todo')!;
    const issue = makeIssue(1, '件名1', 6);
    const [rect, text] = createTaskElements({
      x: cell.x + 20, y: cell.y + 20, subject: '件名1', color: '#99e9f2', issue, placed: { member: 'sato', column: 'todo' },
    });
    const elements = [...board, rect, text];
    const plan = buildSyncPlan(elements, SAMPLE_CONFIG, [], [{ ...issue, subject: longSubject }]);
    const result = applySync(elements, plan, new Set(), fakeMeasure);
    expect(result.find((el) => el.id === rect.id)!.height).toBeGreaterThan(TASK_HEIGHT);
  });

  it('メモからタスクへ: 見出しの行が増えた分だけ高くする', () => {
    const [rect, text] = createTaskElements({ x: 0, y: 0, subject: 'x', color: '#fff' });
    const memoText = { ...text, text: longSubject, originalText: longSubject };
    const memo = [{ ...rect, customData: null }, memoText];
    const result = convertMemoToTask(memo, rect.id, '#fff', fakeMeasure);
    expect(result.find((el) => el.id === rect.id)!.height).toBe(5 * 25 + BOUND_TEXT_PADDING * 2);
  });

  it('コピーを未登録にするとき: 高さを合わせる', () => {
    const cell = cellRectFor(board, 'sato', 'todo')!;
    const [original, originalText] = createTaskElements({
      x: cell.x + 20, y: cell.y + 20, subject: longSubject, color: '#99e9f2', issue: makeIssue(1, longSubject),
    });
    const copy = { ...original, id: 'copied', boundElements: [{ type: 'text', id: 'copied-text' }], y: original.y + 200 };
    const copyText = { ...originalText, id: 'copied-text', containerId: 'copied', y: originalText.y + 200 };
    const result = normalizeTasks([...board, original, originalText, copy, copyText], SAMPLE_CONFIG, fakeMeasure)!;
    expect(result.find((el) => el.id === 'copied')!.height).toBe(5 * 25 + BOUND_TEXT_PADDING * 2);
  });
});
