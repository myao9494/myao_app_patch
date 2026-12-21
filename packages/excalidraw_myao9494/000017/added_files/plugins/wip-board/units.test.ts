import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor, centerOf } from './boardLayout';
import { planImport } from './importPlan';
import { applySync, buildSyncPlan, commentKnownOf, pushUpdatesOf, trashConfirmMessage, withTrashDescendants } from './syncPlan';
import { createTaskElements, taskIdFor, tasksOutsideBoard } from './taskSticky';
import { commentLines, parseTaskText, setCommentLines, sourceTextOf } from './taskText';
import { SAMPLE_CONFIG, fakeMeasure, makeIssue } from './testFixtures';
import { findTrash } from './trash';
import { addUnits, findUnits, hasUnits, UNIT_INDENT } from './units';
import { wipDataOf, type SceneElement, type WipIssue, type WipTaskData } from './types';

const TODAY = '2026-12-19';
const board = buildBoardElements(SAMPLE_CONFIG);
const unitsBox = () => findUnits(board)!;

const unit = (id: number, parentId: number | null = null, extra: Partial<WipIssue> = {}): WipIssue => ({
  ...makeIssue(id, `ユニット${id}`),
  trackerName: 'ユニット',
  unitArea: true,
  parentId,
  ...extra,
});

const rectOf = (elements: readonly SceneElement[], id: number) => elements.find((el) => el.id === taskIdFor(id) && !el.isDeleted)!;
const textOf = (elements: readonly SceneElement[], id: number) => {
  const rect = rectOf(elements, id);
  const textId = rect.boundElements!.find((b) => b.type === 'text')!.id;
  return elements.find((el) => el.id === textId)!;
};
const inUnits = (elements: readonly SceneElement[], id: number) => {
  const box = findUnits(elements)!;
  const c = centerOf(rectOf(elements, id));
  return c.x >= box.x && c.x <= box.x + box.width && c.y >= box.y && c.y <= box.y + box.height;
};

/** 取り込み → 同期の結果（Redmine の取り込みだけ） */
const importAll = (elements: readonly SceneElement[], issues: WipIssue[]) => {
  const plan = buildSyncPlan(elements, SAMPLE_CONFIG, issues, [], Date.parse(`${TODAY}T09:00:00`));
  return applySync(elements, plan, new Set(), fakeMeasure);
};

describe('最新のコメントの行', () => {
  const comment = { author: '佐藤 花子', createdOn: '2026-12-15T02:00:00Z', text: '見積りを依頼しました\n\n来週回答' };

  it('見出し（日付と書いた人）と、本文の最初の数行を「> 」で書く', () => {
    expect(commentLines(comment, TODAY)).toEqual(['[コメント 12/15 佐藤 花子]', '> 見積りを依頼しました', '> 来週回答']);
  });

  it('長い行は切り、4 行目からは省く', () => {
    const long = { ...comment, text: `${'あ'.repeat(60)}\n2\n3\n4\n5` };
    const lines = commentLines(long, TODAY);
    expect(lines).toHaveLength(5);
    expect(lines[1]).toBe(`> ${'あ'.repeat(40)}…`);
    expect(lines[4]).toBe('> …');
  });

  it('今年でなければ年も書く。コメントがなければ行を作らない', () => {
    expect(commentLines({ ...comment, createdOn: '2025-03-02T02:00:00Z' }, TODAY)[0]).toBe('[コメント 2025/3/2 佐藤 花子]');
    expect(commentLines(null, TODAY)).toEqual([]);
  });

  it('コメントの行は件名・待ちの理由・期日に入らない', () => {
    const text = ['#1', '試験データ作成', '期日: 12/20(日)', '[コメント 12/15 佐藤]', '> 見積り'].join('\n');
    expect(parseTaskText(text)).toEqual({ subject: '試験データ作成', reason: '', due: '12/20(日)' });
  });

  it('書き直すときは前のコメントの行を消して末尾に書く', () => {
    const text = ['#1', '件名', '[コメント 12/1 山田]', '> 古い', '待ち: 回答'].join('\n');
    expect(setCommentLines(text, ['[コメント 12/15 佐藤]', '> 新しい'])).toBe(['#1', '件名', '待ち: 回答', '[コメント 12/15 佐藤]', '> 新しい'].join('\n'));
    expect(setCommentLines(text, [])).toBe(['#1', '件名', '待ち: 回答'].join('\n'));
  });

  it('取り込んだ付箋にはコメントの行が付く', () => {
    const [, label] = createTaskElements({ x: 0, y: 0, subject: '件名', color: '#fff', issue: { ...makeIssue(1, '件名'), lastComment: comment }, today: TODAY });
    expect(sourceTextOf(label).split('\n').slice(-3)).toEqual(['[コメント 12/15 佐藤 花子]', '> 見積りを依頼しました', '> 来週回答']);
  });

  it('Redmine でコメントが増えたら同期で書き直す（Redmine には書き戻さない）', () => {
    const elements = importAll(board, [makeIssue(1, '件名')]);
    const issue = { ...makeIssue(1, '件名'), lastComment: comment };
    const plan = buildSyncPlan(elements, SAMPLE_CONFIG, [issue], [issue], Date.parse(`${TODAY}T09:00:00`));
    expect(pushUpdatesOf(plan)).toEqual([]);
    const applied = applySync(elements, plan, new Set(), fakeMeasure);
    expect(sourceTextOf(textOf(applied, 1))).toContain('> 見積りを依頼しました');
    expect(parseTaskText(sourceTextOf(textOf(applied, 1))).subject).toBe('件名');
    // 付箋は文字に合わせて伸びる
    expect(rectOf(applied, 1).height).toBeGreaterThan(rectOf(elements, 1).height);

    // 同じなら何もしない
    const again = buildSyncPlan(applied, SAMPLE_CONFIG, [issue], [issue], Date.parse(`${TODAY}T09:00:00`));
    expect(again.tasks).toEqual([]);
  });

  it('古いサーバー（lastComment が無い）のときはコメントの行に触らない', () => {
    const withComment = importAll(board, [{ ...makeIssue(1, '件名'), lastComment: comment }]);
    const plan = buildSyncPlan(withComment, SAMPLE_CONFIG, [], [makeIssue(1, '件名')], Date.parse(`${TODAY}T09:00:00`));
    expect(plan.tasks).toEqual([]);
  });
});

describe('ユニットの領域', () => {
  it('ボードを描くと、ゴミ箱（共通の領域の上）のさらに上にユニットの領域を描く（共通の領域を左・下へ広げる邪魔をしない）', () => {
    const common = cellRectFor(board, null, 'new')!;
    const trash = findTrash(board)!;
    const box = unitsBox();
    expect(box.x).toBe(common.x);
    expect(box.width).toBe(common.width);
    expect(box.y + box.height).toBeLessThan(trash.y);
  });

  it('前に描いたボードには足せる（もうあれば何もしない）', () => {
    const old = board.filter((el) => !['units', 'unitsLabel'].includes(String(wipDataOf(el)?.kind)));
    expect(hasUnits(old)).toBe(false);
    const added = addUnits(old);
    expect(hasUnits(added)).toBe(true);
    expect(addUnits(added)).toBe(added);
  });

  it('子を持つユニットはユニットの領域へ取り込む（担当がボードの人でも）', () => {
    const plan = planImport(board, SAMPLE_CONFIG, [unit(10, null, { assigneeId: 5 }), makeIssue(12, 'タスク', 5)]);
    expect(plan.items.map((item) => [item.issue.id, item.member?.key ?? null, item.column])).toEqual([
      [10, null, 'unit'],
      [12, 'yamada', 'todo'],
    ]);
  });

  it('ユニットの領域がない古いボードでは、今までどおり人の段・共通の領域へ', () => {
    const old = board.filter((el) => !['units', 'unitsLabel'].includes(String(wipDataOf(el)?.kind)));
    expect(planImport(old, SAMPLE_CONFIG, [unit(10)]).items[0].column).toBe('new');
  });

  it('子のユニットを 1 段ずつ下げて、親の下に階層で並べる（何段でも）', () => {
    const applied = importAll(board, [unit(13, 10), unit(10), unit(11, 10), unit(12, 11), unit(20)]);
    const box = findUnits(applied)!;
    const order = [10, 11, 12, 13, 20];
    const rects = order.map((id) => rectOf(applied, id));
    // 上から 10, 11, 12, 13, 20 の順（親の次に子。同じ親の子は番号順）
    for (let i = 1; i < rects.length; i += 1) expect(rects[i].y).toBeGreaterThanOrEqual(rects[i - 1].y + rects[i - 1].height);
    const left = rects[0].x;
    expect(rects.map((r) => r.x - left)).toEqual([0, UNIT_INDENT, 2 * UNIT_INDENT, UNIT_INDENT, 0]);
    expect(rects[0].x).toBeGreaterThan(box.x);
    for (const id of order) expect(inUnits(applied, id)).toBe(true);
    // ユニットの領域の中は「ボードの外」ではない
    expect(tasksOutsideBoard(applied)).toEqual([]);
    const wip = wipDataOf(rectOf(applied, 12)) as WipTaskData;
    expect(wip.synced?.column).toBe('unit');
  });

  it('入りきらなければ領域を上へ伸ばす（下のゴミ箱に重ねない）。見出しも一緒に動く', () => {
    const many = Array.from({ length: 30 }, (_, i) => unit(100 + i));
    const applied = importAll(board, many);
    const box = findUnits(applied)!;
    for (const issue of many) expect(inUnits(applied, issue.id)).toBe(true);
    expect(box.height).toBeGreaterThan(unitsBox().height);
    expect(box.y + box.height).toBe(unitsBox().y + unitsBox().height);
    const label = applied.find((el) => el.id === 'wip-units-text')!;
    expect(label.y).toBe(box.y + 5);
  });

  it('深い階層で幅が足りなければ右へ伸ばす', () => {
    const chain = Array.from({ length: 14 }, (_, i) => unit(200 + i, i === 0 ? null : 199 + i));
    const applied = importAll(board, chain);
    const box = findUnits(applied)!;
    expect(box.width).toBeGreaterThan(unitsBox().width);
    for (const issue of chain) expect(inUnits(applied, issue.id)).toBe(true);
  });

  it('人の段にあるユニットは、子を持ってもユニットの領域へ移さず、今の場所に残す（ふつうのタスクとして同期する）', () => {
    const cell = cellRectFor(board, 'yamada', 'wip')!;
    const [rect, label] = createTaskElements({
      x: cell.x + 20, y: cell.y + 20, subject: 'ユニット10', color: '#fff', issue: { ...unit(10), assigneeId: 5, statusName: '進行中' },
      placed: { member: 'yamada', column: 'wip' },
    });
    const elements = [...board, rect, label];
    const remote = { ...unit(10), assigneeId: 5, statusName: '進行中' };
    const plan = buildSyncPlan(elements, SAMPLE_CONFIG, [remote], [remote]);
    expect(plan.tasks.every((task) => !task.move)).toBe(true);
    expect(pushUpdatesOf(plan)).toEqual([]);
    const applied = applySync(elements, plan, new Set(), fakeMeasure);
    expect(inUnits(applied, 10)).toBe(false);
    expect(rectOf(applied, 10).x).toBe(rect.x);
    expect(rectOf(applied, 10).y).toBe(rect.y);
  });

  it('ユニットの領域の中で動かしても書き戻さず、同期で並べ直す', () => {
    const applied = importAll(board, [unit(10), unit(11, 10)]);
    const before = rectOf(applied, 11);
    const moved = applied.map((el) => (el.id === before.id ? { ...el, y: el.y + 200 } : el));
    const plan = buildSyncPlan(moved, SAMPLE_CONFIG, [unit(10), unit(11, 10)], [unit(10), unit(11, 10)]);
    expect(pushUpdatesOf(plan)).toEqual([]);
    const again = applySync(moved, plan, new Set(), fakeMeasure);
    expect(rectOf(again, 11).y).toBe(before.y);
  });

  it('Redmine で題名・担当・ステータスが変わっても、ユニットの領域に置いたまま題名だけ書き直す', () => {
    const applied = importAll(board, [unit(10)]);
    const changed = { ...unit(10), subject: '新しい名前', assigneeId: 6, statusName: '進行中' };
    const plan = buildSyncPlan(applied, SAMPLE_CONFIG, [changed], [changed]);
    expect(pushUpdatesOf(plan)).toEqual([]);
    expect(plan.tasks[0].move).toBeNull();
    const again = applySync(applied, plan, new Set(), fakeMeasure);
    expect(parseTaskText(sourceTextOf(textOf(again, 10))).subject).toBe('新しい名前');
    expect(inUnits(again, 10)).toBe(true);
  });

  it('子がすべて終わったユニットは、担当の人の段（担当者なしなら共通の領域）へ出す', () => {
    const applied = importAll(board, [unit(10), unit(20)]);
    const done = [{ ...unit(10), unitArea: false, assigneeId: 5 }, { ...unit(20), unitArea: false }];
    const plan = buildSyncPlan(applied, SAMPLE_CONFIG, done, done);
    expect(plan.tasks.map((task) => task.move)).toEqual([{ member: 'yamada', column: 'todo' }, { member: null, column: 'new' }]);
    expect(pushUpdatesOf(plan)).toEqual([]);
  });

  it('ユニットの領域に書いた未登録の付箋は登録しない', () => {
    const box = unitsBox();
    const [rect, label] = createTaskElements({ x: box.x + 20, y: box.y + 80, subject: '新しい仕事', color: '#fff' });
    const plan = buildSyncPlan([...board, rect, label], SAMPLE_CONFIG, [], []);
    expect(plan.registrations).toEqual([]);
    expect(plan.skipped[0].reason).toContain('ユニットの領域');
  });
});

describe('子を持つチケットをゴミ箱に入れる', () => {
  const trashed = (elements: readonly SceneElement[], id: number) => {
    const trash = findTrash(elements)!;
    return elements.map((el) =>
      el.id === taskIdFor(id) || el.id === `${taskIdFor(id)}-text` ? { ...el, x: trash.x + 30 + (el.type === 'text' ? 5 : 0), y: trash.y + 60 } : el,
    );
  };

  it('子・孫を深い順に「完了」にしてから親を完了にする。子・孫の付箋も消す', () => {
    const issues = [unit(10), unit(11, 10), { ...makeIssue(12, 'タスク12', 5), parentId: 11 }];
    const elements = trashed(importAll(board, issues), 10);
    const plan = buildSyncPlan(elements, SAMPLE_CONFIG, issues, issues);
    const withChildren = withTrashDescendants(plan, elements, new Map([[10, [
      { id: 11, subject: 'ユニット11', parentId: 10, depth: 1, statusName: '新規' },
      { id: 12, subject: 'タスク12', parentId: 11, depth: 2, statusName: '新規' },
      { id: 13, subject: 'ボードにない子', parentId: 10, depth: 1, statusName: '新規' },
    ]]]));
    const updates = pushUpdatesOf(withChildren);
    expect(updates.map((u) => [u.id, u.statusName])).toEqual([[12, '終了'], [11, '終了'], [13, '終了'], [10, '終了']]);
    expect(updates[0].notes).toBe('親チケット #10 をゴミ箱に入れたため完了');
    expect(updates[3].notes).toBe('不要になったため完了');

    const applied = applySync(elements, withChildren, new Set(), fakeMeasure);
    for (const id of [10, 11, 12]) expect(applied.find((el) => el.id === taskIdFor(id))!.isDeleted).toBe(true);
  });

  it('子を完了にできなければ、その子の付箋は残す', () => {
    const issues = [unit(10), unit(11, 10)];
    const elements = trashed(importAll(board, issues), 10);
    const plan = withTrashDescendants(buildSyncPlan(elements, SAMPLE_CONFIG, issues, issues), elements, new Map([[10, [
      { id: 11, subject: 'ユニット11', parentId: 10, depth: 1, statusName: '新規' },
    ]]]));
    const applied = applySync(elements, plan, new Map([[11, 'だめ'], [10, 'だめ']]), fakeMeasure);
    expect(applied.find((el) => el.id === taskIdFor(11))!.isDeleted).toBeFalsy();
    expect(applied.find((el) => el.id === taskIdFor(10))!.isDeleted).toBeFalsy();
  });

  it('もう完了のステータスの子は書き戻さない。子がなければ今までどおり', () => {
    const issues = [makeIssue(1, '親')];
    const elements = trashed(importAll(board, issues), 1);
    const plan = buildSyncPlan(elements, SAMPLE_CONFIG, issues, issues);
    const same = withTrashDescendants(plan, elements, new Map([[1, [{ id: 2, subject: '子', parentId: 1, depth: 1, statusName: '終了' }]]]));
    expect(pushUpdatesOf(same).map((u) => u.id)).toEqual([1]);
  });
});

describe('子・孫も完了にしてよいかの確認', () => {
  it('件数・ステータス・子孫の一覧（階層で字下げ）を出す', () => {
    const plan = { ...buildSyncPlan(board, SAMPLE_CONFIG, [], []), trashDescendants: [
      { id: 11, subject: 'ノズル部', parentId: 10, depth: 1, statusName: '新規', rootId: 10, rectId: null },
      { id: 12, subject: 'ノズルの図面', parentId: 11, depth: 2, statusName: '進行中', rootId: 10, rectId: null },
    ] };
    const message = trashConfirmMessage(plan);
    expect(message).toContain('2 件');
    expect(message).toContain('「終了」');
    expect(message).toContain('・#11 ノズル部（新規）← #10 の子');
    expect(message).toContain('　・#12 ノズルの図面（進行中）← #10 の子孫');
    expect(message).toContain('キャンセル');
  });
});

describe('コメントを読み直さない（付箋がコメントを読んだときの更新日時を覚える）', () => {
  const comment = { author: '佐藤', createdOn: '2026-12-15T02:00:00Z', text: '見積り' };
  const wipOf = (elements: readonly SceneElement[], id: number) => wipDataOf(rectOf(elements, id)) as WipTaskData;

  it('取り込んだ付箋は、コメントを読んだときの更新日時を覚える（読まなかったら覚えない）', () => {
    const applied = importAll(board, [{ ...makeIssue(1, 'a'), lastComment: comment }, makeIssue(2, 'b')]);
    expect(wipOf(applied, 1).commentFor).toBe('2026-12-01T09:00:00Z');
    expect(wipOf(applied, 2).commentFor).toBeUndefined();
  });

  it('同期でコメントを読んだら、行が同じでも更新日時を覚え直す', () => {
    const applied = importAll(board, [makeIssue(1, 'a')]);
    const issue = { ...makeIssue(1, 'a'), updatedOn: '2026-12-02T00:00:00Z', lastComment: null };
    const plan = buildSyncPlan(applied, SAMPLE_CONFIG, [issue], [issue]);
    expect(pushUpdatesOf(plan)).toEqual([]);
    const again = applySync(applied, plan, new Set(), fakeMeasure);
    expect(wipOf(again, 1).commentFor).toBe('2026-12-02T00:00:00Z');
    // 次の同期では何もしない
    expect(buildSyncPlan(again, SAMPLE_CONFIG, [], [{ ...issue, lastComment: undefined }]).tasks).toEqual([]);
  });

  it('取得のときに送る「覚えている更新日時」は、Redmine とつながった付箋のものだけ', () => {
    const applied = importAll(board, [{ ...makeIssue(1, 'a'), lastComment: comment }, makeIssue(2, 'b')]);
    expect(commentKnownOf(applied)).toEqual({ 1: '2026-12-01T09:00:00Z' });
  });

  it('ユニットの領域の付箋も覚える', () => {
    const applied = importAll(board, [{ ...unit(10), lastComment: null }]);
    expect(wipOf(applied, 10).commentFor).toBe('2026-12-01T09:00:00Z');
  });
});
