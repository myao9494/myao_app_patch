/**
 * グリッド（Univer）の日付の列に打ち込まれた値を読む。
 * Univer は、日付として読めた文字（2026/3/14、3/14 など）を、Excel と同じ通し番号（1899-12-30 からの日数）に変える。
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const SERIAL_EPOCH_MS = Date.UTC(1899, 11, 30);
/** 通し番号とみなす範囲（2000〜2099 年）。5 や 20260314 のようなただの数を、日付と取り違えないようにする */
const MIN_DATE_SERIAL = 36526;
const MAX_DATE_SERIAL = 73050;
/** 2026-03-14 / 2026/3/14 / 2026年3月14日（後ろに時刻が付いていてもよい） */
const DATE_TEXT = /^\s*(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?(?:\s|$)/;

const toYmd = (date: Date) => date.toISOString().slice(0, 10);

/** セルの値を年月日（YYYY-MM-DD）にする。日付として読めなければ null */
export function parseGridDate(value: unknown): string | null {
  if (typeof value === 'number') {
    const day = Math.floor(value);
    if (day < MIN_DATE_SERIAL || day > MAX_DATE_SERIAL) return null;
    return toYmd(new Date(SERIAL_EPOCH_MS + day * DAY_MS));
  }

  const match = DATE_TEXT.exec(String(value));
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  // 2月30日のように無い日は、翌月にずれるので日付とみなさない
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? toYmd(date) : null;
}
