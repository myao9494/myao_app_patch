/**
 * 「タスク自動移動」の移動計画を立てるユーティリティ
 *
 * 開始日が今日以前の未完了タスクを、期間（日数）を保ったまま前倒し/後ろ倒しする:
 * - タスク（kind 1）: 開始日を今日にする
 * - プロジェクト（kind 2）: 開始日を直近の月曜日にする
 * 完了済み・固定（ピン留め）・マイルストーン・開始日が未来のものは動かさない。
 *
 * 工程行（kind 4）の工程は、ひとつずつではなく工程行ごとに動かす:
 * - 今の担当の工程（完了していない最初の工程）だけを今日（休みなら次の稼働日）へ動かす
 * - 後ろの工程は、前の工程と重なるときだけ、前の工程の終了日（休みなら次の稼働日）から始まるよう後ろへずらす
 * - どちらも各工程の稼働日の日数を保つ。完了した工程と固定した工程は動かさない
 * 工程行そのものは動かさない（期間は工程から決まる）。
 */
import { formatDateString, PROCESS_ROW_KIND } from '../constants/gantt';
import type { Task } from '../types/gantt';
import { startOfDay } from './dateUtils';
import { buildChildrenMap } from './filterUtils';
import { isTaskDone } from './processRows';
import { countWorkdays, endAfterWorkdays, rollForwardToWorkday } from './workdays';

export interface TaskMove {
  id: number;
  start_date: string;
  end_date: string;
}

function parseDay(value: string): Date {
  return startOfDay(new Date(String(value).replace(' ', 'T')));
}

/** 基準日を含む週の月曜日（基準日が月曜ならその日） */
export function getMostRecentMonday(baseDate: Date): Date {
  const result = startOfDay(baseDate);
  result.setDate(result.getDate() - ((result.getDay() + 6) % 7));
  return result;
}

/**
 * @param holidays 休日（YYYY-MM-DD）。工程行の工程を稼働日で動かすときに使う
 */
export function planAutoMove(tasks: Task[], now: Date = new Date(), holidays: readonly string[] = []): TaskMove[] {
  const today = startOfDay(now);
  const recentMonday = getMostRecentMonday(today);
  const moves: TaskMove[] = [];
  const processRowIds = new Set(tasks.filter((task) => task.kind_task === PROCESS_ROW_KIND).map((task) => task.id));

  for (const task of tasks) {
    if (task.progress >= 1 || task.is_pinned || !task.start_date) continue;
    if (processRowIds.has(task.parent)) continue; // 工程は工程行ごとに動かす（下）

    const currentStart = parseDay(task.start_date);
    if (currentStart.getTime() > today.getTime()) continue;

    let targetStart: Date;
    if (task.kind_task === 1) {
      targetStart = today;
    } else if (task.kind_task === 2) {
      targetStart = recentMonday;
    } else {
      continue;
    }
    if (currentStart.getTime() === targetStart.getTime()) continue;

    const targetEnd = new Date(targetStart);
    targetEnd.setDate(targetEnd.getDate() + (task.duration || 1));
    moves.push({
      id: task.id,
      start_date: formatDateString(targetStart),
      end_date: formatDateString(targetEnd),
    });
  }

  if (processRowIds.size > 0) {
    const holidaySet = new Set(holidays);
    const childrenMap = buildChildrenMap(tasks);
    for (const rowId of processRowIds) {
      moves.push(...planProcessRowMove(childrenMap.get(rowId) ?? [], today, holidaySet));
    }
  }

  return moves;
}

/**
 * 工程行1つ分の移動計画。steps は並び順。
 * 工程は開始日の順にたどる（開始日が同じなら並び順）。今の担当の工程（未完了でいちばん早く始まる工程。
 * utils/processRows.ts と同じ）から後ろを見る。バーを動かして前後が入れ替わっていても、見た目の順に動かす
 */
function planProcessRowMove(unordered: readonly Task[], today: Date, holidays: ReadonlySet<string>): TaskMove[] {
  // 日付は 'YYYY-MM-DD HH:mm:ss' なので文字列で比べられる。sort は安定なので、同じ開始日は並び順のまま
  const steps = [...unordered].sort((a, b) => (a.start_date < b.start_date ? -1 : a.start_date > b.start_date ? 1 : 0));
  const moves: TaskMove[] = [];
  const currentIndex = steps.findIndex((step) => !isTaskDone(step));
  if (currentIndex === -1) return moves;

  let previousEnd: Date | null = null;
  for (let index = currentIndex; index < steps.length; index += 1) {
    const step = steps[index];
    if (!step.start_date || !step.end_date) continue;
    const start = parseDay(step.start_date);
    const end = parseDay(step.end_date);

    let targetStart: Date | null = null;
    if (!isTaskDone(step) && !step.is_pinned) {
      if (index === currentIndex && start.getTime() <= today.getTime()) {
        targetStart = rollForwardToWorkday(today, holidays);
      } else if (index > currentIndex && previousEnd && start < previousEnd) {
        targetStart = rollForwardToWorkday(previousEnd, holidays);
      }
    }

    if (targetStart && targetStart.getTime() !== start.getTime()) {
      const workdays = Math.max(1, countWorkdays(start, end, holidays));
      const targetEnd = endAfterWorkdays(targetStart, workdays, holidays);
      moves.push({ id: step.id, start_date: formatDateString(targetStart), end_date: formatDateString(targetEnd) });
      previousEnd = laterOf(previousEnd, targetEnd);
    } else {
      previousEnd = laterOf(previousEnd, end);
    }
  }
  return moves;
}

function laterOf(a: Date | null, b: Date): Date {
  return a && a > b ? a : b;
}
