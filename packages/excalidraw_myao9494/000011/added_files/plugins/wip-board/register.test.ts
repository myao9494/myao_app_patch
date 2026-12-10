import { describe, expect, it } from 'vitest';

import { addMissingLanes, buildBoardElements, cellRectFor, centerOf, findCellAt } from './boardLayout';
import { applyImport, planImport } from './importPlan';
import { normalizeTasks } from './normalize';
import { applySync, buildSyncPlan, type CreateResult } from './syncPlan';
import { createTaskElements } from './taskSticky';
import { SAMPLE_CONFIG, fakeMeasure, makeIssue } from './testFixtures';
import type { CellColumn, SceneElement, WipConfig } from './types';

const board = buildBoardElements(SAMPLE_CONFIG);
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 3);

const draft = (member: string | null, column: CellColumn, text = '未登録\n手順書の誤記修正', extra: Record<string, unknown> = {}) => {
  const cell = cellRectFor(board, member, column)!;
  const [rect, label] = createTaskElements({ x: cell.x + 20, y: cell.y + 60, subject: 'x', color: '#fff' });
  return [
    { ...rect, customData: { wip: { kind: 'task', redmineId: null, ...extra } } },
    { ...label, text, originalText: text },
  ] as SceneElement[];
};

const plan = (elements: SceneElement[], now = NOW) => buildSyncPlan([...board, ...elements], SAMPLE_CONFIG, [], [], now);

describe('未登録タスクの登録計画', () => {
  it('人の段の ToDo 以降はその人の担当で、列のステータスで登録する', () => {
    const [rect] = draft('sato', 'wip');
    const result = plan(draft('sato', 'wip'));
    expect(result.registrations).toEqual([
      expect.objectContaining({ subject: '手順書の誤記修正', project: 'team', assigneeId: 6, statusName: '進行中', member: 'sato', column: 'wip', notes: null }),
    ]);
    expect(rect).toBeTruthy();
  });

  it('共通の領域なら担当者なし・ステータスは Redmine の既定で登録する', () => {
    expect(plan(draft(null, 'new')).registrations).toEqual([
      expect.objectContaining({ assigneeId: null, statusName: null, member: null, column: 'new' }),
    ]);
  });

  it('「誰でもできる」もその人の担当で登録する（ステータスは Redmine の既定）', () => {
    expect(plan(draft('sato', 'pool')).registrations).toEqual([
      expect.objectContaining({ subject: '手順書の誤記修正', assigneeId: 6, statusName: null, member: 'sato', column: 'pool' }),
    ]);
  });

  it('付箋ごとに選んだプロジェクトで登録する（選ばなければ既定）', () => {
    expect(plan(draft('sato', 'todo', '未登録\nx', { project: 'quality' })).registrations[0].project).toBe('quality');
    expect(plan(draft('sato', 'todo', '未登録\nx')).registrations[0].project).toBe('team');
  });

  it('ペンディングの待ちの理由は、登録のときに注記にする', () => {
    const result = plan(draft('sato', 'pending', '未登録\n治具の手配\n待ち: 業者'));
    expect(result.registrations[0]).toMatchObject({ subject: '治具の手配', notes: '待ち: 業者', statusName: 'フィードバック' });
  });

  it('件名が空・書き換えていない付箋は登録せず、理由を出す', () => {
    const result = plan([...draft('sato', 'todo', '未登録\nタスクを入力'), ...draft('yamada', 'todo', '未登録\n')]);
    expect(result.registrations).toEqual([]);
    expect(result.skipped.map((s) => s.reason)).toEqual(['件名が書かれていません', '件名が書かれていません']);
  });
});

describe('登録した付箋の置き換え（applySync）', () => {
  const created = (rectId: string, id: number, issue: Partial<CreateResult['issue']> = {}): CreateResult => ({
    elementId: rectId,
    ok: true,
    existed: false,
    error: null,
    issue: { ...makeIssue(id, '手順書の誤記修正', 6), statusName: '進行中', ...issue } as any,
  });

  it('同じ場所にチケット番号の付箋を置き、元の付箋は消す。待ちの理由は残す', () => {
    const elements = [...board, ...draft('sato', 'pending', '未登録\n手順書の誤記修正\n待ち: 業者')];
    const p = buildSyncPlan(elements, SAMPLE_CONFIG, [], [], NOW);
    const oldRect = elements.find((el) => el.customData?.wip?.kind === 'task')!;
    const result = applySync(elements, p, new Set(), fakeMeasure, [created(oldRect.id, 2001, { statusName: 'フィードバック' })]);
    expect(result.find((el) => el.id === oldRect.id)!.isDeleted).toBe(true);
    expect(result.find((el) => el.containerId === oldRect.id)!.isDeleted).toBe(true);
    const fresh = result.find((el) => el.id === 'wip-redmine-2001')!;
    expect(fresh.x).toBe(oldRect.x);
    expect(fresh.y).toBe(oldRect.y);
    expect(fresh.link).toBe('http://redmine.test/issues/2001');
    expect(fresh.customData!.wip.synced).toMatchObject({ member: 'sato', column: 'pending', assigneeId: 6, reason: '業者' });
    expect(result.find((el) => el.containerId === 'wip-redmine-2001')!.originalText).toBe('#2001\n手順書の誤記修正\n待ち: 業者');
  });

  it('Redmine が列のステータスにしてくれなかったら（ワークフロー）、実際のステータスを同期時点の値にし、次の同期で書き戻しをやり直す', () => {
    const elements = [...board, ...draft('sato', 'wip')];
    const oldRect = elements.find((el) => el.customData?.wip?.kind === 'task')!;
    const p = buildSyncPlan(elements, SAMPLE_CONFIG, [], [], NOW);
    const result = applySync(elements, p, new Set(), fakeMeasure, [
      { ...created(oldRect.id, 2001, { statusName: '新規' }), warning: '#2001 は「進行中」にできず「新規」で登録しました' },
    ]);
    const fresh = result.find((el) => el.id === 'wip-redmine-2001')!;
    expect(fresh.customData!.wip.synced).toMatchObject({ member: 'sato', column: 'todo', statusName: '新規' });

    // 付箋は置いた WIP のまま。次の同期では「進行中」への書き戻しとして出る（黙ってずれたままにしない）
    const next = buildSyncPlan(result, SAMPLE_CONFIG, [], [{ ...makeIssue(2001, '手順書の誤記修正', 6), statusName: '新規' }], NOW);
    expect(next.tasks[0].changes).toEqual({ statusName: '進行中' });
  });

  it('ほかの人の同期が先に同じチケットの付箋を置いていたら、元の付箋を消すだけ', () => {
    const elements = [...board, ...draft('sato', 'todo')];
    const oldRect = elements.find((el) => el.customData?.wip?.kind === 'task')!;
    const [theirs, theirsText] = createTaskElements({ x: 0, y: 0, subject: '手順書の誤記修正', color: '#fff', issue: makeIssue(2001, '手順書の誤記修正', 6) });
    const withTheirs = [...elements, theirs, theirsText];
    const p = buildSyncPlan(elements, SAMPLE_CONFIG, [], [], NOW);
    const result = applySync(withTheirs, p, new Set(), fakeMeasure, [{ ...created(oldRect.id, 2001), existed: true }]);
    expect(result.filter((el) => el.id === 'wip-redmine-2001')).toHaveLength(1);
    expect(result.find((el) => el.id === 'wip-redmine-2001')).toBe(theirs);
    expect(result.find((el) => el.id === oldRect.id)!.isDeleted).toBe(true);
  });

  it('登録に失敗した付箋は残して理由を付け（ボードの印になる）、列のステータスにできなかった付箋にも理由を付ける', () => {
    const elements = [...board, ...draft('sato', 'todo'), ...draft('yamada', 'wip', '未登録\n別の件')];
    const [first, second] = elements.filter((el) => el.customData?.wip?.kind === 'task');
    const p = buildSyncPlan(elements, SAMPLE_CONFIG, [], [], NOW);
    const result = applySync(elements, p, new Set(), fakeMeasure, [
      { elementId: first.id, ok: false, existed: false, error: 'プロジェクト は不正な値です', issue: null },
      { ...created(second.id, 2002, { statusName: '新規' }), warning: '#2002 は「進行中」にできず「新規」で登録しました' },
    ]);
    expect(result.find((el) => el.id === first.id)!.customData!.wip.syncError).toBe('登録できませんでした（プロジェクト は不正な値です）');
    expect(result.find((el) => el.id === 'wip-redmine-2002')!.customData!.wip.syncError).toBe('#2002 は「進行中」にできず「新規」で登録しました');
  });

  it('プロジェクトが 2 つ以上なら、登録した付箋の見出しにプロジェクト名を付ける', () => {
    const multi = { ...SAMPLE_CONFIG, redmine: { ...SAMPLE_CONFIG.redmine, projects: ['team', 'quality'] } };
    const elements = [...board, ...draft('sato', 'todo')];
    const oldRect = elements.find((el) => el.customData?.wip?.kind === 'task')!;
    const p = buildSyncPlan(elements, multi, [], [], NOW);
    const result = applySync(elements, p, new Set(), fakeMeasure, [created(oldRect.id, 2001, { statusName: '新規', projectName: '設計チーム' })]);
    expect(result.find((el) => el.containerId === 'wip-redmine-2001')!.text).toBe('#2001 ・ 設計チーム\n手順書の誤記修正');
  });

  it('登録に失敗した付箋はそのまま残す', () => {
    const elements = [...board, ...draft('sato', 'todo')];
    const oldRect = elements.find((el) => el.customData?.wip?.kind === 'task')!;
    const p = buildSyncPlan(elements, SAMPLE_CONFIG, [], [], NOW);
    const result = applySync(elements, p, new Set(), fakeMeasure, [{ elementId: oldRect.id, ok: false, existed: false, error: 'x', issue: null }]);
    expect(result.find((el) => el.id === oldRect.id)).toMatchObject({ x: oldRect.x, y: oldRect.y, isDeleted: false });
  });
});

describe('Done の片付け', () => {
  const doneTask = (doneAt: number | undefined, id = 1) => {
    const cell = cellRectFor(board, 'sato', 'done')!;
    const [rect, text] = createTaskElements({
      x: cell.x + 20, y: cell.y + 20, subject: 'a', color: '#99e9f2', issue: makeIssue(id, 'a', 6), placed: { member: 'sato', column: 'done' },
    });
    const synced = { ...rect.customData!.wip.synced, statusName: '終了' };
    return [{ ...rect, customData: { wip: { ...rect.customData!.wip, synced, ...(doneAt ? { doneAt } : {}) } } }, text] as SceneElement[];
  };

  it('Done に入ったタスクに日時を付け、Done から出たら外す（メモには付けない）', () => {
    const [rect, text] = doneTask(undefined);
    const memoCell = cellRectFor(board, 'sato', 'done')!;
    const memo = { ...rect, id: 'memo', customData: null, y: memoCell.y + 200 };
    const marked = normalizeTasks([...board, rect, text, memo], SAMPLE_CONFIG, undefined, NOW)!;
    expect(marked.find((el) => el.id === rect.id)!.customData!.wip.doneAt).toBe(NOW);
    expect(marked.find((el) => el.id === 'memo')).toBe(memo);
    const todo = cellRectFor(board, 'sato', 'todo')!;
    const movedBack = marked.map((el) => (el.id === rect.id ? { ...el, x: todo.x + 20 } : el));
    expect(normalizeTasks(movedBack, SAMPLE_CONFIG, undefined, NOW + DAY)!.find((el) => el.id === rect.id)!.customData!.wip.doneAt).toBeUndefined();
  });

  it('設定の日数（7 日）たったタスクは、同期でボードから消す。メモと日数前のタスクは残す', () => {
    const old = doneTask(NOW - 7 * DAY, 1);
    const fresh = doneTask(NOW - 6 * DAY, 2);
    const elements = [...board, ...old, ...fresh];
    const remote = [{ ...makeIssue(1, 'a', 6), statusName: '終了' }, { ...makeIssue(2, 'a', 6), statusName: '終了' }];
    const p = buildSyncPlan(elements, SAMPLE_CONFIG, [], remote, NOW);
    expect(p.cleanup.map((c) => c.id)).toEqual([1]);
    const result = applySync(elements, p, new Set());
    expect(result.find((el) => el.id === 'wip-redmine-1')!.isDeleted).toBe(true);
    expect(result.find((el) => el.containerId === 'wip-redmine-1')!.isDeleted).toBe(true);
    expect(result.find((el) => el.id === 'wip-redmine-2')!.isDeleted).toBe(false);
  });

  it('完了の列（Done）に当たるステータスのチケットは取り込まない（片付けたものが戻らない）', () => {
    const result = planImport(board, SAMPLE_CONFIG, [{ ...makeIssue(1, 'a', 6), statusName: '終了' }]);
    expect(result.items).toEqual([]);
  });
});

describe('段を足す（設定に人を足したとき）', () => {
  const config: WipConfig = {
    ...SAMPLE_CONFIG,
    members: [...SAMPLE_CONFIG.members, { key: 'suzuki', name: '鈴木', color: '#ffd8a8', redmineUserId: 7, wipLimit: 1 }],
  };

  it('段のない人の段を、いちばん下の段の下に、今の列の幅のまま足す', () => {
    const widened = board.map((el) => ((el.customData as any)?.wip?.column === 'wip' ? { ...el, width: el.width + 100 } : el));
    const result = addMissingLanes(widened, config);
    const satoWip = cellRectFor(result, 'sato', 'wip')!;
    const suzukiWip = cellRectFor(result, 'suzuki', 'wip')!;
    expect(suzukiWip.x).toBe(satoWip.x);
    expect(suzukiWip.width).toBe(satoWip.width);
    expect(suzukiWip.y).toBe(satoWip.y + satoWip.height);
    expect(result.find((el) => el.id === 'wip-label-suzuki')!.backgroundColor).toBe('#ffd8a8');
    expect(findCellAt(result, centerOf(suzukiWip).x, centerOf(suzukiWip).y)).toEqual({ member: 'suzuki', column: 'wip' });
  });

  it('みんな段があれば何もしない', () => {
    expect(addMissingLanes(board, SAMPLE_CONFIG)).toBe(board);
  });
});

void applyImport;
