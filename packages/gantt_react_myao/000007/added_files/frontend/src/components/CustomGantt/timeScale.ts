/**
 * 自作ガントチャートの時間目盛り。
 *
 * 日付は「表示範囲の開始日から何日目か」に直し、1日あたりのピクセル数を掛けて横位置にする（等間隔）。
 * 日付はローカル時刻で扱い、夏時間などで1日が24時間でない日があってもずれないよう、
 * 年月日を UTC の日数に置き換えてから差を取る。
 * ズームの段（日・月・四半期・年）ごとに、目盛りの段（上下2段）と1日の幅を決める（ZOOM_LEVELS）。
 */
import { addDays, startOfDay } from '../../utils/dateUtils';

/** タイムスケール（ツールバーの 日 / 月 / 四 / 年） */
export type TimeScale = 'day' | 'month' | 'quarter' | 'year';

/** 表示倍率 100% のときの行の高さとバーの高さ（px） */
export const BASE_ROW_HEIGHT = 27;
export const BASE_BAR_HEIGHT = 18;

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** 目盛りの1マス */
export interface ScaleCell {
  key: string;
  label: string;
  x: number;
  width: number;
}

type ScaleUnit = 'year' | 'month' | 'week' | 'day';
type CellLabel = (date: Date) => string;

interface ZoomLevel {
  /** 1日あたりのピクセル数（表示倍率 100% のとき） */
  pxPerDay: number;
  /** 目盛りの段（上から順） */
  rows: { unit: ScaleUnit; label: CellLabel }[];
}

const monthYearLabel: CellLabel = (date) => `${MONTH_NAMES[date.getMonth()]}, ${date.getFullYear()}`;
const monthLabel: CellLabel = (date) => MONTH_NAMES[date.getMonth()];
const yearLabel: CellLabel = (date) => String(date.getFullYear());
const dayNumberLabel: CellLabel = (date) => String(date.getDate());
const weekdayLabel: CellLabel = (date) => WEEKDAY_NAMES[date.getDay()];
const weekLabel: CellLabel = (date) => `#${String(isoWeekNumber(date)).padStart(2, '0')}`;

const ZOOM_LEVELS: Record<TimeScale, ZoomLevel> = {
  day: {
    pxPerDay: 80,
    rows: [
      { unit: 'month', label: monthYearLabel },
      { unit: 'day', label: (date) => `${date.getDate()} ${WEEKDAY_NAMES[date.getDay()]}` },
    ],
  },
  month: {
    pxPerDay: 30,
    rows: [
      { unit: 'month', label: monthYearLabel },
      { unit: 'day', label: dayNumberLabel },
      { unit: 'day', label: weekdayLabel },
    ],
  },
  quarter: {
    pxPerDay: 26 / 7, // 1週 26px
    rows: [
      { unit: 'year', label: yearLabel },
      { unit: 'month', label: monthLabel },
      { unit: 'week', label: weekLabel },
    ],
  },
  year: {
    pxPerDay: 60 / 30.4375, // 1か月 約60px
    rows: [
      { unit: 'year', label: yearLabel },
      { unit: 'month', label: monthLabel },
    ],
  },
};

/** 日付の年月日だけを、UTC の通算日数にする（時刻は日の割合として足す） */
function toDayNumber(date: Date): number {
  const dayStart = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const timeOfDay =
    (date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds()) * 1000 + date.getMilliseconds();
  return dayStart / ONE_DAY_MS + timeOfDay / ONE_DAY_MS;
}

/** ISO 8601 の週番号（月曜始まり。1月4日を含む週が第1週） */
export function isoWeekNumber(date: Date): number {
  const target = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const weekday = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - weekday); // その週の木曜日
  const yearStart = Date.UTC(target.getUTCFullYear(), 0, 1);
  return Math.ceil(((target.getTime() - yearStart) / ONE_DAY_MS + 1) / 7);
}

/** date を含む単位の開始日 */
function unitStart(date: Date, unit: ScaleUnit): Date {
  switch (unit) {
    case 'year':
      return new Date(date.getFullYear(), 0, 1);
    case 'month':
      return new Date(date.getFullYear(), date.getMonth(), 1);
    case 'week': {
      const weekday = (date.getDay() + 6) % 7; // 月曜を0にする
      return addDays(startOfDay(date), -weekday);
    }
    default:
      return startOfDay(date);
  }
}

function nextUnitStart(date: Date, unit: ScaleUnit): Date {
  switch (unit) {
    case 'year':
      return new Date(date.getFullYear() + 1, 0, 1);
    case 'month':
      return new Date(date.getFullYear(), date.getMonth() + 1, 1);
    case 'week':
      return addDays(date, 7);
    default:
      return addDays(date, 1);
  }
}

export class TimelineScale {
  readonly start: Date;
  readonly end: Date;
  readonly pxPerDay: number;
  readonly width: number;
  /** 目盛りの段（上から順）。各段のマスは表示範囲の端で切ってある */
  readonly headerRows: ScaleCell[][];
  private readonly startDayNumber: number;

  constructor(timeScale: TimeScale, start: Date, end: Date, zoom = 1) {
    const level = ZOOM_LEVELS[timeScale] ?? ZOOM_LEVELS.month;
    this.start = startOfDay(start);
    this.end = startOfDay(end);
    this.pxPerDay = level.pxPerDay * zoom;
    this.startDayNumber = toDayNumber(this.start);
    this.width = Math.max(0, this.dateToX(this.end));
    this.headerRows = level.rows.map((row) => this.buildCells(row.unit, row.label));
  }

  dateToX(date: Date): number {
    return (toDayNumber(date) - this.startDayNumber) * this.pxPerDay;
  }

  /** 横位置の日付（その日の0時。範囲の外は範囲の端に寄せない） */
  xToDate(x: number): Date {
    return addDays(this.start, Math.floor(x / this.pxPerDay));
  }

  /** 表示範囲の各日（[fromX, toX] にかかる日だけ） */
  daysInRange(fromX: number, toX: number): Date[] {
    const first = Math.max(0, Math.floor(fromX / this.pxPerDay));
    const last = Math.min(Math.ceil(this.width / this.pxPerDay), Math.ceil(toX / this.pxPerDay));
    const days: Date[] = [];
    for (let index = first; index < last; index += 1) {
      days.push(addDays(this.start, index));
    }
    return days;
  }

  /** 一番下の段（縦の区切り線を引くマス） */
  get bottomRow(): ScaleCell[] {
    return this.headerRows[this.headerRows.length - 1] ?? [];
  }

  private buildCells(unit: ScaleUnit, label: CellLabel): ScaleCell[] {
    const cells: ScaleCell[] = [];
    for (let cellStart = unitStart(this.start, unit); cellStart < this.end; cellStart = nextUnitStart(cellStart, unit)) {
      const cellEnd = nextUnitStart(cellStart, unit);
      const x = Math.max(0, this.dateToX(cellStart));
      const right = Math.min(this.width, this.dateToX(cellEnd));
      cells.push({ key: `${unit}-${cellStart.getTime()}`, label: label(cellStart), x, width: right - x });
    }
    return cells;
  }
}

/** 表示範囲（今日の1年前〜1年後） */
export function defaultDisplayRange(today: Date): { start: Date; end: Date } {
  const start = startOfDay(today);
  start.setFullYear(start.getFullYear() - 1);
  const end = startOfDay(today);
  end.setFullYear(end.getFullYear() + 1);
  return { start, end };
}

/** x の昇順に並んだマスから、[fromX, toX] にかかるものだけを返す */
export function cellsInRange(cells: readonly ScaleCell[], fromX: number, toX: number): ScaleCell[] {
  let low = 0;
  let high = cells.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (cells[mid].x + cells[mid].width < fromX) low = mid + 1;
    else high = mid;
  }
  const result: ScaleCell[] = [];
  for (let index = low; index < cells.length && cells[index].x <= toX; index += 1) {
    result.push(cells[index]);
  }
  return result;
}
