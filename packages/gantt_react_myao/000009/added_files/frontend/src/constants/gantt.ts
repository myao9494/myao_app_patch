import type { TaskFilter } from '../types/gantt';
import { formatDateToYMD } from '../utils/dateUtils';

/** フィルターの初期値（起動時と「フィルターをリセット」で使う）。既定では今日以前のタスクだけを表示する */
export const DEFAULT_TASK_FILTER: TaskFilter = {
  searchText: '',
  searchProject: '',
  showCompleted: false,
  showDoneSteps: false,
  showType: 'all',
  pinnedMode: 'all',
  owner: '',
  periodMode: 'before_today',
  attention: 'all',
  dateRangeStart: 0,
  dateRangeEnd: 0,
};

// オーナーはバックエンドの owners テーブルにあり、画面から増やせる（utils/ownerStore.ts）

/** 工程行の種別。子タスク（工程）を1つの行に並べて管理する親タスク */
/** 左側のタスクリストの文字の大きさ(px。表示サイズ 100% のとき)。ハンバーガーメニューで変える */
export const DEFAULT_LIST_FONT_SIZE = 12;
export const MIN_LIST_FONT_SIZE = 9;
export const MAX_LIST_FONT_SIZE = 16;

export const PROCESS_ROW_KIND = 4;

/**
 * タスク種別選択肢。工程行（4）は選ばない: 工程（子）を持つタスクは工程行に、工程がなくなるとタスクに、
 * バックエンドが保存のたびに自動で合わせる（backend/models.py の _sync_process_row_kinds）
 */
export const KIND_TASKS = [
  { key: '1', label: 'task' },
  { key: '2', label: 'pro' },
  { key: '3', label: 'MS' },
] as const;

/** カラー選択肢 */
export const COLOR_OPTIONS = [
  { key: '', label: 'Default' },
  { key: '#4B008270', label: 'Indigo' },
  { key: '#FFFFF070', label: 'Ivory' },
  { key: '#F0E68C70', label: 'Khaki' },
  { key: '#B0C4DE70', label: 'LightSteelBlue' },
  { key: '#32CD3270', label: 'LimeGreen' },
  { key: '#7B68EE70', label: 'MediumSlateBlue' },
  { key: '#FFA50070', label: 'Orange' },
  { key: '#FF450070', label: 'OrangeRed' },
] as const;

/** タスク種別からCSSクラス名を取得 */
export function getTaskKindClass(kindTask: number | string): string {
  switch (String(kindTask)) {
    case '1':
      return 'task';
    case '2':
      return 'pro';
    case '3':
      return 'ms';
    case '4':
      return 'pro process-row';
    default:
      return 'task';
  }
}

/** 日付フォーマット (YYYY-MM-DD 00:00:00) */
export function formatDateString(date: Date): string {
  return `${formatDateToYMD(date)} 00:00:00`;
}
