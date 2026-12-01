/**
 * 検索パネルの結果を、ガントチャートへドラッグして置く（コピー / リレーション）。
 *
 * - タスクリストの行・タイムラインの行のどちらにも落とせる。落とす位置は行のドラッグと同じ
 *   （行の上 1/4 は前、下 1/4 は後ろ、真ん中は中＝子にする）。行のない所（いちばん下）は最上位の末尾。
 * - コピーでタイムラインに落とすと、落とした日を開始日にする（先頭のタスクの開始日からの日数だけ、
 *   コピーしたものすべてをずらす）。リレーションは同じタスクを共有するので、日付は変えない。
 * - リレーションで置けない所（最上位・すでにその親の下にある・自分や子孫の下）は、印を赤くし、落としても何もしない。
 * - 少し（4px）動かすまではドラッグにしない（クリックでの選択と区別する）。ドラッグのあとのクリックは無視する。
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { PlaceMode } from '../../services/api';
import type { Task } from '../../types/gantt';
import { parseTaskDate, startOfDay } from '../../utils/dateUtils';
import { notify } from '../../utils/dialogs';
import { descendantIds, visibleRowRange, type GanttRow, type OccurrenceTree } from './rowModel';
import { dropPositionAt, resolveDrop, type DropPosition } from './useRowDrag';

const DRAG_THRESHOLD_PX = 4;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 落とす先 */
export interface SearchDropTarget {
  /** 行に落とすときの行の番号と位置。行のない所（最上位の末尾）なら null */
  rowIndex: number | null;
  position: DropPosition | 'end';
  toParentId: number;
  beforeChildId: number | null;
  /** 置いたものの親までの行の道筋（最上位は空） */
  parentPath: number[];
  /** タイムラインに落とすときの日（タスクリストなら null） */
  date: Date | null;
  /** 置けないときの理由 */
  invalidReason: string | null;
}

/** 落としたときに渡すもの */
export interface SearchDrop {
  mode: PlaceMode;
  taskIds: number[];
  toParentId: number;
  beforeChildId: number | null;
  parentPath: number[];
  /** コピーで日付をずらす日数 */
  shiftDays: number;
}

interface DragState {
  tasks: Task[];
  x: number;
  y: number;
  target: SearchDropTarget | null;
}

interface UseSearchDropOptions {
  mode: PlaceMode;
  rows: readonly GanttRow[];
  offsets: readonly number[];
  tree: OccurrenceTree;
  gridBodyRef: RefObject<HTMLElement | null>;
  timelineRef: RefObject<HTMLElement | null>;
  dateAtPoint: (clientX: number) => Date | null;
  onDrop: (drop: SearchDrop) => void;
}

/** リレーションで、親 parentId の下に置けない理由（置けるなら null） */
export function relationBlockReason(tree: OccurrenceTree, tasks: readonly Task[], parentId: number): string | null {
  if (!parentId) return 'リレーションでは最上位に置けません（親の下に置いてください）';
  for (const task of tasks) {
    if (task.id === parentId || descendantIds(tree, task.id).has(parentId)) {
      return `「${task.text}」は、自分や自分の子孫の下には置けません`;
    }
    if ((tree.children.get(parentId) ?? []).some((entry) => entry.task.id === task.id)) {
      return `「${task.text}」は、すでにこの親の下にあります`;
    }
  }
  return null;
}

/** コピーで落とした日に合わせて、日付をずらす日数（先頭のタスクの開始日から） */
export function shiftDaysFor(tasks: readonly Task[], date: Date | null): number {
  if (!date || tasks.length === 0) return 0;
  const start = parseTaskDate(tasks[0].start_date);
  if (!start) return 0;
  return Math.round((startOfDay(date).getTime() - startOfDay(start).getTime()) / DAY_MS);
}

export function useSearchDrop({
  mode, rows, offsets, tree, gridBodyRef, timelineRef, dateAtPoint, onDrop,
}: UseSearchDropOptions) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => () => stopRef.current?.(), []);

  const locate = useCallback(
    (clientX: number, clientY: number, tasks: readonly Task[]): SearchDropTarget | null => {
      const element = document.elementFromPoint?.(clientX, clientY);
      const area = element?.closest('.cg-grid') ? gridBodyRef.current : element?.closest('.cg-timeline') ? timelineRef.current : null;
      if (!area) return null;
      const onTimeline = area === timelineRef.current;
      const y = clientY - area.getBoundingClientRect().top;
      const date = onTimeline ? dateAtPoint(clientX) : null;
      const bodyHeight = offsets[offsets.length - 1] ?? 0;
      let target: Omit<SearchDropTarget, 'invalidReason' | 'date'>;
      if (y >= bodyHeight || rows.length === 0) {
        target = { rowIndex: null, position: 'end', toParentId: 0, beforeChildId: null, parentPath: [] };
      } else {
        const [rowIndex] = visibleRowRange(offsets, y, y + 0.1);
        const row = rows[rowIndex];
        if (!row) return null;
        const ratio = (y - offsets[rowIndex]) / Math.max(1, offsets[rowIndex + 1] - offsets[rowIndex]);
        const position = dropPositionAt(row, ratio);
        const destination = resolveDrop(row, position, tree, new Set(tasks.map((task) => task.id)));
        const rowPath = row.key.split('/').map(Number);
        target = {
          rowIndex,
          position,
          ...destination,
          parentPath: destination.toParentId === row.task.id ? rowPath : rowPath.slice(0, -1),
        };
      }
      const invalidReason = mode === 'relation' ? relationBlockReason(tree, tasks, target.toParentId) : null;
      return { ...target, date, invalidReason };
    },
    [dateAtPoint, gridBodyRef, mode, offsets, rows, timelineRef, tree],
  );

  /** 結果の項目を押したとき。tasks は一緒に運ぶタスク（選んでいるもの、またはその項目だけ） */
  const onResultPointerDown = useCallback(
    (event: ReactPointerEvent, tasks: Task[]) => {
      if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || tasks.length === 0) return;
      stopRef.current?.();
      const origin = { x: event.clientX, y: event.clientY };
      let started = false;
      let target: SearchDropTarget | null = null;

      const handleMove = (moveEvent: PointerEvent) => {
        if (!started) {
          if (Math.hypot(moveEvent.clientX - origin.x, moveEvent.clientY - origin.y) < DRAG_THRESHOLD_PX) return;
          started = true;
          document.body.classList.add('cg-search-dragging');
        }
        target = locate(moveEvent.clientX, moveEvent.clientY, tasks);
        setDrag({ tasks, x: moveEvent.clientX, y: moveEvent.clientY, target });
      };
      const stop = () => {
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
        window.removeEventListener('pointercancel', stop);
        document.body.classList.remove('cg-search-dragging');
        stopRef.current = null;
        setDrag(null);
      };
      const handleUp = () => {
        const drop = target;
        const wasDragged = started;
        stop();
        if (!wasDragged) return;
        // ドラッグのすぐあとに来るクリックで、結果の選択を変えない
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
        if (!drop) return;
        if (drop.invalidReason) {
          notify(drop.invalidReason, 'info');
          return;
        }
        onDrop({
          mode,
          taskIds: tasks.map((task) => task.id),
          toParentId: drop.toParentId,
          beforeChildId: drop.beforeChildId,
          parentPath: drop.parentPath,
          shiftDays: mode === 'copy' ? shiftDaysFor(tasks, drop.date) : 0,
        });
      };
      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      window.addEventListener('pointercancel', stop);
      stopRef.current = stop;
    },
    [locate, mode, onDrop],
  );

  /** クリックの処理の最初に呼ぶ。ドラッグの直後のクリックなら true（そのクリックは無視する） */
  const consumeClickAfterDrag = useCallback(() => {
    const suppressed = suppressClickRef.current;
    suppressClickRef.current = false;
    return suppressed;
  }, []);

  return { drag, onResultPointerDown, consumeClickAfterDrag };
}
