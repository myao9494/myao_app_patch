/**
 * 自作ガントチャートのドラッグでの編集。
 *
 * バー（工程・タスク・プロジェクト・マイルストーン）を動かす・端で期間を変える、進捗のつまみで進捗を変える、
 * 工程行の空いた所で全工程をまとめて動かす、バーの端の丸から別のバーへリンクを引く、📌 を別の日・別のタスクへ動かす。
 * 複数選択している行のバー（または工程行）をつかんで動かすと、選択中の行をすべて同じ日数だけ動かす。
 * ドラッグ中は見た目だけ動かし（preview / linkDraft）、離したときに1回だけ保存する。日数は暦の日で丸める。
 * 保存は ganttCommands.ts のコマンド（元に戻せる形で actions を呼ぶ）で行う。
 * 右クリックメニューとモーダルは useGanttMenus.tsx。
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { Link, Task } from '../../types/gantt';
import { formatDateToYMD } from '../../utils/dateUtils';
import { showConfirm } from '../../utils/dialogs';
import { isProcessRow, shiftTargets } from '../../utils/processRows';
import type { GanttCommands } from './ganttCommands';
import { draggedPeriod, draggedStepPeriod, shiftDateTime, type StepDragMode } from './dateShift';
import { linkTypeFromSides, type BarSide, type LinkAnchor } from './linkGeometry';
import type { GanttRow, OccurrenceTree } from './rowModel';
import type { SchedulePinRef } from './useGanttMenus';


export type DragPreview =
  | { kind: 'task'; taskId: number; mode: StepDragMode; days: number; /** 工程（動かしても稼働日数を保つ） */ step?: boolean }
  | { kind: 'row'; rowId: number; days: number; /** 動かすタスク（未完了の工程。工程がなければ工程行自身） */ taskIds: ReadonlySet<number> }
  | { kind: 'progress'; taskId: number; progress: number }
  | { kind: 'pin'; taskId: number; sourceIndex: number; dx: number; dy: number }
  | { kind: 'group'; days: number; /** 動かすタスク → 動かし方（暦の日数でずらす / 工程として稼働日数を保つ） */ moves: ReadonlyMap<number, 'shift' | 'step'> };

/**
 * 複数選択をまとめて動かすときの、行ごとの動かし方。
 * - task: ふつうのタスク・プロジェクト・マイルストーン（そのタスクだけ。子は動かさない）
 * - row: 工程行（未完了の工程を同じ暦の日数だけ。工程行のドラッグと同じ）
 * - step: 工程行を開いて出した工程の行（工程の移動と同じ。工程行も選んでいれば、工程行の移動に含める）
 */
export type GroupMove =
  | { kind: 'task'; task: Task }
  | { kind: 'row'; row: GanttRow }
  | { kind: 'step'; processRow: GanttRow; step: Task };

/** 選択中の行を、まとめて動かすときの動かし方にする（同じタスクは1回だけ。工程行に含まれる工程は工程行で動かす） */
export function planGroupMoves(rows: readonly GanttRow[], processRowOf: (row: GanttRow) => GanttRow | null): GroupMove[] {
  const rowIds = new Set(rows.filter((row) => isProcessRow(row.task)).map((row) => row.task.id));
  const seen = new Set<number>();
  const moves: GroupMove[] = [];
  for (const row of rows) {
    if (seen.has(row.task.id)) continue;
    const processRow = processRowOf(row);
    if (processRow) {
      if (rowIds.has(processRow.task.id)) continue;
      seen.add(row.task.id);
      moves.push({ kind: 'step', processRow, step: row.task });
    } else if (isProcessRow(row.task)) {
      seen.add(row.task.id);
      moves.push({ kind: 'row', row });
    } else {
      seen.add(row.task.id);
      moves.push({ kind: 'task', task: row.task });
    }
  }
  return moves;
}

/** 📌 をクリックではなくドラッグとみなす距離（px） */
const PIN_DRAG_THRESHOLD_PX = 3;

/** リンクを引いている途中の線（タイムラインの座標） */
export interface LinkDraft {
  from: LinkAnchor;
  to: LinkAnchor;
}

interface UseGanttEditingOptions {
  commands: GanttCommands;
  links: readonly Link[];
  tree: OccurrenceTree;
  pxPerDay: number;
  /** 休日（YYYY-MM-DD）。工程を動かすときの稼働日の計算に使う */
  holidays: ReadonlySet<string>;
  /** 画面の座標をタイムラインの座標にする（リンクを引くときに使う） */
  toTimelinePoint: (clientX: number, clientY: number) => LinkAnchor;
  /** 画面の横位置の日付（📌 を落とした日） */
  dateAtPoint: (clientX: number) => Date | null;
  /** 画面の位置にあるタスク（バーか、ふつうの行。📌 を落とした先） */
  taskAtPoint: (clientX: number, clientY: number) => number | null;
}

export interface GanttEditing {
  preview: DragPreview | null;
  linkDraft: LinkDraft | null;
  /** ドラッグ中の見た目の期間・進捗（ドラッグしていなければそのまま） */
  previewTask: (task: Task, rowTaskId: number) => Task;
  onStepPointerDown: (event: ReactPointerEvent, row: GanttRow, step: Task, mode: StepDragMode) => void;
  onBarPointerDown: (event: ReactPointerEvent, task: Task, mode: StepDragMode) => void;
  onProgressPointerDown: (event: ReactPointerEvent, task: Task, barWidth: number) => void;
  onRowPointerDown: (event: ReactPointerEvent, row: GanttRow) => void;
  onLinkHandlePointerDown: (event: ReactPointerEvent, task: Task, side: BarSide) => void;
  onLinkDelete: (event: React.MouseEvent, link: Link) => void;
  onPinPointerDown: (event: ReactPointerEvent, pin: SchedulePinRef) => void;
  /** 複数選択の行をまとめて動かす（バーか工程行をつかんだとき） */
  onGroupPointerDown: (event: ReactPointerEvent, moves: readonly GroupMove[]) => void;
  /** ドラッグで動かした直後のクリックか（そうなら印を消して true。選択を変えないために使う） */
  consumeClickAfterDrag: () => boolean;
}

function labelOf(task: Task | undefined): string | null {
  return task ? `[${task.id}] ${task.text}` : null;
}

/** 画面上の位置にあるバー（data-task-id を持つ要素）と、その位置がバーの開始側か終了側か */
function barAtPoint(clientX: number, clientY: number): { taskId: number; side: BarSide } | null {
  const element = document.elementFromPoint?.(clientX, clientY)?.closest<HTMLElement>('[data-task-id]');
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  return {
    taskId: Number(element.dataset.taskId),
    side: clientX < rect.left + rect.width / 2 ? 'start' : 'end',
  };
}

export function useGanttEditing({
  commands,
  links,
  tree,
  pxPerDay,
  holidays,
  toTimelinePoint,
  dateAtPoint,
  taskAtPoint,
}: UseGanttEditingOptions): GanttEditing {
  const [preview, setPreview] = useState<DragPreview | null>(null);
  const [linkDraft, setLinkDraft] = useState<LinkDraft | null>(null);
  const stopDragRef = useRef<(() => void) | null>(null);
  // バーを動かして離した直後のクリックで、選択（複数選択）が1行に戻らないようにする
  const draggedRef = useRef(false);
  const consumeClickAfterDrag = useCallback(() => {
    const dragged = draggedRef.current;
    draggedRef.current = false;
    return dragged;
  }, []);

  useEffect(() => () => stopDragRef.current?.(), []);
  // バーの外で離してクリックが来なかったときは、次に押したときに印を消す（次の操作のクリックを飲み込まない）
  useEffect(() => {
    const reset = () => {
      draggedRef.current = false;
    };
    window.addEventListener('pointerdown', reset, true);
    return () => window.removeEventListener('pointerdown', reset, true);
  }, []);

  // --- ドラッグ ---

  /**
   * ポインターのドラッグを始める。動くたびに onMove、離したら onUp を呼ぶ。
   * ポインターの取り消しでは onCancel を呼ぶ。編集できないときと左ボタン以外では何もしない。
   */
  const beginPointerDrag = useCallback(
    (
      event: ReactPointerEvent,
      handlers: { onMove: (event: PointerEvent) => void; onUp: (event: PointerEvent) => void; onCancel: () => void },
    ) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      event.preventDefault();
      stopDragRef.current?.();

      const stop = () => {
        window.removeEventListener('pointermove', handlers.onMove);
        window.removeEventListener('pointerup', handleUp);
        window.removeEventListener('pointercancel', handleCancel);
        stopDragRef.current = null;
      };
      const handleUp = (upEvent: PointerEvent) => {
        stop();
        handlers.onUp(upEvent);
      };
      const handleCancel = () => {
        stop();
        handlers.onCancel();
      };
      window.addEventListener('pointermove', handlers.onMove);
      window.addEventListener('pointerup', handleUp);
      window.addEventListener('pointercancel', handleCancel);
      stopDragRef.current = handleCancel;
    },
    [],
  );

  /** 横に動いた日数でドラッグする。日数を preview に出し、離したら onDrop を呼ぶ（0日なら呼ばない） */
  const beginDayDrag = useCallback(
    (
      event: ReactPointerEvent,
      makePreview: (days: number) => DragPreview,
      onDrop: (days: number) => Promise<unknown>,
      /** 離した直後のクリックで選択を変えない（複数選択をまとめて動かしたとき） */
      keepSelection = false,
    ) => {
      const originX = event.clientX;
      let days = 0;
      beginPointerDrag(event, {
        onMove: (moveEvent) => {
          const next = Math.round((moveEvent.clientX - originX) / pxPerDay);
          if (next === days) return;
          days = next;
          setPreview(makePreview(days));
        },
        onUp: () => {
          if (days === 0) {
            setPreview(null);
            return;
          }
          if (keepSelection) draggedRef.current = true;
          // 保存が終わって新しい日程が届くまで、ドラッグした位置に出しておく
          void onDrop(days).finally(() => setPreview(null));
        },
        onCancel: () => setPreview(null),
      });
    },
    [beginPointerDrag, pxPerDay],
  );

  const onStepPointerDown = useCallback(
    (event: ReactPointerEvent, row: GanttRow, step: Task, mode: StepDragMode) => {
      beginDayDrag(
        event,
        (days) => ({ kind: 'task', taskId: step.id, mode, days, step: true }),
        (days) => commands.scheduleStep(row.task.id, step.id, draggedStepPeriod(step, mode, days, holidays)),
      );
    },
    [commands, beginDayDrag, holidays],
  );

  /** ふつうのタスク・プロジェクト・マイルストーンのバー（そのタスクだけを動かす） */
  const onBarPointerDown = useCallback(
    (event: ReactPointerEvent, task: Task, mode: StepDragMode) => {
      beginDayDrag(
        event,
        (days) => ({ kind: 'task', taskId: task.id, mode, days }),
        (days) => commands.updateTask(task.id, draggedPeriod(task, mode, days), 'バーの移動'),
      );
    },
    [commands, beginDayDrag],
  );

  /** 進捗のつまみ: バーの幅に対して動かした割合だけ進捗を変える（1%単位、0〜100%） */
  const onProgressPointerDown = useCallback(
    (event: ReactPointerEvent, task: Task, barWidth: number) => {
      const originX = event.clientX;
      const originProgress = task.progress || 0;
      let progress = originProgress;
      beginPointerDrag(event, {
        onMove: (moveEvent) => {
          const ratio = originProgress + (moveEvent.clientX - originX) / Math.max(1, barWidth);
          progress = Math.round(Math.min(1, Math.max(0, ratio)) * 100) / 100;
          setPreview({ kind: 'progress', taskId: task.id, progress });
        },
        onUp: () => {
          if (progress === originProgress) {
            setPreview(null);
            return;
          }
          void commands.updateTask(task.id, { progress }, '進捗の変更').finally(() => setPreview(null));
        },
        onCancel: () => setPreview(null),
      });
    },
    [commands, beginPointerDrag],
  );

  /** 工程行を丸ごと動かす（完了した工程は動かさない。サーバーの /shift と同じ工程を動かして見せる） */
  const onRowPointerDown = useCallback(
    (event: ReactPointerEvent, row: GanttRow) => {
      const steps = row.steps.map((step) => step.task);
      const taskIds = new Set((steps.length > 0 ? shiftTargets(steps) : [row.task]).map((task) => task.id));
      beginDayDrag(
        event,
        (days) => ({ kind: 'row', rowId: row.task.id, days, taskIds }),
        (days) => commands.shiftRow(row.task.id, days),
      );
    },
    [commands, beginDayDrag],
  );

  /** 複数選択の行を、同じ日数だけまとめて動かす（保存は1手。元に戻すも1回） */
  const onGroupPointerDown = useCallback(
    (event: ReactPointerEvent, moves: readonly GroupMove[]) => {
      const map = new Map<number, 'shift' | 'step'>();
      for (const move of moves) {
        if (move.kind === 'task') map.set(move.task.id, 'shift');
        else if (move.kind === 'step') map.set(move.step.id, 'step');
        else {
          const steps = move.row.steps.map((step) => step.task);
          for (const task of steps.length > 0 ? shiftTargets(steps) : [move.row.task]) map.set(task.id, 'shift');
        }
      }
      beginDayDrag(
        event,
        (days) => ({ kind: 'group', days, moves: map }),
        (days) => commands.moveTogether(moves, days, holidays),
        true,
      );
    },
    [commands, beginDayDrag, holidays],
  );

  /** バーの端の丸から、別のバーへリンクを引く。落とした位置がバーの左半分なら開始、右半分なら終了につなぐ */
  const onLinkHandlePointerDown = useCallback(
    (event: ReactPointerEvent, task: Task, side: BarSide) => {
      const from = toTimelinePoint(event.clientX, event.clientY);
      beginPointerDrag(event, {
        onMove: (moveEvent) => {
          setLinkDraft({ from, to: toTimelinePoint(moveEvent.clientX, moveEvent.clientY) });
        },
        onUp: (upEvent) => {
          setLinkDraft(null);
          const target = barAtPoint(upEvent.clientX, upEvent.clientY);
          if (!target || target.taskId === task.id) return;
          const type = linkTypeFromSides(side, target.side);
          const exists = links.some(
            (link) => link.source === task.id && link.target === target.taskId && Number(link.type) === type,
          );
          if (!exists) void commands.createLink({ source: task.id, target: target.taskId, type });
        },
        onCancel: () => setLinkDraft(null),
      });
    },
    [commands, beginPointerDrag, links, toTimelinePoint],
  );

  /** リンクのダブルクリック・右クリック: 確認してから消す */
  const onLinkDelete = useCallback(
    (event: React.MouseEvent, link: Link) => {
      event.preventDefault();
      event.stopPropagation();
      const source = labelOf(tree.taskMap.get(link.source)) ?? String(link.source);
      const target = labelOf(tree.taskMap.get(link.target)) ?? String(link.target);
      void showConfirm(`リンクを削除しますか？\n${source} → ${target}`, { okLabel: '削除', danger: true }).then((ok) => {
        if (ok) void commands.deleteLink(link);
      });
    },
    [commands, tree],
  );

  /** 📌 のドラッグ: 落とした日へ動かす。別のタスク（バーか行）に落とすと、そのタスクのスケジュールへ移す */
  const onPinPointerDown = useCallback(
    (event: ReactPointerEvent, pin: SchedulePinRef) => {
      const originX = event.clientX;
      const originY = event.clientY;
      let dragged = false;
      beginPointerDrag(event, {
        onMove: (moveEvent) => {
          const dx = moveEvent.clientX - originX;
          const dy = moveEvent.clientY - originY;
          if (!dragged && Math.abs(dx) <= PIN_DRAG_THRESHOLD_PX && Math.abs(dy) <= PIN_DRAG_THRESHOLD_PX) return;
          dragged = true;
          setPreview({ kind: 'pin', taskId: pin.taskId, sourceIndex: pin.sourceIndex, dx, dy });
        },
        onUp: (upEvent) => {
          setPreview(null);
          if (!dragged) return;
          const date = dateAtPoint(upEvent.clientX);
          if (!date) return;
          const targetId = taskAtPoint(upEvent.clientX, upEvent.clientY) ?? pin.taskId;
          void commands.moveSchedule(pin.taskId, pin.sourceIndex, targetId, formatDateToYMD(date));
        },
        onCancel: () => setPreview(null),
      });
    },
    [beginPointerDrag, commands, dateAtPoint, taskAtPoint],
  );

  const previewTask = useCallback(
    (task: Task, rowTaskId: number): Task => {
      if (!preview) return task;
      if (preview.kind === 'task' && preview.taskId === task.id) {
        const period = preview.step
          ? draggedStepPeriod(task, preview.mode, preview.days, holidays)
          : draggedPeriod(task, preview.mode, preview.days);
        return { ...task, ...period };
      }
      if (preview.kind === 'progress' && preview.taskId === task.id) {
        return { ...task, progress: preview.progress };
      }
      if (preview.kind === 'row' && preview.rowId === rowTaskId && preview.taskIds.has(task.id)) {
        return {
          ...task,
          start_date: shiftDateTime(task.start_date, preview.days),
          end_date: shiftDateTime(task.end_date, preview.days),
        };
      }
      if (preview.kind === 'group') {
        const how = preview.moves.get(task.id);
        if (how === 'shift') return { ...task, ...draggedPeriod(task, 'move', preview.days) };
        if (how === 'step') return { ...task, ...draggedStepPeriod(task, 'move', preview.days, holidays) };
      }
      return task;
    },
    [preview, holidays],
  );

  return {
    preview,
    linkDraft,
    previewTask,
    onStepPointerDown,
    onBarPointerDown,
    onProgressPointerDown,
    onRowPointerDown,
    onLinkHandlePointerDown,
    onLinkDelete,
    onPinPointerDown,
    onGroupPointerDown,
    consumeClickAfterDrag,
  };
}
