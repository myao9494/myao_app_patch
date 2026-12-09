/**
 * 「タスクの編集」画面の開始日・ずらす日数・期間（gantt_react_myao の編集画面・期間設定と同じ読み方と数え方）
 *
 * - 開始日の欄: 年月日 "2027-01-05"・"2027/1/5"・"2027年1月5日"・"20270105"、月日 "1/5"・"1-5"・"1.5"・"1月5日"
 *   （月日だけなら、基準の日にいちばん近い年）。全角の数字・記号も読む
 * - ずらす日数の欄: "365"・"365日"・"+3"・"-7" → 開いたときの開始日から、その日数だけ後（- は前）。入れると開始日の欄がその日になり、
 *   開始日の欄に日付を入れると、ずらす日数の欄が開いたときの開始日との差になる（起点はいつも開いたときの開始日）
 * - 期間: 暦の日数（**土日も数える**。ガントの編集画面と同じで、稼働日では数えない）。
 *   終了日（最終日）= 開始日 + 期間 - 1 で、これを Redmine の期日にする（ガントは終了日を「最終日の翌日」で持ち、
 *   Redmine の期日にはその前日を書くので、同じ日になる）
 * 日付は YYYY-MM-DD の文字（Redmine の start_date / due_date と同じ）。計算は UTC の日で行い、夏時間の影響を受けない。
 * Excalidraw に依存しない
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
/** 日数で動かせる上限（約 30 年。ガントと同じ） */
const MAX_SHIFT_DAYS = 10000;
/** 期間の上限（約 30 年） */
const MAX_DURATION = 10000;

export const START_INPUT_ERROR = '日付として読めません（例: 2027-01-05、1/5）';
export const SHIFT_INPUT_ERROR = '日数を整数で入れてください（例: 365、-7）';
export const DURATION_INPUT_ERROR = '1 以上の日数を入れるか、空にしてください（空なら期日なし）';
export const DURATION_NEEDS_START = '期間は開始日がないと数えられません。開始日を入れるか、期間を空にしてください';

const pad = (n: number) => String(n).padStart(2, '0');
const isoOf = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`;
const dayNumber = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / DAY_MS;
};
const isoOfDayNumber = (n: number) => {
  const date = new Date(n * DAY_MS);
  return isoOf(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
};

/** 実在する日付なら YYYY-MM-DD（2 月 30 日などは null） */
const makeDate = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? isoOf(year, month, day)
    : null;
};

/** 全角の数字と各種のハイフン・マイナスを半角にそろえる（ガントの normalizeNumberInput と同じ） */
export const normalizeNumberInput = (value: string) =>
  value.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[－ー―−]/g, '-');

/** 2 つの日の間の暦の日数（b から a まで） */
export const daysBetween = (a: string, b: string) => dayNumber(a) - dayNumber(b);

/** 日を暦の日数でずらす（土日も数える） */
export const shiftDate = (iso: string, days: number) => isoOfDayNumber(dayNumber(iso) + days);

/** ずらす日数の入力（"365"・"-7"）を数にする。読めなければ null */
export const shiftDaysOf = (input: string): number | null => {
  const text = normalizeNumberInput(input).replace(/[＋]/g, '+').replace(/\s+/g, '').replace(/日$/, '');
  const match = text.match(/^([+-]?)(\d{1,5})$/);
  if (!match) return null;
  const days = Number(match[2]) * (match[1] === '-' ? -1 : 1);
  return Math.abs(days) <= MAX_SHIFT_DAYS ? days : null;
};

/** 開始日の入力を YYYY-MM-DD にする。読めなければ null。base は月日だけのときの年の決め方に使う */
export const resolveStartInput = (input: string, base: string): string | null => {
  const text = normalizeNumberInput(input)
    .replace(/[／]/g, '/')
    .replace(/[．]/g, '.')
    .replace(/\s+/g, '')
    .replace(/日$/, '');
  if (!text) return null;
  const full = text.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})$/) ?? text.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (full) return makeDate(Number(full[1]), Number(full[2]), Number(full[3]));
  const monthDay = text.match(/^(\d{1,2})[-/.月](\d{1,2})$/);
  if (!monthDay) return null;
  const [month, day] = [Number(monthDay[1]), Number(monthDay[2])];
  const year = Number(base.slice(0, 4));
  // 前後の年のうち、基準の日にいちばん近いもの（同じだけ離れていたら後の年）
  let best: string | null = null;
  for (const candidate of [year - 1, year, year + 1].map((y) => makeDate(y, month, day))) {
    if (!candidate) continue;
    if (!best || Math.abs(daysBetween(candidate, base)) <= Math.abs(daysBetween(best, base))) best = candidate;
  }
  return best;
};

/** 画面に出す日付（"2027-01-05（火）"） */
export const formatDayWithWeekday = (iso: string) => `${iso}（${WEEKDAYS[new Date(dayNumber(iso) * DAY_MS).getUTCDay()]}）`;

/** ずらした日数の説明（"365日後"・"7日前"。0 なら "そのまま"） */
export const describeShift = (days: number) => (days === 0 ? 'そのまま' : `${Math.abs(days)}日${days > 0 ? '後' : '前'}`);

/** ずらす日数の欄を入れたときの開始日（空なら起点のまま。読めなければ null） */
export const startFromShift = (base: string, shiftText: string): string | null => {
  const days = shiftText.trim() === '' ? 0 : shiftDaysOf(shiftText);
  return days === null ? null : shiftDate(base, days);
};

/** 開始日の欄を入れたときの、ずらす日数の欄（差がなければ空。読めなければ null で、欄を変えない） */
export const shiftTextFor = (base: string, startText: string): string | null => {
  const resolved = resolveStartInput(startText, base);
  if (!resolved) return null;
  const days = daysBetween(resolved, base);
  return days === 0 ? '' : String(days);
};

/** 開始日と期日の間の期間（暦の日数、両端を含む）。どちらかがない・期日が開始日より前なら null */
export const durationOf = (start: string | null, due: string | null): number | null => {
  if (!start || !due) return null;
  const days = daysBetween(due, start) + 1;
  return days >= 1 ? days : null;
};

/** 開始日から期間（暦の日数）を数えた最終日 = Redmine の期日 */
export const dueFromPeriod = (start: string, duration: number) => shiftDate(start, duration - 1);

export interface PeriodInitial {
  start: string | null;
  due: string | null;
}

export interface PeriodForm {
  startText: string;
  shiftText: string;
  durationText: string;
}

export type PeriodResult =
  | { ok: true; start: string | null; due: string | null; touched: boolean }
  | { ok: false; field: 'start' | 'shift' | 'duration'; message: string };

/** 画面を開いたときの欄の文字 */
export const initialPeriodForm = (initial: PeriodInitial): PeriodForm => ({
  startText: initial.start ?? '',
  shiftText: '',
  durationText: String(durationOf(initial.start, initial.due) ?? ''),
});

/** 期間の欄を読む（空は null、読めなければ undefined） */
const durationValue = (text: string): number | null | undefined => {
  const normalized = normalizeNumberInput(text.trim());
  if (normalized === '') return null;
  if (!/^\d+$/.test(normalized)) return undefined;
  const value = Number(normalized);
  return value >= 1 && value <= MAX_DURATION ? value : undefined;
};

/**
 * 欄の文字から、Redmine に書く開始日・期日を決める。
 * 開始日・期間の欄を開いたときから変えていなければ touched: false で、今の値のまま（書かない。開始日がなく期日だけある
 * チケットは期間で表せないので、触らなければ期日を変えない）。
 * today は、開始日のないチケットで月日だけを入れたときの年の決め方に使う
 */
export const readPeriod = (initial: PeriodInitial, form: PeriodForm, today: string = initial.start ?? isoOfDayNumber(Math.floor(Date.now() / DAY_MS))): PeriodResult => {
  const base = initial.start ?? today;
  if (form.shiftText.trim() !== '' && shiftDaysOf(form.shiftText) === null) {
    return { ok: false, field: 'shift', message: SHIFT_INPUT_ERROR };
  }
  const startText = form.startText.trim();
  const start = startText === '' ? null : resolveStartInput(startText, base);
  if (startText !== '' && !start) return { ok: false, field: 'start', message: START_INPUT_ERROR };
  const duration = durationValue(form.durationText);
  if (duration === undefined) return { ok: false, field: 'duration', message: DURATION_INPUT_ERROR };
  if (duration !== null && !start) return { ok: false, field: 'duration', message: DURATION_NEEDS_START };

  const first = initialPeriodForm(initial);
  const touched = start !== (initial.start ?? null) || normalizeNumberInput(form.durationText.trim()) !== first.durationText;
  if (!touched) return { ok: true, start: initial.start, due: initial.due, touched: false };
  return { ok: true, start, due: start && duration !== null ? dueFromPeriod(start, duration) : null, touched: true };
};
