/**
 * 稼働日の計算。
 *
 * 稼働日は、土日でも休日（休日ファイルの日付）でもない日。出張日は稼働日に含める。
 * 「土日も稼働日にする」（ハンバーガーメニュー。家で使うとき）をオンにすると、土日も稼働日にする。
 * この設定はバックエンド（端末ごとの DB）に持ち、起動時に setWeekendsOff で入れる。
 * タスクの終了日は「最終日の翌日」なので、期間は [開始日, 終了日) の半開区間で扱う。
 * バックエンドの services/workdays.py と同じ計算にしてある。日付はローカル時刻の0時で扱う。
 */
import { addDays, formatDateToYMD } from './dateUtils';

// 休日の書き間違いなどで稼働日が見つからないとき、無限に探し続けないための上限（約10年）
const MAX_SEARCH_DAYS = 3660;

let weekendsOff = true;

/** 土日を休みにするか（false なら土日も稼働日）。バックエンドの設定と合わせる */
export function setWeekendsOff(value: boolean): void {
  weekendsOff = value;
}

export function getWeekendsOff(): boolean {
  return weekendsOff;
}

export function isWorkday(date: Date, holidays: ReadonlySet<string>): boolean {
  const day = date.getDay();
  if (weekendsOff && (day === 0 || day === 6)) return false;
  return !holidays.has(formatDateToYMD(date));
}

/** date が稼働日ならそのまま、休みなら次の稼働日を返す */
export function rollForwardToWorkday(date: Date, holidays: ReadonlySet<string>): Date {
  let current = new Date(date);
  for (let i = 0; i < MAX_SEARCH_DAYS; i += 1) {
    if (isWorkday(current, holidays)) return current;
    current = addDays(current, 1);
  }
  throw new Error('稼働日が見つかりません（休日の設定を確認してください）');
}

/** [start, end) に含まれる稼働日の数（end が start 以前なら 0） */
export function countWorkdays(start: Date, end: Date, holidays: ReadonlySet<string>): number {
  let count = 0;
  for (let current = new Date(start); current < end; current = addDays(current, 1)) {
    if (isWorkday(current, holidays)) count += 1;
  }
  return count;
}

/** start（休みなら次の稼働日）から稼働日を workdays 日使ったときの終了日（最終日の翌日）を返す */
export function endAfterWorkdays(start: Date, workdays: number, holidays: ReadonlySet<string>): Date {
  let last = rollForwardToWorkday(start, holidays);
  for (let i = 1; i < Math.max(1, workdays); i += 1) {
    last = rollForwardToWorkday(addDays(last, 1), holidays);
  }
  return addDays(last, 1);
}
