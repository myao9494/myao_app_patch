import { describe, expect, it } from 'vitest';

import { boardBounds, fitCamera, mainBoardBounds, MIN_READABLE_ZOOM } from './boardView';
import { addMonthBlock, monthBoxFor } from './recurring';
import { buildBoardElements } from './boardLayout';
import { createTaskElements } from './taskSticky';
import { SAMPLE_CONFIG } from './testFixtures';

/** 画面上の位置（Excalidraw と同じ変換: (図面の座標 + scroll) × zoom） */
const toScreen = (camera: { zoom: number; scrollX: number; scrollY: number }, x: number, y: number) => ({
  x: (x + camera.scrollX) * camera.zoom,
  y: (y + camera.scrollY) * camera.zoom,
});

describe('boardBounds', () => {
  it('段・列の枠と見出し、ゴミ箱、ユニットの領域、タスクを囲む（ボードの外のメモ・消した要素は含めない）', () => {
    const board = buildBoardElements(SAMPLE_CONFIG, { x: 100, y: 50 });
    const [task] = createTaskElements({ x: 100, y: 5000, subject: 'x', color: '#fff' });
    const memo = { ...task, id: 'memo', customData: null, y: 9000 };
    const deleted = { ...task, id: 'gone', y: 20000, isDeleted: true };
    const bounds = boardBounds([...board, task, memo, deleted])!;
    expect(bounds.x).toBe(100);
    expect(bounds.y).toBe(board.find((el) => el.id === 'wip-units')!.y); // ユニットの領域はゴミ箱の上
    expect(bounds.y).toBeLessThan(board.find((el) => el.id === 'wip-trash')!.y); // ゴミ箱は共通の領域の上
    expect(bounds.y).toBeLessThan(50);
    expect(bounds.y + bounds.height).toBe(5000 + task.height);
    expect(boardBounds([memo])).toBeNull();
  });
});

describe('mainBoardBounds', () => {
  it('ボードを描いた直後・同期の後は、定期タスクの枠とユニットの領域を除いた範囲（ふだん使う所を読める大きさで見せる）', () => {
    const board = addMonthBlock(buildBoardElements(SAMPLE_CONFIG, { x: 100, y: 50 }));
    const whole = boardBounds(board)!;
    const main = mainBoardBounds(board)!;
    // ユニットの領域（ゴミ箱の上）も除き、ゴミ箱から上を見せる
    expect(main.y).toBe(board.find((el) => el.id === 'wip-trash')!.y);
    expect(whole.x + whole.width).toBe(monthBoxFor(board, 3)!.x + monthBoxFor(board, 3)!.width);
    expect(main.x + main.width).toBeLessThan(monthBoxFor(board, 1)!.x);
    const plain = buildBoardElements(SAMPLE_CONFIG, { x: 100, y: 50 }).filter((el) => !['units', 'unitsLabel'].includes(String(el.customData?.wip?.kind)));
    expect(main).toEqual(boardBounds(plain));
  });
});

describe('fitCamera', () => {
  const area = { x: 20, y: 80, width: 1000, height: 600 };

  it('ボード全体が、パネルを避けた範囲に収まる（左上をそろえ、横は真ん中）', () => {
    const bounds = { x: -500, y: 200, width: 2000, height: 1000 };
    const camera = fitCamera(bounds, area);
    expect(camera.zoom).toBe(0.5);
    const topLeft = toScreen(camera, bounds.x, bounds.y);
    const bottomRight = toScreen(camera, bounds.x + bounds.width, bounds.y + bounds.height);
    expect(topLeft).toEqual({ x: 20, y: 80 });
    expect(bottomRight.x).toBeLessThanOrEqual(area.x + area.width);
    expect(bottomRight.y).toBeLessThanOrEqual(area.y + area.height);
  });

  it('小さいボードは拡大しすぎない（100% まで）で、横の真ん中に置く', () => {
    const camera = fitCamera({ x: 0, y: 0, width: 400, height: 300 }, area);
    expect(camera.zoom).toBe(1);
    expect(toScreen(camera, 0, 0)).toEqual({ x: 20 + 300, y: 80 });
  });

  it('縦に長すぎて字が読めないほど縮むときは、幅に合わせて上から見せる（下はスクロール）', () => {
    const camera = fitCamera({ x: 0, y: 0, width: 2000, height: 6000 }, area);
    expect(camera.zoom).toBe(0.5);
    expect(toScreen(camera, 0, 0)).toEqual({ x: 20, y: 80 });
  });

  it('幅に合わせても小さいほど広いときも、列は全部見せる（Done をパネルに隠さない）', () => {
    const camera = fitCamera({ x: 0, y: 0, width: 10000, height: 6000 }, area);
    expect(camera.zoom).toBe(0.1);
    expect(camera.zoom).toBeLessThan(MIN_READABLE_ZOOM);
    expect(toScreen(camera, 0, 0)).toEqual({ x: 20, y: 80 });
  });
});
