/**
 * 付箋の重なりを直す: 置いた付箋がほかのタスクに重なったら、置いた付箋だけを同じ枠の近くの空いている所へずらす
 */
import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor, findCellAt } from './boardLayout';
import { GAP, MARGIN } from './importPlan';
import { resolveOverlaps } from './overlap';
import { addMonthBlock, monthBoxFor, MONTH_LABEL_SPACE } from './recurring';
import { createTaskElements, TASK_HEIGHT } from './taskSticky';
import { SAMPLE_CONFIG } from './testFixtures';
import type { SceneElement } from './types';

const board = buildBoardElements(SAMPLE_CONFIG);
const todo = cellRectFor(board, 'sato', 'todo')!;
const byId = (elements: readonly SceneElement[], id: string) => elements.find((el) => el.id === id)!;
/** 付箋を置く。updated は置いた時刻（大きいほど後から置いた） */
const task = (id: string, x: number, y: number, updated: number, height = TASK_HEIGHT) => {
  const [rect, text] = createTaskElements({ x, y, subject: id, color: '#99e9f2' });
  return [
    { ...rect, id, height, updated, boundElements: [{ type: 'text', id: `${id}-t` }] },
    { ...text, id: `${id}-t`, containerId: id, updated },
  ] as SceneElement[];
};
const overlaps = (a: SceneElement, b: SceneElement) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

describe('resolveOverlaps', () => {
  const left = todo.x + MARGIN;
  const top = todo.y + MARGIN;

  it('後から置いた付箋だけを、重なった付箋のすぐ下へずらす（文字も一緒に）。前からある付箋は動かさない', () => {
    const a = task('a', left, top, 1);
    const b = task('b', left, top + 50, 2);
    const result = resolveOverlaps([...board, ...a, ...b])!;
    expect(byId(result, 'a')).toBe(a[0]);
    expect(byId(result, 'b')).toMatchObject({ x: left, y: top + TASK_HEIGHT + GAP });
    expect(byId(result, 'b-t').y - byId(result, 'b').y).toBe(b[1].y - b[0].y);
    expect(byId(result, 'b').version).toBe(b[0].version + 1);
  });

  it('上の方に落としたら上へ、空いていなければ近い空き（下の付箋のさらに下）へ', () => {
    const a = task('a', left, top + 300, 1);
    const up = resolveOverlaps([...board, ...a, ...task('b', left, top + 240, 2)])!;
    expect(byId(up, 'b').y).toBe(top + 300 - GAP - TASK_HEIGHT);

    const c = task('c', left, top, 1);
    const d = task('d', left, top + TASK_HEIGHT + GAP, 1);
    const result = resolveOverlaps([...board, ...c, ...d, ...task('e', left, top + 20, 2)])!;
    const e = byId(result, 'e');
    for (const other of [byId(result, 'c'), byId(result, 'd')]) expect(overlaps(e, other)).toBe(false);
    expect(e.y).toBe(top + 2 * (TASK_HEIGHT + GAP));
  });

  it('ずらす先は同じ枠の中（枠の左上の余白より外へは出さない。横は列の格子にそろえる）', () => {
    const a = task('a', left, top, 1);
    const result = resolveOverlaps([...board, ...a, ...task('b', left + 25, top + 10, 2)])!;
    const b = byId(result, 'b');
    expect(b.x).toBe(left);
    expect(b.y).toBeGreaterThanOrEqual(top);
  });

  it('重なりがなければ何もしない（null）。メモとの重なり・別の枠の付箋は気にしない', () => {
    const a = task('a', left, top, 1);
    const b = task('b', left, top + TASK_HEIGHT + GAP, 2);
    expect(resolveOverlaps([...board, ...a, ...b])).toBeNull();
    const memo = { ...a[0], id: 'memo', customData: null, updated: 5 };
    expect(resolveOverlaps([...board, ...a, memo])).toBeNull();
  });

  it('3 枚が同じ所に重なっても、1 回の整えで全部ばらける', () => {
    const elements = [...board, ...task('a', left, top, 1), ...task('b', left, top + 5, 2), ...task('c', left, top + 10, 3)];
    const result = resolveOverlaps(elements)!;
    const [a, b, c] = ['a', 'b', 'c'].map((id) => byId(result, id));
    expect(overlaps(a, b) || overlaps(a, c) || overlaps(b, c)).toBe(false);
    expect(a).toBe(elements.find((el) => el.id === 'a'));
  });

  it('枠のいちばん下に重ねて落としても、ずらした付箋は枠から出さない（入らなければ段を伸ばす）', () => {
    // 段の下の方まで付箋を並べ、最後の付箋の上に落とす（すぐ下は枠の外）
    const rows = Math.floor((todo.height - 2 * MARGIN + GAP) / (TASK_HEIGHT + GAP));
    const stack = Array.from({ length: rows }, (_, i) => task(`s${i}`, left, top + i * (TASK_HEIGHT + GAP), 1)).flat();
    const last = stack[stack.length - 2];
    const result = resolveOverlaps([...board, ...stack, ...task('x', left, last.y + 10, 2)])!;
    const moved = byId(result, 'x');
    const cell = cellRectFor(result, 'sato', 'todo')!;
    expect(findCellAt(result, moved.x + moved.width / 2, moved.y + moved.height / 2)).toEqual({ member: 'sato', column: 'todo' });
    expect(moved.y + moved.height).toBeLessThanOrEqual(cell.y + cell.height);
    for (const other of stack.filter((el) => el.type === 'rectangle')) expect(overlaps(moved, byId(result, other.id))).toBe(false);
  });
});

describe('resolveOverlaps: 定期タスクの月の箱', () => {
  const withMonths = addMonthBlock(board) as SceneElement[];
  const jan = monthBoxFor(withMonths, 1)!;

  it('箱の中で重なったら、後から置いた付箋を箱の中の空いている所へずらす（「1月」の字の下から）', () => {
    const a = task('a', jan.x + MARGIN, jan.y + MONTH_LABEL_SPACE, 1);
    const b = task('b', jan.x + MARGIN, jan.y + MONTH_LABEL_SPACE + 30, 2);
    const result = resolveOverlaps([...withMonths, ...a, ...b])!;
    expect(byId(result, 'a')).toBe(a[0]);
    expect(overlaps(byId(result, 'a'), byId(result, 'b'))).toBe(false);
    expect(byId(result, 'b').y).toBeGreaterThan(byId(result, 'a').y);
  });

  it('箱の中に空きがなければ、いちばん下の付箋のすぐ下に置く（はみ出した分は、自動で箱を大きくする）', () => {
    const small = withMonths.map((el) => (el.id === jan.id ? { ...el, height: MONTH_LABEL_SPACE + TASK_HEIGHT + MARGIN } : el));
    const a = task('a', jan.x + MARGIN, jan.y + MONTH_LABEL_SPACE, 1);
    const b = task('b', jan.x + MARGIN, jan.y + MONTH_LABEL_SPACE + 10, 2);
    const result = resolveOverlaps([...small, ...a, ...b])!;
    expect(byId(result, 'b')).toMatchObject({ x: jan.x + MARGIN, y: jan.y + MONTH_LABEL_SPACE + TASK_HEIGHT + GAP });
  });
});
