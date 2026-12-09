/** 表示のフィルターと印（自分の画面だけ。図面のデータは変えない） */
import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor } from './boardLayout';
import { createTaskElements } from './taskSticky';
import { SAMPLE_CONFIG, makeIssue } from './testFixtures';
import type { CellColumn, SceneElement } from './types';
import {
  DEFAULT_FILTER,
  addDays,
  computeView,
  loadFilter,
  morningPreset,
  myWorkPreset,
  saveFilter,
  showAllPreset,
  type ViewFilter,
} from './viewFilter';

const board = buildBoardElements(SAMPLE_CONFIG);
const TODAY = '2026-12-04';
const NOW = Date.parse('2026-12-04T09:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

const task = (id: number, member: string | null, column: CellColumn, dates: { start?: string; due?: string; updated?: string } = {}) => {
  const cell = cellRectFor(board, member, column)!;
  const issue = { ...makeIssue(id, `件名${id}`, member === 'sato' ? 6 : member === 'yamada' ? 5 : null), startDate: dates.start ?? null, dueDate: dates.due ?? null, updatedOn: dates.updated ?? '2026-12-03T09:00:00Z' };
  return createTaskElements({ x: cell.x + 20, y: cell.y + 20 + (id % 4) * 100, subject: issue.subject, color: '#fff', issue, placed: { member, column } });
};
const view = (elements: SceneElement[], filter: Partial<ViewFilter>) =>
  computeView([...board, ...elements], SAMPLE_CONFIG, { ...DEFAULT_FILTER, ...filter }, TODAY, NOW);

describe('computeView: 隠す', () => {
  it('担当者を非表示にすると、その人の段（枠と名前）を覆い、段の中のタスクを数える', () => {
    const result = view([...task(1, 'sato', 'todo'), ...task(2, 'yamada', 'todo')], { hiddenMembers: ['sato'] });
    expect(result.laneMasks).toHaveLength(1);
    const lane = result.laneMasks[0];
    const satoTodo = cellRectFor(board, 'sato', 'todo')!;
    expect(lane.y).toBe(satoTodo.y - 12); // リンクの印も隠れるよう少し大きい
    expect(lane.height).toBe(satoTodo.height + 24);
    expect(lane.x).toBeLessThan(satoTodo.x); // 名前の四角も含む
    expect(result.taskMasks).toEqual([]);
    expect(result.hiddenTaskCount).toBe(1);
  });

  it('先に始まるタスクを隠す: 今日から N 日より先に始まるもの（開始日のないタスクは隠さない。日がたてば境目も動く）', () => {
    const elements = [...task(1, 'sato', 'todo', { start: '2026-12-08' }), ...task(2, 'sato', 'todo', { start: '2026-12-07' }), ...task(3, 'sato', 'todo')];
    const result = view(elements, { hideLaterStarts: true, startWindowDays: 3 });
    expect(result.taskMasks.map((m) => m.rectId)).toEqual(['wip-redmine-1']);
    expect(result.hiddenTaskCount).toBe(1);
    expect(computeView([...board, ...elements], SAMPLE_CONFIG, { ...DEFAULT_FILTER, hideLaterStarts: true, startWindowDays: 3 }, '2026-12-05', NOW).taskMasks).toEqual([]);
    expect(view(elements, { hideLaterStarts: false, startWindowDays: 3 }).taskMasks).toEqual([]);
  });

  it('ToDo に何件あっても「次にやる」の印は出さない（やめた）', () => {
    const elements = [...task(1, 'sato', 'todo'), ...task(2, 'sato', 'todo'), ...task(3, 'yamada', 'todo')];
    expect(view(elements, {}).marks).toEqual([]);
  });

  it('Done・下書き（誰でもできる）を隠す', () => {
    const elements = [...task(1, 'sato', 'done'), ...task(2, 'sato', 'pool'), ...task(3, 'sato', 'wip')];
    expect(view(elements, { hideDone: true }).taskMasks.map((m) => m.rectId)).toEqual(['wip-redmine-1']);
    expect(view(elements, { hideDrafts: true }).taskMasks.map((m) => m.rectId)).toEqual(['wip-redmine-2']);
  });

  it('覆いは付箋より少し大きい（リンクの印も隠れる）', () => {
    const [rect] = task(1, 'sato', 'done');
    const mask = view([rect], { hideDone: true }).taskMasks[0];
    expect(mask.x).toBeLessThan(rect.x);
    expect(mask.x + mask.width).toBeGreaterThan(rect.x + rect.width);
  });

  it('何も指定しなければ何も隠さない', () => {
    expect(view([...task(1, 'sato', 'done')], {})).toMatchObject({ laneMasks: [], taskMasks: [], hiddenTaskCount: 0 });
  });
});

describe('computeView: 印', () => {
  it('期日を過ぎた・3 日以内のタスクに印を付ける', () => {
    const result = view(
      [...task(1, 'sato', 'todo', { due: '2026-12-03' }), ...task(2, 'sato', 'todo', { due: '2026-12-07' }), ...task(3, 'sato', 'todo', { due: '2026-12-08' })],
      { markDue: true },
    );
    expect(result.marks.map((m) => [m.rectId, m.kind, m.label])).toEqual([
      ['wip-redmine-1', 'overdue', '期日 12/03 を過ぎています'],
      ['wip-redmine-2', 'dueSoon', '期日 12/07'],
    ]);
  });

  it('WIP 列に N 日以上いるタスクに印を付ける（列に入った日を覚えていなければ Redmine の更新日時から。ToDo には付けない）', () => {
    const old = new Date(NOW - 6 * DAY).toISOString();
    const result = view([...task(1, 'sato', 'wip', { updated: old }), ...task(2, 'sato', 'todo', { updated: old })], { markStale: true, staleDays: 5 });
    expect(result.marks.map((m) => [m.rectId, m.kind, m.label])).toEqual([['wip-redmine-1', 'stale', 'WIP 6 日']]);
  });

  it('Redmine に反映できなかったタスクには、印の設定にかかわらず印を付ける', () => {
    const [rect, text] = task(1, 'sato', 'wip');
    const marked = { ...rect, customData: { wip: { ...rect.customData!.wip, syncError: '「進行中」にできませんでした' } } };
    expect(view([marked, text], {}).marks.map((m) => [m.rectId, m.kind, m.label])).toEqual([['wip-redmine-1', 'syncError', 'Redmine に反映できず']]);
    expect(view([marked, text], { hiddenMembers: ['sato'] }).marks).toEqual([]);
  });

  it('管理対象外（サブのプロジェクトで担当が外れた）タスクには、印の設定にかかわらず印を付ける', () => {
    const [rect, text] = task(1, 'sato', 'todo');
    const marked = { ...rect, customData: { wip: { ...rect.customData!.wip, outOfScope: 'サブで担当が外れました' } } };
    expect(view([marked, text], {}).marks.map((m) => [m.rectId, m.kind, m.label])).toEqual([['wip-redmine-1', 'outOfScope', '管理対象外']]);
  });

  it('札: WIP・ペンディングの日数と優先度は、それぞれ出す・出さないを選べる（既定は出す）', () => {
    const old = new Date(NOW - 2 * DAY).toISOString();
    const [rect, text] = task(1, 'sato', 'wip', { updated: old });
    const urgent = { ...rect, customData: { wip: { ...rect.customData!.wip, priority: '高め' } } };
    const labels = (filter: Partial<ViewFilter>) => view([urgent, text], filter).chips.flatMap((c) => c.items.map((i) => i.label));
    expect(labels({})).toEqual(['WIP 2 日', '高め']);
    expect(labels({ showAge: false })).toEqual(['高め']);
    expect(labels({ showPriority: false })).toEqual(['WIP 2 日']);
    expect(view([urgent, text], { showAge: false, showPriority: false }).chips).toEqual([]);
  });

  it('印と札をすべて隠す: 期日・止まっている・定期タスクの印と札を出さない（Redmine に反映できなかった印だけは出す）', () => {
    const old = new Date(NOW - 6 * DAY).toISOString();
    const [rect, text] = task(1, 'sato', 'wip', { updated: old, due: '2026-12-01' });
    const urgent = { ...rect, customData: { wip: { ...rect.customData!.wip, priority: '高め' } } };
    const filter = { markDue: true, markStale: true, showMarks: false };
    const result = view([urgent, text, ...task(2, 'sato', 'wip', { updated: new Date(NOW - 2 * DAY).toISOString() })], filter);
    expect(result.marks).toEqual([]);
    expect(result.chips).toEqual([]);
    const [errorRect, errorText] = task(3, 'sato', 'wip');
    const failed = { ...errorRect, customData: { wip: { ...errorRect.customData!.wip, syncError: '失敗' } } };
    expect(view([failed, errorText], filter).marks.map((m) => m.kind)).toEqual(['syncError']);
    // もう一度出すと、個々の設定どおりに戻る
    expect(view([urgent, text], { ...filter, showMarks: true }).marks.map((m) => m.kind)).toEqual(['overdue', 'stale']);
  });

  it('前に保存した絞り込み（印・札の設定がない）は、すべて出すとして読む', () => {
    localStorage.setItem('wip-board:view:/nomarks.excalidraw', JSON.stringify({ mode: 'hide', markDue: true }));
    expect(loadFilter('/nomarks.excalidraw')).toMatchObject({ showMarks: true, showAge: true, showPriority: true, markDue: true });
  });

  it('隠したタスクには印を付けない', () => {
    const result = view([...task(1, 'sato', 'done', { due: '2026-12-01' })], { hideDone: true, markDue: true });
    expect(result.marks).toEqual([]);
  });
});

describe('ワンタッチの切り替え', () => {
  it('朝会: 全員を表示し、Done を隠して印を出す', () => {
    expect(morningPreset({ ...DEFAULT_FILTER, hiddenMembers: ['sato'], hideLaterStarts: true })).toMatchObject({
      hiddenMembers: [], hideLaterStarts: false, hideDone: true, markDue: true, markStale: true,
    });
    // 印をすべて隠していても、朝会では出す
    expect(morningPreset({ ...DEFAULT_FILTER, showMarks: false }).showMarks).toBe(true);
  });

  it('自分の作業: 自分の段だけ、7 日より先に始まるものと Done を隠す（今日 12/4 なら 12/11 までに始まるものは出す）', () => {
    expect(DEFAULT_FILTER.startWindowDays).toBe(7);
    const filter = myWorkPreset(DEFAULT_FILTER, 'yamada', SAMPLE_CONFIG);
    expect(filter).toMatchObject({ hiddenMembers: ['sato'], hideLaterStarts: true, hideDone: true });
    const elements = [...task(1, 'yamada', 'todo', { start: '2026-12-11' }), ...task(2, 'yamada', 'todo', { start: '2026-12-12' })];
    expect(view(elements, filter).taskMasks.map((m) => m.rectId)).toEqual(['wip-redmine-2']);
  });

  it('自分の作業: 何日先までに始まるものを出すかは変えられる（0 なら今日までに始まるものだけ）', () => {
    const elements = [...task(1, 'yamada', 'todo', { start: '2026-12-04' }), ...task(2, 'yamada', 'todo', { start: '2026-12-05' })];
    const filter = myWorkPreset({ ...DEFAULT_FILTER, startWindowDays: 0 }, 'yamada', SAMPLE_CONFIG);
    expect(view(elements, filter).taskMasks.map((m) => m.rectId)).toEqual(['wip-redmine-2']);
  });

  it('前に保存した絞り込み（日数がない）は、既定の 7 日で読む', () => {
    localStorage.setItem('wip-board:view:/old.excalidraw', JSON.stringify({ ...DEFAULT_FILTER, startWindowDays: undefined }));
    expect(loadFilter('/old.excalidraw').startWindowDays).toBe(7);
  });

  it('前に保存した絞り込み（日付の境目 startFrom・次にやるの件数）は、先に始まるものを隠すかどうかとして読む', () => {
    localStorage.setItem('wip-board:view:/older.excalidraw', JSON.stringify({ mode: 'hide', startFrom: '2026-12-12', nextCount: 3 }));
    const loaded = loadFilter('/older.excalidraw');
    expect(loaded.hideLaterStarts).toBe(true);
    expect(loaded).not.toHaveProperty('startFrom');
    expect(loaded).not.toHaveProperty('nextCount');
    localStorage.setItem('wip-board:view:/older2.excalidraw', JSON.stringify({ mode: 'hide', startFrom: null }));
    expect(loadFilter('/older2.excalidraw').hideLaterStarts).toBe(false);
  });

  it('すべて表示: 隠すものをなくす（隠し方と印の設定は残す）', () => {
    const shown = showAllPreset({ ...DEFAULT_FILTER, mode: 'dim', hiddenMembers: ['sato'], hideDone: true, hideDrafts: true, hideLaterStarts: true, markDue: true });
    expect(shown).toMatchObject({ mode: 'dim', hiddenMembers: [], hideDone: false, hideDrafts: false, hideLaterStarts: false, markDue: true });
  });

  it('addDays は月末もまたぐ', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('設定を覚える（このブラウザに、図面ごと）', () => {
  it('保存して読み直せる。なければ既定', () => {
    expect(loadFilter('/a.excalidraw')).toEqual(DEFAULT_FILTER);
    saveFilter('/a.excalidraw', { ...DEFAULT_FILTER, hideDone: true });
    expect(loadFilter('/a.excalidraw').hideDone).toBe(true);
    expect(loadFilter('/b.excalidraw')).toEqual(DEFAULT_FILTER);
  });
});
