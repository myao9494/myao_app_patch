/**
 * 自作ガントチャートのテストで使う、どのテストでも同じでよい props と、今日の日付の固定。
 */
import { vi } from 'vitest';
import type { CustomGanttProps } from '../CustomGantt';

/** 開け閉めを覚える localStorage のキー（テストのたびに消す） */
export const TEST_OPEN_STATE_KEY = 'test_openState';

/** テストで中身を見ない props（呼ばれても何もしない） */
export function commonGanttProps(): Pick<
  CustomGanttProps,
  | 'links'
  | 'onGridWidthChange'
  | 'stepRowsExpandable'
  | 'openStateStorageKey'
  | 'onFilterChange'
  | 'onAddHoliday'
  | 'onRemoveHoliday'
  | 'obsidianHome'
  | 'externalOpenTaskRequest'
  | 'onExternalOpenHandled'
> {
  return {
    links: [],
    onGridWidthChange: vi.fn(),
    stepRowsExpandable: true,
    openStateStorageKey: TEST_OPEN_STATE_KEY,
    onFilterChange: vi.fn(),
    onAddHoliday: vi.fn(),
    onRemoveHoliday: vi.fn(),
    obsidianHome: '',
    externalOpenTaskRequest: null,
    onExternalOpenHandled: vi.fn(),
  };
}

/** 今日の日付を固定する（Date だけを偽物にする。タイマーは本物のまま） */
export function fixToday(date: Date) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(date);
}

/** テストの前に、覚えた開け閉めを消す */
export function clearOpenState() {
  window.localStorage.removeItem(TEST_OPEN_STATE_KEY);
}
