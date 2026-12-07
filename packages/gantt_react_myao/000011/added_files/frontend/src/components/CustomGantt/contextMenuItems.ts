/**
 * 右クリックメニューの項目を作る（表示は ContextMenu.tsx）。
 * - タスク行・バー: 編集、Obsidian連携、固定、フィルター追加、スケジュール追加、テンプレートからの工程行の追加・
 *   工程行のテンプレート保存など（getTaskContextMenuItems）と、その場所（親子の関係）の項目（buildPlaceMenuItems）
 * - 工程のバー: 完了、この後に工程を追加、工程の順番、担当・バー色の変更、スケジュールの追加、工程を削除、編集（buildStepMenuItems）
 * - カレンダーの日付の目盛り: 休日の追加・解除（getDateHeaderContextMenuItems）
 * - カレンダーの空き領域・背景セル: 新規プロジェクト・タスクの追加、スケジュールの追加、休日（getEmptyAreaContextMenuItems）
 */
import type { Owner, Task, TaskKind } from '../../types/gantt';
import { KIND_TASKS, COLOR_OPTIONS, PROCESS_ROW_KIND } from '../../constants/gantt';
import { formatDateToYMD } from '../../utils/dateUtils';
import { getOwners } from '../../utils/ownerStore';
import { isTaskDone } from '../../utils/processRows';
import type { GanttRow } from './rowModel';

export interface ContextMenuItem {
  label?: string;
  icon?: string;
  action?: () => void;
  danger?: boolean;
  divider?: boolean;
  submenu?: ContextMenuItem[];
  /** 色の見本の四角（CSS の色。空文字は「既定の色」で、枠だけの四角を出す）。icon の代わりに出す */
  swatch?: string;
  /** 今の設定なので、右に ✓ を出す */
  checked?: boolean;
}

/** 今の設定（選んでいるものに ✓ を付けるため） */
export interface TaskMenuCurrent {
  ownerId?: number | null;
  color?: string | null;
  textColor?: string | null;
}

// タスク用のメニュー項目
export function getTaskContextMenuItems(
  taskId: number,
  taskKind: number,
  isPinned: boolean,
  callbacks: {
    onEdit: (id: number) => void;
    onDelete: (id: number) => void;
    onSetProgress: (id: number, progress: number) => void;
    onSetOwner: (id: number, ownerId: number) => void;
    onSetKind: (id: number, kind: string) => void;
    onSetColor: (id: number, color: string) => void;
    onSetTextColor: (id: number, color: string) => void;
    onSetTimePeriod: (id: number) => void;
    onAddChild: (parentId: number, kind: TaskKind) => void;
    onCopy: (id: number) => void;
    onAddSchedule: (id: number, initialDate?: Date) => void;
    onCreateObsidian: (id: number) => void;
    onAddToFilter: (id: number) => void;
    onTogglePinned: (id: number, nextPinned: boolean) => void;
    /** テンプレートから工程行を作る（parentId の子にする） */
    onAddFromTemplate: (parentId: number) => void;
    /** 工程行の工程の並びをテンプレートとして保存する */
    onSaveAsTemplate: (id: number) => void;
    /** 工程行の工程の順番を変える画面を開く */
    onReorderSteps?: (id: number) => void;
  },
  current: TaskMenuCurrent = {}
): ContextMenuItem[] {
  const isProcessRow = taskKind == PROCESS_ROW_KIND;
  // タスクと工程行には工程を足す（タスクに最初の工程を足すと工程行になる）。プロジェクトなどには子の行を足す
  const takesSteps = isProcessRow || taskKind == 1;
  const items: ContextMenuItem[] = [
    {
      label: takesSteps ? '工程追加' : '子タスク追加',
      icon: '⏰',
      action: () => callbacks.onAddChild(taskId, 1),
    },
    ...(takesSteps ? [] : [{
      label: '子プロジェクト追加',
      icon: '📁',
      action: () => callbacks.onAddChild(taskId, 2),
    }]),
    ...(!takesSteps ? [{
      label: 'テンプレートから工程行を追加',
      icon: '🧩',
      action: () => callbacks.onAddFromTemplate(taskId),
    }] : []),
    ...(isProcessRow && callbacks.onReorderSteps ? [{
      label: '工程の順番を変える…',
      icon: '↕️',
      action: () => callbacks.onReorderSteps!(taskId),
    }] : []),
    ...(isProcessRow ? [{
      label: 'テンプレートとして保存',
      icon: '💾',
      action: () => callbacks.onSaveAsTemplate(taskId),
    }] : []),
    { divider: true },
    {
      label: 'タスク編集',
      icon: '✏️',
      action: () => callbacks.onEdit(taskId),
    },
    {
      label: 'Obsidian (O)',
      icon: '📝',
      action: () => callbacks.onCreateObsidian(taskId),
    },
    {
      label: isPinned ? '固定を解除' : '固定',
      icon: isPinned ? '🟢' : '📍',
      action: () => callbacks.onTogglePinned(taskId, !isPinned),
    },
    ...(taskKind == 2 || isProcessRow ? [{ divider: true }, {
      label: 'フィルターに追加',
      icon: '🔍',
      action: () => callbacks.onAddToFilter(taskId),
    }] : []),
    { divider: true },
    {
      label: '期間設定',
      icon: '📅',
      action: () => callbacks.onSetTimePeriod(taskId),
    },
    {
      label: 'スケジュールを追加',
      icon: '📌',
      action: () => callbacks.onAddSchedule(taskId),
    },
    {
      label: '種別変更',
      icon: '🏷️',
      submenu: KIND_TASKS.map((kind) => ({
        label: kind.label,
        checked: kind.key === String(taskKind),
        action: () => callbacks.onSetKind(taskId, kind.key),
      })),
    },
    {
      label: '進捗設定',
      icon: '📊',
      submenu: [
        {
          label: '100%',
          action: () => callbacks.onSetProgress(taskId, 1),
        },
        {
          label: '75%',
          action: () => callbacks.onSetProgress(taskId, 0.75),
        },
        {
          label: '50%',
          action: () => callbacks.onSetProgress(taskId, 0.5),
        },
        {
          label: '25%',
          action: () => callbacks.onSetProgress(taskId, 0.25),
        },
        {
          label: '0%',
          action: () => callbacks.onSetProgress(taskId, 0),
        },
      ],
    },
    {
      label: 'バー色設定',
      icon: '🎨',
      submenu: COLOR_OPTIONS.map((color) => ({
        label: color.label,
        swatch: color.key,
        checked: color.key === (current.color ?? ''),
        action: () => callbacks.onSetColor(taskId, color.key),
      })),
    },
    {
      label: '文字色設定',
      icon: '🅰️',
      submenu: COLOR_OPTIONS.map((color) => ({
        label: color.label,
        swatch: color.key,
        checked: color.key === (current.textColor ?? ''),
        action: () => callbacks.onSetTextColor(taskId, color.key),
      })),
    },
    {
      label: 'オーナー変更',
      icon: '👤',
      submenu: getOwners().map((owner) => ({
        label: owner.label,
        checked: owner.id === Number(current.ownerId ?? 0),
        action: () => callbacks.onSetOwner(taskId, owner.id),
      })),
    },
    { divider: true },
    {
      label: 'コピー',
      icon: '📋',
      action: () => callbacks.onCopy(taskId),
    },
    { divider: true },
    {
      label: '削除',
      icon: '🗑️',
      danger: true,
      action: () => callbacks.onDelete(taskId),
    },
  ];
  return items;
}

// カレンダー日付ヘッダー用のメニューアイテム
export function getDateHeaderContextMenuItems(
  date: Date,
  isHoliday: boolean,
  callbacks: {
    onAddHoliday: (dateStr: string) => void;
    onRemoveHoliday: (dateStr: string) => void;
  }
): ContextMenuItem[] {
  const dateStr = formatDateToYMD(date);
  if (isHoliday) {
    return [
      {
        label: `休日を解除 (${dateStr})`,
        icon: '🗑️',
        danger: true,
        action: () => callbacks.onRemoveHoliday(dateStr),
      },
    ];
  }
  return [
    {
      label: `休日を追加 (${dateStr})`,
      icon: '🎌',
      action: () => callbacks.onAddHoliday(dateStr),
    },
  ];
}

// Menu items for empty area
export function getEmptyAreaContextMenuItems(
  date: Date | null,
  callbacks: {
    onAddProject: (date: Date | null) => void;
    onAddTask: (date: Date | null) => void;
    /** テンプレートから工程行を作る（最上位に置き、開始日はクリックした日） */
    onAddFromTemplate: (date: Date | null) => void;
    onAddSchedule: (taskId: number, date: Date) => void;
    onAddHoliday: (dateStr: string) => void;
    onRemoveHoliday: (dateStr: string) => void;
    isHoliday: boolean;
    taskId: number | null;
  }
): ContextMenuItem[] {
  const items: ContextMenuItem[] = [
    {
      label: '新規プロジェクト追加',
      icon: '📁',
      action: () => callbacks.onAddProject(date),
    },
    {
      label: '新規タスク追加',
      icon: '⏰',
      action: () => callbacks.onAddTask(date),
    },
  ];

  items.push({
    label: 'テンプレートから工程行を追加',
    icon: '🧩',
    action: () => callbacks.onAddFromTemplate(date),
  });

  const taskId = callbacks.taskId;
  if (taskId != null && date) {
    items.push({
      label: 'スケジュールを追加',
      icon: '📌',
      action: () => callbacks.onAddSchedule(taskId, date),
    });
  }

  if (date) {
    const dateStr = formatDateToYMD(date);
    items.push({ divider: true });
    if (callbacks.isHoliday) {
      items.push({
        label: `休日を解除 (${dateStr})`,
        icon: '🗑️',
        danger: true,
        action: () => callbacks.onRemoveHoliday(dateStr),
      });
    } else {
      items.push({
        label: `休日を追加 (${dateStr})`,
        icon: '🎌',
        action: () => callbacks.onAddHoliday(dateStr),
      });
    }
  }

  return items;
}

interface PlaceMenuCallbacks {
  onAddParent: () => void;
  /** この親から外す（その場所にオカレンスがないときは undefined） */
  onRemoveFromParent?: () => void;
}

/** その場所（親子の関係）についての項目 */
export function buildPlaceMenuItems(row: GanttRow, parentLabel: string | null, callbacks: PlaceMenuCallbacks): ContextMenuItem[] {
  // 最上位は「親子の関係がない」状態なので、親を足すと最上位からその親の下へ移る
  const items: ContextMenuItem[] = [
    { label: row.parentId === 0 ? '親の下に入れる' : '別の親にも追加', icon: '🔗', action: callbacks.onAddParent },
  ];
  if (callbacks.onRemoveFromParent && parentLabel) {
    items.push({ label: `この親（${parentLabel}）から外す`, icon: '✂️', action: callbacks.onRemoveFromParent });
  }
  return items;
}

interface StepMenuCallbacks {
  onToggleDone: () => void;
  onInsertAfter: () => void;
  onSetOwner: (ownerId: number) => void;
  onSetColor: (color: string) => void;
  onAddSchedule: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onSaveRowAsTemplate: () => void;
  /** 工程の順番を変える画面を開く */
  onReorder: () => void;
  /** 次の工程との間の文字を入れる・変える（次の工程とリンクでつながっているときだけ） */
  onEditGapLabel?: () => void;
}

export function buildStepMenuItems(step: Task, owners: readonly Owner[], callbacks: StepMenuCallbacks): ContextMenuItem[] {
  return [
    isTaskDone(step)
      ? { label: '未完了に戻す', icon: '↩️', action: callbacks.onToggleDone }
      : { label: '完了（次の工程へ回す）', icon: '✅', action: callbacks.onToggleDone },
    { label: 'この後に工程を追加', icon: '➕', action: callbacks.onInsertAfter },
    { label: '工程の順番を変える…', icon: '↕️', action: callbacks.onReorder },
    ...(callbacks.onEditGapLabel
      ? [{ label: '次の工程との間の文字…', icon: '💬', action: callbacks.onEditGapLabel }]
      : []),
    {
      label: '担当',
      icon: '👤',
      submenu: owners.map((owner) => ({
        label: owner.label,
        checked: owner.id === Number(step.owner_id),
        action: () => callbacks.onSetOwner(owner.id),
      })),
    },
    {
      // 工程のバーの色は「バーの色 → オーナーの色」の順。既定に戻すとオーナーの色になる
      label: 'バー色設定',
      icon: '🎨',
      submenu: COLOR_OPTIONS.map((color) => ({
        label: color.label,
        swatch: color.key,
        checked: color.key === (step.color ?? ''),
        action: () => callbacks.onSetColor(color.key),
      })),
    },
    { label: 'スケジュールを追加', icon: '📌', action: callbacks.onAddSchedule },
    { label: '編集', icon: '✏️', action: callbacks.onEdit },
    { label: '工程行をテンプレートとして保存', icon: '💾', action: callbacks.onSaveRowAsTemplate },
    { divider: true },
    { label: '工程を削除', icon: '🗑️', danger: true, action: callbacks.onDelete },
  ];
}
