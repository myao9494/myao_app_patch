/**
 * 保存した絞り込み（ツールバーの「★」）の、おすすめの初期値と比べ方。
 */
import { DEFAULT_TASK_FILTER } from '../constants/gantt';
import type { TaskFilter } from '../types/gantt';
import { getOwnerLabel } from './ownerStore';

export interface FilterPreset {
  name: string;
  filter: TaskFilter;
}

/** おすすめの絞り込み（初めて使うときに入れておく） */
export function defaultFilterPresets(): FilterPreset[] {
  return [
    // 今日やる自分の工程だけを見たいので、完了した工程は数えない（完了工程表示はオフ）
    { name: '今日の自分', filter: { ...DEFAULT_TASK_FILTER, owner: getOwnerLabel(0), showDoneSteps: false } },
    { name: '遅れ', filter: { ...DEFAULT_TASK_FILTER, periodMode: 'all', attention: 'overdue' } },
    { name: '人待ち', filter: { ...DEFAULT_TASK_FILTER, periodMode: 'all', attention: 'waiting' } },
    { name: '全部', filter: { ...DEFAULT_TASK_FILTER, showCompleted: true, showDoneSteps: true, periodMode: 'all' } },
  ];
}

/** 絞り込みが同じか（省略された項目は既定の値とみなす） */
export function sameFilter(a: TaskFilter, b: TaskFilter): boolean {
  const left: Record<string, unknown> = { ...DEFAULT_TASK_FILTER, ...a };
  const right: Record<string, unknown> = { ...DEFAULT_TASK_FILTER, ...b };
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every((key) => (left[key] ?? '') === (right[key] ?? ''));
}
