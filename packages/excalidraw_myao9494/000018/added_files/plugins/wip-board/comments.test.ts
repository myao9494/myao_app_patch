import { describe, expect, it } from 'vitest';

import { buildBoardElements } from './boardLayout';
import { applyComments, commentSummary, unreadComments } from './comments';
import { applySync, buildSyncPlan, commentKnownOf } from './syncPlan';
import { taskIdFor } from './taskSticky';
import { commentLinesOf, sourceTextOf } from './taskText';
import { SAMPLE_CONFIG, fakeMeasure, makeIssue } from './testFixtures';
import { wipDataOf, type SceneElement, type WipIssue, type WipTaskData } from './types';

const TODAY = '2026-12-19';
const NOW = Date.parse(`${TODAY}T09:00:00`);
const UPDATED = '2026-12-01T09:00:00Z';
const comment = { author: '佐藤', createdOn: '2026-12-15T02:00:00Z', text: '見積り' };
const LINES = ['[コメント 12/15 佐藤]', '> 見積り'];
const board = buildBoardElements(SAMPLE_CONFIG);

const rectOf = (elements: readonly SceneElement[], id: number) => elements.find((el) => el.id === taskIdFor(id))!;
const textOf = (elements: readonly SceneElement[], id: number) => elements.find((el) => el.containerId === taskIdFor(id))!;
const wipOf = (elements: readonly SceneElement[], id: number) => wipDataOf(rectOf(elements, id)) as WipTaskData;
const linesOf = (elements: readonly SceneElement[], id: number) => commentLinesOf(sourceTextOf(textOf(elements, id)));
const sync = (elements: readonly SceneElement[], issues: WipIssue[], boardIssues: WipIssue[]) =>
  applySync(elements, buildSyncPlan(elements, SAMPLE_CONFIG, issues, boardIssues, NOW), new Set(), fakeMeasure);
const importAll = (issues: WipIssue[]) => sync(board, issues, []);
const retype = (elements: readonly SceneElement[], id: number, text: string): SceneElement[] =>
  elements.map((el) => (el.id === textOf(elements, id).id ? { ...el, version: (el.version ?? 1) + 5, text, originalText: text } : el));

describe('コメントの行が消えた付箋を読み直す', () => {
  it('読んだ記録があっても行が無ければ「覚えている」と送らず、次の同期で行が戻る', () => {
    const issue = { ...makeIssue(1, 'a', 5), lastComment: comment };
    const cut = retype(importAll([issue]), 1, '#1\na');
    expect(commentKnownOf(cut)).toEqual({});
    expect(linesOf(sync(cut, [], [issue]), 1)).toEqual(LINES);
  });

  it('1 人が同期している間にほかの人が同じ付箋の文字を編集しても、次の同期で行が戻る', () => {
    const before = importAll([makeIssue(1, 'a', 5)]);
    const issue = { ...makeIssue(1, 'a', 5), lastComment: comment };
    // 図形ごとに新しい方が残るので、四角（読んだ記録）は同期した人、文字は編集した人のものになる
    const edited = retype(before, 1, '#1\na（編集）');
    const merged = sync(before, [], [issue]).map((el) => (el.id === textOf(edited, 1).id ? textOf(edited, 1) : el));
    expect(wipOf(merged, 1).commentFor).toBe(UPDATED);
    expect(linesOf(merged, 1)).toEqual([]);
    expect(commentKnownOf(merged)).toEqual({});
    expect(linesOf(sync(merged, [], [issue]), 1)).toEqual(LINES);
  });

  it('本当にコメントがないチケットは、そのことを覚えて毎回は読まない', () => {
    const applied = importAll([{ ...makeIssue(1, 'a', 5), lastComment: null }]);
    expect(wipOf(applied, 1).commentNone).toBe(true);
    expect(commentKnownOf(applied)).toEqual({ 1: UPDATED });
  });

  it('前の版の付箋（コメントなしの記録がない）は 1 回だけ読み直して覚える。コメントが付いたら記録を外す', () => {
    const none = { ...makeIssue(1, 'a', 5), lastComment: null };
    const old = importAll([none]).map((el) => {
      if (el.id !== taskIdFor(1)) return el;
      const { commentNone: _none, ...wip } = wipDataOf(el) as WipTaskData;
      return { ...el, customData: { wip } } as SceneElement;
    });
    expect(commentKnownOf(old)).toEqual({});
    const again = sync(old, [], [none]);
    expect(commentKnownOf(again)).toEqual({ 1: UPDATED });
    const written = sync(again, [], [{ ...none, updatedOn: '2026-12-16T00:00:00Z', lastComment: comment }]);
    expect(linesOf(written, 1)).toEqual(LINES);
    expect(wipOf(written, 1)).not.toHaveProperty('commentNone');
  });
});

describe('同期で読み切れなかったコメントの続き', () => {
  const applied = importAll([
    { ...makeIssue(1, 'a', 5), lastComment: comment },
    { ...makeIssue(2, 'b', 5), lastComment: null },
    makeIssue(3, 'c', 5),
    makeIssue(4, 'd', 5),
  ]);

  it('まだ読んでいない付箋だけを、更新日時と一緒に返す。Redmine で見つからなかった付箋・ボードの外の付箋は入れない', () => {
    expect(unreadComments(applied, new Set([1, 2, 3, 4]))).toEqual([{ id: 3, updatedOn: UPDATED }, { id: 4, updatedOn: UPDATED }]);
    expect(unreadComments(applied, new Set([1, 2, 3]))).toEqual([{ id: 3, updatedOn: UPDATED }]);
    const away = applied.map((el) => (el.id === taskIdFor(3) ? { ...el, x: -90000 } : el));
    expect(unreadComments(away, new Set([3]))).toEqual([]);
  });

  it('読んだコメントを付箋に書いて覚える（なければ「なし」を覚える）。ほかの付箋の文字は触らない', () => {
    const items = unreadComments(applied, new Set([1, 2, 3, 4]));
    const next = applyComments(applied, items, { 3: comment, 4: null }, TODAY, fakeMeasure);
    expect(linesOf(next, 3)).toEqual(LINES);
    expect(sourceTextOf(textOf(next, 3)).startsWith('#3\nc')).toBe(true);
    expect(wipOf(next, 3).commentFor).toBe(UPDATED);
    expect(wipOf(next, 4)).toMatchObject({ commentFor: UPDATED, commentNone: true });
    expect(textOf(next, 1)).toBe(textOf(applied, 1));
    expect(textOf(next, 4)).toBe(textOf(applied, 4));
    expect(rectOf(next, 3).height).toBeGreaterThanOrEqual(rectOf(applied, 3).height);
    expect(unreadComments(next, new Set([1, 2, 3, 4]))).toEqual([]);
    // 次の同期で書き戻し・書き直しは起きない
    expect(buildSyncPlan(next, SAMPLE_CONFIG, [], [makeIssue(3, 'c', 5)], NOW).tasks).toEqual([]);
  });

  it('読めなかったもの（返ってこなかったもの）は触らない', () => {
    const items = unreadComments(applied, new Set([3]));
    expect(applyComments(applied, items, {}, TODAY, fakeMeasure)).toEqual(applied);
  });
});

describe('確認画面に出すコメントの件数', () => {
  it('付箋に反映する件数・同期のあとに読む件数・読めなかった番号', () => {
    const applied = importAll([makeIssue(1, 'a', 5), makeIssue(2, 'b', 5), makeIssue(3, 'c', 5)]);
    const boardIssues = [{ ...makeIssue(1, 'a', 5), lastComment: comment }, makeIssue(2, 'b', 5), makeIssue(3, 'c', 5)];
    const plan = buildSyncPlan(applied, SAMPLE_CONFIG, [], boardIssues, NOW);
    expect(commentSummary(applied, plan, { issues: [], boardIssues, commentFailed: [3] })).toEqual({ written: 1, rest: 1, failed: [3] });
  });

  it('続きを読めない古いサーバーなら、残りの件数は出さない', () => {
    const applied = importAll([makeIssue(1, 'a', 5)]);
    const boardIssues = [makeIssue(1, 'a', 5)];
    const plan = buildSyncPlan(applied, SAMPLE_CONFIG, [], boardIssues, NOW);
    expect(commentSummary(applied, plan, { issues: [], boardIssues })).toEqual({ written: 0, rest: 0, failed: [] });
  });
});
