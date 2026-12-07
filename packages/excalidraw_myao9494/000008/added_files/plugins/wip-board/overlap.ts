/**
 * 付箋の重なりを直す（その場の整えと一緒に、操作が終わってから行う）
 *
 * ドラッグで落とした・Shift + N で作った・貼り付けた付箋が、同じ枠のほかのタスクに重なったら、
 * **後から置いた付箋だけ**を、同じ枠の中のいちばん近い空いている所へずらす（前からある付箋は動かさない）。
 * - 後から置いた = 要素の updated（最後に変えた時刻）が新しい方。同じなら下にある方
 * - 置き場所の候補: 横は列の格子（取り込み・整列と同じ間隔）、縦は枠の上・ほかの付箋のすぐ下・すぐ上で、枠の中に収まる所。
 *   いまの位置からいちばん近い所を選ぶ。枠の中に空きがなければ、取り込み・整列と同じ置き方（placeInCell）で末尾に置く
 *   （段を伸ばす。上限を超えれば列を広げて右の新しい列へ）。枠の外へ出すと、ボードの外のタスクになって同期されなくなるため
 * - メモ（タスクでない付箋・文字）との重なりと、別の枠の付箋は気にしない
 * - 定期タスクの月の箱も同じ。箱の中に空きがなければ、箱の中のいちばん下の付箋のすぐ下に置く（はみ出した分は、自動で箱を大きくする）
 * 直すものがなければ null を返す（図面を書き換えない。onChange の繰り返しを起こさない）。
 */
import { centerOf, COMMON_LABEL_SPACE } from './boardLayout';
import { bump } from './elements';
import { AUTO_ROWS, GAP, MARGIN, placeInCell } from './importPlan';
import { MONTH_LABEL_SPACE } from './recurring';
import { isTask, TASK_WIDTH } from './taskSticky';
import { wipDataOf, type SceneElement, type WipCellData } from './types';

const STEP_X = TASK_WIDTH + MARGIN;
/** 1 つの枠で直す回数の上限（念のため） */
const MAX_STEPS = 100;

type Box = Pick<SceneElement, 'x' | 'y' | 'width' | 'height'>;

const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

const inside = (el: SceneElement, cell: SceneElement) => {
  const { x, y } = centerOf(el);
  return x >= cell.x && x <= cell.x + cell.width && y >= cell.y && y <= cell.y + cell.height;
};

/** 後から置いた方（ずらす方） */
const laterOf = (a: SceneElement, b: SceneElement) => {
  const ua = a.updated ?? 0;
  const ub = b.updated ?? 0;
  if (ua !== ub) return ua > ub ? a : b;
  if (a.y !== b.y) return a.y > b.y ? a : b;
  return a.id > b.id ? a : b;
};

/** 枠の中で、mover をいまの位置からいちばん近い空いている所に置く位置（枠の中に空きがなければ null） */
const nearestFree = (cell: SceneElement, mover: SceneElement, others: readonly SceneElement[]) => {
  const isCommon = (wipDataOf(cell) as WipCellData).column === 'new';
  const isMonth = wipDataOf(cell)?.kind === 'month';
  const left = cell.x + MARGIN;
  const top = cell.y + (isCommon ? COMMON_LABEL_SPACE : isMonth ? MONTH_LABEL_SPACE : MARGIN);
  const columns = Math.max(1, Math.floor((cell.width - MARGIN) / STEP_X));
  const xs = Array.from({ length: columns }, (_, k) => left + k * STEP_X);
  const ys = new Set<number>([top]);
  for (const other of others) {
    ys.add(other.y + other.height + GAP);
    if (other.y - mover.height - GAP >= top) ys.add(other.y - mover.height - GAP);
  }
  let best: { x: number; y: number; distance: number } | null = null;
  for (const x of xs) {
    for (const y of Array.from(ys)) {
      const box = { x, y, width: mover.width, height: mover.height };
      if (x + mover.width > cell.x + cell.width - MARGIN && x !== left) continue;
      if (y + mover.height > cell.y + cell.height - MARGIN) continue;
      if (others.some((other) => overlaps(box, other))) continue;
      const distance = (x - mover.x) ** 2 + (y - mover.y) ** 2;
      if (!best || distance < best.distance || (distance === best.distance && y < best.y)) best = { x, y, distance };
    }
  }
  return best;
};

const OFFSCREEN = 1_000_000;

export const resolveOverlaps = (elements: readonly SceneElement[]): SceneElement[] | null => {
  let result = [...elements];
  let changed = false;
  const cellIds = elements
    .filter((el) => !el.isDeleted && (wipDataOf(el)?.kind === 'cell' || wipDataOf(el)?.kind === 'month'))
    .map((el) => el.id);

  for (const cellId of cellIds) {
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const cell = result.find((el) => el.id === cellId)!; // 段を伸ばすと枠が変わるので、毎回いまの枠を見る
      const tasks = result.filter((el) => isTask(el) && inside(el, cell));
      let pair: [SceneElement, SceneElement] | null = null;
      for (let i = 0; i < tasks.length && !pair; i += 1) {
        for (let j = i + 1; j < tasks.length && !pair; j += 1) {
          if (overlaps(tasks[i], tasks[j])) pair = [tasks[i], tasks[j]];
        }
      }
      if (!pair) break;

      const mover = laterOf(pair[0], pair[1]);
      const textId = mover.boundElements?.find((bound) => bound.type === 'text')?.id;
      const rest = tasks.filter((t) => t.id !== mover.id);
      let target: { x: number; y: number } | null = nearestFree(cell, mover, rest);
      if (!target && wipDataOf(cell)?.kind === 'month') {
        // 月の箱: いちばん下の付箋のすぐ下（箱からはみ出した分は、自動で箱を大きくする）
        target = { x: cell.x + MARGIN, y: Math.max(...rest.map((t) => t.y + t.height)) + GAP };
      } else if (!target) {
        // 枠の中に空きがない: いったん枠の外へ出してから、取り込みと同じ置き方で末尾に置く（段を伸ばす・列を広げる）
        const isCommon = (wipDataOf(cell) as WipCellData).column === 'new';
        const away = result.map((el) => (el.id === mover.id || el.id === textId ? { ...el, x: el.x - OFFSCREEN } : el));
        const currentCell = away.find((el) => el.id === cell.id)!;
        const placed = placeInCell(away, currentCell, mover, isCommon ? {} : { maxRows: AUTO_ROWS });
        result = placed.elements.map((el) => (el.id === mover.id || el.id === textId ? { ...el, x: el.x + OFFSCREEN } : el));
        target = { x: placed.x, y: placed.y };
      }
      const { x, y } = target;
      const dx = x - mover.x;
      const dy = y - mover.y;
      result = result.map((el) => {
        if (el.id === mover.id) return bump(el, { x, y });
        if (el.id === textId) return bump(el, { x: el.x + dx, y: el.y + dy });
        return el;
      });
      changed = true;
    }
  }
  return changed ? result : null;
};
