/**
 * グリッド（Univer）のセルデータの生成と、編集値の変換。Univer 本体には依存しない純粋な処理。
 * 行とデータの対応: 1行目はヘッダー、N行目（0始まりで N）が rows[N-1] / links[N-1]。
 * Tasks シートの行は場所（gridRows.ts）。"occ:" で始まる列は、その行の親子の関係の値。
 */
import type { Task, Link, GridDiffItem } from '../../types/gantt';
import { formatDateToYMD } from '../../utils/dateUtils';
import {
  DATE_FIELDS,
  LINK_COLUMN_DEFINITIONS,
  OCCURRENCE_FIELD_PREFIX,
  TASK_COLUMN_DEFINITIONS,
  TEXT_FIELDS,
  type ColumnDefinition,
} from './gridColumns';
import { parseGridDate } from './gridDates';
import type { GridRow } from './gridRows';
import { buildTaskNamePrefix, stripTaskNamePrefix } from './gridTaskName';

type DiffFieldMap = Map<number, Map<string, GridDiffItem>>;
type CellStyle = Record<string, unknown>;
export type CellData = Record<number, { v: string | number; s?: CellStyle }>;
export type SheetCellData = Record<number, CellData>;

const HORIZONTAL_ALIGN_CENTER = 2;
// Tasksシートで中央揃えにする列（開始日〜文字色）
const CENTERED_TASK_COLUMNS = { first: 2, last: 11 };
const BORDER_LINE = { s: 1, cl: { rgb: '#888888' } };
/** 罫線スタイル（通常セル用） */
const borderStyle: CellStyle = {
  bd: { t: BORDER_LINE, b: BORDER_LINE, l: BORDER_LINE, r: BORDER_LINE },
};
/** 差分ハイライト用（ライト: 黄色背景 / ダーク: 暗い黄色背景） */
const diffStyleLight: CellStyle = { ...borderStyle, bg: { rgb: '#FFF3CD' } };
const diffStyleDark: CellStyle = { ...borderStyle, bg: { rgb: '#5C4B00' } };
/** Excel の「文字列」と同じ書式。付けないと Univer が「12/24」や「001」「30%」を日付や別の数に変えてしまう */
const TEXT_FORMAT: CellStyle = { n: { pattern: '@' } };
const keepsTypedText = (field: string) => TEXT_FIELDS.has(field) || field === 'progress';

/** 列ごとのスタイル（「文字列」の書式と中央揃えを、罫線・差分の背景色に足す） */
function columnStyles(columns: ColumnDefinition[], baseStyle: CellStyle, isCentered: (columnIndex: number) => boolean): CellStyle[] {
  return columns.map((column, index) => ({
    ...baseStyle,
    ...(keepsTypedText(column.field) ? TEXT_FORMAT : {}),
    ...(isCentered(index) ? { ht: HORIZONTAL_ALIGN_CENTER } : {}),
  }));
}

function buildDiffFieldMap(diffs: GridDiffItem[], table: GridDiffItem['table']): DiffFieldMap {
  const fieldMap: DiffFieldMap = new Map();
  for (const diff of diffs) {
    if (diff.table !== table) continue;
    let itemMap = fieldMap.get(diff.id);
    if (!itemMap) {
      itemMap = new Map();
      fieldMap.set(diff.id, itemMap);
    }
    itemMap.set(diff.field, diff);
  }
  return fieldMap;
}

/** ヘッダー行（カラム名、罫線、中央揃え）のセルデータを生成する */
export function createHeaderRow(columns: ColumnDefinition[]): CellData {
  const cellData: CellData = {};
  columns.forEach((column, index) => {
    cellData[index] = { v: column.name, s: { ...borderStyle, ht: HORIZONTAL_ALIGN_CENTER } };
  });
  return cellData;
}

export function columnWidths(columns: ColumnDefinition[]): Record<number, { w: number }> {
  return Object.fromEntries(columns.map((column, index) => [index, { w: column.width }]));
}

/**
 * タスクのセルに表示する値を返す。
 * ステージングに差分がある場合は、本データではなくステージングの値（diffCurrent）を表示する。
 */
function taskCellValue(task: Task, field: string, diffCurrent: string | null | undefined): string | number {
  const rawValue = (task as unknown as Record<string, unknown>)[field];
  const fallback = rawValue != null ? String(rawValue) : '';

  switch (field) {
    case 'text':
      // タスクはツリー順で渡される。階層の深さ分のインデントと種類アイコンを付けて表示する
      return buildTaskNamePrefix(task) + (diffCurrent ?? task.text ?? '');
    case 'progress':
      // 内部値 0.0〜1.0 を 0〜100(%) で表示する
      return Math.round((diffCurrent != null ? Number(diffCurrent) : (task.progress || 0)) * 100);
    case 'start_date':
    case 'end_date':
      // 時刻は省き、年月日だけを表示する
      return formatDateToYMD(diffCurrent ?? fallback);
    default:
      return diffCurrent ?? fallback;
  }
}

/** その行の場所（親子の関係）の列の値。最上位の行（親子の関係がない）は空 */
function occurrenceCellValue(row: GridRow, field: string, diffCurrent: string | null | undefined): string | number {
  if (field === 'parent_id') return row.parentId || '';
  if (!row.occurrence) return '';
  if (diffCurrent !== undefined) return diffCurrent ?? '';
  const value = (row.occurrence as unknown as Record<string, unknown>)[field];
  return value != null ? String(value) : '';
}

/** 場所の行から行データを生成する（全カラム対応・差分ハイライト・インデント） */
export function createRowsFromGridRows(gridRows: GridRow[], diffs: GridDiffItem[], isDark: boolean): SheetCellData {
  const rows: SheetCellData = {};
  const diffMap = buildDiffFieldMap(diffs, 'tasks');
  const occurrenceDiffMap = buildDiffFieldMap(diffs, 'occurrences');
  const isCentered = (index: number) => index >= CENTERED_TASK_COLUMNS.first && index <= CENTERED_TASK_COLUMNS.last;
  const styles = columnStyles(TASK_COLUMN_DEFINITIONS, borderStyle, isCentered);
  const diffStyles = columnStyles(TASK_COLUMN_DEFINITIONS, isDark ? diffStyleDark : diffStyleLight, isCentered);

  gridRows.forEach((row, rowIndex) => {
    const cellData: CellData = {};
    const taskDiffs = diffMap.get(row.task.id);
    const occurrenceDiffs = row.occurrence ? occurrenceDiffMap.get(row.occurrence.id) : undefined;

    TASK_COLUMN_DEFINITIONS.forEach((column, columnIndex) => {
      const isOccurrenceColumn = column.field.startsWith(OCCURRENCE_FIELD_PREFIX);
      const field = isOccurrenceColumn ? column.field.slice(OCCURRENCE_FIELD_PREFIX.length) : column.field;
      const diff = isOccurrenceColumn ? occurrenceDiffs?.get(field) : taskDiffs?.get(field);

      cellData[columnIndex] = {
        v: isOccurrenceColumn ? occurrenceCellValue(row, field, diff?.current) : taskCellValue(row.task, field, diff?.current),
        s: (diff ? diffStyles : styles)[columnIndex],
      };
    });

    rows[rowIndex + 1] = cellData;
  });

  return rows;
}

/** リンクデータから行データを生成する（差分ハイライト対応） */
export function createRowsFromLinks(links: Link[], diffs: GridDiffItem[], isDark: boolean): SheetCellData {
  const rows: SheetCellData = {};
  const diffMap = buildDiffFieldMap(diffs, 'links');
  const styles = columnStyles(LINK_COLUMN_DEFINITIONS, borderStyle, () => false);
  const diffStyles = columnStyles(LINK_COLUMN_DEFINITIONS, isDark ? diffStyleDark : diffStyleLight, () => false);

  links.forEach((link, rowIndex) => {
    const cellData: CellData = {};
    const linkDiffs = diffMap.get(link.id);

    LINK_COLUMN_DEFINITIONS.forEach((column, columnIndex) => {
      const diff = linkDiffs?.get(column.field);
      const original = column.field === 'type'
        ? (link.type || 0)
        : (link as unknown as Record<string, number>)[column.field];
      cellData[columnIndex] = {
        v: diff?.current ?? original,
        s: (diff ? diffStyles : styles)[columnIndex],
      };
    });

    rows[rowIndex + 1] = cellData;
  });

  return rows;
}

/**
 * 編集されたセルの値を、ステージング更新APIへ送る値に変換する。
 * - 空文字は null（バックエンドのバリデーションエラー回避。必須項目の null はバックエンドが無視する）
 * - タスク名は表示用の装飾（インデント・アイコン）を取り除く
 * - 日付は 'YYYY-MM-DD 00:00:00' にする。今と同じ日なら、時刻も含めて今の値のままにする。
 *   日付として読めなければ undefined（保存しない）
 * - 文字の列は、数だけの値も文字にする
 * - 進捗率は 0〜100(%) を 0.0〜1.0 にする（「30%」も受け取る）
 * - 場所の列（番号・メモ）は文字列にする（空なら空文字 = 「なし」）
 */
export function toStagingValue(field: string, cellValue: unknown, item: Task | Link): unknown {
  if (field.startsWith(OCCURRENCE_FIELD_PREFIX)) {
    return cellValue == null ? '' : String(cellValue).trim();
  }
  const value = cellValue == null || cellValue === '' ? null : cellValue;

  if (field === 'progress') {
    const percent = Number(String(value ?? 0).replace(/%\s*$/, ''));
    return Number.isNaN(percent) ? value : percent / 100;
  }
  if (value === null) return null;

  if (field === 'text') return stripTaskNamePrefix(String(value), item as Task);
  if (DATE_FIELDS.has(field)) {
    const date = parseGridDate(value);
    if (!date) return undefined;
    const currentValue = (item as Task)[field as 'start_date' | 'end_date'];
    return formatDateToYMD(currentValue) === date ? currentValue : `${date} 00:00:00`;
  }
  return TEXT_FIELDS.has(field) ? String(value) : value;
}
