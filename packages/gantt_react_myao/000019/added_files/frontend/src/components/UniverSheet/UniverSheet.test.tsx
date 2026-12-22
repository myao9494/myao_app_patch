/**
 * @vitest-environment jsdom
 * グリッドのセルを編集したときの保存（Univer 本体は偽物に差し替え、値が変わった知らせだけを送る）
 **/
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../../types/gantt';
import * as api from '../../services/api';
import { notify } from '../../utils/dialogs';
import { TASK_COLUMN_DEFINITIONS } from './gridColumns';
import { UniverSheet } from './UniverSheet';

type ValueChangedHandler = (params: { effectedRanges: { getRange: () => object }[] }) => Promise<void>;

/** 偽のシート。セルの値と、値が変わったときに呼ばれる処理を持つ */
const sheet = vi.hoisted(() => ({
  cells: new Map<string, unknown>(),
  onValueChanged: undefined as unknown,
}));

vi.mock('@univerjs/presets', () => ({
  LocaleType: { JA_JP: 'jaJP' },
  createUniver: () => {
    const activeSheet = {
      getSheetName: () => 'Tasks',
      getRange: (row: number, column: number) => ({ getValue: () => sheet.cells.get(`${row},${column}`) }),
    };
    return {
      univer: { dispose: () => {} },
      univerAPI: {
        Event: { SheetValueChanged: 'value', SelectionChanged: 'selection', LifeCycleChanged: 'life' },
        createWorkbook: () => {},
        getActiveWorkbook: () => ({ getActiveSheet: () => activeSheet }),
        addEvent: (event: string, handler: unknown) => {
          if (event === 'value') sheet.onValueChanged = handler;
          return { dispose: () => {} };
        },
      },
    };
  },
}));
vi.mock('@univerjs/preset-sheets-core', () => ({ UniverSheetsCorePreset: () => ({}) }));
vi.mock('@univerjs/preset-sheets-filter', () => ({ UniverSheetsFilterPreset: () => ({}) }));
vi.mock('@univerjs/preset-sheets-core/locales/ja-JP', () => ({ default: {} }));
vi.mock('@univerjs/preset-sheets-filter/locales/ja-JP', () => ({ default: {} }));
vi.mock('../../contexts/useTheme', () => ({ useTheme: () => ({ darkMode: false }) }));
vi.mock('../../services/api');
vi.mock('../../utils/dialogs');

const task = {
  id: 7, text: 'Task 7', start_date: '2026-03-10 00:00:00', end_date: '2026-03-13 00:00:00',
  duration: 3, progress: 0, parent: 0, kind_task: 1, owner_id: 0, sortorder: 0,
} as Task;
const columnOf = (field: string) => TASK_COLUMN_DEFINITIONS.findIndex((column) => column.field === field);

/** 1 件のタスクを出したグリッドで、その行のセルに値を打ち込む（隣り合う列はまとめて貼り付けたのと同じ） */
async function editCells(values: Record<string, unknown>, onDiffRefresh = vi.fn()) {
  render(
    <UniverSheet
      visible
      rows={[{ task, occurrence: null, parentId: 0 }]}
      links={[]}
      diffs={[]}
      onCellSelect={vi.fn()}
      onDiffRefresh={onDiffRefresh}
    />,
  );
  sheet.cells.set('1,0', '7');
  const columns = Object.keys(values).map(columnOf);
  Object.entries(values).forEach(([field, value]) => sheet.cells.set(`1,${columnOf(field)}`, value));
  const range = { startRow: 1, endRow: 1, startColumn: Math.min(...columns), endColumn: Math.max(...columns) };
  await act(() => (sheet.onValueChanged as ValueChangedHandler)({ effectedRanges: [{ getRange: () => range }] }));
  return onDiffRefresh;
}

describe('UniverSheet のセルの編集', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sheet.cells.clear();
    vi.mocked(api.updateGridTask).mockResolvedValue({ success: true, data: { status: 'ok', id: 7 } });
  });
  afterEach(cleanup);

  it('打ち込んだ日付を保存し、何も知らせないこと', async () => {
    const onDiffRefresh = await editCells({ start_date: 46387 });

    expect(api.updateGridTask).toHaveBeenCalledWith(7, { start_date: '2026-12-31 00:00:00' });
    expect(notify).not.toHaveBeenCalled();
    expect(onDiffRefresh).toHaveBeenCalled();
  });

  it('日付として読めない値は保存せずに知らせ、同時に変えたほかの列は保存すること', async () => {
    await editCells({ start_date: 'あした', end_date: '2026-04-01' });

    expect(api.updateGridTask).toHaveBeenCalledWith(7, { end_date: '2026-04-01 00:00:00' });
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('「あした」は日付として読めない'), 'error');
  });

  it('保存を断られたら、理由を添えて知らせること', async () => {
    vi.mocked(api.updateGridTask).mockResolvedValue({ success: false, error: 'Request failed with status code 422' });

    const onDiffRefresh = await editCells({ duration: 'ながい' });

    expect(notify).toHaveBeenCalledWith(expect.stringMatching(/保存できませんでした.*422/), 'error');
    expect(onDiffRefresh).toHaveBeenCalled();
  });
});
