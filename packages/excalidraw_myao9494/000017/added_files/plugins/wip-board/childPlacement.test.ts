/**
 * ボードにあるチケットに Redmine で子ができたとき、子の付箋の置き場所
 * - 子の担当の人の段に置く。親の付箋が同じ人の段にあれば、子のステータスの列で、親の付箋のすぐ下の高さに置く
 *   （同じ列なら親の真下。下にある付箋は下へずらす）。孫も同じ（親 = 子の付箋）
 * - 担当が違う・親が共通の領域にあるときは、今までどおり担当の人の列の末尾
 */
import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor, findCellAt } from './boardLayout';
import { applyImport, GAP, MARGIN, planImport } from './importPlan';
import { taskIdFor } from './taskSticky';
import { SAMPLE_CONFIG, makeIssue } from './testFixtures';
import type { SceneElement, WipIssue } from './types';

const board = buildBoardElements(SAMPLE_CONFIG);
const SATO = 6;
const YAMADA = 5;
const issue = (id: number, assigneeId: number | null, extra: Partial<WipIssue> = {}): WipIssue => ({
  ...makeIssue(id, `チケット${id}`, assigneeId),
  ...extra,
});
const importIssues = (elements: readonly SceneElement[], issues: WipIssue[]) =>
  applyImport(elements, planImport(elements, SAMPLE_CONFIG, issues));
const rectOf = (elements: readonly SceneElement[], id: number) => elements.find((el) => el.id === taskIdFor(id) && !el.isDeleted)!;
const textOf = (elements: readonly SceneElement[], id: number) =>
  elements.find((el) => !el.isDeleted && el.containerId === taskIdFor(id))!;
const cellOf = (elements: readonly SceneElement[], id: number) => {
  const el = rectOf(elements, id);
  const cell = findCellAt(elements, el.x + el.width / 2, el.y + el.height / 2);
  return cell && [cell.member, cell.column];
};
const overlaps = (a: SceneElement, b: SceneElement) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

describe('ボードにあるチケットに子ができたとき', () => {
  // 佐藤の ToDo に 1（親）・2・3 が上から並んでいる
  const before = importIssues(board, [issue(1, SATO), issue(2, SATO), issue(3, SATO)]);

  it('同じ人・同じ列なら、親の真下に置き、下の付箋を下へずらす（文字も一緒に）', () => {
    const parent = rectOf(before, 1);
    const after = importIssues(before, [issue(9, SATO, { parentId: 1 })]);
    const child = rectOf(after, 9);
    expect(cellOf(after, 9)).toEqual(['sato', 'todo']);
    expect(child.x).toBe(parent.x);
    expect(child.y).toBe(parent.y + parent.height + GAP);
    // 2・3 は子の分だけ下がり、重ならない。文字も付箋と一緒に動く
    expect(rectOf(after, 2).y).toBe(child.y + child.height + GAP);
    expect(textOf(after, 2).y - rectOf(after, 2).y).toBe(textOf(before, 2).y - rectOf(before, 2).y);
    const tasks = [1, 2, 3, 9].map((id) => rectOf(after, id));
    for (const a of tasks) for (const b of tasks) if (a !== b) expect(overlaps(a, b)).toBe(false);
    expect([1, 2, 3, 9].map((id) => cellOf(after, id))).toEqual(Array(4).fill(['sato', 'todo'])); // 段の外へはみ出さない
  });

  it('ステータスが違えば、子のステータスの列で、親のすぐ下の高さに置く（ステータスは変えない）', () => {
    const parent = rectOf(before, 1);
    const after = importIssues(before, [issue(9, SATO, { parentId: 1, statusName: '進行中' })]);
    const child = rectOf(after, 9);
    expect(cellOf(after, 9)).toEqual(['sato', 'wip']);
    expect(child.x).toBe(cellRectFor(after, 'sato', 'wip')!.x + MARGIN);
    expect(child.y).toBe(parent.y + parent.height + GAP);
  });

  it('孫も同じ。同じ取り込みで来た子の付箋の下に置く', () => {
    const after = importIssues(before, [issue(9, SATO, { parentId: 1 }), issue(10, SATO, { parentId: 9 })]);
    const child = rectOf(after, 9);
    expect(rectOf(after, 10).y).toBe(child.y + child.height + GAP);
    expect(rectOf(after, 2).y).toBe(rectOf(after, 10).y + rectOf(after, 10).height + GAP);
  });

  it('担当が親の段の人と違えば、担当の人の段の、ステータスの列の末尾に置く（今までどおり）', () => {
    const plain = importIssues(before, [issue(9, YAMADA)]);
    const after = importIssues(before, [issue(9, YAMADA, { parentId: 1 })]);
    expect(cellOf(after, 9)).toEqual(['yamada', 'todo']);
    expect(rectOf(after, 9).y).toBe(rectOf(plain, 9).y);
    expect(rectOf(after, 2).y).toBe(rectOf(before, 2).y);
  });

  it('親が共通の領域にあれば、今までどおり担当の人の列の末尾', () => {
    const common = importIssues(board, [issue(1, null)]);
    const plain = importIssues(common, [issue(9, SATO)]);
    const after = importIssues(common, [issue(9, SATO, { parentId: 1 })]);
    expect(rectOf(after, 9).y).toBe(rectOf(plain, 9).y);
  });

  it('親の下が段の下端まで詰まっていれば、段を伸ばして中に収める', () => {
    const many = importIssues(board, Array.from({ length: 12 }, (_, i) => issue(i + 1, SATO)));
    const after = importIssues(many, [issue(99, SATO, { parentId: 1 })]);
    for (const id of [1, 12, 99]) expect(cellOf(after, id)).toEqual(['sato', 'todo']);
  });
});
