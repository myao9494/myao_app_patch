/**
 * 枠のずれを直す: 2 人が同時に段や列の大きさを変えると、同時編集のマージで枠ごとにどちらかの変更だけが残り、
 * 1 つの枠だけ段・列からずれることがある。その場の整えで、段・列の枠をそろえ直す
 */
import { describe, expect, it } from 'vitest';

import { alignBoard } from './alignBoard';
import { buildBoardElements, cellRectFor, headerBox } from './boardLayout';
import { createTaskElements } from './taskSticky';
import { SAMPLE_CONFIG } from './testFixtures';
import type { SceneElement, WipConfig } from './types';

const THREE: WipConfig = {
  ...SAMPLE_CONFIG,
  members: [...SAMPLE_CONFIG.members, { key: 'suzuki', name: '鈴木', color: '#b2f2bb', redmineUserId: 7, wipLimit: 2 }],
};
const board = buildBoardElements(THREE);
const byId = (elements: readonly SceneElement[], id: string) => elements.find((el) => el.id === id)!;
const change = (elements: readonly SceneElement[], id: string, changes: Partial<SceneElement>) =>
  elements.map((el) => (el.id === id ? { ...el, ...changes, version: el.version + 1 } : el));

describe('alignBoard', () => {
  it('ずれていなければ null（図面を書き換えない）', () => {
    expect(alignBoard(board)).toBeNull();
  });

  it('段の中で 1 つだけ上にずれた枠を、ほかの枠の位置にそろえる（版を上げる。中の付箋は動かさない）', () => {
    const todo = cellRectFor(board, 'sato', 'todo')!;
    const [rect, text] = createTaskElements({ x: todo.x + 10, y: todo.y + 10, subject: 'a', color: '#99e9f2' });
    const shifted = change([...board, rect, text], todo.id, { y: todo.y - 39 });
    const result = alignBoard(shifted)!;
    expect(byId(result, todo.id)).toMatchObject({ y: todo.y, height: todo.height, version: todo.version + 2 });
    expect(byId(result, rect.id)).toBe(rect);
    expect(byId(result, text.id)).toBe(text);
    // ほかの枠は変えない
    expect(byId(result, 'wip-cell-sato-wip')).toBe(byId(shifted, 'wip-cell-sato-wip'));
  });

  it('段の中で低い枠は、いちばん高い枠に合わせる（中身がはみ出さないように）', () => {
    const lane = THREE.members[1].key;
    let elements: readonly SceneElement[] = board;
    for (const column of ['pool', 'todo', 'wip', 'pending', 'done']) {
      elements = change(elements, `wip-cell-${lane}-${column}`, { height: 640 });
    }
    elements = change(elements, `wip-cell-${lane}-done`, { height: 520 });
    const result = alignBoard(elements)!;
    expect(byId(result, `wip-cell-${lane}-done`).height).toBe(640);
    expect(byId(result, `wip-label-${lane}`).height).toBe(640);
  });

  it('名前の四角がずれていたら、名前の文字も一緒に動かす', () => {
    const label = byId(board, 'wip-label-sato');
    const result = alignBoard(change(board, label.id, { y: label.y + 25 }))!;
    expect(byId(result, label.id).y).toBe(label.y);
    expect(byId(result, `${label.id}-text`).y).toBe(byId(board, `${label.id}-text`).y - 25);
  });

  it('列の中で 1 つだけ横にずれた枠を、ほかの人の同じ列にそろえる（幅は広い方）', () => {
    const wip = cellRectFor(board, 'suzuki', 'wip')!;
    const result = alignBoard(change(board, wip.id, { x: wip.x - 30, width: wip.width + 80 }))!;
    expect(byId(result, wip.id)).toMatchObject({ x: wip.x, width: wip.width + 80 });
    expect(byId(result, 'wip-cell-yamada-wip').width).toBe(wip.width + 80);
    expect(byId(result, 'wip-cell-sato-wip').width).toBe(wip.width + 80);
    // 見出しは列の真ん中に置き直す
    expect(byId(result, 'wip-head-wip')).toMatchObject(headerBox({ x: wip.x, width: wip.width + 80 }));
  });

  it('多数決で決まらないとき（2 人の段）は、大きい方（伸ばした・広げた方）にそろえる', () => {
    const two = buildBoardElements(SAMPLE_CONFIG);
    const pool = cellRectFor(two, 'sato', 'pool')!;
    const result = alignBoard(change(two, 'wip-cell-yamada-pool', { x: pool.x + 40 }))!;
    expect(byId(result, 'wip-cell-yamada-pool').x).toBe(pool.x + 40);
    expect(byId(result, 'wip-cell-sato-pool').x).toBe(pool.x + 40);
  });

  it('消した要素と共通の領域は見ない', () => {
    const common = byId(board, 'wip-cell-common-new');
    expect(alignBoard(change(board, common.id, { height: common.height + 300 }))).toBeNull();
    const todo = cellRectFor(board, 'sato', 'todo')!;
    expect(alignBoard(change(board, todo.id, { y: todo.y - 39, isDeleted: true }))).toBeNull();
  });
});
