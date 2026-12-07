/**
 * 自作ガントチャートの、タスクリストの行のドラッグでの並べ替え・親の付け替え。
 *
 * - 行を上下にドラッグし、落とす位置を「行の前」「行の後ろ」「行の中（子にする）」から選ぶ。
 *   行の上 1/4 は前、下 1/4 は後ろ、真ん中は中。タスク・工程行の中に落とすと、その工程の末尾になる
 *   （タスクは工程行になる。種別はバックエンドが合わせる）。
 * - 閉じたプロジェクトのすぐ下に落とすとそのプロジェクトの子の末尾に、開いている親の
 *   すぐ下に落とすとその親の最初の子にする（見た目どおりの位置に入る）。子にした親の行は開く。
 * - 動かすのは場所（オカレンス）。複数選択に含まれる行をつかんだときは、選択中の行をまとめて動かす。
 *   ほかの親の下にある同じタスクの場所はそのまま。
 * - 自分や自分の子孫の場所には落とせない。
 * - 工程行を開いて出した工程の行を、同じ工程行の中で前後へ動かしたときは、工程の順番の変更にする
 *   （stepOrderAfterMove。リンクのつなぎ直しと日程の並べ直しも行う。呼び出し側で振り分ける）。
 * - 列見出しで並べ替えている間（intoOnly）は、画面の並びと保存の並び順が合わないので、行の中へ落として
 *   子にすることだけができる（前・後ろへの並べ替えはしない）。ドラッグを始めたときに、そのことを知らせる。
 * - 少し（4px）動かすまではドラッグにしない（クリックでの選択と区別する）。ドラッグのあとのクリックは無視する。
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { PlaceMove } from './ganttCommands';
import { visibleRowRange, type GanttRow, type OccurrenceTree } from './rowModel';
import { isProcessRow } from '../../utils/processRows';
import { notify } from '../../utils/dialogs';

const DRAG_THRESHOLD_PX = 4;

export type DropPosition = 'before' | 'after' | 'into';

export interface DropIndicator {
  rowIndex: number;
  position: DropPosition;
}

/**
 * 行の中の縦の位置（0〜1）から、落とす位置を決める。上 1/4 は前、下 1/4 は後ろ、真ん中は中。
 * 閉じたプロジェクトのすぐ下に落とすと、そのプロジェクトの子にする
 */
export function dropPositionAt(target: GanttRow, ratio: number): DropPosition {
  const position: DropPosition = ratio < 0.25 ? 'before' : ratio > 0.75 ? 'after' : 'into';
  if (position === 'after' && Number(target.task.kind_task) === 2 && !target.expanded) return 'into';
  return position;
}

/** 落とした位置から、移す先の親と「この子の前」を決める */
export function resolveDrop(
  target: GanttRow,
  position: DropPosition,
  tree: OccurrenceTree,
  movedIds: ReadonlySet<number>,
): { toParentId: number; beforeChildId: number | null } {
  if (position === 'into') return { toParentId: target.task.id, beforeChildId: null };
  // 開いている親のすぐ下（最初の子の上）は、その親の最初の子にする
  if (position === 'after' && target.hasChildren && target.expanded) {
    const first = (tree.children.get(target.task.id) ?? []).find((entry) => !movedIds.has(entry.task.id));
    return { toParentId: target.task.id, beforeChildId: first ? first.task.id : null };
  }
  if (position === 'before') return { toParentId: target.parentId, beforeChildId: target.task.id };
  const siblings = tree.children.get(target.parentId) ?? [];
  const index = siblings.findIndex((entry) => entry.task.id === target.task.id);
  const next = siblings.slice(index + 1).find((entry) => !movedIds.has(entry.task.id));
  return { toParentId: target.parentId, beforeChildId: next ? next.task.id : null };
}

/** 動かす場所（祖先も一緒に動かす行は除き、上から順）と、それぞれの元の次の子 */
export function placeMovesFor(dragged: readonly GanttRow[], tree: OccurrenceTree): PlaceMove[] {
  const keys = dragged.map((row) => row.key);
  return dragged
    .filter((row) => !keys.some((key) => key !== row.key && row.key.startsWith(`${key}/`)))
    .map((row) => {
      const siblings = tree.children.get(row.parentId) ?? [];
      const index = siblings.findIndex((entry) => entry.task.id === row.task.id);
      return {
        childId: row.task.id,
        fromParentId: row.parentId,
        nextSiblingId: siblings[index + 1]?.task.id ?? null,
      };
    });
}

/**
 * 同じ工程行の中で工程を前後へ動かす移動なら、その工程行と、今の順番・新しい順番（全工程の ID）。
 * 工程行の外から入れる・外へ出す移動や、順番が変わらない移動なら null（ふつうの場所の移動にする）
 */
export function stepOrderAfterMove(
  tree: OccurrenceTree,
  moves: readonly PlaceMove[],
  toParentId: number,
  beforeChildId: number | null,
): { rowId: number; current: number[]; next: number[] } | null {
  const row = tree.taskMap.get(toParentId);
  if (!row || !isProcessRow(row) || moves.length === 0 || moves.some((move) => move.fromParentId !== toParentId)) return null;
  const current = (tree.children.get(toParentId) ?? []).map((entry) => entry.task.id);
  const movedIds = moves.map((move) => move.childId);
  const rest = current.filter((id) => !movedIds.includes(id));
  const index = beforeChildId === null ? rest.length : rest.indexOf(beforeChildId);
  if (index < 0) return null;
  const next = [...rest.slice(0, index), ...movedIds, ...rest.slice(index)];
  if (next.every((id, position) => id === current[position])) return null;
  return { rowId: toParentId, current, next };
}

/** 自分か自分の子孫の場所か */
function isInside(target: GanttRow, dragged: readonly GanttRow[]): boolean {
  return dragged.some((row) => target.key === row.key || target.key.startsWith(`${row.key}/`));
}

interface UseRowDragOptions {
  /** 行の中へ落とす（子にする）ことだけができる（列見出しで並べ替えている間） */
  intoOnly?: boolean;
  rows: readonly GanttRow[];
  offsets: readonly number[];
  tree: OccurrenceTree;
  /** タスクリストの行を並べている要素（縦位置の基準） */
  gridBodyRef: RefObject<HTMLElement | null>;
  /** つかんだ行と一緒に動かす行（選択中の行すべて、または つかんだ行だけ） */
  selectionFor: (row: GanttRow) => GanttRow[];
  onMove: (moves: PlaceMove[], toParentId: number, beforeChildId: number | null) => Promise<unknown>;
  /** 行の中へ落としたとき（子にしたとき）に、その行を開く */
  onExpandRow?: (row: GanttRow) => void;
}

export function useRowDrag({
  intoOnly = false, rows, offsets, tree, gridBodyRef, selectionFor, onMove, onExpandRow,
}: UseRowDragOptions) {
  const [indicator, setIndicator] = useState<DropIndicator | null>(null);
  const [draggingKeys, setDraggingKeys] = useState<ReadonlySet<string>>(new Set());
  const suppressClickRef = useRef(false);
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => () => stopRef.current?.(), []);

  const locate = useCallback(
    (clientY: number, dragged: readonly GanttRow[]): DropIndicator | null => {
      const top = gridBodyRef.current?.getBoundingClientRect().top ?? 0;
      const y = clientY - top;
      const [rowIndex] = visibleRowRange(offsets, y, y + 0.1);
      const target = rows[rowIndex];
      if (!target || isInside(target, dragged)) return null;
      const height = offsets[rowIndex + 1] - offsets[rowIndex];
      const ratio = (y - offsets[rowIndex]) / Math.max(1, height);
      if (intoOnly) return { rowIndex, position: 'into' };
      return { rowIndex, position: dropPositionAt(target, ratio) };
    },
    [gridBodyRef, intoOnly, offsets, rows],
  );

  const onGridRowPointerDown = useCallback(
    (event: ReactPointerEvent, row: GanttRow) => {
      if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey) return;
      stopRef.current?.();
      const originY = event.clientY;
      let dragged: GanttRow[] | null = null;
      let current: DropIndicator | null = null;

      const handleMove = (moveEvent: PointerEvent) => {
        if (!dragged) {
          if (Math.abs(moveEvent.clientY - originY) < DRAG_THRESHOLD_PX) return;
          dragged = selectionFor(row);
          setDraggingKeys(new Set(dragged.map((item) => item.key)));
          if (intoOnly) {
            notify('並べ替え中は、行の上に落として子にすることだけができます。並び順を変えるときは、見出しをクリックして元の並び順に戻してください。', 'info');
          }
        }
        current = locate(moveEvent.clientY, dragged);
        setIndicator(current);
      };
      const stop = () => {
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
        window.removeEventListener('pointercancel', stop);
        stopRef.current = null;
        setIndicator(null);
        setDraggingKeys(new Set());
      };
      const handleUp = () => {
        const drop = current;
        const moved = dragged;
        stop();
        if (!moved) return;
        // ドラッグのすぐあとに来るクリックで選択を変えない。離した位置が別の行ならクリックは来ないので、
        // 次の本当のクリックまで止めてしまわないよう、このイベントの処理が終わったら戻す
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
        if (!drop) return;
        const moves = placeMovesFor(moved, tree);
        const target = rows[drop.rowIndex];
        const destination = resolveDrop(target, drop.position, tree, new Set(moves.map((move) => move.childId)));
        void onMove(moves, destination.toParentId, destination.beforeChildId);
        if (destination.toParentId === target.task.id) onExpandRow?.(target);
      };
      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      window.addEventListener('pointercancel', stop);
      stopRef.current = stop;
    },
    [intoOnly, locate, onExpandRow, onMove, rows, selectionFor, tree],
  );

  /** クリックの処理の最初に呼ぶ。ドラッグの直後のクリックなら true（そのクリックは無視する） */
  const consumeClickAfterDrag = useCallback(() => {
    const suppressed = suppressClickRef.current;
    suppressClickRef.current = false;
    return suppressed;
  }, []);

  return { indicator, draggingKeys, onGridRowPointerDown, consumeClickAfterDrag };
}
