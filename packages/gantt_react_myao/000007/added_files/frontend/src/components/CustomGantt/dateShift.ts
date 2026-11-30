/**
 * 自作ガントチャートのドラッグで使う、タスクの日付文字列（YYYY-MM-DD HH:mm:ss）の計算。
 * 日付はローカル時刻で扱い、時刻はそのまま保つ。
 */
import { countWorkdays, endAfterWorkdays } from '../../utils/workdays';

const pad = (value: number) => String(value).padStart(2, '0');

export function parseDateTime(value: string): Date {
  return new Date(String(value).trim().replace(' ', 'T'));
}

export function formatDateTime(date: Date): string {
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

/** 日付文字列を暦の日数でずらす（時刻はそのまま） */
export function shiftDateTime(value: string, days: number): string {
  const date = parseDateTime(value);
  date.setDate(date.getDate() + days);
  return formatDateTime(date);
}

export type StepDragMode = 'move' | 'start' | 'end';

/**
 * 工程のバーをドラッグしたあとの期間。move は両端を、start は開始日だけ、end は終了日だけをずらす。
 * 端をずらしても、期間は最低1日残す。
 */
export function draggedPeriod(
  period: { start_date: string; end_date: string },
  mode: StepDragMode,
  days: number,
): { start_date: string; end_date: string } {
  const start = period.start_date;
  const end = period.end_date;
  if (mode === 'move') {
    return { start_date: shiftDateTime(start, days), end_date: shiftDateTime(end, days) };
  }
  if (mode === 'start') {
    const latestStart = shiftDateTime(end, -1);
    const next = shiftDateTime(start, days);
    return { start_date: parseDateTime(next) > parseDateTime(latestStart) ? latestStart : next, end_date: end };
  }
  const earliestEnd = shiftDateTime(start, 1);
  const next = shiftDateTime(end, days);
  return { start_date: start, end_date: parseDateTime(next) < parseDateTime(earliestEnd) ? earliestEnd : next };
}

/**
 * 工程のバーをドラッグしたあとの期間。move だけは稼働日数を保つ（土日・休日をまたいでも、作業の日数が変わらない）:
 * 開始日は落とした日のまま（休みの日にも置ける）。終了日は、そこから元の稼働日数を数えた日にする（数えるときだけ
 * 休みを省く）。休みの日だけの工程（稼働日が 0）は、暦の日数のまま動かす。端のドラッグ（start / end）は draggedPeriod と同じ。
 */
export function draggedStepPeriod(
  period: { start_date: string; end_date: string },
  mode: StepDragMode,
  days: number,
  holidays: ReadonlySet<string>,
): { start_date: string; end_date: string } {
  if (mode !== 'move' || days === 0) return draggedPeriod(period, mode, days);
  const start = parseDateTime(period.start_date);
  const end = parseDateTime(period.end_date);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return draggedPeriod(period, mode, days);
  const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const endDay = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  const workdays = countWorkdays(startDay, endDay, holidays);
  if (workdays === 0) return draggedPeriod(period, mode, days);

  const nextStart = new Date(startDay);
  nextStart.setDate(nextStart.getDate() + days);
  const nextEnd = endAfterWorkdays(nextStart, workdays, holidays);

  // 時刻は元のまま
  nextStart.setHours(start.getHours(), start.getMinutes(), start.getSeconds());
  nextEnd.setHours(end.getHours(), end.getMinutes(), end.getSeconds());
  return { start_date: formatDateTime(nextStart), end_date: formatDateTime(nextEnd) };
}
