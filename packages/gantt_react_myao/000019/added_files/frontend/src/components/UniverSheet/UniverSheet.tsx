/**
 * UniverSheet コンポーネント
 * Univer を使用したExcelライクなタスク編集グリッド。
 * - Preset モードで初期化（UniverSheetsCorePreset + UniverSheetsFilterPreset）
 * - 日本語ロケール
 * - シート: Tasks, Links（DBテーブル別）
 * - 差分ハイライト: 変更セルの背景色を変更
 * - ステージングDB更新: セル編集→grid_tasks/grid_linksを更新
 * - セル選択時に差分情報を親に通知
 *
 * 行とデータの対応: 1行目はヘッダー、N行目（0始まりで N）が rows[N-1] / links[N-1]。
 * Tasks シートの行は場所（gridRows.ts）。複数の親を持つタスクは親ごとに行があり、タスクの項目はどの行で変えても
 * 同じタスクを変え、番号とメモ（"occ:" の列）はその行の親子の関係だけを変える。
 */
import { useEffect, useRef } from 'react';
import { createUniver, LocaleType } from '@univerjs/presets';
import { UniverSheetsCorePreset } from '@univerjs/preset-sheets-core';
import { UniverSheetsFilterPreset } from '@univerjs/preset-sheets-filter';
import UniverPresetSheetsCoreJaJP from '@univerjs/preset-sheets-core/locales/ja-JP';
import UniverPresetSheetsFilterJaJP from '@univerjs/preset-sheets-filter/locales/ja-JP';
import { useTheme } from '../../contexts/useTheme';
import { useLatestRef } from '../../hooks/useLatestRef';
import type { Link, GridDiffItem } from '../../types/gantt';
import * as api from '../../services/api';

// Univer CSS をインポート
import '@univerjs/presets/lib/styles/preset-sheets-core.css';
import '@univerjs/presets/lib/styles/preset-sheets-filter.css';

import { LINK_COLUMN_DEFINITIONS, OCCURRENCE_FIELD_PREFIX, READ_ONLY_FIELDS, TASK_COLUMN_DEFINITIONS } from './gridColumns';
import {
  columnWidths,
  createHeaderRow,
  createRowsFromGridRows,
  createRowsFromLinks,
  toStagingValue,
} from './gridCells';
import type { GridRow } from './gridRows';
import './UniverSheet.css';
import { notify } from '../../utils/dialogs';

const TASKS_SHEET_NAME = 'Tasks';
const LINKS_SHEET_NAME = 'Links';
const HEADER_ROW_HEIGHT = 30;
const MIN_ROW_COUNT = 1000;

/** UniverSheet のプロパティ */
/** 作り直しの前後で保つ表示の状態（開いているシート・選択しているセル・スクロール位置） */
interface SheetViewState {
  sheetName: string;
  /** 左上に見えているセル */
  startRow: number;
  startColumn: number;
  /** 選択範囲（なければ null） */
  selection: { row: number; column: number; rows: number; columns: number } | null;
}

interface UniverSheetProps {
  /** 表示/非表示の制御 */
  visible: boolean;
  /** Tasks シートの行（場所ごと） */
  rows: GridRow[];
  /** リンク（依存関係）データ */
  links: Link[];
  /** 差分一覧（ハイライト用） */
  diffs: GridDiffItem[];
  /** セル選択時に差分情報を親に通知するコールバック */
  onCellSelect: (diff: GridDiffItem | null) => void;
  /** グリッドの値変更後に差分を再取得させるコールバック */
  onDiffRefresh: () => void;
}


export function UniverSheet({
  visible,
  rows,
  links,
  diffs,
  onCellSelect,
  onDiffRefresh,
}: UniverSheetProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { darkMode } = useTheme();

  // イベントリスナーから最新の値を参照するための ref
  const onCellSelectRef = useLatestRef(onCellSelect);
  const onDiffRefreshRef = useLatestRef(onDiffRefresh);
  const diffsRef = useLatestRef(diffs);
  // 作り直しても、セルを編集した場所から動かないように表示の状態を覚えておく
  const viewStateRef = useRef<SheetViewState | null>(null);

  // データや差分が変わるたびにシート全体を作り直す（フィルタ結果・差分ハイライトの反映のため）。
  // 作り直す前のシート・選択・スクロール位置は覚えておき、作り直したあとに戻す（編集のたびに A1 へ戻らないように）
  useEffect(() => {
    if (!containerRef.current || !visible) return;

    // Univer インスタンスのDOM競合を防ぐため専用のコンテナを生成する
    const univerContainer = document.createElement('div');
    univerContainer.style.width = '100%';
    univerContainer.style.height = '100%';
    univerContainer.style.position = 'absolute';
    univerContainer.style.top = '0';
    univerContainer.style.left = '0';
    containerRef.current.appendChild(univerContainer);

    const { univer, univerAPI } = createUniver({
      locale: LocaleType.JA_JP,
      locales: {
        [LocaleType.JA_JP]: {
          ...UniverPresetSheetsCoreJaJP,
          ...UniverPresetSheetsFilterJaJP,
        },
      },
      darkMode: darkMode,
      presets: [
        UniverSheetsCorePreset({
          container: univerContainer,
          // 進捗率などの「文字列」書式のセルに、数を文字で入れている印（緑の三角と吹き出し）を出さない
          disableTextFormatMark: true,
          disableTextFormatAlert: true,
        }),
        UniverSheetsFilterPreset(),
      ],
    });

    univerAPI.createWorkbook({
      id: 'gantt-task-sheet',
      appVersion: '1.0.0',
      name: 'Task Management',
      sheets: {
        'sheet-01': {
          id: 'sheet-01',
          name: TASKS_SHEET_NAME,
          rowCount: Math.max(rows.length + 1, MIN_ROW_COUNT),
          columnCount: TASK_COLUMN_DEFINITIONS.length,
          cellData: {
            0: createHeaderRow(TASK_COLUMN_DEFINITIONS),
            ...createRowsFromGridRows(rows, diffs, darkMode),
          },
          columnData: columnWidths(TASK_COLUMN_DEFINITIONS),
          rowData: { 0: { h: HEADER_ROW_HEIGHT } },
        },
        'sheet-02': {
          id: 'sheet-02',
          name: LINKS_SHEET_NAME,
          rowCount: Math.max(links.length + 1, MIN_ROW_COUNT),
          columnCount: LINK_COLUMN_DEFINITIONS.length,
          cellData: {
            0: createHeaderRow(LINK_COLUMN_DEFINITIONS),
            ...createRowsFromLinks(links, diffs, darkMode),
          },
          columnData: columnWidths(LINK_COLUMN_DEFINITIONS),
          rowData: { 0: { h: HEADER_ROW_HEIGHT } },
        },
      },
      sheetOrder: ['sheet-01', 'sheet-02'],
    });

    // 前の表示の状態に戻す。スクロールは最初の描画が済んでからでないと効かないので、
    // 描画が済んだとき（Rendered）と、すべての準備が済んだとき（Steady）に戻す（2回戻しても同じ）
    const savedView = viewStateRef.current;
    const restoreView = () => {
      if (!savedView) return;
      try {
        const workbook = univerAPI.getActiveWorkbook();
        const sheet = workbook?.getSheetByName(savedView.sheetName);
        if (!workbook || !sheet) return;
        workbook.setActiveSheet(sheet);
        const { selection } = savedView;
        if (selection) {
          sheet.setActiveRange(sheet.getRange(selection.row, selection.column, selection.rows, selection.columns));
        }
        sheet.scrollToCell(savedView.startRow, savedView.startColumn, 0);
      } catch {
        // 戻せなくても表示はできるので、そのままにする
      }
    };
    const lifecycleListener = savedView
      ? univerAPI.addEvent(univerAPI.Event.LifeCycleChanged, ({ stage }) => {
          if (stage >= univerAPI.Enum.LifecycleStages.Rendered) restoreView();
        })
      : undefined;

    /** アクティブなシートに対応するテーブル名・列定義・データを返す */
    const getActiveSheetContext = () => {
      const sheet = univerAPI.getActiveWorkbook()?.getActiveSheet();
      if (!sheet) return null;
      const isLinksSheet = sheet.getSheetName() === LINKS_SHEET_NAME;
      return {
        sheet,
        isLinksSheet,
        columns: isLinksSheet ? LINK_COLUMN_DEFINITIONS : TASK_COLUMN_DEFINITIONS,
      };
    };
    /** シートの行番号（1始まり）の行。Links シートはリンク、Tasks シートは場所の行 */
    const linkAt = (row: number) => links[row - 1];
    const gridRowAt = (row: number) => rows[row - 1];

    // 変更検知リスナー: セル編集 → ステージングDB更新 → 差分リフレッシュ
    const valueChangeListener = univerAPI.addEvent(
      univerAPI.Event.SheetValueChanged,
      async (params) => {
        const context = getActiveSheetContext();
        if (!context) return;
        const { sheet, isLinksSheet, columns } = context;
        let hasMisalignedRow = false;
        const invalidDates: string[] = [];
        let saveError: string | undefined;

        for (const changedRange of params.effectedRanges) {
          const { startRow, endRow, startColumn, endColumn } = changedRange.getRange();

          for (let row = Math.max(startRow, 1); row <= endRow; row++) {
            const gridRow = isLinksSheet ? undefined : gridRowAt(row);
            const item = isLinksSheet ? linkAt(row) : gridRow?.task;
            if (!item) continue;

            // 行の挿入・削除などで行とデータの対応がずれていた場合は、別のタスクを書き換えないよう保存しない
            if (Number(sheet.getRange(row, 0, 1, 1).getValue()) !== item.id) {
              hasMisalignedRow = true;
              continue;
            }

            const updateData: Record<string, unknown> = {};
            const occurrenceData: Record<string, string> = {};
            for (let column = Math.max(startColumn, 0); column <= endColumn && column < columns.length; column++) {
              const field = columns[column].field;
              if (READ_ONLY_FIELDS.has(field)) continue; // ID と、その行の親は変更不可
              const cellValue = sheet.getRange(row, column, 1, 1).getValue();
              const value = toStagingValue(field, cellValue, item);
              if (value === undefined) {
                invalidDates.push(`「${String(cellValue)}」`);
                continue;
              }
              if (field.startsWith(OCCURRENCE_FIELD_PREFIX)) {
                occurrenceData[field.slice(OCCURRENCE_FIELD_PREFIX.length)] = value as string;
              } else {
                updateData[field] = value;
              }
            }

            if (Object.keys(updateData).length > 0) {
              const result = await (isLinksSheet
                ? api.updateGridLink(item.id, updateData)
                : api.updateGridTask(item.id, updateData));
              if (!result.success) saveError = result.error ?? '通信エラー';
            }
            // 番号・メモは、その行の場所の親子の関係を変える（最上位の行には親子の関係がないので保存しない）
            if (gridRow?.occurrence && Object.keys(occurrenceData).length > 0) {
              const result = await api.updateGridOccurrence(gridRow.occurrence.id, occurrenceData);
              if (!result.success) saveError = result.error ?? '通信エラー';
            }
          }
        }

        if (hasMisalignedRow) {
          notify('行とIDの対応がずれているため、一部の変更を保存しませんでした。画面を再読み込みしてください。', 'error');
        }
        if (invalidDates.length > 0) {
          notify(`${invalidDates.join('')}は日付として読めないため、保存しませんでした（例: 2026-03-14）。`, 'error');
        }
        if (saveError !== undefined) {
          notify(`一部の変更を保存できませんでした。入力した値を確かめてください（${saveError}）。`, 'error');
        }
        onDiffRefreshRef.current();
      }
    );

    // セル選択イベント: 選択セルの差分情報を親に通知
    const selectionListener = univerAPI.addEvent(
      univerAPI.Event.SelectionChanged,
      (params) => {
        const notify = onCellSelectRef.current;
        const context = getActiveSheetContext();
        if (!context) return;

        // 最初の選択範囲の先頭セルを使用
        const selection = params.selections?.[0];
        const column = selection ? context.columns[selection.startColumn] : undefined;
        if (!selection || !column) {
          notify(null);
          return;
        }

        // 場所の列なら親子の関係の差分、それ以外はタスク（またはリンク）の差分
        let target: { table: GridDiffItem['table']; id: number; field: string } | null = null;
        if (context.isLinksSheet) {
          const link = linkAt(selection.startRow);
          if (link) target = { table: 'links', id: link.id, field: column.field };
        } else {
          const gridRow = gridRowAt(selection.startRow);
          if (gridRow && column.field.startsWith(OCCURRENCE_FIELD_PREFIX)) {
            if (gridRow.occurrence) {
              target = {
                table: 'occurrences',
                id: gridRow.occurrence.id,
                field: column.field.slice(OCCURRENCE_FIELD_PREFIX.length),
              };
            }
          } else if (gridRow) {
            target = { table: 'tasks', id: gridRow.task.id, field: column.field };
          }
        }
        const matchingDiff = target
          ? diffsRef.current.find((diff) => diff.id === target.id && diff.table === target.table && diff.field === target.field)
          : undefined;
        notify(matchingDiff || null);
      }
    );

    return () => {
      lifecycleListener?.dispose();
      // 作り直す前の表示の状態を覚える
      try {
        const sheet = univerAPI.getActiveWorkbook()?.getActiveSheet();
        if (sheet) {
          const scroll = sheet.getScrollState();
          const range = sheet.getActiveRange();
          viewStateRef.current = {
            sheetName: sheet.getSheetName(),
            startRow: scroll.sheetViewStartRow,
            startColumn: scroll.sheetViewStartColumn,
            selection: range
              ? {
                  row: range.getRow(),
                  column: range.getColumn(),
                  rows: range.getLastRow() - range.getRow() + 1,
                  columns: range.getLastColumn() - range.getColumn() + 1,
                }
              : null,
          };
        }
      } catch {
        // 読めなければ、次は A1 から表示する
      }
      valueChangeListener?.dispose();
      selectionListener?.dispose();
      // Reactのレンダリング中に同期的に破棄するとエラーになるため、次のタスクで破棄する
      setTimeout(() => {
        univer.dispose();
        univerContainer.remove();
      }, 0);
    };
  }, [visible, darkMode, diffs, rows, links, onCellSelectRef, onDiffRefreshRef, diffsRef]);

  if (!visible) return null;

  return (
    <div className="univer-sheet-wrapper">
      <div
        ref={containerRef}
        className="univer-sheet-container"
        style={{ position: 'relative', width: '100%', height: '100%' }}
      />
    </div>
  );
}
