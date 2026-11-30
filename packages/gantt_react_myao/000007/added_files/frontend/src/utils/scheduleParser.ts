
import { formatDateToYMD } from './dateUtils';

export interface ScheduleEvent {
  date: Date;
  text: string;
  sourceIndex?: number;
}

/**
 * task_schedule のテキストから日付と内容をパースして配列にして返す
 * 期待されるフォーマット: "YYYY-MM-DD テキスト"
 * 各行ごとに処理し、不正な行は無視される
 */
export function parseSchedule(taskScheduleText: string): ScheduleEvent[] {
  if (!taskScheduleText) return [];

  const lines = taskScheduleText.split('\n');
  const events: ScheduleEvent[] = [];

  // YYYY-MM-DD の後に空白文字列があり、その後任意のテキストが続くパターン
  const regex = /^(\d{4}-\d{2}-\d{2})\s+(.+)$/;

  for (const line of lines) {
    const trimmedLine = line.trim();
    if (!trimmedLine) continue;

    const match = trimmedLine.match(regex);
    if (match) {
      const dateStr = match[1];
      const text = match[2];

      const parts = dateStr.split('-');
      if (parts.length === 3) {
        const year = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10) - 1; // 0-indexed
        const day = parseInt(parts[2], 10);

        const date = new Date(year, month, day);
        if (!isNaN(date.getTime())) {
          events.push({ date, text, sourceIndex: events.length });
        }
      }
    }
  }

  return events;
}

/**
 * 指定された日付とテキストをタスクスケジュール文字列に追加・更新する
 * 既に同じ日付が存在する場合は、カンマ区切りで追記する。
 * 存在しない場合は新しい行として追加し、日付順にソートして返す。
 */
export function addOrUpdateSchedule(currentSchedule: string, newDateStr: string, newText: string): string {
  if (!currentSchedule) {
    return `${newDateStr} ${newText}`;
  }

  const events = parseSchedule(currentSchedule);
  let updated = false;

  // 既存の同じ日付があれば追記
  for (const event of events) {
    const formattedDate = formatDateToYMD(event.date);
    if (formattedDate === newDateStr) {
      event.text = `${event.text}, ${newText}`;
      updated = true;
      break;
    }
  }

  // なければ新規追加
  if (!updated) {
    const parts = newDateStr.split('-');
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10) - 1;
    const day = parseInt(parts[2], 10);
    events.push({ date: new Date(year, month, day), text: newText });
  }

  // 日付順にソート
  events.sort((a, b) => a.date.getTime() - b.date.getTime());

  // テキストに戻す
  return serializeSchedule(events);
}

function serializeSchedule(events: ScheduleEvent[]): string {
  return events.map(event => `${formatDateToYMD(event.date)} ${event.text}`).join('\n');
}

function parseDateString(dateStr: string): Date | null {
  const parts = dateStr.split('-');
  if (parts.length !== 3) return null;

  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10) - 1;
  const day = parseInt(parts[2], 10);
  const date = new Date(year, month, day);
  if (isNaN(date.getTime())) return null;
  return date;
}

export function updateScheduleAtIndex(
  currentSchedule: string,
  sourceIndex: number,
  newDateStr: string,
  newText: string
): string {
  const events = parseSchedule(currentSchedule);
  const target = events.find((event) => event.sourceIndex === sourceIndex);
  const newDate = parseDateString(newDateStr);

  if (!target || !newDate) {
    return currentSchedule;
  }

  target.date = newDate;
  target.text = newText;
  events.sort((a, b) => a.date.getTime() - b.date.getTime());
  return serializeSchedule(events);
}

export function removeScheduleAtIndex(currentSchedule: string, sourceIndex: number): string {
  const events = parseSchedule(currentSchedule);
  return serializeSchedule(events.filter((event) => event.sourceIndex !== sourceIndex));
}

export function moveScheduleAtIndex(currentSchedule: string, sourceIndex: number, newDateStr: string): string {
  const events = parseSchedule(currentSchedule);
  const target = events.find((event) => event.sourceIndex === sourceIndex);
  const newDate = parseDateString(newDateStr);

  if (!target || !newDate) {
    return currentSchedule;
  }

  target.date = newDate;
  events.sort((a, b) => a.date.getTime() - b.date.getTime());
  return serializeSchedule(events);
}

export function getScheduleAtIndex(currentSchedule: string, sourceIndex: number): ScheduleEvent | null {
  return parseSchedule(currentSchedule).find((event) => event.sourceIndex === sourceIndex) ?? null;
}
