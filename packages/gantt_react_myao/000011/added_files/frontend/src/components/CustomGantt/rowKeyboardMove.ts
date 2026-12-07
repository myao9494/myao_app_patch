/**
 * キーボードでの行の移動（ドラッグの代わり）。Alt + ↑ / ↓ で同じ親の中の順番を変え、
 * Alt + → で1つ上の兄弟の子にし（字下げ）、Alt + ← で親の外へ出す（字上げ）。
 *
 * 動かす先（移す先の親と「この子の前」）を決めるだけの関数。実際の保存は commands.movePlaces に渡す。
 * 動かす場所は、選択中の行のうち、祖先も一緒に動かす行を除いたもの（placeMovesFor）。
 */
import type { OccurrenceTree, GanttRow } from './rowModel';
import { placeMovesFor } from './useRowDrag';
import type { PlaceMove } from './ganttCommands';

export type RowMoveDirection = 'up' | 'down' | 'indent' | 'outdent';

export interface KeyboardMovePlan {
  moves: PlaceMove[];
  toParentId: number;
  beforeChildId: number | null;
  /** 動かしたあとの行のキー（選択を付け替える） */
  newKeys: string[];
}

export type KeyboardMoveResult = { plan: KeyboardMovePlan } | { reason: string };

const FIRST = '先頭にあるので、これ以上上へは動かせません';
const LAST = '末尾にあるので、これ以上下へは動かせません';

export function planKeyboardMove(
  direction: RowMoveDirection,
  selected: readonly GanttRow[],
  tree: OccurrenceTree,
): KeyboardMoveResult {
  if (selected.length === 0) return { reason: '動かす行を選んでください' };
  const moves = placeMovesFor(selected, tree);
  const parentId = moves[0].fromParentId;
  if (moves.some((move) => move.fromParentId !== parentId)) {
    return { reason: '親が違う行をまとめては動かせません（同じ親の下の行を選んでください）' };
  }
  const movedIds = new Set(moves.map((move) => move.childId));
  const siblings = tree.children.get(parentId) ?? [];
  const movedRows = selected.filter((row) => movedIds.has(row.task.id) && row.parentId === parentId);
  const parentKey = movedRows[0].key.split('/').slice(0, -1).join('/');
  const keyUnder = (prefix: string, id: number) => (prefix ? `${prefix}/${id}` : String(id));
  const indexes = siblings.flatMap((entry, index) => (movedIds.has(entry.task.id) ? [index] : []));
  const first = Math.min(...indexes);
  const last = Math.max(...indexes);
  const others = siblings.filter((entry) => !movedIds.has(entry.task.id));

  if (direction === 'up') {
    const above = siblings.slice(0, first).filter((entry) => !movedIds.has(entry.task.id)).pop();
    if (!above) return { reason: FIRST };
    return {
      plan: {
        moves, toParentId: parentId, beforeChildId: above.task.id,
        newKeys: movedRows.map((row) => keyUnder(parentKey, row.task.id)),
      },
    };
  }

  if (direction === 'down') {
    const below = siblings.slice(last + 1).find((entry) => !movedIds.has(entry.task.id));
    if (!below) return { reason: LAST };
    const next = others[others.findIndex((entry) => entry.task.id === below.task.id) + 1];
    return {
      plan: {
        moves, toParentId: parentId, beforeChildId: next ? next.task.id : null,
        newKeys: movedRows.map((row) => keyUnder(parentKey, row.task.id)),
      },
    };
  }

  if (direction === 'indent') {
    // 直前の兄弟（動かさないもの）の子にする。ふつうのタスクを工程行に変えてしまわないよう、
    // プロジェクトか、すでに子がある行にだけ入れる
    const above = siblings.slice(0, first).filter((entry) => !movedIds.has(entry.task.id)).pop();
    if (!above) return { reason: '字下げできません（すぐ上に兄弟の行がありません）' };
    const canHaveChildren = Number(above.task.kind_task) === 2 || (tree.children.get(above.task.id)?.length ?? 0) > 0;
    if (!canHaveChildren) return { reason: `[${above.task.id}] は子を持てる行ではないので、字下げできません（ドラッグで行の中へ落とすと子にできます）` };
    const aboveKey = keyUnder(parentKey, above.task.id);
    return {
      plan: {
        moves, toParentId: above.task.id, beforeChildId: null,
        newKeys: movedRows.map((row) => keyUnder(aboveKey, row.task.id)),
      },
    };
  }

  // outdent: 親の次（親の兄弟の並びの、親のすぐ後ろ）へ
  if (parentId === 0) return { reason: '最上位の行なので、これ以上外へは出せません' };
  const parentKeys = parentKey.split('/');
  const grandParentId = parentKeys.length >= 2 ? Number(parentKeys[parentKeys.length - 2]) : 0;
  const grandSiblings = (tree.children.get(grandParentId) ?? []).filter((entry) => !movedIds.has(entry.task.id));
  const parentIndex = grandSiblings.findIndex((entry) => entry.task.id === parentId);
  const next = parentIndex >= 0 ? grandSiblings[parentIndex + 1] : undefined;
  const grandKey = parentKeys.slice(0, -1).join('/');
  return {
    plan: {
      moves, toParentId: grandParentId, beforeChildId: next ? next.task.id : null,
      newKeys: movedRows.map((row) => keyUnder(grandKey, row.task.id)),
    },
  };
}
