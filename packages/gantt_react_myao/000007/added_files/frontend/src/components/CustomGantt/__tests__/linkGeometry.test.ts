/**
 * リンクの矢印の形のテスト
 **/
import { describe, expect, it } from 'vitest';
import { linkPoints, linkTypeFromSides, sourceSide, targetSide } from '../linkGeometry';

describe('リンクの種類と端', () => {
  it.each([
    [0, 'end', 'start'],
    [1, 'start', 'start'],
    [2, 'end', 'end'],
    [3, 'start', 'end'],
  ] as const)('種類 %i は %s → %s', (type, from, to) => {
    expect(sourceSide(type)).toBe(from);
    expect(targetSide(type)).toBe(to);
    expect(linkTypeFromSides(from, to)).toBe(type);
  });
});

describe('linkPoints', () => {
  it('FS で先のバーが後ろにあれば、横に出て縦に進み、先の開始へ横から入ること', () => {
    expect(linkPoints({ x: 100, y: 10 }, { x: 200, y: 40 }, 0, 27)).toBe('100,10 110,10 110,40 200,40');
  });

  it('FS で先のバーが手前にあれば、行の境目を通って回り込むこと', () => {
    expect(linkPoints({ x: 100, y: 10 }, { x: 50, y: 40 }, 0, 20)).toBe(
      '100,10 110,10 110,20 40,20 40,40 50,40',
    );
  });

  it('上の行へのリンクは、上の境目を通ること', () => {
    expect(linkPoints({ x: 100, y: 40 }, { x: 50, y: 10 }, 0, 20)).toBe(
      '100,40 110,40 110,30 40,30 40,10 50,10',
    );
  });

  it('FF は先の終了へ右から入ること', () => {
    expect(linkPoints({ x: 100, y: 10 }, { x: 80, y: 40 }, 2, 27)).toBe('100,10 110,10 110,40 80,40');
  });

  it('SS は元の開始から左へ出ること', () => {
    expect(linkPoints({ x: 100, y: 10 }, { x: 150, y: 40 }, 1, 27)).toBe('100,10 90,10 90,40 150,40');
  });
});
