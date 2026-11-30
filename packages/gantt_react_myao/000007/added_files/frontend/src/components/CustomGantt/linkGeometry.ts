/**
 * 自作ガントチャートのリンク（依存関係）の矢印の形。
 *
 * リンクの種類: 0 = FS（終了→開始）, 1 = SS（開始→開始）, 2 = FF（終了→終了）, 3 = SF（開始→終了）。
 * 矢印は、元のバーの端から横へ少し出て、縦に進み、先のバーの端へ横から入る折れ線にする。
 * 先のバーへまっすぐ横から入れないとき（先のバーが元の端より手前にあるとき）は、
 * 元の行と隣の行の境目を横に通って回り込む。
 */

export type LinkType = 0 | 1 | 2 | 3;
export type BarSide = 'start' | 'end';

/** バーの端の位置（タイムラインの座標） */
export interface LinkAnchor {
  x: number;
  y: number;
}

/** 元のバーの端から横へ出る長さ */
export const LINK_STUB = 10;

export function sourceSide(type: number): BarSide {
  return type === 1 || type === 3 ? 'start' : 'end';
}

export function targetSide(type: number): BarSide {
  return type === 2 || type === 3 ? 'end' : 'start';
}

/** ドラッグで結んだ端から、リンクの種類を決める */
export function linkTypeFromSides(from: BarSide, to: BarSide): LinkType {
  if (from === 'end') return to === 'start' ? 0 : 2;
  return to === 'start' ? 1 : 3;
}

/**
 * 矢印の折れ線の点（"x,y x,y ..."）。
 * @param rowHeight 元の行の高さ（回り込むときに、行の境目を通るため）
 */
export function linkPoints(source: LinkAnchor, target: LinkAnchor, type: number, rowHeight: number): string {
  const fromDir = sourceSide(type) === 'end' ? 1 : -1; // 元の端から出る向き
  const toDir = targetSide(type) === 'end' ? 1 : -1; // 先の端へ入る手前の側
  const sx = source.x + fromDir * LINK_STUB;
  const tx = target.x + toDir * LINK_STUB;

  // 先の端へ、その外側から横に入れるか（開始へは左から、終了へは右から）
  const direct = toDir === -1 ? sx <= target.x - LINK_STUB / 2 : sx >= target.x + LINK_STUB / 2;
  const points: [number, number][] = direct
    ? [[source.x, source.y], [sx, source.y], [sx, target.y], [target.x, target.y]]
    : (() => {
        const towards = target.y >= source.y ? 1 : -1;
        const between = source.y + (towards * rowHeight) / 2;
        return [
          [source.x, source.y],
          [sx, source.y],
          [sx, between],
          [tx, between],
          [tx, target.y],
          [target.x, target.y],
        ];
      })();
  return points.map(([x, y]) => `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`).join(' ');
}
