/** 枠の中に薄く出す列の名前（自分の画面だけ。図面のデータは変えない） */
import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor } from './boardLayout';
import { MIN_FONT_PX, MAX_FONT_PX, VISIBLE_TOP, columnNamesOf, placeColumnName, textWidthEm } from './columnNames';
import { SAMPLE_CONFIG } from './testFixtures';
import { COLUMNS } from './types';

const board = buildBoardElements(SAMPLE_CONFIG);
const names = columnNamesOf(board, []);
const find = (member: string, column: string) => names.find((n) => n.member === member && n.column === column)!;
/** 図面の (x, y) が画面の左上に来る表示 */
const cameraAt = (x: number, y: number, zoom: number, width = 1200, height = 800) => ({ scrollX: -x, scrollY: -y, zoom, width, height });

describe('columnNamesOf', () => {
  it('人の段の枠すべてに、見出しと同じ列の名前を付ける', () => {
    expect(names).toHaveLength(SAMPLE_CONFIG.members.length * COLUMNS.length);
    const cell = cellRectFor(board, 'sato', 'wip')!;
    expect(find('sato', 'wip')).toMatchObject({ label: 'WIP', x: cell.x, y: cell.y, width: cell.width, height: cell.height });
    expect(names.filter((n) => n.member === 'sato').map((n) => n.label)).toEqual(COLUMNS.map((c) => c.label));
  });

  it('共通の領域・ユニットの領域・定期タスクの箱には付けない（見出しが枠の中にある）', () => {
    expect(names.every((n) => SAMPLE_CONFIG.members.some((m) => m.key === n.member))).toBe(true);
  });

  it('非表示にした人の段と、消した枠には付けない', () => {
    expect(columnNamesOf(board, ['sato']).some((n) => n.member === 'sato')).toBe(false);
    const deleted = board.map((el) => (el.id === 'wip-cell-sato-wip' ? { ...el, isDeleted: true } : el));
    expect(columnNamesOf(deleted, []).some((n) => n.member === 'sato' && n.column === 'wip')).toBe(false);
  });
});

describe('placeColumnName', () => {
  const cell = { x: 1000, y: 1000, width: 340, height: 520, label: 'WIP' };

  it('枠が全部見えていれば、枠の真ん中に出す', () => {
    const place = placeColumnName(cell, cameraAt(900, 900, 1))!;
    expect(place.x).toBe(270);
    expect(place.y).toBe(360);
  });

  it('拡大して枠の一部しか見えていなければ、見えている部分の真ん中に出す', () => {
    // 3 倍: 枠は 1020 × 1560。枠の途中（上から 300）が画面の上に来ている
    const place = placeColumnName(cell, cameraAt(1000, 1300, 3))!;
    expect(place.x).toBe(510);
    // 枠の下の端は (1520 - 1300) × 3 = 660。上はツールバーの下から
    expect(place.y).toBe((VISIBLE_TOP + 660) / 2);
    expect(place.fontSize).toBeLessThanOrEqual(MAX_FONT_PX);
  });

  it('画面の外の枠と、ほとんど見えていない枠には出さない', () => {
    expect(placeColumnName(cell, cameraAt(3000, 1000, 1))).toBeNull();
    expect(placeColumnName(cell, cameraAt(1330, 1000, 1))).toBeNull(); // 右の 10 だけ
    expect(placeColumnName(cell, cameraAt(1000, 1510, 1))).toBeNull(); // ツールバーの下に隠れている
  });

  it('枠が同じ大きさなら、列の名前の長さによらず字の大きさをそろえる', () => {
    const camera = cameraAt(900, 900, 1);
    const sizes = COLUMNS.map((c) => placeColumnName({ ...cell, label: c.label }, camera)!.fontSize);
    expect(new Set(sizes).size).toBe(1);
  });

  it('字が、見えている部分の幅と高さからはみ出さない', () => {
    for (const { label } of COLUMNS) {
      for (const zoom of [0.4, 1, 2, 5]) {
        for (const x of [700, 1000, 1200, 1280]) {
          const camera = cameraAt(x, 1100, zoom);
          const place = placeColumnName({ ...cell, label }, camera);
          if (!place) continue;
          const left = Math.max(0, (cell.x - x) * zoom);
          const right = Math.min(camera.width, (cell.x + cell.width - x) * zoom);
          expect(place.fontSize).toBeGreaterThanOrEqual(MIN_FONT_PX);
          expect(place.fontSize * textWidthEm(label)).toBeLessThanOrEqual(right - left);
        }
      }
    }
  });

  it('字が読めないほど縮小しているときは出さない（見出しが見えている）', () => {
    expect(placeColumnName(cell, cameraAt(900, 900, 0.1))).toBeNull();
  });

  it('右のパネルに隠れる枠は、パネルの左側の真ん中に出す。左側がほとんどなければパネルの下に出す', () => {
    const panel = { left: 900, top: 64, bottom: 500 };
    const half = placeColumnName(cell, { ...cameraAt(300, 900, 1), panel })!; // 枠は 700〜1040、100〜620
    expect(half.x).toBe(800);
    expect(half.y).toBe(360);
    const under = placeColumnName(cell, { ...cameraAt(150, 900, 1), panel })!; // 枠は 850〜1190
    expect(under.x).toBe(1020);
    expect(under.y).toBe((500 + 620) / 2);
    // パネルより下にある枠はそのまま
    const below = placeColumnName(cell, { ...cameraAt(300, 450, 1), panel })!; // 上の端が 550
    expect(below.x).toBe(870);
  });
});
