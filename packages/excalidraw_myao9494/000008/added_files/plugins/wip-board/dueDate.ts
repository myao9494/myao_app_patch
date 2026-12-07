/**
 * 付箋の期日（`期日: 12/10(木)` の行）の読み書き
 *
 * - 書く形: 月/日 と曜日。月/日 だけで読み直して同じ日になるとき（今日から半年以内）だけ年を省き、そうでなければ年を付ける
 * - 読む形: 月/日・年/月/日・年-月-日・○月○日（曜日の括弧と全角の数字は無視）。空なら期日なし
 * - 年のない 月/日 は今日にいちばん近い年。前回そろえた期日（hint）と月日が同じなら、その年のまま
 *   （書いてから半年たって年の推測が変わっても、勝手に期日を書き戻さない）
 * 日付は YYYY-MM-DD の文字（Redmine の due_date と同じ）。Excalidraw に依存しない
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = '日月火水木金土';

const pad = (n: number) => String(n).padStart(2, '0');
const isoOf = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`;
const partsOf = (date: string) => date.split('-').map(Number) as [number, number, number];
const dayNumber = (date: string) => {
  const [y, m, d] = partsOf(date);
  return Date.UTC(y, m - 1, d) / DAY_MS;
};

/** この PC の日付（YYYY-MM-DD） */
export const localDateString = (now: number = Date.now()) => {
  const date = new Date(now);
  return isoOf(date.getFullYear(), date.getMonth() + 1, date.getDate());
};

const isValid = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

/** 年のない 月/日 の年: 今日にいちばん近い年 */
const nearestYear = (month: number, day: number, today: string) => {
  const year = partsOf(today)[0];
  const candidates = [year - 1, year, year + 1].filter((y) => isValid(y, month, day));
  return candidates.reduce((best, y) =>
    Math.abs(dayNumber(isoOf(y, month, day)) - dayNumber(today)) < Math.abs(dayNumber(isoOf(best, month, day)) - dayNumber(today))
      ? y
      : best,
  );
};

const toHalfWidth = (value: string) => value.replace(/[０-９／－]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

export type ParsedDue = { ok: true; date: string | null } | { ok: false };

/** 書いた期日を YYYY-MM-DD にする（空なら null、読めなければ ok: false） */
export const parseDue = (value: string, today: string, hint?: string | null): ParsedDue => {
  const text = toHalfWidth(value)
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/\s/g, '');
  if (!text) return { ok: true, date: null };
  const full = text.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  const short = text.match(/^(\d{1,2})\/(\d{1,2})$/) ?? text.match(/^(\d{1,2})月(\d{1,2})日?$/);
  let year: number;
  let month: number;
  let day: number;
  if (full) {
    [year, month, day] = [Number(full[1]), Number(full[2]), Number(full[3])];
  } else if (short) {
    [month, day] = [Number(short[1]), Number(short[2])];
    if (!isValid(2000, month, day)) return { ok: false }; // 2000 年はうるう年なので 2/29 も通す
    const [hy, hm, hd] = hint ? partsOf(hint) : [0, 0, 0];
    year = hint && hm === month && hd === day ? hy : nearestYear(month, day, today);
  } else {
    return { ok: false };
  }
  return isValid(year, month, day) ? { ok: true, date: isoOf(year, month, day) } : { ok: false };
};

/** 付箋に書く形（`12/10(木)`、半年より先・前なら `2027/7/1(木)`） */
export const formatDue = (date: string, today: string) => {
  const [year, month, day] = partsOf(date);
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  const short = nearestYear(month, day, today) === year;
  return `${short ? '' : `${year}/`}${month}/${day}(${weekday})`;
};
