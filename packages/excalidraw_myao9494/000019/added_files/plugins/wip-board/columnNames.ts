/**
 * 枠の中に薄く出す列の名前（自分の画面だけ。図面のデータは変えない）
 *
 * 拡大すると上の見出し（ToDo・WIP など）が画面の外に出て、どの列の枠を見ているのか分からなくなる。
 * 人の段の枠ごとに、画面に見えている部分の真ん中へ列の名前を出す（スクロール・拡大についてくる。右のパネルは避ける）。描くのは ViewOverlay.tsx。
 * 共通の領域・ユニットの領域・定期タスクの箱は、見出しが枠の中にあるので出さない。
 */
import { COLUMNS, wipDataOf, type ColumnKey, type SceneElement, type WipCellData } from './types';

export interface ColumnName {
  member: string;
  column: ColumnKey;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 字の、画面での大きさの範囲（ピクセル）。これより小さくなるときは出さない */
export const MIN_FONT_PX = 10;
export const MAX_FONT_PX = 72;
/** 画面の上のツールバーに隠れる高さ（ピクセル）。この下を「見えている」とみなす */
export const VISIBLE_TOP = 70;
/** 右のパネルの左側にこれだけ見えていれば、そこに出す（ピクセル。なければパネルの下） */
const MIN_BESIDE_PANEL = 120;
/** 見えている部分の幅・高さに対する字の割合 */
const WIDTH_RATIO = 0.8;
const HEIGHT_RATIO = 0.6;

/** 字の幅のおよその見積もり（字の大きさに対する倍率。半角は 0.7） */
export const textWidthEm = (label: string) => Array.from(label).reduce((sum, char) => sum + (char.charCodeAt(0) < 0x80 ? 0.7 : 1), 0);

/** いちばん長い列の名前に合わせて、どの列も同じ字の大きさにする */
const LONGEST_EM = Math.max(...COLUMNS.map((column) => textWidthEm(column.label)));

export const columnNamesOf = (elements: readonly SceneElement[], hiddenMembers: readonly string[]): ColumnName[] =>
  elements.flatMap((el) => {
    const data = wipDataOf(el);
    if (el.isDeleted || data?.kind !== 'cell') return [];
    const { member, column: key } = data as WipCellData;
    const column = COLUMNS.find((c) => c.key === key);
    if (!column || member === null || hiddenMembers.includes(member)) return [];
    return [{ member, column: column.key, label: column.label, x: el.x, y: el.y, width: el.width, height: el.height }];
  });

/** 右の WIP ボードのパネル（キャンバスの左上からのピクセル） */
export interface PanelBox {
  left: number;
  top: number;
  bottom: number;
}

/** 字の真ん中の位置（キャンバスの左上からのピクセル）と大きさ。見えていない・小さすぎるなら null */
export const placeColumnName = (
  cell: Pick<ColumnName, 'x' | 'y' | 'width' | 'height' | 'label'>,
  camera: { scrollX: number; scrollY: number; zoom: number; width: number; height: number; panel?: PanelBox | null },
): { x: number; y: number; fontSize: number } | null => {
  const { scrollX, scrollY, zoom, panel } = camera;
  const left = Math.max(0, (cell.x + scrollX) * zoom);
  let right = Math.min(camera.width, (cell.x + cell.width + scrollX) * zoom);
  let top = Math.max(VISIBLE_TOP, (cell.y + scrollY) * zoom);
  const bottom = Math.min(camera.height, (cell.y + cell.height + scrollY) * zoom);
  if (panel && right > panel.left && top < panel.bottom && bottom > panel.top) {
    if (panel.left - left >= MIN_BESIDE_PANEL) right = panel.left;
    else top = panel.bottom;
  }
  if (right <= left || bottom <= top) return null;
  const fontSize = Math.min(
    MAX_FONT_PX,
    (cell.width * zoom * WIDTH_RATIO) / LONGEST_EM,
    ((right - left) * WIDTH_RATIO) / textWidthEm(cell.label),
    (bottom - top) * HEIGHT_RATIO,
  );
  if (fontSize < MIN_FONT_PX) return null;
  return { x: (left + right) / 2, y: (top + bottom) / 2, fontSize };
};
