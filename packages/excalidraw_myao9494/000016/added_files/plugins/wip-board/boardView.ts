/**
 * ボード全体を見る（表示の位置と拡大率を合わせる。自分の画面だけで、図面のデータは変えない）
 *
 * ボードを描いた直後・同期の後・パネルの「ボード全体を見る」で使う。右上のパネルに隠れないよう、パネルの左側の範囲に収める。
 * 縦に長いボード（取り込みで 1 人の段が伸びたなど）を丸ごと収めると字が読めないほど（MIN_READABLE_ZOOM 未満）
 * 縮むので、そのときは幅に合わせて上から見せる（下はスクロール）。列は必ず全部見せる（Done がパネルに隠れない）。
 * 拡大率の上限は 100%。
 * ボードを描いた直後と同期の後は、定期タスクの枠（Done の右）を除いた範囲に合わせる（全部入れると付箋が小さくなりすぎる）。
 * 「ボード全体を見る」は定期タスクの枠も入れる。
 */
import { wipDataOf, type SceneElement } from './types';

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** これより縮めて全体を収めるなら、幅に合わせる方を選ぶ（付箋の字は 20 なので、およそ 8 ピクセル） */
export const MIN_READABLE_ZOOM = 0.4;

/** ボード（段・列の枠と見出し、タスク）を囲む範囲。ボードがなければ null */
export const boardBounds = (elements: readonly SceneElement[]): Bounds | null => {
  const parts = elements.filter((el) => !el.isDeleted && el.type !== 'text' && wipDataOf(el) !== null);
  if (!parts.length) return null;
  const left = Math.min(...parts.map((el) => el.x));
  const top = Math.min(...parts.map((el) => el.y));
  return {
    x: left,
    y: top,
    width: Math.max(...parts.map((el) => el.x + el.width)) - left,
    height: Math.max(...parts.map((el) => el.y + el.height)) - top,
  };
};

/**
 * 範囲 bounds を画面の area（キャンバスの左上からのピクセル）に収める表示の位置と拡大率。
 * Excalidraw の画面上の位置は (図面の座標 + scroll) × zoom
 */
export const fitCamera = (bounds: Bounds, area: Bounds): { zoom: number; scrollX: number; scrollY: number } => {
  const fitWidth = area.width / bounds.width;
  const fitAll = Math.min(fitWidth, area.height / bounds.height);
  const zoom = Math.min(1, fitAll >= MIN_READABLE_ZOOM ? fitAll : fitWidth);
  const left = area.x + Math.max(0, (area.width - bounds.width * zoom) / 2);
  return { zoom, scrollX: left / zoom - bounds.x, scrollY: area.y / zoom - bounds.y };
};

/** 描いた直後・同期の後に収める範囲から除くもの: 定期タスクの枠（Done の右）とユニットの領域（ゴミ箱の上）。
 * 本体（人の段・共通の領域）の付箋を読める大きさで見せるため。「ボード全体を見る」では含める */
const MAIN_EXCLUDED = ['month', 'monthLabel', 'units', 'unitsLabel'];

/** 定期タスクの枠（月の箱・その文字）とユニットの領域を除いたボードの範囲。ボードがなければ null */
export const mainBoardBounds = (elements: readonly SceneElement[]): Bounds | null =>
  boardBounds(elements.filter((el) => !MAIN_EXCLUDED.includes(wipDataOf(el)?.kind ?? '')));
