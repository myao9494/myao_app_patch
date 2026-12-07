/**
 * 開始日・ずらす日数の入力欄（編集画面・期間設定）の読み取り。
 * 開始日の欄は日付を、ずらす日数の欄は日数を読む（例: 2026-12-04 のタスクを来年の同じ時期へ → 日数 "365" で 2027-12-04）。
 *
 * 読める書き方（全角の数字・記号も可）:
 * - 開始日: 年月日 "2027-01-05"・"2027/1/5"・"2027年1月5日"・"20270105"、
 *   月日 "1/5"・"1-5"・"1.5"・"1月5日" → 今の開始日にいちばん近い年のその日（年末に翌年の日を入れても年を打たない）
 * - ずらす日数: "365"・"365日"・"+3"・"-7" → 今の開始日から、その日数だけ後（- は前）
 */
import { normalizeNumberInput } from './numberInput';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
/** 日数で動かせる上限（約30年） */
const MAX_SHIFT_DAYS = 10000;

/** 実在する日付なら、その日の 0 時（ローカル時刻）。2月30日などは null */
function makeDate(year: number, month: number, day: number): Date | null {
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

/** 2つの日の間の暦の日数（b から a まで） */
export function daysBetween(a: Date, b: Date): number {
  return Math.round((a.getTime() - b.getTime()) / DAY_MS);
}

/** ずらす日数の入力（"365"・"-7"）を数にする。読めなければ null */
export function shiftDaysOf(input: string): number | null {
  const text = normalizeNumberInput(input).replace(/[＋]/g, '+').replace(/\s+/g, '').replace(/日$/, '');
  const match = text.match(/^([+-]?)(\d{1,5})$/);
  if (!match) return null;
  const days = Number(match[2]) * (match[1] === '-' ? -1 : 1);
  return Math.abs(days) <= MAX_SHIFT_DAYS ? days : null;
}

/**
 * 開始日の入力を日付（その日の 0 時）にする。読めなければ null。
 * @param base 今の開始日（月日だけのときの年の決め方に使う。時刻は無視する）
 */
export function resolveStartInput(input: string, base: Date): Date | null {
  const baseDay = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  const text = normalizeNumberInput(input)
    .replace(/[／]/g, '/')
    .replace(/[．]/g, '.')
    .replace(/\s+/g, '')
    .replace(/日$/, '');
  if (!text) return null;

  const full = text.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})$/) ?? text.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (full) return makeDate(Number(full[1]), Number(full[2]), Number(full[3]));

  const monthDay = text.match(/^(\d{1,2})[-/.月](\d{1,2})$/);
  if (monthDay) {
    const month = Number(monthDay[1]);
    const day = Number(monthDay[2]);
    const year = baseDay.getFullYear();
    // 前後の年のうち、今の開始日にいちばん近いもの（同じだけ離れていたら後の年）
    let best: Date | null = null;
    for (const candidate of [year - 1, year, year + 1].map((y) => makeDate(y, month, day))) {
      if (!candidate) continue;
      if (!best || Math.abs(daysBetween(candidate, baseDay)) <= Math.abs(daysBetween(best, baseDay))) best = candidate;
    }
    return best;
  }
  return null;
}

/** 画面に出す日付（"2027-01-05（火）"） */
export function formatDayWithWeekday(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}（${WEEKDAYS[date.getDay()]}）`;
}

/** 日をずらす（その日の 0 時。時刻は無視する） */
export function shiftDay(base: Date, days: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
}

/** ずらした日数の説明（"365日後"・"7日前"。0 なら "そのまま"） */
export function describeShift(days: number): string {
  return days === 0 ? 'そのまま' : `${Math.abs(days)}日${days > 0 ? '後' : '前'}`;
}
