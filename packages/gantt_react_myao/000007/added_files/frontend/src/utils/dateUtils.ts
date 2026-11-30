/**
 * 日付操作ユーティリティ
 */

/**
 * YYYY-MM-DD HH:mm:ss 形式等の日付文字列から「年月日（YYYY-MM-DD）」を取り出す
 * @param date 日付文字列
 * @returns 年月日の文字列（例: '2026-03-14'）
 */
export function formatDateToYMD(date: string | Date | null | undefined): string {
  if (!date) return '';

  if (date instanceof Date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  if (typeof date !== 'string') return String(date);

  // YYYY-MM-DD 形式から YYYY-MM-DD を抽出（時刻部分は無視）
  const match = date.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match && match[1]) {
    return match[1];
  }

  // マッチしない場合は元の文字列を返す
  return date;
}

/** タスクの日付文字列（YYYY-MM-DD HH:mm:ss）を Date にする。Safari 対策で空白を T にする。読めなければ null */
export function parseTaskDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** その日の 0 時（ローカル時刻） */
export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** 暦の日数を足す（時刻はそのまま。夏時間をまたいでも同じ時刻になる） */
export function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}
