import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor, centerOf, findCellAt } from './boardLayout';
import { applySync, buildSyncPlan, pushUpdatesOf } from './syncPlan';
import { createTaskElements } from './taskSticky';
import { formatTaskText } from './taskText';
import { SAMPLE_CONFIG, makeIssue } from './testFixtures';
import type { CellColumn, SceneElement, TaskSnapshot, WipIssue } from './types';

const board = buildBoardElements(SAMPLE_CONFIG);
const USER = { yamada: 5, sato: 6 } as const;

/** 登録済みのタスクを (member, column) の枠に置く。snapshot は「前回そろえた時点」 */
const placeTask = (
  id: number,
  member: string | null,
  column: CellColumn,
  snapshot: Partial<TaskSnapshot> = {},
  text?: string,
): SceneElement[] => {
  const cell = cellRectFor(board, member, column)!;
  const [rect, label] = createTaskElements({
    x: cell.x + 20,
    y: cell.y + 20,
    subject: snapshot.subject ?? `件名${id}`,
    color: '#fff',
    issue: makeIssue(id, snapshot.subject ?? `件名${id}`),
  });
  const synced: TaskSnapshot = {
    subject: `件名${id}`,
    assigneeId: member ? USER[member as keyof typeof USER] : null,
    statusName: '新規',
    projectId: 1,
    member,
    column,
    reason: '',
    ...snapshot,
  };
  return [
    { ...rect, customData: { wip: { kind: 'task', redmineId: id, synced, dates: { start: null, due: null, updated: '2026-12-01T09:00:00Z' } } } },
    text === undefined ? label : { ...label, text, originalText: text },
  ];
};

/** Redmine の今の状態 */
const remote = (id: number, assigneeId: number | null, statusName = '新規', subject = `件名${id}`): WipIssue => ({
  ...makeIssue(id, subject, assigneeId),
  statusName,
});

const plan = (elements: SceneElement[], boardIssues: WipIssue[], issues: WipIssue[] = []) =>
  buildSyncPlan([...board, ...elements], SAMPLE_CONFIG, issues, boardIssues);

describe('サブのプロジェクト: ボードの人の担当でなくなったら管理対象外', () => {
  const sub = (id: number, assigneeId: number | null, statusName = '新規'): WipIssue => ({ ...remote(id, assigneeId, statusName), scope: 'sub' });
  const wipOf = (elements: SceneElement[], id: string) => elements.find((el) => el.id === id)!.customData!.wip;

  it('サブで担当者なしになったら、動かさずに管理対象外の印を付ける（付箋は残す）', () => {
    const elements = placeTask(1, 'sato', 'todo');
    const result = plan(elements, [sub(1, null)]);
    expect(result.tasks[0].move).toBeNull();
    expect(result.tasks[0].outOfScope).toContain('管理対象外');
    expect(result.tasks[0].remoteNotes.join()).toContain('管理対象外');
    expect(pushUpdatesOf(result)).toEqual([]);
    const applied = applySync([...board, ...elements], result, new Set());
    expect(wipOf(applied, elements[0].id).outOfScope).toContain('管理対象外');
    expect(applied.some((el) => el.id === elements[0].id && !el.isDeleted)).toBe(true);
  });

  it('サブでボードの人以外の担当になっても、管理対象外の印を付ける', () => {
    const result = plan(placeTask(1, 'sato', 'todo'), [sub(1, 99)]);
    expect(result.tasks[0].move).toBeNull();
    expect(result.tasks[0].outOfScope).toContain('管理対象外');
  });

  it('メインのプロジェクトでは担当者なしでも管理対象のまま（今まで通り共通の段へ）', () => {
    const result = plan(placeTask(1, 'sato', 'todo'), [{ ...remote(1, null), scope: 'main' }]);
    expect(result.tasks[0].move).toEqual({ member: null, column: 'new' });
    expect(result.tasks[0].outOfScope ?? null).toBeNull();
  });

  it('ボードの人の担当に戻ったら印を外す。ボードで人の段へ移したら（書き戻すので）管理対象のまま', () => {
    const marked = placeTask(1, 'sato', 'todo');
    const withMark = applySync([...board, ...marked], plan(marked, [sub(1, null)]), new Set()).filter((el) => !board.includes(el));
    const back = plan(withMark, [sub(1, 6)]);
    expect(back.tasks[0].outOfScope).toBeNull();
    expect(wipOf(applySync([...board, ...withMark], back, new Set()), marked[0].id).outOfScope).toBeUndefined();

    // 前回は担当者なし（共通の段）、今はボードで佐藤の段へ移した → 佐藤を書き戻すので対象のまま
    const moved = plan(placeTask(2, 'sato', 'todo', { member: null, column: 'new', assigneeId: null }), [sub(2, null)]);
    expect(pushUpdatesOf(moved)).toEqual([{ id: 2, assigneeId: 6 }]);
    expect(moved.tasks[0].outOfScope ?? null).toBeNull();
  });
});

describe('buildSyncPlan: ボード → Redmine', () => {
  it('段を移したら担当者を書き戻す', () => {
    // 前回は佐藤の ToDo、今は山田の ToDo にある
    const result = plan(placeTask(1, 'yamada', 'todo', { member: 'sato', assigneeId: 6 }), [remote(1, 6)]);
    expect(pushUpdatesOf(result)).toEqual([{ id: 1, assigneeId: 5 }]);
    expect(result.tasks[0].next).toMatchObject({ member: 'yamada', assigneeId: 5 });
    expect(result.tasks[0].move).toBeNull();
  });

  it('列を移したらステータスを書き戻す（列 → 設定のステータス名）', () => {
    const result = plan(placeTask(1, 'sato', 'wip', { column: 'todo' }), [remote(1, 6)]);
    expect(pushUpdatesOf(result)).toEqual([{ id: 1, statusName: '進行中' }]);
    expect(result.tasks[0].next).toMatchObject({ column: 'wip', statusName: '進行中' });
  });

  it('共通の段へ移したら担当者なしにする。「誰でもできる」にはステータスの対応がない', () => {
    const toCommon = plan(placeTask(1, null, 'new', { member: 'sato', column: 'todo', assigneeId: 6 }), [remote(1, 6)]);
    expect(pushUpdatesOf(toCommon)).toEqual([{ id: 1, assigneeId: null }]);
    const toPool = plan(placeTask(2, 'sato', 'pool', { member: 'sato', column: 'todo', assigneeId: 6 }), [remote(2, 6)]);
    expect(pushUpdatesOf(toPool)).toEqual([]);
    expect(toPool.tasks[0].next.column).toBe('pool');
  });

  it('件名を直したら題名を書き戻す', () => {
    const result = plan(placeTask(1, 'sato', 'todo', {}, '#1\n新しい件名'), [remote(1, 6)]);
    expect(pushUpdatesOf(result)).toEqual([{ id: 1, subject: '新しい件名' }]);
  });

  it('ペンディングの理由は、新しく書いたときだけ注記にする', () => {
    const fresh = plan(placeTask(1, 'sato', 'pending', { column: 'pending', statusName: 'フィードバック' }, '#1\n件名1\n待ち: 業者'), [
      remote(1, 6, 'フィードバック'),
    ]);
    expect(pushUpdatesOf(fresh)).toEqual([{ id: 1, notes: '待ち: 業者' }]);
    const same = plan(
      placeTask(1, 'sato', 'pending', { column: 'pending', statusName: 'フィードバック', reason: '業者' }, '#1\n件名1\n待ち: 業者'),
      [remote(1, 6, 'フィードバック')],
    );
    expect(pushUpdatesOf(same)).toEqual([]);
  });

  it('何も変わっていなければ何もしない', () => {
    const result = plan(placeTask(1, 'sato', 'todo'), [remote(1, 6)]);
    expect(result.tasks).toEqual([]);
  });
});

describe('buildSyncPlan: Redmine → ボード', () => {
  it('Redmine で担当者が変わったら、その人の段へ動かす（列はステータスから）', () => {
    const result = plan(placeTask(1, 'sato', 'todo'), [remote(1, 5, '進行中')]);
    expect(pushUpdatesOf(result)).toEqual([]);
    expect(result.tasks[0].move).toEqual({ member: 'yamada', column: 'wip' });
    expect(result.tasks[0].next).toMatchObject({ member: 'yamada', column: 'wip', assigneeId: 5, statusName: '進行中' });
  });

  it('Redmine で担当者なしになったら共通の段へ', () => {
    const result = plan(placeTask(1, 'sato', 'todo'), [remote(1, null)]);
    expect(result.tasks[0].move).toEqual({ member: null, column: 'new' });
  });

  it('Redmine で題名が変わったら付箋の件名を直す（待ちの理由は残す）', () => {
    const result = plan(
      placeTask(1, 'sato', 'pending', { column: 'pending', statusName: 'フィードバック', reason: '経理' }, '#1\n件名1\n待ち: 経理'),
      [remote(1, 6, 'フィードバック', '直した題名')],
    );
    expect(result.tasks[0].subject).toBe('直した題名');
  });

  it('両方で変わっていたらボードを優先する', () => {
    // ボードでは WIP に移し、Redmine ではフィードバックにされていた
    const result = plan(placeTask(1, 'sato', 'wip', { column: 'todo' }), [remote(1, 6, 'フィードバック')]);
    expect(pushUpdatesOf(result)).toEqual([{ id: 1, statusName: '進行中' }]);
    expect(result.tasks[0].move).toBeNull();
  });

  it('メンバー以外の担当になったら動かさず、知らせる', () => {
    const result = plan(placeTask(1, 'sato', 'todo'), [remote(1, 99)]);
    expect(result.tasks[0].move).toBeNull();
    expect(result.tasks[0].remoteNotes.join()).toContain('メンバー以外');
  });

  it('対応する列がないステータス（例: 解決）なら列は動かさない', () => {
    const result = plan(placeTask(1, 'sato', 'todo'), [remote(1, 6, '解決')]);
    expect(result.tasks[0].move).toBeNull();
    expect(result.tasks[0].next.statusName).toBe('解決');
  });
});

describe('buildSyncPlan: そのほか', () => {
  it('ボードの外のタスク・Redmine で見つからないタスク・登録する未登録・新しいチケットを分ける', () => {
    const [outside, outsideText] = createTaskElements({ x: -5000, y: -5000, subject: '外', color: '#fff', issue: makeIssue(3, '外') });
    const [unregistered] = createTaskElements({ x: cellRectFor(board, 'sato', 'pool')!.x + 10, y: cellRectFor(board, 'sato', 'pool')!.y + 10, subject: '未', color: '#fff' });
    const result = plan(
      [...placeTask(1, 'sato', 'todo'), ...placeTask(2, 'yamada', 'todo'), outside, outsideText, unregistered],
      [remote(1, 6)],
      [remote(1, 6), remote(9, 5)],
    );
    expect(result.outside.map((el) => el.id)).toEqual([outside.id]);
    expect(result.missing).toEqual([2]);
    // 「誰でもできる」の未登録も登録の対象（この付箋は文字がないので、件名なしで止まる）
    expect(result.skipped.map((item) => item.rectId)).toEqual([unregistered.id]);
    expect(result.imports.items.map((item) => item.issue.id)).toEqual([9]);
  });
});

describe('applySync', () => {
  const textOf = (elements: SceneElement[], rectId: string) => elements.find((el) => el.containerId === rectId)!;

  it('同期時点の値を更新し、版を上げる', () => {
    const elements = [...board, ...placeTask(1, 'sato', 'wip', { column: 'todo' })];
    const result = applySync(elements, buildSyncPlan(elements, SAMPLE_CONFIG, [], [remote(1, 6)]), new Set());
    const rect = result.find((el) => el.id === 'wip-redmine-1')!;
    expect(rect.customData!.wip.synced).toMatchObject({ column: 'wip', statusName: '進行中' });
    expect(rect.version).toBe(2);
  });

  it('Redmine の変更で動かす付箋は、文字ごと移動先の枠に置いて色を塗り直す', () => {
    const elements = [...board, ...placeTask(1, 'sato', 'todo')];
    const result = applySync(elements, buildSyncPlan(elements, SAMPLE_CONFIG, [], [remote(1, 5, '進行中')]), new Set());
    const rect = result.find((el) => el.id === 'wip-redmine-1')!;
    expect(findCellAt(result, centerOf(rect).x, centerOf(rect).y)).toEqual({ member: 'yamada', column: 'wip' });
    expect(rect.backgroundColor).toBe('#d0bfff');
    const text = textOf(result, rect.id);
    expect(text.x - rect.x).toBe(10);
    expect(text.y - rect.y).toBe(10);
  });

  it('題名の変更は付箋の文字に書く', () => {
    const elements = [...board, ...placeTask(1, 'sato', 'todo')];
    const result = applySync(elements, buildSyncPlan(elements, SAMPLE_CONFIG, [], [remote(1, 6, '新規', '直した題名')]), new Set());
    expect(textOf(result, 'wip-redmine-1').text).toBe(formatTaskText(1, '直した題名'));
  });

  it('書き戻しに失敗したタスクは位置も同期時点の値も変えない（次の同期でやり直す）。理由だけ付ける', () => {
    const elements = [...board, ...placeTask(1, 'sato', 'wip', { column: 'todo' })];
    const before = elements.find((el) => el.id === 'wip-redmine-1')!;
    const result = applySync(elements, buildSyncPlan(elements, SAMPLE_CONFIG, [], [remote(1, 6)]), new Set([1]));
    const after = result.find((el) => el.id === 'wip-redmine-1')!;
    expect({ x: after.x, y: after.y, synced: after.customData!.wip.synced }).toEqual({ x: before.x, y: before.y, synced: before.customData!.wip.synced });
    expect(after.customData!.wip.syncError).toBe('Redmine に書き戻せませんでした');
    expect(result.find((el) => el.containerId === 'wip-redmine-1')).toBe(elements.find((el) => el.containerId === 'wip-redmine-1'));
  });

  it('新しいチケットも置く', () => {
    const elements = [...board];
    const result = applySync(elements, buildSyncPlan(elements, SAMPLE_CONFIG, [remote(9, 5)], []), new Set());
    expect(result.some((el) => el.id === 'wip-redmine-9')).toBe(true);
  });

  it('書き戻しに失敗したタスクには理由を残し（ボードの印になる）、次に同期できたら消す', () => {
    const elements = [...board, ...placeTask(1, 'sato', 'wip', { column: 'todo' })];
    const failing = new Map([[1, '「進行中」にできませんでした（Redmine では「新規」のまま）']]);
    const marked = applySync(elements, buildSyncPlan(elements, SAMPLE_CONFIG, [], [remote(1, 6)]), failing);
    const rect = marked.find((el) => el.id === 'wip-redmine-1')!;
    expect(rect.customData!.wip.syncError).toBe('「進行中」にできませんでした（Redmine では「新規」のまま）');
    expect(rect.customData!.wip.synced).toMatchObject({ column: 'todo' }); // 同期時点の値は変えない（次にやり直す）
    expect(rect.version).toBe(elements.find((el) => el.id === 'wip-redmine-1')!.version + 1);

    const cleared = applySync(marked, buildSyncPlan(marked, SAMPLE_CONFIG, [], [remote(1, 6)]), new Map());
    expect(cleared.find((el) => el.id === 'wip-redmine-1')!.customData!.wip.syncError).toBeUndefined();
  });

  it('ボードで元の列に戻して書き戻すものがなくなったタスクの印も、同期で消す', () => {
    const [rect, text] = placeTask(1, 'sato', 'todo');
    const marked = { ...rect, customData: { wip: { ...rect.customData!.wip, syncError: 'x' } } };
    const elements = [...board, marked, text];
    const result = applySync(elements, buildSyncPlan(elements, SAMPLE_CONFIG, [], [remote(1, 6)]), new Set());
    expect(result.find((el) => el.id === 'wip-redmine-1')!.customData!.wip.syncError).toBeUndefined();
  });
});

describe('見出しのプロジェクト名', () => {
  const multi = { ...SAMPLE_CONFIG, redmine: { ...SAMPLE_CONFIG.redmine, projects: ['team', 'quality'] } };
  const inProject = (id: number, assigneeId: number | null, projectName: string) => ({ ...remote(id, assigneeId), projectName });

  it('プロジェクトが 2 つ以上なら、同期で見出しにプロジェクト名を書く（移ったら書き直す）', () => {
    const elements = [...board, ...placeTask(1, 'sato', 'todo')];
    const p = buildSyncPlan(elements, multi, [], [inProject(1, 6, '品質')]);
    expect(p.tasks[0]).toMatchObject({ heading: '#1 ・ 品質', describe: [], remoteNotes: [] });
    const result = applySync(elements, p, new Set());
    expect(result.find((el) => el.containerId === 'wip-redmine-1')!.text).toBe('#1 ・ 品質\n件名1');
    expect(buildSyncPlan(result, multi, [], [inProject(1, 6, '品質')]).tasks).toEqual([]);
  });

  it('プロジェクトが 1 つなら付けない。題名の変更でもプロジェクト名は残る', () => {
    expect(plan(placeTask(1, 'sato', 'todo'), [remote(1, 6)]).tasks).toEqual([]);
    const elements = [...board, ...placeTask(1, 'sato', 'todo', {}, '#1 ・ 品質\n件名1')];
    const result = applySync(elements, buildSyncPlan(elements, multi, [], [{ ...inProject(1, 6, '品質'), subject: '直した題名' }]), new Set());
    expect(result.find((el) => el.containerId === 'wip-redmine-1')!.text).toBe('#1 ・ 品質\n直した題名');
  });

  it('取り込む付箋にもプロジェクト名を付ける', () => {
    const result = applySync([...board], buildSyncPlan([...board], multi, [inProject(9, 5, '設計チーム')], []), new Set());
    expect(result.find((el) => el.containerId === 'wip-redmine-9')!.text).toBe('#9 ・ 設計チーム\n件名9');
  });
});
