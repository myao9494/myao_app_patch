/**
 * ガントチャートのキーボード操作。キーと動作の一覧は docs/SPECIFICATION.md の 3.6（画面では「H」で出す一覧）。
 *
 * 入力欄にフォーカスがある間と、モーダル・右クリックメニューを開いている間は何もしない。
 * コピーの対象は sessionStorage に覚える（タブを閉じるまで有効）。
 */
import { useEffect } from 'react';
import { useLatestRef } from '../../hooks/useLatestRef';
import type { Task } from '../../types/gantt';
import type { GanttCommands } from './ganttCommands';
import type { GanttRow } from './rowModel';
import { confirmDeleteRows } from './useGanttMenus';
import type { UndoStack } from './useUndoStack';
import { notify } from '../../utils/dialogs';
import { isImeComposing } from '../../utils/ime';

export const COPIED_TASK_IDS_KEY = 'gantt_copied_task_ids';

export interface RowSelection {
  keys: ReadonlySet<string>;
  /** Shift で広げるときの起点 */
  anchor: string | null;
  /** キーボードで動かしている行 */
  focus: string | null;
}

interface KeyboardOptions {
  rows: readonly GanttRow[];
  selection: RowSelection;
  setSelection: (selection: RowSelection) => void;
  commands: GanttCommands;
  undoStack: UndoStack;
  openEditor: (row: GanttRow) => void;
  openTaskEditor: (task: Task) => void;
  scrollToRow: (rowIndex: number) => void;
  createObsidianNote: (taskId: number) => void;
  /** マウスが指している行・日付でスケジュールの追加を開く（タイムラインの外なら false） */
  openScheduleAtPointer: () => boolean;
  /** ショートカットの一覧を開く（H / ?） */
  openShortcutHelp: () => void;
  /** 右側の検索パネルを開いて、入力欄にカーソルを入れる（F） */
  openSearch?: () => void;
  /**
   * 工程を選んでいるときの A（この後に工程を追加）・Enter（工程の編集）・Delete（工程の削除）。
   * 工程を選んでいて処理したら true（行に対する操作はしない）
   */
  onSelectedStepKey?: (key: 'add' | 'edit' | 'delete') => boolean;
  /** Alt + 矢印: 選んでいる行をキーボードで動かす（ドラッグの代わり）。順番（↑↓）・字下げ（→）・字上げ（←） */
  onMoveRows?: (direction: 'up' | 'down' | 'indent' | 'outdent') => void;
}

function isTypingTarget(element: Element | null): boolean {
  if (!element) return false;
  const tag = element.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || (element as HTMLElement).isContentEditable;
}

function isOverlayOpen(): boolean {
  return !!document.querySelector('.settings-modal-overlay, .gantt-context-menu');
}

export function readCopiedTaskIds(): number[] {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(COPIED_TASK_IDS_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.map(Number).filter((id) => !Number.isNaN(id)) : [];
  } catch {
    return [];
  }
}

/** a と b の間の行（両端を含む）のキー */
export function rangeKeys(rows: readonly GanttRow[], a: string, b: string): Set<string> {
  const from = rows.findIndex((row) => row.key === a);
  const to = rows.findIndex((row) => row.key === b);
  if (from < 0 || to < 0) return new Set([b]);
  const [low, high] = from <= to ? [from, to] : [to, from];
  return new Set(rows.slice(low, high + 1).map((row) => row.key));
}

/** 元に戻す / やり直す。何を戻したか（戻せる操作がないこと）を右下のお知らせに出す */
function runHistory(undoStack: UndoStack, kind: 'undo' | 'redo'): void {
  const label = kind === 'undo' ? undoStack.undoLabel() : undoStack.redoLabel();
  if (!label) {
    notify(kind === 'undo' ? '元に戻せる操作はありません' : 'やり直せる操作はありません', 'info');
    return;
  }
  void (kind === 'undo' ? undoStack.undo() : undoStack.redo()).then((ok) => {
    if (ok) notify(`${kind === 'undo' ? '元に戻しました' : 'やり直しました'}: ${label}`, 'info');
  });
}

export function useCustomGanttKeyboard(options: KeyboardOptions): void {
  const optionsRef = useLatestRef(options);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const {
        rows, selection, setSelection, commands, undoStack, openEditor, openTaskEditor, scrollToRow,
        createObsidianNote, openScheduleAtPointer, openShortcutHelp, onSelectedStepKey, openSearch, onMoveRows,
      } = optionsRef.current;
      if (isImeComposing(event) || isTypingTarget(document.activeElement) || isOverlayOpen()) return;

      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const focusIndex = rows.findIndex((row) => row.key === selection.focus);
      const focusRow = focusIndex >= 0 ? rows[focusIndex] : null;
      const selectedRows = rows.filter((row) => selection.keys.has(row.key));

      if (!mod && (key === 'h' || event.key === '?')) {
        event.preventDefault();
        openShortcutHelp();
        return;
      }
      if (mod && key === 'z') {
        event.preventDefault();
        runHistory(undoStack, event.shiftKey ? 'redo' : 'undo');
        return;
      }
      if (mod && key === 'y') {
        event.preventDefault();
        runHistory(undoStack, 'redo');
        return;
      }
      if (mod && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        if (rows.length === 0) return;
        event.preventDefault();
        const nextIndex = focusIndex < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, focusIndex + (event.key === 'ArrowUp' ? -1 : 1)));
        setSelection({ ...selection, focus: rows[nextIndex].key });
        scrollToRow(nextIndex);
        return;
      }
      if (mod && event.key === 'Enter' && focusRow) {
        event.preventDefault();
        const keys = new Set(selection.keys);
        if (keys.has(focusRow.key)) keys.delete(focusRow.key);
        else keys.add(focusRow.key);
        setSelection({ keys, anchor: focusRow.key, focus: focusRow.key });
        return;
      }
      if (mod && key === 'c') {
        if (selectedRows.length === 0) return;
        event.preventDefault();
        const ids = [...new Set(selectedRows.map((row) => row.task.id))];
        sessionStorage.setItem(COPIED_TASK_IDS_KEY, JSON.stringify(ids));
        return;
      }
      if (mod && key === 'v') {
        const ids = readCopiedTaskIds();
        if (ids.length === 0) return;
        event.preventDefault();
        void commands.cloneTasks(ids, focusRow?.task.id);
        return;
      }
      if (event.altKey && !mod && !event.shiftKey && onMoveRows) {
        const direction = { ArrowUp: 'up', ArrowDown: 'down', ArrowRight: 'indent', ArrowLeft: 'outdent' }[event.key] as
          | 'up' | 'down' | 'indent' | 'outdent' | undefined;
        if (direction) {
          event.preventDefault();
          onMoveRows(direction);
          return;
        }
      }
      if (mod || event.altKey) return;

      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        if (rows.length === 0) return;
        event.preventDefault();
        const step = event.key === 'ArrowUp' ? -1 : 1;
        const nextIndex = focusIndex < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, focusIndex + step));
        const nextKey = rows[nextIndex].key;
        if (event.shiftKey) {
          const anchor = selection.anchor ?? selection.focus ?? nextKey;
          setSelection({ keys: rangeKeys(rows, anchor, nextKey), anchor, focus: nextKey });
        } else {
          setSelection({ keys: new Set([nextKey]), anchor: nextKey, focus: nextKey });
        }
        scrollToRow(nextIndex);
        return;
      }
      // 工程を選んでいるときは、A・Enter・Delete をその工程に使う
      if (!event.shiftKey && onSelectedStepKey) {
        const stepKey = key === 'a' ? 'add'
          : event.key === 'Enter' ? 'edit'
            : event.key === 'Delete' || event.key === 'Backspace' ? 'delete'
              : null;
        if (stepKey && onSelectedStepKey(stepKey)) {
          event.preventDefault();
          return;
        }
      }
      if (event.key === 'Enter' && focusRow) {
        event.preventDefault();
        openEditor(focusRow);
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selectedRows.length > 0) {
        event.preventDefault();
        const firstIndex = rows.findIndex((row) => selection.keys.has(row.key));
        const above = firstIndex > 0 ? rows[firstIndex - 1].key : null;
        void confirmDeleteRows(selectedRows).then(async (ok) => {
          if (!ok) return;
          await commands.deleteTasks([...new Set(selectedRows.map((row) => row.task.id))]);
          setSelection({ keys: new Set(above ? [above] : []), anchor: above, focus: above });
        });
        return;
      }
      if (key === 'o' && !event.shiftKey && focusRow) {
        event.preventDefault();
        createObsidianNote(focusRow.task.id);
        return;
      }
      if (key === 'f' && !mod && !event.shiftKey && !event.altKey && openSearch) {
        event.preventDefault(); // 入力欄に「f」が入らないように
        openSearch();
        return;
      }
      if (key === 's' && !event.shiftKey) {
        if (openScheduleAtPointer()) event.preventDefault();
        return;
      }
      if (key === 'a' && !event.shiftKey) {
        event.preventDefault();
        const data: Partial<Task> = !focusRow
          ? { parent: 0, kind_task: 1 }
          : focusRow.task.kind_task === 2
            ? { parent: focusRow.task.id, kind_task: 1 }
            : {
                parent: focusRow.parentId,
                kind_task: 1,
                // その場所の並び順の直後（バックエンドが後ろの兄弟をずらす）
                sortorder: (focusRow.occurrence?.sortorder ?? focusRow.task.sortorder ?? 0) + 1,
              };
        void commands.createTask(data).then((created) => {
          if (created) openTaskEditor(created);
        });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [optionsRef]);
}
