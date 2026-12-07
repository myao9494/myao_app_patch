/**
 * 枠の自動拡大（その場の整えと一緒に、操作が終わってから行う。縮めるのは人が手で行う）
 *
 * 付箋・メモ（中心が枠の中にあるもの）が枠の下か右へはみ出したら、収まるまで枠を大きくする。
 * - 下にはみ出す → その人の段を伸ばす。ただし付箋 AUTO_ROWS 枚分の高さ（利用者がそれより高くしていればその高さ）まで。
 *   それを超えるタスクは、列を広げて右の新しい列へ移す（取り込み・整列と同じ決まり。縦に長くなりすぎないように）
 * - メモ（テキスト・図形・画像）は動かさないので、下にはみ出したら上限を超えても段を伸ばす
 * - 右にはみ出す → その列を全員分広げる
 * - 左の共通の領域は下へだけ伸ばす（右へ広げると人の段と重なる）
 * - 矢印・線・手描きは枠をまたいでつなぐことがあるので対象にしない
 * - 定期タスクの月の箱は、その箱だけを下・右へ大きくする（右・下の箱は中身ごとずらす。recurring.ts の growMonthBox）
 * 直すものがなければ null を返す（図面を書き換えない。onChange の繰り返しを起こさない）。
 */
import { cellRectFor, centerOf, findCellAt } from './boardLayout';
import { bump } from './elements';
import { AUTO_LANE_HEIGHT, MARGIN, placeInCell } from './importPlan';
import { resizeColumn, resizeLane } from './resizeBoard';
import { findMonthAt, growMonthBox, monthBoxFor } from './recurring';
import { isTask } from './taskSticky';
import { wipDataOf, type ColumnKey, type SceneElement } from './types';

const IGNORED_TYPES = new Set(['arrow', 'line', 'freedraw', 'frame', 'magicframe', 'selection']);
/** 1 回の整えで直す回数の上限（念のため。ふつうは数回で収まる） */
const MAX_STEPS = 200;

const isContent = (el: SceneElement) => {
  if (el.isDeleted || IGNORED_TYPES.has(el.type)) return false;
  if (el.containerId) return false; // 枠に入った文字は入れ物で判定する
  const kind = wipDataOf(el)?.kind;
  return kind !== 'cell' && kind !== 'label' && kind !== 'header' && kind !== 'month' && kind !== 'monthLabel';
};

type Overflow = { el: SceneElement; cell: SceneElement; side: 'bottom' | 'right' };

const monthBoxAt = (elements: readonly SceneElement[], x: number, y: number) => {
  const month = findMonthAt(elements, x, y);
  return month === null ? null : monthBoxFor(elements, month);
};

const findOverflow = (elements: readonly SceneElement[]): Overflow | null => {
  for (const el of elements) {
    if (!isContent(el)) continue;
    const { x, y } = centerOf(el);
    const found = findCellAt(elements, x, y);
    const cell = found ? cellRectFor(elements, found.member, found.column) : monthBoxAt(elements, x, y);
    if (!cell) continue;
    if (!found) {
      // 定期タスクの月の箱: 下・右のどちらへも広げる
      if (el.y + el.height > cell.y + cell.height) return { el, cell, side: 'bottom' };
      if (el.x + el.width > cell.x + cell.width) return { el, cell, side: 'right' };
      continue;
    }
    if (el.y + el.height > cell.y + cell.height) return { el, cell, side: 'bottom' };
    if (found.column !== 'new' && el.x + el.width > cell.x + cell.width) return { el, cell, side: 'right' };
  }
  return null;
};

/** タスクを枠の末尾（右の新しい列を含む）へ移す。付箋の文字も一緒に動かす */
const moveTaskToEnd = (elements: SceneElement[], task: SceneElement, cell: SceneElement): SceneElement[] => {
  const textIds = new Set((task.boundElements ?? []).filter((b) => b.type === 'text').map((b) => b.id));
  const others = elements.filter((el) => el.id !== task.id && !textIds.has(el.id));
  const placed = placeInCell(others, cell, task);
  const dx = placed.x - task.x;
  const dy = placed.y - task.y;
  const byId = new Map(placed.elements.map((el) => [el.id, el]));
  return elements.map((el) =>
    el.id === task.id || textIds.has(el.id) ? bump(el, { x: el.x + dx, y: el.y + dy }) : byId.get(el.id) ?? el,
  );
};

export const growToFit = (elements: readonly SceneElement[]): SceneElement[] | null => {
  let result = [...elements];
  let changed = false;
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const overflow = findOverflow(result);
    if (!overflow) break;
    const { el, cell, side } = overflow;
    const data = wipDataOf(cell) as { member: string | null; column: string };
    const before = result;
    if (wipDataOf(cell)?.kind === 'month') {
      const grown = growMonthBox(
        result,
        cell.id,
        side === 'bottom' ? { height: el.y + el.height + MARGIN - cell.y } : { width: el.x + el.width + MARGIN - cell.x },
      );
      result = grown === result ? result : [...grown];
    } else if (data.column === 'new') {
      result = result.map((c) => (c.id === cell.id ? bump(c, { height: el.y + el.height + MARGIN - cell.y }) : c));
    } else if (side === 'right') {
      result = resizeColumn(result, data.column as ColumnKey, el.x + el.width + MARGIN - (cell.x + cell.width)).elements;
    } else {
      const needed = el.y + el.height + MARGIN - cell.y;
      const limit = Math.max(cell.height, AUTO_LANE_HEIGHT);
      result =
        needed <= limit || !isTask(el)
          ? resizeLane(result, data.member!, needed - cell.height).elements
          : moveTaskToEnd(result, el, cell);
    }
    if (result === before) break; // 直せなかった（念のため。同じものを繰り返さない）
    changed = true;
  }
  return changed ? result : null;
};
