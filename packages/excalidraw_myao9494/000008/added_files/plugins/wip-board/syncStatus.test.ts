/** 同期のし忘れに気づく: Redmine に未反映の変更の件数と、前回の同期の日時（3 人とも見える） */
import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor } from './boardLayout';
import { formatLastSync, lastSyncOf, markSynced, pendingChanges } from './syncStatus';
import { createTaskElements } from './taskSticky';
import { SAMPLE_CONFIG, makeIssue } from './testFixtures';
import type { CellColumn, SceneElement, TaskSnapshot } from './types';

const board = buildBoardElements(SAMPLE_CONFIG);
const NOW = new Date(2026, 11, 6, 15, 0).getTime();

/** 前回そろえた時点は佐藤の ToDo。今は (member, column) にある */
const registered = (id: number, member: string, column: CellColumn, text = `#${id}\n件名${id}`, extra: Partial<TaskSnapshot> = {}): SceneElement[] => {
  const cell = cellRectFor(board, member, column)!;
  const [rect, label] = createTaskElements({ x: cell.x + 20, y: cell.y + 20 + id * 100, subject: `件名${id}`, color: '#99e9f2', issue: makeIssue(id, `件名${id}`, 6) });
  const synced: TaskSnapshot = { subject: `件名${id}`, assigneeId: 6, statusName: '新規', projectId: 1, member: 'sato', column: 'todo', reason: '', due: null, ...extra };
  return [{ ...rect, customData: { wip: { kind: 'task', redmineId: id, synced } } }, { ...label, text, originalText: text }];
};

const draft = (member: string, column: CellColumn, subject = '新しい作業'): SceneElement[] => {
  const cell = cellRectFor(board, member, column)!;
  const [rect, label] = createTaskElements({ x: cell.x + 20, y: cell.y + 20, subject: '', color: '#99e9f2' });
  const text = `未登録\n${subject}`;
  return [rect, { ...label, text, originalText: text }];
};

describe('pendingChanges: 次の同期で Redmine に書き戻す・登録するもの（Redmine に問い合わせずに数える）', () => {
  it('何も変えていなければ 0 件', () => {
    expect(pendingChanges([...board, ...registered(1, 'sato', 'todo')], SAMPLE_CONFIG, NOW)).toEqual([]);
  });

  it('列・段・件名・期日を変えたタスクを 1 件 1 行で数える', () => {
    const elements = [
      ...board,
      ...registered(1, 'sato', 'wip'),
      ...registered(2, 'yamada', 'todo'),
      ...registered(3, 'sato', 'todo', '#3\n直した件名'),
      ...registered(4, 'sato', 'todo', '#4\n件名4\n期日: 12/20'),
    ];
    expect(pendingChanges(elements, SAMPLE_CONFIG, NOW)).toEqual([
      '#1 件名1：状態 ToDo → WIP（進行中）',
      '#2 件名2：担当 佐藤 → 山田',
      '#3 直した件名：件名 → 直した件名',
      '#4 件名4：期日 → 12/20(日)',
    ]);
  });

  it('ToDo 以降・共通の領域の未登録のタスクは「登録」として数える。「誰でもできる」の下書きは数えない', () => {
    expect(pendingChanges([...board, ...draft('sato', 'todo')], SAMPLE_CONFIG, NOW)).toEqual(['登録：新しい作業']);
    expect(pendingChanges([...board, ...draft('sato', 'pool')], SAMPLE_CONFIG, NOW)).toEqual([]);
  });

  it('前回そろえた時点を覚えていない古い付箋は数えない（比べる基準がない）', () => {
    const [rect, text] = registered(1, 'sato', 'wip');
    const old = { ...rect, customData: { wip: { kind: 'task', redmineId: 1 } } };
    expect(pendingChanges([...board, old, text], SAMPLE_CONFIG, NOW)).toEqual([]);
  });
});

describe('前回の同期の日時（列の見出しに持たせる。図面に入るので 3 人とも見える）', () => {
  it('同期したら記録し、いちばん新しいものを読む', () => {
    expect(lastSyncOf(board)).toBeNull();
    const synced = markSynced(board, NOW);
    expect(lastSyncOf(synced)).toBe(NOW);
    const header = synced.find((el) => el.id === 'wip-head-pool')!;
    expect(header.customData!.wip).toEqual({ kind: 'header', column: 'pool', lastSyncAt: NOW });
    expect(header.version).toBeGreaterThan(board.find((el) => el.id === 'wip-head-pool')!.version);
    expect(lastSyncOf(markSynced(synced, NOW + 1000))).toBe(NOW + 1000);
  });

  it('見出しがなければ何もしない', () => {
    const noHeader = board.filter((el) => el.customData?.wip?.kind !== 'header');
    expect(markSynced(noHeader, NOW)).toEqual(noHeader);
  });

  it('表示: 今日・昨日は時刻だけ、それより前は日付も。なければ「まだ同期していません」', () => {
    expect(formatLastSync(new Date(2026, 11, 6, 9, 5).getTime(), NOW)).toBe('今日 9:05');
    expect(formatLastSync(new Date(2026, 11, 5, 18, 30).getTime(), NOW)).toBe('昨日 18:30');
    expect(formatLastSync(new Date(2026, 11, 3, 9, 5).getTime(), NOW)).toBe('12/3 9:05');
    expect(formatLastSync(null, NOW)).toBe('まだ同期していません');
  });
});
