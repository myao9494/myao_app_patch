import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor, findCellAt, hasBoard } from './boardLayout';
import { SAMPLE_CONFIG } from './testFixtures';

const board = buildBoardElements(SAMPLE_CONFIG);
const center = (el: { x: number; y: number; width: number; height: number }) => ({
  x: el.x + el.width / 2,
  y: el.y + el.height / 2,
});

describe('buildBoardElements', () => {
  it('人ごとに 5 列の枠と、共通の「Redmine 新規」の枠を作る', () => {
    const cells = board.filter((el) => (el.customData as any)?.wip?.kind === 'cell');
    expect(cells).toHaveLength(2 * 5 + 1);
    const keys = cells.map((el) => `${(el.customData as any).wip.member}:${(el.customData as any).wip.column}`);
    expect(keys).toContain('null:new');
    expect(keys).toContain('yamada:pool');
    expect(keys).toContain('sato:done');
  });

  it('要素の ID は設定から決まる（2 人が同時に描いても 1 つにまとまる）', () => {
    expect(buildBoardElements(SAMPLE_CONFIG).map((el) => el.id)).toEqual(board.map((el) => el.id));
    expect(board.map((el) => el.id)).toContain('wip-cell-yamada-wip');
  });

  it('人の段の枠と見出しは誤って動かさないよう鍵をかける（共通の領域・ゴミ箱・ユニットの領域は大きさを変えられるよう鍵なし）', () => {
    const common = new Set(['wip-cell-common-new', 'wip-cell-common-new-text', 'wip-trash', 'wip-trash-text', 'wip-units', 'wip-units-text']);
    expect(board.filter((el) => !common.has(el.id)).every((el) => el.locked)).toBe(true);
  });

  it('名前の四角・見出しにも WIP の目印を付ける（ID の付け方に頼らず見分ける）', () => {
    expect((board.find((el) => el.id === 'wip-label-sato')?.customData as any).wip).toEqual({ kind: 'label', member: 'sato' });
    expect((board.find((el) => el.id === 'wip-label-sato-text')?.customData as any).wip).toEqual({ kind: 'label', member: 'sato' });
    expect((board.find((el) => el.id === 'wip-head-wip')?.customData as any).wip).toEqual({ kind: 'header', column: 'wip' });
  });

  it('共通の領域は人の段の左にある、鍵のない大きな四角（見出しは中の文字）', () => {
    const common = board.find((el) => el.id === 'wip-cell-common-new')!;
    const lanes = board.filter((el) => (el.customData as any)?.wip?.kind === 'cell' && (el.customData as any).wip.member);
    const labels = board.filter((el) => (el.customData as any)?.wip?.kind === 'label' && el.type === 'rectangle');
    expect(common.locked).toBe(false);
    expect(common.backgroundColor).toBe('transparent'); // 中をクリックしても選ばれない（中の付箋を扱いやすい）
    expect(common.x + common.width).toBeLessThan(Math.min(...labels.map((el) => el.x)));
    expect(common.width).toBeGreaterThanOrEqual(2 * 300);
    // 高さは見出しの行から最後の段まで
    expect(common.y).toBeLessThanOrEqual(Math.min(...lanes.map((el) => el.y)));
    expect(common.y + common.height).toBe(Math.max(...lanes.map((el) => el.y + el.height)));
    const label = board.find((el) => el.containerId === common.id)!;
    expect(label.text).toBe('Redmine 新規（担当者なし）');
    expect(common.boundElements).toEqual([{ type: 'text', id: label.id }]);
    expect(board.some((el) => el.id === 'wip-label-common')).toBe(false);
  });

  it('人の段の見出しはその人の色で塗る', () => {
    const label = board.find((el) => el.id === 'wip-label-sato');
    expect(label?.backgroundColor).toBe('#99e9f2');
  });
});

describe('findCellAt', () => {
  it('点がどの人のどの列にあるかを返す', () => {
    const cell = cellRectFor(board, 'sato', 'wip')!;
    expect(findCellAt(board, center(cell).x, center(cell).y)).toEqual({ member: 'sato', column: 'wip' });
  });

  it('共通の枠は member が null', () => {
    const cell = cellRectFor(board, null, 'new')!;
    expect(findCellAt(board, center(cell).x, center(cell).y)).toEqual({ member: null, column: 'new' });
  });

  it('ボードの外なら null', () => {
    expect(findCellAt(board, -5000, -5000)).toBeNull();
  });

  it('削除した枠は数えない', () => {
    const cell = cellRectFor(board, 'yamada', 'todo')!;
    const withDeleted = board.map((el) => (el.id === cell.id ? { ...el, isDeleted: true } : el));
    expect(findCellAt(withDeleted, center(cell).x, center(cell).y)).toBeNull();
  });
});

describe('hasBoard', () => {
  it('枠があるかどうか', () => {
    expect(hasBoard(board)).toBe(true);
    expect(hasBoard([])).toBe(false);
  });
});
