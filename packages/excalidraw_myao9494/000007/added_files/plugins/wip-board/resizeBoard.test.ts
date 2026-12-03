import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor, LANE_HEIGHT, CELL_WIDTH } from './boardLayout';
import { COLUMN_STEP, LANE_STEP, MIN_COLUMN_WIDTH, MIN_LANE_HEIGHT, resizeColumn, resizeLane } from './resizeBoard';
import { createTaskElements } from './taskSticky';
import { SAMPLE_CONFIG } from './testFixtures';
import type { SceneElement } from './types';

const board = buildBoardElements(SAMPLE_CONFIG);
const byId = (elements: readonly SceneElement[], id: string) => elements.find((el) => el.id === id)!;
const taskIn = (member: string | null, column: any, dx = 10, dy = 10) => {
  const cell = cellRectFor(board, member, column)!;
  return createTaskElements({ x: cell.x + dx, y: cell.y + dy, subject: `${member}-${column}`, color: '#fff' });
};

describe('resizeLane（人ごとの段の高さ）', () => {
  it('その人の 5 つの枠と名前の四角を伸ばし、下の段を中身ごと下げる', () => {
    const [lowerTask, lowerText] = taskIn('sato', 'wip');
    const [ownTask] = taskIn('yamada', 'todo');
    const { elements, applied } = resizeLane([...board, ownTask, lowerTask, lowerText], 'yamada', LANE_STEP);
    expect(applied).toBe(LANE_STEP);
    for (const column of ['pool', 'todo', 'wip', 'pending', 'done']) {
      expect(byId(elements, `wip-cell-yamada-${column}`).height).toBe(LANE_HEIGHT + LANE_STEP);
      expect(byId(elements, `wip-cell-sato-${column}`).y).toBe(byId(board, `wip-cell-sato-${column}`).y + LANE_STEP);
    }
    expect(byId(elements, 'wip-label-yamada').height).toBe(LANE_HEIGHT + LANE_STEP);
    expect(byId(elements, 'wip-label-sato').y).toBe(byId(board, 'wip-label-sato').y + LANE_STEP);
    expect(byId(elements, 'wip-label-sato-text').y).toBe(byId(board, 'wip-label-sato-text').y + LANE_STEP);
    expect(byId(elements, lowerTask.id).y).toBe(lowerTask.y + LANE_STEP);
    expect(byId(elements, lowerText.id).y).toBe(lowerText.y + LANE_STEP);
    expect(byId(elements, ownTask.id).y).toBe(ownTask.y);
    // 見出し・左の共通の領域は動かさない
    expect(byId(elements, 'wip-head-wip').y).toBe(byId(board, 'wip-head-wip').y);
    expect(byId(elements, 'wip-cell-common-new')).toEqual(byId(board, 'wip-cell-common-new'));
  });

  it('変えた要素だけ版を上げる（同時編集で伝わる）', () => {
    const { elements } = resizeLane(board, 'sato', LANE_STEP);
    expect(byId(elements, 'wip-cell-sato-todo').version).toBe(2);
    expect(byId(elements, 'wip-cell-yamada-todo').version).toBe(1);
  });

  it('左の共通の領域の中の付箋は、段の下の高さにあっても動かさない', () => {
    const common = cellRectFor(board, null, 'new')!;
    const [low, lowText] = createTaskElements({ x: common.x + 20, y: common.y + common.height - 120, subject: '共通', color: '#fff' });
    const { elements } = resizeLane([...board, low, lowText], 'yamada', LANE_STEP);
    expect(byId(elements, low.id).y).toBe(low.y);
    expect(byId(elements, lowText.id).y).toBe(lowText.y);
  });

  it('ボードの横にある書き込みは動かさない', () => {
    const lower = cellRectFor(board, 'sato', 'done')!;
    const [beside] = createTaskElements({ x: lower.x + lower.width + 500, y: lower.y + 10, subject: '横', color: '#fff' });
    const { elements } = resizeLane([...board, beside], 'yamada', LANE_STEP);
    expect(byId(elements, beside.id).y).toBe(beside.y);
  });

  it('中の付箋がはみ出すところまでは縮めない', () => {
    const [deep] = taskIn('yamada', 'todo', 10, LANE_HEIGHT - 150);
    const { elements, applied } = resizeLane([...board, deep], 'yamada', -LANE_HEIGHT);
    const height = byId(elements, 'wip-cell-yamada-todo').height;
    expect(height).toBeGreaterThanOrEqual(deep.y + deep.height - byId(board, 'wip-cell-yamada-todo').y);
    expect(applied).toBe(height - LANE_HEIGHT);
  });

  it('最小の高さより低くはしない。変えられなければ何もしない', () => {
    const { elements, applied } = resizeLane(board, 'yamada', -10_000);
    expect(byId(elements, 'wip-cell-yamada-todo').height).toBe(MIN_LANE_HEIGHT);
    expect(applied).toBe(MIN_LANE_HEIGHT - LANE_HEIGHT);
    const again = resizeLane(elements, 'yamada', -LANE_STEP);
    expect(again.applied).toBe(0);
    expect(again.elements).toBe(elements);
  });
});

describe('resizeColumn（列の幅・全員共通）', () => {
  it('全員のその列を広げ、右の列を中身ごと右へずらす。左の共通の領域は変えない', () => {
    const [rightTask, rightText] = taskIn('sato', 'done');
    const [sameTask] = taskIn('sato', 'wip');
    const [leftTask] = taskIn('yamada', 'todo');
    const { elements, applied } = resizeColumn([...board, rightTask, rightText, sameTask, leftTask], 'wip', COLUMN_STEP);
    expect(applied).toBe(COLUMN_STEP);
    for (const member of ['yamada', 'sato']) {
      expect(byId(elements, `wip-cell-${member}-wip`).width).toBe(CELL_WIDTH + COLUMN_STEP);
      expect(byId(elements, `wip-cell-${member}-pending`).x).toBe(byId(board, `wip-cell-${member}-pending`).x + COLUMN_STEP);
      expect(byId(elements, `wip-cell-${member}-todo`).x).toBe(byId(board, `wip-cell-${member}-todo`).x);
    }
    expect(byId(elements, 'wip-cell-common-new')).toEqual(byId(board, 'wip-cell-common-new'));
    expect(byId(elements, 'wip-head-done').x).toBe(byId(board, 'wip-head-done').x + COLUMN_STEP);
    expect(byId(elements, 'wip-head-wip').x).toBe(byId(board, 'wip-head-wip').x);
    expect(byId(elements, rightTask.id).x).toBe(rightTask.x + COLUMN_STEP);
    expect(byId(elements, rightText.id).x).toBe(rightText.x + COLUMN_STEP);
    expect(byId(elements, sameTask.id).x).toBe(sameTask.x);
    expect(byId(elements, leftTask.id).x).toBe(leftTask.x);
  });

  it('中の付箋がはみ出すところまでは縮めない', () => {
    const [task] = taskIn('yamada', 'wip', 20);
    const { elements } = resizeColumn([...board, task], 'wip', -1000);
    const cell = byId(elements, 'wip-cell-yamada-wip');
    expect(cell.x + cell.width).toBeGreaterThanOrEqual(task.x + task.width);
  });

  it('最小の幅より狭くはしない', () => {
    const { elements } = resizeColumn(board, 'pool', -10_000);
    expect(byId(elements, 'wip-cell-yamada-pool').width).toBe(MIN_COLUMN_WIDTH);
  });
});

describe('列の見出しは常に列の真ん中', () => {
  const headCenter = (elements: readonly SceneElement[], column: string) => {
    const head = byId(elements, `wip-head-${column}`);
    return head.x + head.width / 2;
  };
  const cellCenter = (elements: readonly SceneElement[], column: string) => {
    const cell = byId(elements, `wip-cell-yamada-${column}`);
    return cell.x + cell.width / 2;
  };

  it('描いたときから、見出しは列の幅いっぱいの中央そろえ', () => {
    for (const column of ['pool', 'todo', 'wip', 'pending', 'done']) {
      expect(byId(board, `wip-head-${column}`).textAlign).toBe('center');
      expect(headCenter(board, column)).toBe(cellCenter(board, column));
    }
  });

  it('列の幅を変えると、その列と右の列の見出しが列の真ん中についてくる', () => {
    const { elements } = resizeColumn(board, 'todo', 400);
    for (const column of ['pool', 'todo', 'wip', 'pending', 'done']) {
      expect(headCenter(elements, column)).toBe(cellCenter(elements, column));
    }
    expect(byId(elements, 'wip-head-todo').version).toBe(2);
  });

  it('前の作り（左そろえ）の見出しも、列の幅を変えたときに真ん中にそろう', () => {
    const old = board.map((el) => (el.id.startsWith('wip-head-') ? { ...el, textAlign: 'left', width: 300 } : el));
    const { elements } = resizeColumn(old, 'wip', 80);
    for (const column of ['pool', 'todo', 'wip', 'pending', 'done']) {
      expect(byId(elements, `wip-head-${column}`).textAlign).toBe('center');
      expect(headCenter(elements, column)).toBe(cellCenter(elements, column));
    }
  });
});
