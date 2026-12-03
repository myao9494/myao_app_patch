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

  it('指定した日以降に始まるタスクを隠す（開始日のないタスクは隠さない）', () => {
    const result = view(
      [...task(1, 'sato', 'todo', { start: '2026-12-05' }), ...task(2, 'sato', 'todo', { start: '2026-12-04' }), ...task(3, 'sato', 'todo')],
      { startFrom: '2026-12-05' },
    );
    expect(result.taskMasks.map((m) => m.rectId)).toEqual(['wip-redmine-1']);
    expect(result.hiddenTaskCount).toBe(1);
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

  it('WIP 列で N 日更新がないタスクに印を付ける（ほかの列には付けない）', () => {
    const old = new Date(NOW - 6 * DAY).toISOString();
    const result = view([...task(1, 'sato', 'wip', { updated: old }), ...task(2, 'sato', 'todo', { updated: old })], { markStale: true, staleDays: 5 });
    expect(result.marks.map((m) => [m.rectId, m.kind, m.label])).toEqual([['wip-redmine-1', 'stale', '6 日更新なし']]);
  });

  it('隠したタスクには印を付けない', () => {
    const result = view([...task(1, 'sato', 'done', { due: '2026-12-01' })], { hideDone: true, markDue: true });
    expect(result.marks).toEqual([]);
  });
});

describe('ワンタッチの切り替え', () => {
  it('朝会: 全員を表示し、Done を隠して印を出す', () => {
    expect(morningPreset({ ...DEFAULT_FILTER, hiddenMembers: ['sato'], startFrom: '2026-12-05' })).toMatchObject({
      hiddenMembers: [], startFrom: null, hideDone: true, markDue: true, markStale: true,
    });
  });

  it('自分の作業: 自分の段だけ、明日以降に始まるものと Done を隠す', () => {
    expect(myWorkPreset(DEFAULT_FILTER, 'yamada', SAMPLE_CONFIG, TODAY)).toMatchObject({
      hiddenMembers: ['sato'], startFrom: '2026-12-05', hideDone: true,
    });
  });

  it('すべて表示: 隠すものをなくす（隠し方と印の設定は残す）', () => {
    const shown = showAllPreset({ ...DEFAULT_FILTER, mode: 'dim', hiddenMembers: ['sato'], hideDone: true, hideDrafts: true, startFrom: '2026-12-05', markDue: true });
    expect(shown).toMatchObject({ mode: 'dim', hiddenMembers: [], hideDone: false, hideDrafts: false, startFrom: null, markDue: true });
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
