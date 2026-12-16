import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor } from './boardLayout';
import { computeRelated, hiddenTaskIdsOf, type Relatives } from './related';
import { createTaskElements, taskIdFor } from './taskSticky';
import { SAMPLE_CONFIG, makeIssue } from './testFixtures';

const board = buildBoardElements(SAMPLE_CONFIG);
const task = (id: number | null, dy = 0) => {
  const cell = cellRectFor(board, 'sato', 'todo')!;
  return createTaskElements({
    x: cell.x + 20,
    y: cell.y + 20 + dy,
    subject: `t${id}`,
    color: '#99e9f2',
    issue: id === null ? undefined : makeIssue(id, `t${id}`),
  })[0];
};
const brief = (id: number) => ({ id, subject: `t${id}`, url: `http://redmine.test/issues/${id}` });

const relatives: Relatives = {
  issue: brief(1302),
  parent: brief(1300),
  siblings: [brief(1301), brief(1303)],
  children: [brief(1310)],
};

describe('computeRelated（関連タスクの強調）', () => {
  it('このタスク・親・兄弟・子に役割ごとの枠を付け、ほかのタスクを薄くする', () => {
    const els = [...board, task(1300), task(1301, 100), task(1302, 200), task(1310, 300), task(1400, 400), task(null, 500)];
    const result = computeRelated(els, relatives, new Set());
    const roles = Object.fromEntries(result.frames.map((f) => [f.rectId, f.role]));
    expect(roles).toEqual({
      [taskIdFor(1300)]: 'parent',
      [taskIdFor(1301)]: 'sibling',
      [taskIdFor(1302)]: 'self',
      [taskIdFor(1310)]: 'child',
    });
    // 関係のないタスク（未登録も）は薄くする
    expect(result.dims.map((d) => d.rectId).sort()).toEqual([taskIdFor(1400), els[els.length - 1].id].sort());
    // 帯に出す数: 親の子（自分と兄弟）3 件のうち、ボードにあるのは 2 件。自分の子 1 件のうち 1 件
    expect(result.counts).toEqual({ siblingsTotal: 3, siblingsOnBoard: 2, childrenTotal: 1, childrenOnBoard: 1, parentOnBoard: true });
  });

  it('親がボードに無ければ parentOnBoard は false', () => {
    const result = computeRelated([...board, task(1302)], relatives, new Set());
    expect(result.counts.parentOnBoard).toBe(false);
    expect(result.frames.map((f) => f.role)).toEqual(['self']);
  });

  it('フィルターで隠したタスクは、薄くも枠付けもしない（覆いを重ねない）', () => {
    const hidden = task(1400);
    const sibling = task(1301, 100);
    const result = computeRelated([...board, hidden, sibling], relatives, new Set([hidden.id, sibling.id]));
    expect(result.dims).toEqual([]);
    expect(result.frames).toEqual([]);
  });

  it('親のないタスクは兄弟の数を自分だけで数える', () => {
    const lonely: Relatives = { issue: brief(1302), parent: null, siblings: [], children: [] };
    const result = computeRelated([...board, task(1302)], lonely, new Set());
    expect(result.counts).toMatchObject({ siblingsTotal: 0, siblingsOnBoard: 0, parentOnBoard: false });
  });

  it('hiddenTaskIdsOf: 隠したタスクと、非表示にした人の段の中のタスク', () => {
    const a = task(1301);
    const b = task(1302, 100);
    const c = task(1303, 200);
    const lane = { x: b.x - 5, y: b.y - 5, width: b.width + 10, height: b.height + 10, member: 'sato' };
    const hidden = hiddenTaskIdsOf([...board, a, b, c], { taskMasks: [{ x: 0, y: 0, width: 1, height: 1, rectId: a.id }], laneMasks: [lane] });
    expect(Array.from(hidden).sort()).toEqual([a.id, b.id].sort());
  });
});
