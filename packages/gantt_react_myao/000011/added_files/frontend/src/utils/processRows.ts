/**
 * 工程行（kind_task = 4）の判定。
 *
 * 工程行は、子タスク（工程）を1つの行に並べて管理する親タスク。
 * - 工程は、工程行を親とする親子の関係（オカレンス）の子。主でない親として工程行の下に置いたタスクも工程になる。
 * - 工程の順番は、工程行の中での並び順（sortorder。同じならオカレンスIDの順。自作ガントの行の並びと同じ）。
 * - 今の担当は、完了していない工程のうち、いちばん早く始まる工程（今の工程）のオーナー（開始日が同じなら並び順で前のもの）。
 *   バーを動かして工程の前後が入れ替わったら、今の工程も前に来た方へ移る。工程を完了にすると次の工程のオーナーへ移る。
 * - 工程がすべて完了したら、工程行そのものが完了。
 * バックエンドの services/process_rows.py と同じ判定にしてある。
 */
import { PROCESS_ROW_KIND } from '../constants/gantt';
import type { Occurrence, Task } from '../types/gantt';
import { parseTaskDate, startOfDay } from './dateUtils';

export interface ProcessRowState {
  /** 今の担当（今の工程のオーナー。工程がない・すべて完了なら工程行自身のオーナー） */
  currentOwnerId: number;
  /** 今の工程（完了していない工程のうち、いちばん早く始まるもの）のID（すべて完了なら null） */
  currentStepId: number | null;
  /** 工程があれば「すべて完了か」、なければ工程行自身の進捗で判定 */
  done: boolean;
  /**
   * 未完了の工程の期間（最初の開始日〜最後の終了日）。未完了の工程がなければ null。
   * 「完了工程表示」がオフのとき、工程行の表示期間の判定に使う
   */
  openPeriod: { start_date: string; end_date: string } | null;
}

export function isProcessRow(task: Pick<Task, 'kind_task'>): boolean {
  return Number(task.kind_task) === PROCESS_ROW_KIND;
}

export function isTaskDone(task: Pick<Task, 'progress'>): boolean {
  return (task.progress ?? 0) >= 1;
}

/**
 * 工程行を丸ごと動かすときに動かす工程（バックエンドの services/process_rows.py の shift_targets と同じ）。
 * 完了した工程は動かさず、未完了の工程だけを動かす。すべて完了しているときは全部を動かす。
 */
export function shiftTargets<T extends Pick<Task, 'progress'>>(steps: readonly T[]): T[] {
  const unfinished = steps.filter((step) => !isTaskDone(step));
  return unfinished.length > 0 ? unfinished : [...steps];
}

/** 工程行の工程（並び順）から、今の担当と完了を求める */
export function resolveProcessRowState(row: Task, steps: readonly Task[]): ProcessRowState {
  const open = steps.filter((step) => !isTaskDone(step));
  // 今の工程: 未完了のうち、いちばん早く始まる工程（開始日が同じなら並び順で前のもの）
  const current = open.reduce<Task | undefined>(
    (best, step) => (!best || step.start_date < best.start_date ? step : best),
    undefined,
  );
  return {
    currentOwnerId: Number(current ? current.owner_id : row.owner_id) || 0,
    currentStepId: current ? current.id : null,
    done: steps.length > 0 ? !current : isTaskDone(row),
    // 日付は 'YYYY-MM-DD HH:mm:ss' なので、文字列の大小で前後を比べられる
    openPeriod: open.length > 0
      ? {
          start_date: open.reduce((min, step) => (step.start_date < min ? step.start_date : min), open[0].start_date),
          end_date: open.reduce((max, step) => (step.end_date > max ? step.end_date : max), open[0].end_date),
        }
      : null,
  };
}

/**
 * 工程行の工程を並び順で返す。主の子（tasks.parent が工程行）に、主でない親として工程行の下に置いたタスクを足す。
 * @param childrenMap 親ID → 子タスク（tasks.parent で分けたもの）。filterUtils の buildChildrenMap と同じ形
 */
export function processRowSteps(
  row: Task,
  childrenMap: Map<number, Task[]>,
  taskMap: ReadonlyMap<number, Task>,
  occurrences: readonly Occurrence[] = [],
): Task[] {
  const underRow = occurrences.filter((occurrence) => occurrence.parent_id === row.id);
  const primaryIds = new Map(underRow.map((occurrence) => [occurrence.child_id, occurrence.id]));
  const entries = (childrenMap.get(row.id) ?? []).map((task) => ({
    task,
    sortorder: task.sortorder || 0,
    order: primaryIds.get(task.id) ?? task.id,
  }));
  const primaryChildIds = new Set(entries.map((entry) => entry.task.id));
  for (const occurrence of underRow) {
    const task = taskMap.get(occurrence.child_id);
    if (!task || primaryChildIds.has(task.id)) continue;
    entries.push({ task, sortorder: occurrence.sortorder || 0, order: occurrence.id });
  }
  return entries.sort((a, b) => a.sortorder - b.sortorder || a.order - b.order).map((entry) => entry.task);
}

/**
 * 全タスクから、工程行ごとの状態を求める。
 * @param childrenMap 親ID → 子タスク（tasks.parent で分けたもの）。filterUtils の buildChildrenMap と同じ形
 * @param occurrences 親子の関係。渡すと、主でない親として工程行の下に置いたタスクも工程にする
 */
export function buildProcessRowStates(
  tasks: readonly Task[],
  childrenMap: Map<number, Task[]>,
  occurrences: readonly Occurrence[] = [],
): Map<number, ProcessRowState> {
  const taskMap = new Map(tasks.map((task) => [task.id, task]));
  const states = new Map<number, ProcessRowState>();
  for (const task of tasks) {
    if (isProcessRow(task)) {
      states.set(task.id, resolveProcessRowState(task, processRowSteps(task, childrenMap, taskMap, occurrences)));
    }
  }
  return states;
}

/** 工程の遅れと待ちの日数（表示用） */
export interface StepTiming {
  /** 予定の終わりを過ぎても完了していない日数（遅れていなければ 0） */
  overdueDays: number;
  /** 今の担当の工程がほかの人（自分以外）のとき、その工程の開始日から今日までの日数（待っていなければ 0） */
  waitingDays: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function localDay(value: string | Date): Date | null {
  const date = value instanceof Date ? value : parseTaskDate(value);
  return date && !Number.isNaN(date.getTime()) ? startOfDay(date) : null;
}

/** 暦の日数の差（夏時間でずれないよう丸める） */
function daysBetween(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / DAY_MS);
}

/**
 * 工程の遅れと待ちの日数（暦の日数）。
 * - 遅れ: 完了していない工程の最終日を過ぎた日数。終了日は最終日の翌日なので、終了日が今日なら 1 日遅れ。
 * - 待ち: 今の担当の工程（current）で、オーナーが自分（0）でないとき、開始日から今日までの日数（開始日の翌日に 1 日）。
 */
export function stepTiming(step: Pick<Task, 'progress' | 'start_date' | 'end_date' | 'owner_id'>, current: boolean, now: Date): StepTiming {
  const today = localDay(now);
  if (!today || isTaskDone(step)) return { overdueDays: 0, waitingDays: 0 };
  const end = localDay(step.end_date);
  const start = localDay(step.start_date);
  const overdueDays = end && end <= today ? daysBetween(end, today) + 1 : 0;
  const waitingDays = current && (Number(step.owner_id) || 0) !== 0 && start && start < today ? daysBetween(start, today) : 0;
  return { overdueDays, waitingDays };
}
