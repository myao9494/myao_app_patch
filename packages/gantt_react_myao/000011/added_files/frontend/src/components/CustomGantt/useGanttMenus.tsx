/**
 * ガントチャートの右クリックメニューとモーダル。
 *
 * - 行・バーのメニューは、タスクの項目（contextMenuItems.ts の getTaskContextMenuItems）に、
 *   その場所（親子の関係）の項目（buildPlaceMenuItems）を足したもの。工程のバー・タイムラインの空き・
 *   日付の目盛り・📌 にもメニューを出す（項目はどれも contextMenuItems.ts で作る）。
 * - モーダル: 編集画面（タスクの項目と、開いた場所の番号・メモ）、期間設定、スケジュールの追加・編集、
 *   別の親にも追加、工程の追加、テンプレートからの作成。
 * - 保存は ganttCommands.ts のコマンド（元に戻せる形）で行う。
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import * as api from '../../services/api';
import { formatDateString } from '../../constants/gantt';
import type { Link, Occurrence, Owner, Task, TaskFilter, TaskKind } from '../../types/gantt';
import { isProcessRow, isTaskDone } from '../../utils/processRows';
import {
  addOrUpdateSchedule,
  getScheduleAtIndex,
  removeScheduleAtIndex,
  updateScheduleAtIndex,
} from '../../utils/scheduleParser';
import { addDays, formatDateToYMD, parseTaskDate, startOfDay } from '../../utils/dateUtils';
import { daysBetween } from '../../utils/dayInput';
import { ContextMenu } from './ContextMenu';
import {
  buildPlaceMenuItems,
  buildStepMenuItems,
  getDateHeaderContextMenuItems,
  getEmptyAreaContextMenuItems,
  getTaskContextMenuItems,
  type ContextMenuItem,
} from './contextMenuItems';
import { DateSettingModal } from './DateSettingModal';
import { ScheduleAddModal } from './ScheduleAddModal';
import { TemplateInstantiateModal } from './TemplateInstantiateModal';
import { isNoteLink, useTaskHyperlinks } from './useTaskHyperlinks';
import { ParentPickerModal, StepInsertModal, StepOrderModal, TaskEditModal, type TaskEditValues } from './CustomGanttModals';
import type { GanttCommands } from './ganttCommands';
import { descendantIds, parentIdsOf, primaryPath, type GanttRow, type OccurrenceTree } from './rowModel';
import { notify, showConfirm, showPrompt } from '../../utils/dialogs';
import { getRedmineIssues, getRedmineSettings, isRedmineConfigured, openRedmineIssue } from '../../utils/redmineStore';
import { RedmineRegisterModal } from '../Redmine/RedmineRegisterPanel';

/** 📌 1つ分（task_schedule の何番目か） */
export interface SchedulePinRef {
  taskId: number;
  sourceIndex: number;
  date: Date;
  text: string;
}

type ModalState =
  | {
      type: 'edit';
      task: Task;
      occurrence: Occurrence | null;
      placeLabel: string | null;
      hierarchy: string;
      /** 工程を開いたときの工程行（期間を変えたら、工程の日程の変更として後ろの工程もずらす） */
      stepRowId: number | null;
    }
  | { type: 'parent'; task: Task }
  | { type: 'insert'; rowId: number; after: Task | null }
  | { type: 'template'; parentId: number; parentLabel: string | null; initialDate: Date; sortorder?: number }
  | { type: 'period'; task: Task }
  | { type: 'order'; rowId: number }
  | { type: 'redmine'; task: Task }
  | { type: 'schedule'; task: Task; initialDate: Date; initialText: string; sourceIndex: number | null };

interface UseGanttMenusOptions {
  commands: GanttCommands;
  /** 右クリックした行と一緒に操作する行（複数選択に含まれていれば選択中の行すべて） */
  selectionFor: (row: GanttRow) => GanttRow[];
  tasks: readonly Task[];
  tree: OccurrenceTree;
  owners: readonly Owner[];
  today: Date;
  filter: TaskFilter;
  onFilterChange: (filter: TaskFilter) => void;
  holidays: ReadonlySet<string>;
  onAddHoliday: (date: string) => void;
  onRemoveHoliday: (date: string) => void;
  obsidianHome: string;
  /** 工程行の中で、この工程から次の工程へのリンク（工程と工程の間の文字を持つ。なければ null） */
  gapLinkAfter: (row: GanttRow, step: Task) => Link | null;
  /** 工程と工程の間の文字を入れる・変える */
  onEditGapLabel: (link: Link) => void;
}

export interface GanttMenus {
  onRowContextMenu: (event: React.MouseEvent, row: GanttRow, date?: Date | null) => void;
  onStepContextMenu: (event: React.MouseEvent, row: GanttRow, step: Task, date?: Date | null) => void;
  /** タイムラインの空き（行の背景か、行のない所）。row は右クリックした行（なければ null） */
  onEmptyContextMenu: (event: React.MouseEvent, row: GanttRow | null, date: Date | null) => void;
  onHeaderContextMenu: (event: React.MouseEvent, date: Date) => void;
  onPinContextMenu: (event: React.MouseEvent, pin: SchedulePinRef) => void;
  openEditor: (row: GanttRow, task?: Task) => void;
  /** 行がまだない（作ったばかりの）タスクの編集画面を開く */
  openTaskEditor: (task: Task) => void;
  /** スケジュールの追加を開く（日付を渡さなければ、タスクの開始日） */
  openScheduleModal: (task: Task, date?: Date | null) => void;
  createObsidianNote: (taskId: number) => void;
  openHyperlink: (taskId: number, hyperlink: string) => void;
  /** 任意の項目のメニューを、クリックした位置に出す */
  showMenu: (event: React.MouseEvent, items: ContextMenuItem[]) => void;
  /** 工程の追加画面を開く（after の工程の直後に挟む。null なら末尾） */
  openStepInsert: (rowId: number, after: Task | null) => void;
  /** 確認してから工程を消す（前後の工程はリンクでつなぎ直す） */
  confirmDeleteStep: (rowId: number, step: Task) => void;
  overlay: ReactNode;
}

function labelOf(task: Task | undefined): string | null {
  return task ? `[${task.id}] ${task.text}` : null;
}

/** 行（複数可）の削除の確認。複数の場所にあるタスクは、そのことも伝える */
export function confirmDeleteRows(rows: readonly GanttRow[]): Promise<boolean> {
  if (rows.length === 0) return Promise.resolve(false);
  const shared = rows.filter((row) => row.placeCount > 1);
  const sharedNote = shared.length === 0
    ? ''
    : rows.length === 1
      ? `\nこのタスクは${shared[0].placeCount}か所に表示されています。すべての場所から消えます。`
      : `\nうち${shared.length}件は複数の場所に表示されています。すべての場所から消えます。`;
  const target = rows.length === 1 ? `「[${rows[0].task.id}] ${rows[0].task.text}」` : `${rows.length}件のタスク`;
  return showConfirm(`${target}を削除しますか？${sharedNote}\nほかに親のない子孫も一緒に削除します。\nゴミ箱に入るので、Ctrl+Z かゴミ箱から戻せます。`, {
    okLabel: '削除',
    danger: true,
  });
}

/** 行の道筋（最上位から）の "[id]名前 > [id]名前" */
export function hierarchyOf(path: readonly number[], taskMap: ReadonlyMap<number, Task>): string {
  return path
    .map((id) => taskMap.get(id))
    .filter((task): task is Task => !!task)
    .map((task) => `[${task.id}]${task.text}`)
    .join(' > ');
}

export function useGanttMenus({
  commands,
  selectionFor,
  tasks,
  tree,
  owners,
  today,
  filter,
  onFilterChange,
  holidays,
  onAddHoliday,
  onRemoveHoliday,
  obsidianHome,
  gapLinkAfter,
  onEditGapLabel,
}: UseGanttMenusOptions): GanttMenus {
  const [menu, setMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null);
  const [modal, setModal] = useState<ModalState | null>(null);

  const updateTaskFields = useCallback(
    (taskId: number | string, fields: Record<string, unknown>) => void commands.updateTask(Number(taskId), fields as Partial<Task>),
    [commands],
  );
  const { createObsidianNote, linkObsidianNote, openHyperlink } = useTaskHyperlinks({ obsidianHome, updateTaskFields });

  const showMenu = useCallback((event: React.MouseEvent, items: ContextMenuItem[]) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ x: event.clientX, y: event.clientY, items });
  }, []);

  // --- 共通の操作 ---

  const saveAsTemplate = useCallback(async (row: Task) => {
    const name = (await showPrompt('テンプレート名', row.text))?.trim();
    if (!name) return;
    const result = await api.createTemplateFromTask(row.id, name);
    if (result.success) notify(`テンプレート「${name}」を保存しました。`, 'success');
    else notify(result.error || 'テンプレートの保存に失敗しました', 'error');
  }, []);

  /** 開始日（指定がなければ今日）から1日のタスク・プロジェクトを作る */
  const createNew = useCallback(
    (parentId: number, kind: TaskKind, date: Date | null) => {
      const start = date ?? today;
      return commands.createTask({
        text: kind === 2 ? '新規プロジェクト' : '新規タスク',
        start_date: formatDateString(start),
        end_date: formatDateString(addDays(start, 1)),
        duration: 1,
        progress: 0,
        parent: parentId,
        kind_task: kind,
        owner_id: 0,
        sortorder: -1, // 親の先頭
      });
    },
    [commands, today],
  );

  const openEditor = useCallback(
    (row: GanttRow, task?: Task) => {
      const target = task ?? row.task;
      const path = row.key.split('/').map(Number);
      const parent = tree.taskMap.get(row.parentId);
      // 工程を開いたときは、工程行の下の番号・メモ（工程の主のオカレンス）ではなく、タスクの項目だけを編集する
      setModal({
        type: 'edit',
        task: target,
        occurrence: task ? null : row.occurrence,
        placeLabel: labelOf(parent),
        hierarchy: hierarchyOf(task ? [...path, task.id] : path, tree.taskMap),
        // バーの工程か、工程行を開いて出した工程の行
        stepRowId: task ? row.task.id : parent && isProcessRow(parent) ? parent.id : null,
      });
    },
    [tree],
  );

  const openTaskEditor = useCallback(
    (task: Task) => {
      setModal({
        type: 'edit',
        task,
        occurrence: null,
        placeLabel: labelOf(tree.taskMap.get(task.parent)),
        hierarchy: hierarchyOf(primaryPath(task, tree.taskMap), tree.taskMap),
        stepRowId: null,
      });
    },
    [tree],
  );

  const openScheduleModal = useCallback(
    (task: Task, date?: Date | null) => {
      const start = new Date(String(task.start_date).replace(' ', 'T'));
      const initialDate = date ?? (Number.isNaN(start.getTime()) ? today : start);
      setModal({ type: 'schedule', task, initialDate, initialText: '', sourceIndex: null });
    },
    [today],
  );

  const openTemplateModal = useCallback(
    (parentId: number, date: Date | null) =>
      setModal({
        type: 'template',
        parentId,
        parentLabel: labelOf(tree.taskMap.get(parentId)),
        initialDate: date ?? today,
        sortorder: -1, // 親の先頭に作る（新しいものが目に入るように）
      }),
    [tree, today],
  );

  // --- メニュー ---

  /** 行・バーのメニュー: タスクの項目 + 複数の親の項目 */
  const onRowContextMenu = useCallback(
    (event: React.MouseEvent, row: GanttRow, date?: Date | null) => {
      const targets = () => selectionFor(row);
      const standard = getTaskContextMenuItems(row.task.id, Number(row.task.kind_task), !!row.task.is_pinned, {
        onEdit: () => openEditor(row),
        onDelete: () => {
          const rows = targets();
          void confirmDeleteRows(rows).then((ok) => {
            if (ok) void commands.deleteTasks(rows.map((target) => target.task.id));
          });
        },
        onSetProgress: (id, progress) => void commands.updateTask(id, { progress }, '進捗の変更'),
        onSetOwner: (id, ownerId) => void commands.updateTask(id, { owner_id: ownerId }, 'オーナーの変更'),
        onSetKind: (id, kind) => void commands.updateTask(id, { kind_task: Number(kind) as TaskKind }, '種別の変更'),
        onSetColor: (id, color) => void commands.updateTask(id, { color }, 'バー色の変更'),
        onSetTextColor: (id, color) => void commands.updateTask(id, { textColor: color }, '文字色の変更'),
        onSetTimePeriod: () => setModal({ type: 'period', task: row.task }),
        onAddChild: (parentId, kind) => {
          // タスク・工程行の「工程追加」は、末尾に工程を足す（タスクは最初の工程で工程行になる）
          if (isProcessRow(row.task) || Number(row.task.kind_task) === 1) setModal({ type: 'insert', rowId: parentId, after: null });
          else void createNew(parentId, kind, null);
        },
        onCopy: (id) => void commands.cloneTasks([id]),
        onAddSchedule: (id) => {
          const task = tree.taskMap.get(id);
          if (task) openScheduleModal(task, date);
        },
        onCreateObsidian: (id) => void createObsidianNote(id),
        onAddToFilter: () => onFilterChange({ ...filter, searchProject: row.task.text }),
        onTogglePinned: (_id, pinned) => {
          for (const target of targets()) void commands.updateTask(target.task.id, { is_pinned: pinned }, '固定の切り替え');
        },
        onAddFromTemplate: (parentId) => openTemplateModal(parentId, date ?? null),
        onSaveAsTemplate: (id) => {
          const task = tree.taskMap.get(id);
          if (task) void saveAsTemplate(task);
        },
        onReorderSteps: (id) => setModal({ type: 'order', rowId: id }),
      }, { ownerId: row.task.owner_id, color: row.task.color, textColor: row.task.textColor });
      const place = buildPlaceMenuItems(row, labelOf(tree.taskMap.get(row.parentId)), {
        onAddParent: () => setModal({ type: 'parent', task: row.task }),
        onRemoveFromParent: row.occurrence ? () => void commands.removeOccurrence(row.occurrence!) : undefined,
      });
      // 「Obsidian」の後ろに Redmine（つながっていれば開く、なければ登録）
      const linked = getRedmineIssues().get(row.task.id);
      const redmineItem: ContextMenuItem | null = linked
        ? { label: `Redmine を開く (#${linked.issue_id})`, icon: '🎫', action: () => void openRedmineIssue(linked.issue_id) }
        : isRedmineConfigured(getRedmineSettings())
          ? { label: 'Redmine に登録', icon: '🎫', action: () => setModal({ type: 'redmine', task: row.task }) }
          : null;
      if (redmineItem) {
        const obsidianIndex = standard.findIndex((item) => item.label?.startsWith('Obsidian'));
        standard.splice(obsidianIndex + 1, 0, redmineItem);
      }
      // 「削除」の前に、複数の親の項目を入れる
      const deleteIndex = standard.findIndex((item) => item.label === '削除');
      const items = [...standard.slice(0, deleteIndex - 1), { divider: true }, ...place, ...standard.slice(deleteIndex - 1)];
      showMenu(event, items);
    },
    [commands, createNew, createObsidianNote, filter, onFilterChange, openEditor, openScheduleModal,
      openTemplateModal, saveAsTemplate, selectionFor, showMenu, tree],
  );

  const confirmDeleteStep = useCallback(
    (rowId: number, step: Task) => {
      void showConfirm(`工程「${step.text}」を削除しますか？\n前後の工程はリンクでつなぎ直します。\nゴミ箱に入るので、Ctrl+Z かゴミ箱から戻せます。`, {
        okLabel: '削除',
        danger: true,
      }).then((ok) => {
        if (ok) void commands.deleteStep(rowId, step.id);
      });
    },
    [commands],
  );

  const onStepContextMenu = useCallback(
    (event: React.MouseEvent, row: GanttRow, step: Task, date?: Date | null) => {
      const gapLink = gapLinkAfter(row, step);
      const items = buildStepMenuItems(step, owners, {
        onEditGapLabel: gapLink ? () => onEditGapLabel(gapLink) : undefined,
        onToggleDone: () => void commands.updateTask(step.id, { progress: isTaskDone(step) ? 0 : 1 }, '完了の切り替え'),
        onInsertAfter: () => setModal({ type: 'insert', rowId: row.task.id, after: step }),
        onSetOwner: (ownerId) => void commands.updateTask(step.id, { owner_id: ownerId }, '担当の変更'),
        onSetColor: (color) => void commands.updateTask(step.id, { color }, 'バー色の変更'),
        onAddSchedule: () => openScheduleModal(step, date),
        onEdit: () => openEditor(row, step),
        onDelete: () => confirmDeleteStep(row.task.id, step),
        onSaveRowAsTemplate: () => void saveAsTemplate(row.task),
        onReorder: () => setModal({ type: 'order', rowId: row.task.id }),
      });
      showMenu(event, items);
    },
    [commands, confirmDeleteStep, gapLinkAfter, onEditGapLabel, owners, openEditor, openScheduleModal, saveAsTemplate,
      showMenu],
  );

  const onEmptyContextMenu = useCallback(
    (event: React.MouseEvent, row: GanttRow | null, date: Date | null) => {
      const dateKey = date ? formatDateToYMD(date) : '';
      // 工程行の背景では、工程行のタスクそのものに付ける（工程に付けるときは工程のバーを右クリック）
      const scheduleTask = row?.task ?? null;
      const items = getEmptyAreaContextMenuItems(date, {
        onAddProject: (clicked) => void createNew(0, 2, clicked),
        onAddTask: (clicked) => void createNew(0, 1, clicked),
        onAddFromTemplate: (clicked) => openTemplateModal(0, clicked),
        onAddSchedule: (taskId, clicked) => {
          const task = tree.taskMap.get(taskId);
          if (task) openScheduleModal(task, clicked);
        },
        onAddHoliday,
        onRemoveHoliday,
        isHoliday: !!dateKey && holidays.has(dateKey),
        taskId: scheduleTask?.id ?? null,
      });
      showMenu(event, items);
    },
    [createNew, holidays, onAddHoliday, onRemoveHoliday, openScheduleModal, openTemplateModal, showMenu, tree],
  );

  const onHeaderContextMenu = useCallback(
    (event: React.MouseEvent, date: Date) => {
      showMenu(event, getDateHeaderContextMenuItems(date, holidays.has(formatDateToYMD(date)), { onAddHoliday, onRemoveHoliday }));
    },
    [holidays, onAddHoliday, onRemoveHoliday, showMenu],
  );

  const onPinContextMenu = useCallback(
    (event: React.MouseEvent, pin: SchedulePinRef) => {
      const task = tree.taskMap.get(pin.taskId);
      if (!task) return;
      showMenu(event, [
        {
          label: 'スケジュール名を編集',
          icon: '✏️',
          action: () =>
            setModal({ type: 'schedule', task, initialDate: pin.date, initialText: pin.text, sourceIndex: pin.sourceIndex }),
        },
        {
          label: 'スケジュールを削除',
          icon: '🗑️',
          danger: true,
          action: () =>
            void commands.updateTask(task.id, { task_schedule: removeScheduleAtIndex(task.task_schedule || '', pin.sourceIndex) }, 'スケジュールの削除'),
        },
      ]);
    },
    [commands, showMenu, tree],
  );

  // --- モーダル ---

  const parentExclusions = useMemo(() => {
    if (modal?.type !== 'parent') return new Set<number>();
    return new Set([modal.task.id, ...descendantIds(tree, modal.task.id), ...parentIdsOf(tree, modal.task.id)]);
  }, [modal, tree]);

  const handleEditSave = useCallback(
    async (target: Task, occurrence: Occurrence | null, stepRowId: number | null, values: TaskEditValues) => {
      const changedFields = (Object.keys(values.task) as (keyof TaskEditValues['task'])[]).filter(
        (key) => (values.task[key] ?? '') !== (target[key] ?? ''),
      );
      const occurrenceChanged =
        occurrence &&
        values.occurrence &&
        (values.occurrence.find_no !== (occurrence.find_no ?? null) || values.occurrence.note !== (occurrence.note ?? null));
      const fields = Object.fromEntries(changedFields.map((key) => [key, values.task[key]])) as Partial<Task>;
      // 工程の期間は、工程の日程の変更として保存する（後ろの工程をずらし、工程行の期間を合わせる）。
      // 工程行の開始日を動かしたら、工程行のドラッグと同じく未完了の工程をまとめて動かす
      const period = values.period;
      const rowShiftDays = period && stepRowId === null && isProcessRow(target)
        ? daysBetween(startOfDay(parseTaskDate(period.start_date)!), startOfDay(parseTaskDate(target.start_date)!))
        : 0;
      if (period && stepRowId === null && !isProcessRow(target)) Object.assign(fields, period);
      const hasFields = Object.keys(fields).length > 0;
      if (hasFields || occurrenceChanged) {
        const saved = await commands.saveEdit(
          target.id,
          hasFields ? fields : null,
          occurrenceChanged && occurrence && values.occurrence ? { current: occurrence, fields: values.occurrence } : null,
        );
        if (!saved) return false;
      }
      if (period && stepRowId !== null && !(await commands.scheduleStep(stepRowId, target.id, period))) return false;
      if (rowShiftDays !== 0 && !(await commands.shiftRow(target.id, rowShiftDays))) return false;
      // リンクに Vault のノート（.md・Obsidian の URL）を入れたら、「O」と同じようにそのノートとつなぐ（ファイル名に【ID】を付ける）
      const hyperlink = (fields.hyperlink ?? '').trim();
      if (changedFields.includes('hyperlink') && isNoteLink(hyperlink)) await linkObsidianNote(target.id);
      return true;
    },
    [commands, linkObsidianNote],
  );

  const closeModal = useCallback(() => setModal(null), []);
  const closeMenu = useCallback(() => setMenu(null), []);

  let modalNode: ReactNode = null;
  if (modal?.type === 'edit') {
    modalNode = (
      <TaskEditModal
        task={modal.task}
        occurrence={modal.occurrence}
        placeLabel={modal.placeLabel}
        hierarchy={modal.hierarchy}
        onClose={closeModal}
        onSave={(values) => handleEditSave(modal.task, modal.occurrence, modal.stepRowId, values)}
        onOpenHyperlink={(hyperlink) => openHyperlink(modal.task.id, hyperlink)}
      />
    );
  } else if (modal?.type === 'parent') {
    modalNode = (
      <ParentPickerModal
        task={modal.task}
        isTopLevel={[...parentIdsOf(tree, modal.task.id)].every((parentId) => parentId === 0)}
        tasks={tasks}
        excludedIds={parentExclusions}
        onClose={closeModal}
        onSubmit={async (parentId) => !!(await commands.addParent(modal.task.id, parentId))}
      />
    );
  } else if (modal?.type === 'insert') {
    modalNode = (
      <StepInsertModal
        afterLabel={modal.after ? modal.after.text : null}
        owners={owners}
        onClose={closeModal}
        onSubmit={async (values) => {
          const existing = new Set((tree.children.get(modal.rowId) ?? []).map((entry) => entry.task.id));
          const change = await commands.insertStep(modal.rowId, { ...values, after_step_id: modal.after?.id ?? null });
          if (!change) return false;
          // 途中に挟んでいるときは、続けて足す工程を今足した工程の後ろにする（末尾に足すときはそのまま末尾）
          const inserted = change.tasks.find((task) => task.id !== modal.rowId && !existing.has(task.id));
          if (modal.after && inserted) setModal({ ...modal, after: inserted });
          return true;
        }}
      />
    );
  } else if (modal?.type === 'order') {
    const row = tree.taskMap.get(modal.rowId);
    const steps = (tree.children.get(modal.rowId) ?? []).map((entry) => entry.task);
    modalNode = (
      <StepOrderModal
        rowLabel={row ? `[${row.id}] ${row.text}` : ''}
        steps={steps}
        onClose={closeModal}
        onSubmit={async (stepIds) =>
          !!(await commands.reorderSteps(modal.rowId, stepIds, steps.map((step) => step.id)))
        }
      />
    );
  } else if (modal?.type === 'template') {
    modalNode = (
      <TemplateInstantiateModal
        isOpen
        initialDate={modal.initialDate}
        parentLabel={modal.parentLabel}
        onClose={closeModal}
        onSubmit={async (input) =>
          (await commands.instantiateTemplate(input.templateId, {
            text: input.text,
            start_date: input.startDate,
            parent: modal.parentId || undefined,
            sortorder: modal.sortorder,
          })) !== undefined
        }
      />
    );
  } else if (modal?.type === 'redmine') {
    modalNode = <RedmineRegisterModal task={modal.task} onClose={closeModal} />;
  } else if (modal?.type === 'period') {
    const start = new Date(String(modal.task.start_date).replace(' ', 'T'));
    modalNode = (
      <DateSettingModal
        isOpen
        initialDate={Number.isNaN(start.getTime()) ? today : start}
        initialDuration={Number(modal.task.duration) || 1}
        onClose={closeModal}
        onSave={(startDate, duration) => {
          // 期間は暦の日数（終了日は開始日 + 期間）
          void commands.updateTask(
            modal.task.id,
            { start_date: formatDateString(startDate), end_date: formatDateString(addDays(startDate, Number(duration) || 1)) },
            '期間設定',
          );
          closeModal();
        }}
      />
    );
  } else if (modal?.type === 'schedule') {
    const { task, sourceIndex } = modal;
    const editing = sourceIndex !== null;
    modalNode = (
      <ScheduleAddModal
        key={`${task.id}-${sourceIndex}-${modal.initialDate.getTime()}`}
        title={editing ? 'スケジュールを編集' : 'スケジュール追加'}
        saveLabel={editing ? '保存' : '追加'}
        initialDate={modal.initialDate}
        initialText={modal.initialText}
        taskTitle={task.text}
        existingSchedule={task.task_schedule || ''}
        onClose={closeModal}
        onSave={(dateStr, text) => {
          const current = tree.taskMap.get(task.id)?.task_schedule || '';
          const next = editing && getScheduleAtIndex(current, sourceIndex)
            ? updateScheduleAtIndex(current, sourceIndex, dateStr, text)
            : addOrUpdateSchedule(current, dateStr, text);
          void commands.updateTask(task.id, { task_schedule: next }, editing ? 'スケジュールの編集' : 'スケジュールの追加');
          closeModal();
        }}
      />
    );
  }

  return {
    onRowContextMenu,
    onStepContextMenu,
    onEmptyContextMenu,
    onHeaderContextMenu,
    onPinContextMenu,
    openEditor,
    openTaskEditor,
    openScheduleModal,
    createObsidianNote: (taskId) => void createObsidianNote(taskId),
    openHyperlink: (taskId, hyperlink) => void openHyperlink(taskId, hyperlink),
    showMenu,
    openStepInsert: (rowId, after) => {
      setModal({ type: 'insert', rowId, after });
    },
    confirmDeleteStep: (rowId, step) => {
      confirmDeleteStep(rowId, step);
    },
    overlay: (
      <>
        {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={closeMenu} />}
        {modalNode}
      </>
    ),
  };
}
