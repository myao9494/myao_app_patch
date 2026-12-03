/**
 * 整列: 枠の中のタスクを、今の並び順のまま左上から詰めて並べ直す（パネルの「整列」を押したときだけ）
 *
 * - 人の列: 左の列から、上から下への順を保ち、上から下へ付箋 AUTO_ROWS 枚分まで詰めて右へ折り返す
 *   （取り込みと同じ置き方 placeInCell）。足りなければ列を横に広げる。並べ直した後、段の高さを中身に合わせて縮める
 *   （標準の高さより低くはしない）
 * - 共通の領域: 上から、左から右への順を保ち、左から右へ並べる
 * - メモは動かさない。付箋の文字は付箋と一緒に動く。動いた要素だけ版を上げる
 */
import { centerOf, COMMON_LABEL_SPACE } from './boardLayout';
import { bump } from './elements';
import { LANE_HEIGHT } from './boardLayout';
import { AUTO_ROWS, placeInCell } from './importPlan';
import { resizeLane } from './resizeBoard';
import { isTask, TASK_HEIGHT, TASK_WIDTH } from './taskSticky';
import { wipDataOf, type SceneElement, type WipCellData } from './types';

const OFFSCREEN = 1_000_000;
const MARGIN = 20;

const inside = (el: SceneElement, cell: SceneElement) => {
  const { x, y } = centerOf(el);
  return x >= cell.x && x <= cell.x + cell.width && y >= cell.y && y <= cell.y + cell.height;
};

export const arrangeTasks = (elements: readonly SceneElement[]): SceneElement[] => {
  let result = [...elements];
  const original = new Map(elements.map((el) => [el.id, el]));
  const cellIds = elements
    .filter((el) => !el.isDeleted && wipDataOf(el)?.kind === 'cell')
    .map((el) => el.id);

  for (const cellId of cellIds) {
    const cell = result.find((el) => el.id === cellId)!;
    const isCommon = (wipDataOf(cell) as WipCellData).column === 'new';
    const left = cell.x + MARGIN;
    const top = cell.y + (isCommon ? COMMON_LABEL_SPACE : MARGIN);
    const order = (el: SceneElement) => {
      const column = Math.round((el.x - left) / (TASK_WIDTH + MARGIN));
      const row = Math.round((el.y - top) / (TASK_HEIGHT + 16));
      return isCommon ? [row, column, el.y, el.x] : [column, el.y, el.x];
    };
    const tasks = result
      .filter((el) => isTask(el) && inside(el, cell))
      .sort((a, b) => {
        const [oa, ob] = [order(a), order(b)];
        for (let i = 0; i < oa.length; i += 1) if (oa[i] !== ob[i]) return oa[i] - ob[i];
        return 0;
      });
    if (!tasks.length) continue;

    // いったん付箋（と文字）を枠の外へ出してから、1 枚ずつ置き直す
    const textOf = new Map<string, string>();
    for (const task of tasks) {
      const textId = task.boundElements?.find((bound) => bound.type === 'text')?.id;
      if (textId) textOf.set(task.id, textId);
    }
    const moving = new Set([...tasks.map((t) => t.id), ...Array.from(textOf.values())]);
    result = result.map((el) => (moving.has(el.id) ? { ...el, x: el.x - OFFSCREEN } : el));

    for (const task of tasks) {
      const currentCell = result.find((el) => el.id === cellId)!;
      const placed = placeInCell(result, currentCell, task, isCommon ? {} : { maxRows: AUTO_ROWS });
      result = placed.elements;
      const rectIndex = result.findIndex((el) => el.id === task.id);
      const rect = result[rectIndex];
      const dx = placed.x - rect.x;
      const dy = placed.y - rect.y;
      result[rectIndex] = { ...rect, x: placed.x, y: placed.y };
      const textId = textOf.get(task.id);
      const textIndex = textId ? result.findIndex((el) => el.id === textId) : -1;
      if (textIndex >= 0) result[textIndex] = { ...result[textIndex], x: result[textIndex].x + dx, y: result[textIndex].y + dy };
    }
  }

  // 段の高さを中身に合わせて縮める（標準の高さより低くはしない。中の付箋・メモがはみ出すところまでは縮めない）
  const members = new Set(
    cellIds.map((id) => (wipDataOf(result.find((el) => el.id === id)!) as WipCellData).member).filter((m): m is string => m !== null),
  );
  for (const member of Array.from(members)) {
    const laneCell = result.find((el) => {
      const data = wipDataOf(el);
      return !el.isDeleted && data?.kind === 'cell' && data.member === member;
    })!;
    if (laneCell.height > LANE_HEIGHT) result = resizeLane(result, member, LANE_HEIGHT - laneCell.height).elements;
  }

  // 動いた付箋と文字だけ版を上げる（枠の大きさを変えた要素は resizeLane / resizeColumn が版を上げている）
  return result.map((el) => {
    const before = original.get(el.id);
    if (!before || before === el || (before.x === el.x && before.y === el.y)) return el;
    return el.version === before.version ? bump(before, { x: el.x, y: el.y }) : el;
  });
};
