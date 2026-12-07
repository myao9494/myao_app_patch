/**
 * 枠の大きさを変える（高さは人ごとの段、幅は列ごとで全員共通）
 *
 * - 段の高さ: その人の 5 つの枠と名前の四角を伸び縮みさせ、下にあるもの（ボードの横幅の範囲）を中身ごと上下に動かす
 * - 列の幅: 全員のその列の枠を伸び縮みさせ、右にあるもの（ボードの縦の範囲）を中身ごと左右に動かす。
 *   列の見出しは、列の真ん中に置き直す（前の作りの左そろえの見出しも、ここでそろう）
 * - 左の共通の領域とその中身は動かさない（共通の領域の大きさは利用者がマウスで直接変える）
 * - Done の右の定期タスクの枠は、列の幅を変えたときに枠ごと（中身ごと）左右に動かす。段の高さでは動かさない
 * - 中の付箋・メモがはみ出すところまでは縮めない。変えた要素だけ版を上げる（同時編集でほかの人にも伝わる）
 * 大きさは図面の枠そのものが持つ（設定ファイルには書かない）。
 */
import { centerOf, headerBox } from './boardLayout';
import { bump } from './elements';
import { monthBlockMember } from './recurring';
import { wipDataOf, type ColumnKey, type SceneElement, type WipCellData } from './types';

export const LANE_STEP = 120;
export const COLUMN_STEP = 80;
export const MIN_LANE_HEIGHT = 160;
export const MIN_COLUMN_WIDTH = 200;
const FIT_MARGIN = 10;

export interface ResizeResult {
  elements: SceneElement[];
  /** 実際に変えた量（中身や最小値で止まると、頼んだ量より小さい。0 なら何も変えていない） */
  applied: number;
}

const isBoardPart = (el: SceneElement) => {
  const kind = wipDataOf(el)?.kind;
  return kind === 'cell' || kind === 'label' || kind === 'header';
};

/** 人の段の部品（共通の領域とその見出しを除く） */
const isGridPart = (el: SceneElement) => {
  const data = wipDataOf(el);
  if (data?.kind === 'cell') return data.column !== 'new';
  if (data?.kind === 'label') return data.member !== null;
  return data?.kind === 'header';
};

const memberCells = (elements: readonly SceneElement[], match: (data: WipCellData) => boolean) =>
  elements.filter((el) => {
    const data = wipDataOf(el);
    return !el.isDeleted && data?.kind === 'cell' && data.column !== 'new' && match(data);
  });

/** 人の段の範囲（共通の領域は含めない） */
const boardBounds = (elements: readonly SceneElement[]) => {
  const parts = elements.filter((el) => !el.isDeleted && isGridPart(el));
  return {
    left: Math.min(...parts.map((el) => el.x)),
    right: Math.max(...parts.map((el) => el.x + el.width)),
    top: Math.min(...parts.map((el) => el.y)),
    bottom: Math.max(...parts.map((el) => el.y + el.height)),
  };
};

/** 動かすかどうかを決める点。枠に入った文字は、入れ物の中心で決める（付箋の文字が四角と離れないように） */
const anchorResolver = (elements: readonly SceneElement[]) => {
  const byId = new Map(elements.map((el) => [el.id, el]));
  return (el: SceneElement) => {
    const container = el.containerId ? byId.get(el.containerId) : undefined;
    return centerOf(container ?? el);
  };
};

/** 左の共通の領域・その見出し・その中にあるもの（大きさを変えても動かさない） */
const commonResolver = (elements: readonly SceneElement[]) => {
  const anchorOf = anchorResolver(elements);
  const commons = elements.filter((el) => {
    const data = wipDataOf(el);
    return !el.isDeleted && data?.kind === 'cell' && data.column === 'new';
  });
  return (el: SceneElement) => {
    const data = wipDataOf(el);
    if ((data?.kind === 'cell' && data.column === 'new') || (data?.kind === 'label' && data.member === null)) return true;
    return commons.some((common) => inside(anchorOf(el), common));
  };
};

const inside = (point: { x: number; y: number }, cell: SceneElement) =>
  point.x >= cell.x && point.x <= cell.x + cell.width && point.y >= cell.y && point.y <= cell.y + cell.height;

/** 枠の中にある付箋・メモ（ボードの部品は除く） */
const contentsOf = (elements: readonly SceneElement[], cells: readonly SceneElement[]) => {
  const anchorOf = anchorResolver(elements);
  return elements.filter(
    (el) => !el.isDeleted && !isBoardPart(el) && cells.some((cell) => inside(anchorOf(el), cell)),
  );
};

/** 伸ばすときはそのまま、縮めるときは中身と最小値で止める */
const nextSize = (current: number, delta: number, needed: number) =>
  delta >= 0 ? current + delta : Math.max(current + delta, Math.min(current, needed));

/** 人ごとの段の高さを変える */
export const resizeLane = (elements: SceneElement[], member: string, delta: number): ResizeResult => {
  const cells = memberCells(elements, (data) => data.member === member);
  if (!cells.length) return { elements, applied: 0 };
  const top = Math.min(...cells.map((el) => el.y));
  const height = Math.max(...cells.map((el) => el.height));
  const bottom = top + height;
  const needed = Math.max(
    MIN_LANE_HEIGHT,
    ...contentsOf(elements, cells).map((el) => el.y + el.height - top + FIT_MARGIN),
  );
  const newHeight = nextSize(height, delta, needed);
  const applied = newHeight - height;
  if (applied === 0) return { elements, applied: 0 };

  const bounds = boardBounds(elements);
  const anchorOf = anchorResolver(elements);
  const isCommon = commonResolver(elements);
  const inMonthBlock = monthBlockMember(elements);
  const resized = elements.map((el) => {
    if (el.isDeleted || isCommon(el) || inMonthBlock(el)) return el;
    const data = wipDataOf(el);
    const ownCell = data?.kind === 'cell' && data.member === member && data.column !== 'new';
    const ownLabel = data?.kind === 'label' && data.member === member && el.type !== 'text';
    if (ownCell || ownLabel) return bump(el, { height: newHeight });
    const anchor = anchorOf(el);
    if (anchor.y > bottom && anchor.x >= bounds.left && anchor.x <= bounds.right) {
      return bump(el, { y: el.y + applied });
    }
    return el;
  });
  return { elements: resized, applied };
};

/** 列の幅を変える（全員共通） */
export const resizeColumn = (elements: SceneElement[], column: ColumnKey, delta: number): ResizeResult => {
  const cells = memberCells(elements, (data) => data.column === column);
  if (!cells.length) return { elements, applied: 0 };
  const left = Math.min(...cells.map((el) => el.x));
  const width = Math.max(...cells.map((el) => el.width));
  const right = left + width;
  const needed = Math.max(
    MIN_COLUMN_WIDTH,
    ...contentsOf(elements, cells).map((el) => el.x + el.width - left + FIT_MARGIN),
  );
  const newWidth = nextSize(width, delta, needed);
  const applied = newWidth - width;
  if (applied === 0) return { elements, applied: 0 };

  const bounds = boardBounds(elements);
  const anchorOf = anchorResolver(elements);
  const isCommon = commonResolver(elements);
  const inMonthBlock = monthBlockMember(elements);
  const resized = elements.map((el) => {
    if (el.isDeleted || isCommon(el)) return el;
    const data = wipDataOf(el);
    if (data?.kind === 'cell' && data.column === column) return bump(el, { width: newWidth });
    const anchor = anchorOf(el);
    // 定期タスクの枠は、人の段より下まで伸びていても枠ごと動かす
    if (inMonthBlock(el)) return anchor.x > right ? bump(el, { x: el.x + applied }) : el;
    if (anchor.x > right && anchor.y >= bounds.top && anchor.y <= bounds.bottom) {
      return bump(el, { x: el.x + applied });
    }
    return el;
  });
  return { elements: centerHeaders(resized), applied };
};

/** 列の見出しを、その列の真ん中に置き直す（変わったものだけ版を上げる） */
export const centerHeaders = (elements: SceneElement[]): SceneElement[] => {
  const columnOf = new Map<string, SceneElement>();
  for (const el of elements) {
    const data = wipDataOf(el);
    if (!el.isDeleted && data?.kind === 'cell' && data.member !== null && !columnOf.has(data.column)) {
      columnOf.set(data.column, el);
    }
  }
  return elements.map((el) => {
    const data = wipDataOf(el);
    if (el.isDeleted || data?.kind !== 'header') return el;
    const cell = columnOf.get(data.column);
    if (!cell) return el;
    const target = headerBox(cell);
    const same = el.x === target.x && el.width === target.width && el.textAlign === target.textAlign && el.autoResize === false;
    return same ? el : bump(el, target);
  });
};
