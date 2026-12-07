/**
 * 枠の自動拡大: 付箋やメモが枠からはみ出したら、操作の後に枠を大きくする（縮めるのは人が手で行う）
 * - 下にはみ出す → その人の段を伸ばす（付箋 AUTO_ROWS 枚分の高さまで）
 * - それを超えるタスク → 列を広げ、右の新しい列へ移す（縦に長くなりすぎないように）
 * - 右にはみ出す → その列を全員分広げる
 */
import { describe, expect, it } from 'vitest';

import { growToFit } from './autoGrow';
import { buildBoardElements, cellRectFor, centerOf, findCellAt, LANE_HEIGHT, CELL_WIDTH } from './boardLayout';
import { AUTO_LANE_HEIGHT, placeInCell } from './importPlan';
import { addMonthBlock, findMonthAt, monthBoxFor } from './recurring';
import { resizeColumn } from './resizeBoard';
import { createTaskElements, TASK_HEIGHT, TASK_WIDTH } from './taskSticky';
import { SAMPLE_CONFIG } from './testFixtures';
import type { SceneElement } from './types';

const board = buildBoardElements(SAMPLE_CONFIG);
const byId = (elements: readonly SceneElement[], id: string) => elements.find((el) => el.id === id)!;
const cell = (elements: readonly SceneElement[], member: string | null, column: any) => cellRectFor(elements, member, column)!;
const taskAt = (x: number, y: number, subject = 'タスク') => createTaskElements({ x, y, subject, color: '#fff' });
const cellNameOf = (elements: readonly SceneElement[], el: SceneElement) => {
  const { x, y } = centerOf(el);
  const found = findCellAt(elements, x, y);
  return found ? `${found.member}:${found.column}` : 'outside';
};
const text = (id: string, x: number, y: number, width: number, height: number): SceneElement =>
  ({
    id,
    type: 'text',
    x,
    y,
    width,
    height,
    version: 1,
    versionNonce: 1,
    isDeleted: false,
    text: 'メモ',
    originalText: 'メモ',
    containerId: null,
    customData: undefined,
  }) as unknown as SceneElement;

describe('growToFit（はみ出したら枠を大きくする）', () => {
  it('はみ出しがなければ何もしない（null。図面を書き換えない）', () => {
    const todo = cell(board, 'yamada', 'todo');
    expect(growToFit([...board, ...taskAt(todo.x + 20, todo.y + 20)])).toBeNull();
    expect(growToFit(board)).toBeNull();
  });

  it('下にはみ出したタスク: その人の段を、付箋が収まるところまで伸ばす（下の人の段は下がる。付箋は動かさない）', () => {
    const todo = cell(board, 'yamada', 'todo');
    const [rect, label] = taskAt(todo.x + 20, todo.y + todo.height - 60); // 下端から 30 はみ出す（中心は枠の中）
    const grown = growToFit([...board, rect, label])!;
    const expected = rect.y + rect.height + 20 - todo.y;
    for (const column of ['pool', 'todo', 'wip', 'pending', 'done']) {
      expect(byId(grown, `wip-cell-yamada-${column}`).height).toBe(expected);
    }
    expect(byId(grown, 'wip-label-yamada').height).toBe(expected);
    expect(byId(grown, 'wip-cell-sato-todo').y).toBe(byId(board, 'wip-cell-sato-todo').y + expected - LANE_HEIGHT);
    expect(byId(grown, rect.id)).toMatchObject({ x: rect.x, y: rect.y });
    expect(byId(grown, rect.id).version).toBe(rect.version);
    expect(byId(grown, 'wip-cell-yamada-todo').version).toBe(2); // 同時編集でほかの人にも伝わる
    expect(growToFit(grown)).toBeNull(); // 繰り返さない
  });

  it('右にはみ出したタスク: その列を全員分広げ、右の列を動かす', () => {
    const wip = cell(board, 'sato', 'wip');
    const [rect, label] = taskAt(wip.x + wip.width - 200, wip.y + 20); // 右へ 100 はみ出す
    const grown = growToFit([...board, rect, label])!;
    const expected = rect.x + rect.width + 20 - wip.x;
    expect(byId(grown, 'wip-cell-sato-wip').width).toBe(expected);
    expect(byId(grown, 'wip-cell-yamada-wip').width).toBe(expected);
    expect(byId(grown, 'wip-cell-sato-pending').x).toBe(byId(board, 'wip-cell-sato-pending').x + expected - CELL_WIDTH);
    expect(byId(grown, 'wip-cell-sato-wip').height).toBe(LANE_HEIGHT);
    expect(cellNameOf(grown, byId(grown, rect.id))).toBe('sato:wip');
    expect(growToFit(grown)).toBeNull();
  });

  it('付箋 AUTO_ROWS 枚分の高さを超えて下にはみ出すタスクは、列を広げて右の新しい列のいちばん上へ移す（段は伸ばしすぎない）', () => {
    let elements: SceneElement[] = [...board];
    const todo = cell(board, 'yamada', 'todo');
    for (let i = 0; i < 12; i += 1) {
      const [r, t] = createTaskElements({ x: 0, y: 0, subject: `t${i}`, color: '#fff' });
      const placed = placeInCell(elements, cell(elements, 'yamada', 'todo'), r);
      elements = [...placed.elements, { ...r, x: placed.x, y: placed.y }, { ...t, x: t.x + placed.x, y: t.y + placed.y }];
    }
    const full = cell(elements, 'yamada', 'todo');
    expect(full.height).toBe(AUTO_LANE_HEIGHT);
    expect(growToFit(elements)).toBeNull();

    const [rect, label] = taskAt(todo.x + 20, full.y + full.height - 60, '13 枚目');
    const grown = growToFit([...elements, rect, label])!;
    expect(byId(grown, 'wip-cell-yamada-todo').height).toBe(AUTO_LANE_HEIGHT);
    expect(byId(grown, 'wip-cell-yamada-todo').width).toBeGreaterThanOrEqual(20 + 2 * (TASK_WIDTH + 20));
    const moved = byId(grown, rect.id);
    expect(moved.x).toBe(todo.x + 20 + TASK_WIDTH + 20);
    expect(moved.y).toBe(full.y + 20);
    expect(moved.version).toBe(rect.version + 1);
    // 付箋の文字も一緒に動く
    const movedLabel = byId(grown, label.id);
    expect(movedLabel.x - moved.x).toBe(label.x - rect.x);
    expect(movedLabel.y - moved.y).toBe(label.y - rect.y);
    expect(cellNameOf(grown, moved)).toBe('yamada:todo');
    expect(growToFit(grown)).toBeNull();

    // 図面の並びで付箋の文字が四角より前にあっても、文字で判定して段を伸ばしたりしない
    const reversed = growToFit([...elements, label, rect])!;
    expect(byId(reversed, 'wip-cell-yamada-todo').height).toBe(AUTO_LANE_HEIGHT);
    expect(byId(reversed, rect.id).y).toBe(full.y + 20);
  });

  it('利用者が段を上限より高くしてあれば、段はそれ以上伸ばさず、はみ出したタスクを右の列へ移す', () => {
    const tall = board.map((el) =>
      el.id.startsWith('wip-cell-yamada-') || el.id === 'wip-label-yamada' ? { ...el, height: AUTO_LANE_HEIGHT + 400 } : el,
    );
    const todo = cell(tall, 'yamada', 'todo');
    const [rect, label] = taskAt(todo.x + 20, todo.y + todo.height - 60);
    const grown = growToFit([...tall, rect, label])!;
    expect(byId(grown, 'wip-cell-yamada-todo').height).toBe(AUTO_LANE_HEIGHT + 400);
    const moved = byId(grown, rect.id);
    expect(moved.y + moved.height).toBeLessThanOrEqual(todo.y + todo.height);
    expect(cellNameOf(grown, moved)).toBe('yamada:todo');
  });

  it('メモ（テキストなど）は動かさない。下にはみ出したら上限を超えても段を伸ばす', () => {
    const pool = cell(board, 'sato', 'pool');
    const memo = text('memo-1', pool.x + 20, pool.y + pool.height - 40, 120, 60);
    const grown = growToFit([...board, memo])!;
    expect(byId(grown, 'wip-cell-sato-pool').height).toBe(memo.y + 60 + 20 - pool.y);
    expect(byId(grown, 'memo-1')).toMatchObject({ x: memo.x, y: memo.y });

    const tall = board.map((el) =>
      el.id.startsWith('wip-cell-sato-') || el.id === 'wip-label-sato' ? { ...el, height: AUTO_LANE_HEIGHT } : el,
    );
    const far = text('memo-2', pool.x + 20, pool.y + AUTO_LANE_HEIGHT - 40, 120, 60);
    const grownFar = growToFit([...tall, far])!;
    expect(byId(grownFar, 'wip-cell-sato-pool').height).toBe(AUTO_LANE_HEIGHT + 40);
    expect(byId(grownFar, 'memo-2')).toMatchObject({ x: far.x, y: far.y });
  });

  it('矢印・線・手描きは、はみ出しても枠を変えない（枠をまたいでつなぐことがあるため）', () => {
    const todo = cell(board, 'yamada', 'todo');
    const arrow = { ...text('arrow-1', todo.x + 100, todo.y + 100, 900, 900), type: 'arrow' } as SceneElement;
    const draw = { ...text('draw-1', todo.x + 100, todo.y + 100, 900, 900), type: 'freedraw' } as SceneElement;
    expect(growToFit([...board, arrow, draw])).toBeNull();
  });

  it('枠に入った文字は入れ物で判定する。消した要素とボードの外は対象にしない', () => {
    const todo = cell(board, 'yamada', 'todo');
    const [rect, label] = taskAt(todo.x + 20, todo.y + todo.height - 60);
    expect(growToFit([...board, { ...rect, isDeleted: true }, { ...label, isDeleted: true }])).toBeNull();
    const [outside, outsideLabel] = taskAt(-5000, -5000);
    expect(growToFit([...board, outside, outsideLabel])).toBeNull();
  });

  it('共通の領域: 下にはみ出したら下へ伸ばす。右へは伸ばさない（人の段と重なるため）', () => {
    const common = cell(board, null, 'new');
    const [rect, label] = taskAt(common.x + 20, common.y + common.height - 60);
    const grown = growToFit([...board, rect, label])!;
    expect(byId(grown, common.id).height).toBe(rect.y + TASK_HEIGHT + 20 - common.y);
    expect(byId(grown, common.id).width).toBe(common.width);

    const [right, rightLabel] = taskAt(common.x + common.width - 200, common.y + 100);
    expect(growToFit([...board, right, rightLabel])).toBeNull();
  });
});

describe('定期タスクの月の箱も、はみ出したら大きくする（縮めるのは人が手で）', () => {
  const withMonths = addMonthBlock(board) as SceneElement[];
  const box = (elements: readonly SceneElement[], month: number) => monthBoxFor(elements, month)!;

  it('下にはみ出したタスク: その箱だけ下へ伸ばし、下の段の箱を下げる（付箋は動かさない）', () => {
    const jan = box(withMonths, 1);
    const task = taskAt(jan.x + 20, jan.y + jan.height - 60);
    const grown = growToFit([...withMonths, ...task])!;
    expect(box(grown, 1).height).toBe(task[0].y + TASK_HEIGHT + 20 - jan.y);
    expect(box(grown, 2).height).toBe(jan.height);
    expect(box(grown, 4).y).toBe(box(withMonths, 4).y + (box(grown, 1).height - jan.height));
    expect(byId(grown, task[0].id)).toMatchObject({ x: task[0].x, y: task[0].y });
  });

  it('右にはみ出したタスク: その箱を右へ広げ、同じ段の右の箱をずらす', () => {
    const jan = box(withMonths, 1);
    const task = taskAt(jan.x + jan.width - TASK_WIDTH + 40, jan.y + 60);
    const grown = growToFit([...withMonths, ...task])!;
    expect(box(grown, 1).width).toBe(task[0].x + TASK_WIDTH + 20 - jan.x);
    expect(box(grown, 2).x).toBe(box(withMonths, 2).x + (box(grown, 1).width - jan.width));
    expect(findMonthAt(grown, centerOf(byId(grown, task[0].id)).x, centerOf(byId(grown, task[0].id)).y)).toBe(1);
  });

  it('人が中身より小さく縮めると、中身の所まで戻す。中身に収まっていれば何もしない', () => {
    const jan = box(withMonths, 1);
    const task = taskAt(jan.x + 20, jan.y + 50);
    const shrunk = withMonths.map((el) => (el.id === jan.id ? { ...el, height: 100 } : el));
    expect(growToFit([...withMonths, ...task])).toBeNull();
    expect(box(growToFit([...shrunk, ...task])!, 1).height).toBe(50 + TASK_HEIGHT + 20);
  });

  it('Done の列を広げると、定期タスクの枠は枠ごと（人の段より下に伸びた箱と中身も）右へ動く', () => {
    const dec = box(withMonths, 12);
    const tall = withMonths.map((el) => (el.id === dec.id ? { ...el, height: el.height + 2000 } : el));
    const task = taskAt(dec.x + 20, dec.y + dec.height + 1500);
    const { elements, applied } = resizeColumn([...tall, ...task], 'done', 160);
    expect(applied).toBe(160);
    for (const month of [1, 6, 12]) expect(box(elements, month).x).toBe(box(withMonths, month).x + 160);
    expect(byId(elements, task[0].id).x).toBe(task[0].x + 160);
    expect(byId(elements, `${dec.id}-text`).x).toBe(byId(withMonths, `${dec.id}-text`).x + 160);
  });
});
