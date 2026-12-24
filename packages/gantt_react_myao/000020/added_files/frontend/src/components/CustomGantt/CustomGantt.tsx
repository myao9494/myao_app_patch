/**
 * ガントチャート（ライブラリーを使わない自作）。
 *
 * - 目盛り・ズーム・表示倍率・休日/出張の色分け・今日線を描く。
 * - 左側のタスクリストは、複数の親を持つタスクをそれぞれの親の下に出す（rowModel.ts）。
 * - 工程行は1行にまとめ、工程をその行の中にバーとして並べる。期間が重なる工程は段を分ける。
 * - 3,000件でも重くならないよう、見えている行と、見えている範囲の目盛り・背景だけを描く。
 *
 * 1つのスクロール領域の中で、目盛りを上に、タスクリストを左に貼り付ける（position: sticky）。
 * こうすると縦横のスクロールを合わせる処理がいらない。
 * ドラッグでの編集は useGanttEditing.tsx、右クリックメニューとモーダルは useGanttMenus.tsx、
 * 行のドラッグは useRowDrag.ts、キーボードは useCustomGanttKeyboard.ts。actions を渡したときだけ編集できる。
 * リンクの矢印は LinkLayer.tsx。📌（スケジュール）とハイパーリンク、空き領域の掴みスクロールはこのファイル。
 * 右側の検索パネル（F キー）は SearchPanel.tsx、結果のドラッグでの配置は useSearchDrop.ts。
 */
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { BASE_BAR_HEIGHT, BASE_ROW_HEIGHT, type TimeScale } from './timeScale';
import { DEFAULT_LIST_FONT_SIZE, getTaskKindClass } from '../../constants/gantt';
import { buildProjectMatcher, buildTaskFilterIndexes, computeVisibleTaskIds, taskTiming } from '../../utils/filterUtils';
import { getTaskIconName } from '../../utils/iconUtils';
import { getOwnerLabel, useOwners } from '../../utils/ownerStore';
import { openRedmineIssue, useRedmineIssues } from '../../utils/redmineStore';
import { notify, showPrompt } from '../../utils/dialogs';
import type { ChildEntry } from './rowModel';
import { isProcessRow, isTaskDone, stepTiming } from '../../utils/processRows';
import { formatDateToYMD, parseTaskDate, startOfDay } from '../../utils/dateUtils';
import { parseSchedule } from '../../utils/scheduleParser';
import type { BusinessTripEntry, Link, Occurrence, Task, TaskFilter } from '../../types/gantt';
import type { ExternalOpenTaskRequest } from '../../hooks/useOpenInputRequests';
import {
  buildOccurrenceTree,
  buildRowOffsets,
  buildRows,
  placePaths,
  primaryPath,
  visibleRowRange,
  stepBarColor,
  type GanttRow,
  type StepBar,
} from './rowModel';
import { cellsInRange, defaultDisplayRange, TimelineScale } from './timeScale';
import { LinkLayer, type BarPlacement } from './LinkLayer';
import type { BarSide } from './linkGeometry';
import { useLatestRef } from '../../hooks/useLatestRef';
import { useLongPressContextMenu } from './useLongPressContextMenu';
import { planKeyboardMove, type RowMoveDirection } from './rowKeyboardMove';
import { ShortcutHelpModal } from './CustomGanttModals';
import { parseDateTime } from './dateShift';
import { createGanttCommands, type CustomGanttActions, type PlaceMove } from './ganttCommands';
import { rangeKeys, useCustomGanttKeyboard, type RowSelection } from './useCustomGanttKeyboard';
import { planGroupMoves, useGanttEditing } from './useGanttEditing';
import { useGanttMenus, type SchedulePinRef } from './useGanttMenus';
import { stepOrderAfterMove, useRowDrag } from './useRowDrag';
import { useUndoStack } from './useUndoStack';
import { useColumnWidths, type SortField } from './useColumnWidths';
import { useOpenState } from './useOpenState';
import { SearchPanel } from './SearchPanel';
import { useSearchDrop, type SearchDrop } from './useSearchDrop';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import type { PlaceMode } from '../../services/api';
import '../../styles/gantt.css'; // 土日・出張の色、右クリックメニュー、モーダルの共通の見た目
import './CustomGantt.css';

const ICON_BASE_PATH = '/icons/catppuccin';
const BASE_SCALE_ROW_HEIGHT = 20;
const BASE_INDENT = 16;
/** 見えている範囲の外にも描いておく量（スクロールしたときに端がちらつかないように） */
const OVERSCAN_PX = 400;
/** 土日・休日の背景を描く、1日あたりの最小ピクセル数（四半期・年では細すぎるので描かない） */
const MIN_PX_PER_DAY_FOR_WEEKENDS = 10;
/** 初めに表示する位置: 今日の何日前を左端にするか */
const INITIAL_DAYS_BEFORE_TODAY = 7;

export interface CustomGanttProps {
  tasks: Task[];
  occurrences: Occurrence[];
  /** リンク（依存関係） */
  links: Link[];
  timeScale: TimeScale;
  displaySize: number;
  filter: TaskFilter;
  synonyms: string[][];
  holidays: string[];
  businessTrips: BusinessTripEntry[];
  gridCollapsed: boolean;
  gridWidth: number;
  /** タスクリストの幅を変える（「Task name」などの見出しの右端のドラッグ） */
  onGridWidthChange: (width: number) => void;
  /** 左側のタスクリストの文字の大きさ(px。表示サイズ 100% のとき。省略時は 12)。チャートの中の文字は変えない */
  listFontSize?: number;
  /** 工程行の ▸ で、工程をふつうの行としても下に出せるようにするか（ハンバーガーメニューの設定） */
  stepRowsExpandable: boolean;
  isPrintMode: boolean;
  /** 値が増えるたびに全行を展開する */
  expandAllTrigger: number;
  /** 値が増えるたびに全行を折りたたむ */
  collapseAllTrigger: number;
  /** 行の開け閉めを覚えておく localStorage のキー */
  openStateStorageKey: string;
  /** 保存に使う関数 */
  actions: CustomGanttActions;
  /** 「フィルターに追加」で使う */
  onFilterChange: (filter: TaskFilter) => void;
  onAddHoliday: (date: string) => void;
  onRemoveHoliday: (date: string) => void;
  /** Obsidian ノートの作成とハイパーリンクで使う */
  obsidianHome: string;
  /** 外部（ランチャーなど）からの「タスクの入力画面を開く」要求（→ docs/SPECIFICATION.md の 7.2） */
  externalOpenTaskRequest: ExternalOpenTaskRequest | null;
  /** 要求のタスクの編集画面を開けたら呼ぶ（呼ばれるまで、要求は届き直す） */
  onExternalOpenHandled: (requestId: number) => void;
}

const EMPTY_SELECTION: RowSelection = { keys: new Set(), anchor: null, focus: null };

/** 工程のバーの端の、期間を変えるつまみの幅（px） */
const RESIZE_HANDLE_WIDTH = 8;
/** 今日の線（Now）と、新しいタスクの日付に使う「今」を取り直す間隔（5分。日付が変わっても開きっぱなしで正しくなるように） */
const NOW_REFRESH_MS = 5 * 60 * 1000;

/** 列見出しのクリックでの並べ替え（表示だけ。保存しない） */
interface SortState {
  field: SortField;
  /** 1 = 昇順、-1 = 降順 */
  direction: 1 | -1;
}
const SORT_COLLATOR = new Intl.Collator('ja', { numeric: true });

/** 📌 の幅の半分（日のマスの真ん中に置く） */
const PIN_HALF_WIDTH = 5;
/** 掴みスクロールで、クリックではなくドラッグとみなす距離（px） */
const GRAB_THRESHOLD_PX = 3;
/** 掴みスクロールを始めない要素（バー・工程・📌・リンク・つまみ・ハイパーリンク） */
const NON_GRAB_SELECTOR = '.cg-bar, .cg-step, .cg-pin, .cg-link-hit, .cg-link-handle, a';

/** バーの横位置（日付が不正なら null） */
function barPosition(task: Task, scale: TimelineScale): { left: number; width: number } | null {
  const start = parseTaskDate(task.start_date);
  const end = parseTaskDate(task.end_date);
  if (!start || !end) return null;
  const left = scale.dateToX(start);
  return { left, width: Math.max(2, scale.dateToX(end) - left) };
}

function taskLabel(task: Task): string {
  return `[${task.id}]${task.text}`;
}

function ownerOfRow(row: GanttRow): number {
  if (row.steps.length > 0) {
    const current = row.steps.find((step) => step.current);
    return Number(current ? current.task.owner_id : row.task.owner_id) || 0;
  }
  return Number(row.task.owner_id) || 0;
}

/**
 * タスクリストの行のツールチップ。タスク名が列の幅に収まらず「…」で切れているときは、名前の全体を先頭に出す
 */
function rowTitle(row: GanttRow, nameTruncated = false): string | undefined {
  const parts: string[] = [];
  if (nameTruncated) parts.push(row.task.text);
  if (row.placeCount > 1) parts.push(`${row.placeCount}か所に表示`);
  if (row.occurrence?.note) parts.push(`メモ: ${row.occurrence.note}`);
  return parts.length > 0 ? parts.join('\n') : undefined;
}

export function CustomGantt({
  tasks,
  occurrences,
  links,
  timeScale,
  displaySize,
  filter,
  synonyms,
  holidays,
  businessTrips,
  gridCollapsed,
  gridWidth,
  onGridWidthChange,
  listFontSize = DEFAULT_LIST_FONT_SIZE,
  stepRowsExpandable,
  openStateStorageKey,
  isPrintMode,
  expandAllTrigger,
  collapseAllTrigger,
  actions,
  onFilterChange,
  onAddHoliday,
  onRemoveHoliday,
  obsidianHome,
  externalOpenTaskRequest,
  onExternalOpenHandled,
}: CustomGanttProps) {
  const zoom = displaySize / 100;
  const rowHeight = Math.round(BASE_ROW_HEIGHT * zoom);
  const barHeight = Math.max(12, Math.round(BASE_BAR_HEIGHT * zoom));
  const scaleRowHeight = Math.round(BASE_SCALE_ROW_HEIGHT * zoom);
  const gridPaneWidth = isPrintMode || gridCollapsed ? 0 : gridWidth;

  // 表示範囲（今日の前後1年）は開いた日で決める。今日の線と新しいタスクの日付は「今」を5分ごとに取り直す
  const [today] = useState(() => new Date());
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timerId = window.setInterval(() => setNow(new Date()), NOW_REFRESH_MS);
    return () => window.clearInterval(timerId);
  }, []);
  const scale = useMemo(() => {
    const range = defaultDisplayRange(today);
    return new TimelineScale(timeScale, range.start, range.end, zoom);
  }, [timeScale, zoom, today]);
  const headerHeight = scale.headerRows.length * scaleRowHeight;

  const holidaySet = useMemo(() => new Set(holidays.map((holiday) => holiday.trim()).filter(Boolean)), [holidays]);

  // --- 絞り込みと行 ---
  const owners = useOwners(); // オーナー名・色を変えたら描き直す
  const redmineIssues = useRedmineIssues(); // Redmine のチケットとのつながり（Ctrl+クリック・印）
  const filterIndexes = useMemo(
    () => buildTaskFilterIndexes(tasks, synonyms, owners, occurrences),
    [tasks, synonyms, owners, occurrences],
  );
  const visibleTaskIds = useMemo(
    () => computeVisibleTaskIds(tasks, filter, filterIndexes, synonyms),
    [tasks, filter, filterIndexes, synonyms],
  );
  const tree = useMemo(() => buildOccurrenceTree(tasks, occurrences), [tasks, occurrences]);
  const { openState, toggleRow, openRows, openAncestors } = useOpenState(
    openStateStorageKey,
    expandAllTrigger,
    collapseAllTrigger,
  );


  // --- タスクリストの列の幅（見出しの右端のドラッグ） ---
  const { numberWidth, ownerWidth, resizingField, beginColumnResize, suppressSortClickRef } = useColumnWidths(
    gridWidth,
    onGridWidthChange,
  );

  // --- 列見出しのクリックでの並べ替え（昇順 → 降順 → 元の並び順。兄弟の中で並べ替え、保存はしない） ---
  const [sort, setSort] = useState<SortState | null>(null);
  const toggleSort = (field: SortField) => {
    if (suppressSortClickRef.current) return;
    setSort((prev) => {
      if (!prev || prev.field !== field) return { field, direction: 1 };
      return prev.direction === 1 ? { field, direction: -1 } : null;
    });
  };
  const attention = filter.attention ?? 'all';
  const sortEntries = useMemo(() => {
    // 遅れ・人待ちで絞り込んでいる間は、見出しで並べ替えていなければ、日数の長い順に並べる
    if (!sort && attention !== 'all') {
      const days = (entry: ChildEntry) => {
        const timing = taskTiming(entry.task, filterIndexes, now);
        return attention === 'overdue' ? timing.overdueDays : timing.waitingDays;
      };
      return (entries: readonly ChildEntry[]) => [...entries].sort((a, b) => days(b) - days(a));
    }
    if (!sort) return undefined;
    const states = filterIndexes.processRowStates;
    const keyOf = (entry: ChildEntry): string => {
      if (sort.field === 'text') return entry.task.text ?? '';
      if (sort.field === 'id') return String(entry.task.id);
      // 工程行は今の担当で並べる（owner 列の表示と同じ）
      return getOwnerLabel(states?.get(entry.task.id)?.currentOwnerId ?? entry.task.owner_id);
    };
    return (entries: readonly ChildEntry[]) =>
      [...entries].sort((a, b) => sort.direction * SORT_COLLATOR.compare(keyOf(a), keyOf(b)));
    // owners: オーナー名を変えたら並べ直す
  }, [sort, filterIndexes, owners, attention, now]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(
    () =>
      buildRows(tree, {
        visibleTaskIds,
        expandedOverrides: openState.overrides,
        defaultExpanded: openState.defaultExpanded,
        processRowStates: filterIndexes.processRowStates ?? new Map(),
        stepRowsExpandable,
        sortEntries,
        projectMatch: buildProjectMatcher(filter, filterIndexes),
      }),
    [tree, visibleTaskIds, openState, filterIndexes, stepRowsExpandable, sortEntries, filter],
  );
  const offsets = useMemo(() => buildRowOffsets(rows, rowHeight), [rows, rowHeight]);
  const bodyHeight = offsets[offsets.length - 1];

  const timelineRef = useRef<HTMLDivElement>(null);
  const toTimelinePoint = useCallback((clientX: number, clientY: number) => {
    const rect = timelineRef.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  }, []);
  // --- 選択（複数選択できる。同じタスクがほかの場所にもあれば、そちらも強調する） ---
  const [selection, setSelection] = useState<RowSelection>(EMPTY_SELECTION);
  const selectedRows = useMemo(() => rows.filter((row) => selection.keys.has(row.key)), [rows, selection]);
  const selectedTaskIds = useMemo(() => new Set(selectedRows.map((row) => row.task.id)), [selectedRows]);
  const selectionFor = useCallback(
    (row: GanttRow) => (selection.keys.has(row.key) && selectedRows.length > 1 ? selectedRows : [row]),
    [selection, selectedRows],
  );
  /** クリック: そのまま → その行だけ、Ctrl(Cmd) → 足す・外す、Shift → 起点からその行まで */
  const selectRow = useCallback(
    (row: GanttRow, event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
      setSelection((prev) => {
        if (event.shiftKey && prev.anchor) {
          return { keys: rangeKeys(rows, prev.anchor, row.key), anchor: prev.anchor, focus: row.key };
        }
        if (event.ctrlKey || event.metaKey) {
          const keys = new Set(prev.keys);
          if (keys.has(row.key)) keys.delete(row.key);
          else keys.add(row.key);
          return { keys, anchor: row.key, focus: row.key };
        }
        return { keys: new Set([row.key]), anchor: row.key, focus: row.key };
      });
    },
    [rows],
  );

  // --- 元に戻す / やり直し と、保存のコマンド ---
  const undoStack = useUndoStack();
  const tasksRef = useLatestRef(tasks);
  // 元に戻すときは、その時点の最新のタスクと比べる
  const getLatestTasks = useCallback(() => tasksRef.current, [tasksRef]);
  const commands = useMemo(
    () =>
      // getTasks は保存・元に戻すとき（イベントの中）だけ呼ばれ、描画中には読まない
      // eslint-disable-next-line react-hooks/refs
      createGanttCommands({
        actions,
        record: undoStack.record,
        clear: undoStack.clear,
        getTasks: getLatestTasks,
      }),
    [actions, undoStack.record, undoStack.clear, getLatestTasks],
  );

  const rowsByKey = useMemo(() => new Map(rows.map((row) => [row.key, row])), [rows]);

  /** 画面の横位置の日付（タイムラインの外なら null） */
  const dateAtPoint = useCallback(
    (clientX: number) => {
      const { x } = toTimelinePoint(clientX, 0);
      return x < 0 || x > scale.width ? null : scale.xToDate(x);
    },
    [scale, toTimelinePoint],
  );
  /** 画面の位置にあるタスク: バー（工程を含む）があればそのタスク、なければその行のタスク（工程行なら工程行のタスク） */
  const taskAtPoint = useCallback(
    (clientX: number, clientY: number) => {
      const element = document.elementFromPoint?.(clientX, clientY);
      const bar = element?.closest<HTMLElement>('.cg-timeline [data-task-id]');
      if (bar) return Number(bar.dataset.taskId);
      const rowKey = element?.closest<HTMLElement>('.cg-timeline [data-row-key]')?.dataset.rowKey;
      const row = rowKey ? rowsByKey.get(rowKey) : undefined;
      return row ? row.task.id : null;
    },
    [rowsByKey],
  );

  const editing = useGanttEditing({
    commands,
    links,
    tree,
    pxPerDay: scale.pxPerDay,
    holidays: holidaySet,
    toTimelinePoint,
    dateAtPoint,
    taskAtPoint,
  });
  // --- 工程と工程の間の文字（工程行の中の、前の工程 → 次の工程 のリンクの label） ---
  const linkByPair = useMemo(() => new Map(links.map((link) => [`${link.source}-${link.target}`, link])), [links]);
  const gapLinkAfter = useCallback(
    (row: GanttRow, step: Task) => {
      const index = row.steps.findIndex((item) => item.task.id === step.id);
      const next = index >= 0 ? row.steps[index + 1] : undefined;
      return next ? linkByPair.get(`${step.id}-${next.task.id}`) ?? null : null;
    },
    [linkByPair],
  );
  const editGapLabel = useCallback(
    async (link: Link) => {
      const value = await showPrompt('工程と工程の間に出す文字（例: 設計レビュー中。空にすると消します）', link.label ?? '');
      if (value === null) return;
      await commands.setLinkLabel(link, value);
    },
    [commands],
  );

  const menus = useGanttMenus({
    gapLinkAfter,
    onEditGapLabel: (link) => void editGapLabel(link),
    commands,
    selectionFor,
    tasks,
    tree,
    owners,
    today: now,
    filter,
    onFilterChange,
    holidays: holidaySet,
    onAddHoliday,
    onRemoveHoliday,
    obsidianHome,
  });

  // リンクの矢印のために、タスクがどの行（工程なら段も）に描かれているかを持つ
  const placements = useMemo(() => {
    const map = new Map<number, BarPlacement[]>();
    const add = (taskId: number, placement: BarPlacement) => {
      const list = map.get(taskId);
      if (list) list.push(placement);
      else map.set(taskId, [placement]);
    };
    rows.forEach((row, rowIndex) => {
      if (row.steps.length > 0) {
        for (const step of row.steps) add(step.task.id, { rowIndex, lane: step.lane, rowTaskId: row.task.id });
      } else {
        add(row.task.id, { rowIndex, lane: 0, rowTaskId: row.task.id });
      }
    });
    return map;
  }, [rows]);

  // --- スクロール ---
  const scrollRef = useRef<HTMLDivElement>(null);
  // スマホ・タブレットでは、長押しを右クリックの代わりにする
  const rootRef = useRef<HTMLDivElement>(null);
  useLongPressContextMenu(rootRef);
  const [viewport, setViewport] = useState({ top: 0, left: 0, width: 1200, height: 800 });
  const leftDateRef = useRef<Date | null>(null);
  const lastScaleRef = useRef<TimelineScale | null>(null);

  const readViewport = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    setViewport({
      top: element.scrollTop,
      left: element.scrollLeft,
      width: element.clientWidth || 1200,
      height: element.clientHeight || 800,
    });
  }, []);

  // 初めは今日の少し前を左端に。ズームを変えたら、左端の日付を保つ
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element || lastScaleRef.current === scale) return;
    const leftDate = leftDateRef.current ?? new Date(startOfDay(today).getTime() - INITIAL_DAYS_BEFORE_TODAY * 864e5);
    lastScaleRef.current = scale;
    element.scrollLeft = Math.max(0, scale.dateToX(leftDate));
    readViewport();
  }, [scale, today, readViewport]);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => readViewport());
    observer.observe(element);
    return () => observer.disconnect();
  }, [readViewport]);

  // --- 行のドラッグ（並べ替え・親の付け替え）とキーボード ---
  const gridBodyRef = useRef<HTMLDivElement>(null);
  /** 行の移動。同じ工程行の中で工程を前後へ動かしたときは、工程の順番の変更にする（リンクと日程も並べ直す） */
  const moveRowPlaces = useCallback(
    async (moves: PlaceMove[], toParentId: number, beforeChildId: number | null) => {
      const order = stepOrderAfterMove(tree, moves, toParentId, beforeChildId);
      if (order) return !!(await commands.reorderSteps(order.rowId, order.next, order.current));
      return commands.movePlaces(moves, toParentId, beforeChildId);
    },
    [commands, tree],
  );
  const rowDrag = useRowDrag({
    // 列見出しで並べ替えている間は、行の位置と並び順が合わないので、行の中へ落として子にすることだけができる
    intoOnly: !!sort,
    rows,
    offsets,
    tree,
    gridBodyRef,
    selectionFor,
    onMove: moveRowPlaces,
    // 子にした親の行は開いて、入ったことが見えるようにする
    onExpandRow: (row) => openRows([row.key]),
  });

  const scrollToRow = useCallback(
    (rowIndex: number) => {
      const element = scrollRef.current;
      if (!element) return;
      const visibleHeight = (element.clientHeight || 800) - headerHeight;
      if (offsets[rowIndex] < element.scrollTop) element.scrollTop = offsets[rowIndex];
      else if (offsets[rowIndex + 1] > element.scrollTop + visibleHeight) {
        element.scrollTop = offsets[rowIndex + 1] - visibleHeight;
      }
    },
    [offsets, headerHeight],
  );

  // H / ? キーで出すショートカットの一覧
  const [showShortcutHelp, setShowShortcutHelp] = useState(false);

  // --- 工程の選択（工程行の中の工程のバーをクリック） ---
  // 選んだ工程には A（この後に工程を追加）・Enter（編集）・Delete（削除）が効く。
  // その工程行の行だけを選んでいる間だけ有効（ほかの行を選んだり、工程行の空いた所を押したりしたら外れる）
  const [selectedStep, setSelectedStep] = useState<{ rowKey: string; stepId: number } | null>(null);
  const activeStep =
    selectedStep && selection.focus === selectedStep.rowKey && selection.keys.size === 1 ? selectedStep : null;
  const onSelectedStepKey = (key: 'add' | 'edit' | 'delete') => {
    if (!activeStep) return false;
    const row = rowsByKey.get(activeStep.rowKey);
    const step = row?.steps.find((item) => item.task.id === activeStep.stepId)?.task;
    if (!row || !step) return false;
    if (key === 'add') menus.openStepInsert(row.task.id, step);
    else if (key === 'edit') menus.openEditor(row, step);
    else menus.confirmDeleteStep(row.task.id, step);
    return true;
  };

  // S キー用に、タイムライン上のマウスの位置を覚えておく
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const openScheduleAtPointer = useCallback(() => {
    const pointer = pointerRef.current;
    if (!pointer) return false;
    const date = dateAtPoint(pointer.x);
    const taskId = taskAtPoint(pointer.x, pointer.y);
    const task = taskId !== null ? tree.taskMap.get(taskId) : undefined;
    if (!date || !task) return false;
    menus.openScheduleModal(task, date);
    return true;
  }, [dateAtPoint, menus, taskAtPoint, tree]);


  // --- ⧉（複数の場所）から、ほかの場所へ移る ---
  // その場所の先祖を開いて行を選び、見える所までスクロールする。開いて行ができてからスクロールするので、
  // 行がまだなければ覚えておき、行ができたときに動かす
  const pendingRevealRef = useRef<string | null>(null);
  const revealPlace = useCallback(
    (path: readonly number[]) => {
      const key = path.join('/');
      openAncestors(path);
      setSelection({ keys: new Set([key]), anchor: key, focus: key });
      const rowIndex = rows.findIndex((row) => row.key === key);
      if (rowIndex >= 0) scrollToRow(rowIndex);
      else pendingRevealRef.current = key;
    },
    [openAncestors, rows, scrollToRow],
  );
  useEffect(() => {
    const key = pendingRevealRef.current;
    if (key === null) return;
    pendingRevealRef.current = null;
    const rowIndex = rows.findIndex((row) => row.key === key);
    if (rowIndex >= 0) scrollToRow(rowIndex);
    else notify('その場所は、今の絞り込みでは表示されていません。', 'info');
  }, [rows, scrollToRow]);
  // --- 右側の検索パネル（F キーで開く）と、結果のドラッグでの配置 ---
  // 置いたあとの行は、取り直したデータで描かれる。保存を待つ間に描き直されていれば、最新の行で探す
  const revealPlaceRef = useLatestRef(revealPlace);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchFocusRequest, setSearchFocusRequest] = useState(0);
  const [placeMode, setPlaceMode] = useLocalStorage<PlaceMode>('gantt_searchPlaceMode', 'relation');
  const [searchWidth, setSearchWidth] = useLocalStorage<number>('gantt_searchPanelWidth', 340);
  const openSearch = useCallback(() => {
    setSearchOpen(true);
    setSearchFocusRequest((count) => count + 1);
  }, []);
  const handleSearchDrop = useCallback(
    async (drop: SearchDrop) => {
      const placed = await commands.placeTasks(drop.mode, drop.taskIds, drop.toParentId, drop.beforeChildId, drop.shiftDays);
      if (!placed || placed.length === 0) return;
      notify(`${placed.length}件を${drop.mode === 'copy' ? 'コピー' : 'リレーション'}で置きました`, 'success');
      // 置いた行（先頭）へ移る。行は取り直したデータで描かれるので、できてから動かす
      revealPlaceRef.current([...drop.parentPath, placed[0].task_id]);
    },
    [commands, revealPlaceRef],
  );
  const searchDrop = useSearchDrop({
    mode: placeMode,
    rows,
    offsets,
    tree,
    gridBodyRef,
    timelineRef,
    dateAtPoint,
    onDrop: (drop) => void handleSearchDrop(drop),
  });
  const searchTarget = searchDrop.drag?.target ?? null;

  /** Alt + 矢印: 選んでいる行をキーボードで動かす（ドラッグの代わり） */
  const moveSelectedRows = useCallback(
    async (direction: RowMoveDirection) => {
      if (sort && (direction === 'up' || direction === 'down')) {
        notify('並べ替え中は、順番を変えられません。見出しをクリックして元の並び順に戻してください。', 'info');
        return;
      }
      const result = planKeyboardMove(direction, selectedRows, tree);
      if ('reason' in result) {
        notify(result.reason, 'info');
        return;
      }
      const { plan } = result;
      await moveRowPlaces(plan.moves, plan.toParentId, plan.beforeChildId);
      // 親が変わると行のキーも変わるので、選択を動かした行に付け替える。入った先の親は開いて見えるようにする
      if (plan.toParentId !== 0 && plan.toParentId !== selectedRows[0]?.parentId) {
        const toParentKey = plan.newKeys[0]?.split('/').slice(0, -1).join('/');
        if (toParentKey) openRows([toParentKey]);
      }
      const focus = plan.newKeys[plan.newKeys.length - 1] ?? null;
      setSelection({ keys: new Set(plan.newKeys), anchor: plan.newKeys[0] ?? null, focus });
    },
    [moveRowPlaces, openRows, selectedRows, sort, tree],
  );

  useCustomGanttKeyboard({
    onMoveRows: (direction) => void moveSelectedRows(direction),
    openSearch,
    rows,
    selection,
    setSelection,
    commands,
    undoStack,
    openEditor: menus.openEditor,
    openTaskEditor: menus.openTaskEditor,
    scrollToRow,
    createObsidianNote: menus.createObsidianNote,
    openScheduleAtPointer,
    openShortcutHelp: () => setShowShortcutHelp(true),
    onSelectedStepKey,
  });

  const showPlacesMenu = (event: React.MouseEvent, row: GanttRow) => {
    event.preventDefault();
    event.stopPropagation();
    const nameOf = (id: number) => {
      const task = tree.taskMap.get(id);
      return task ? `[${task.id}] ${task.text}` : `[${id}]`;
    };
    const items = placePaths(tree, row.task.id).map((path) => {
      const parents = path.slice(0, -1);
      const here = path.join('/') === row.key;
      return {
        icon: here ? '📍' : '↪',
        label: `${parents.length > 0 ? parents.map(nameOf).join(' > ') : '（最上位）'}${here ? '（この行）' : ''}`,
        action: () => revealPlace(path),
      };
    });
    menus.showMenu(event, items);
  };

  // --- 外部からの入力画面オープン要求 ---
  // タスクが読み込まれていれば、主の親の先祖を開いてその行を選び、編集画面を開く。開けたら知らせる（スクロールも）
  const [openedRequestId, setOpenedRequestId] = useState<number | null>(null);
  const notifiedRequestIdRef = useRef<number | null>(null);
  const requestedTask = externalOpenTaskRequest ? tree.taskMap.get(externalOpenTaskRequest.taskId) : undefined;
  if (externalOpenTaskRequest && requestedTask && externalOpenTaskRequest.requestId !== openedRequestId) {
    setOpenedRequestId(externalOpenTaskRequest.requestId);
    const path = primaryPath(requestedTask, tree.taskMap);
    openAncestors(path);
    const key = path.join('/');
    setSelection({ keys: new Set([key]), anchor: key, focus: key });
    menus.openTaskEditor(requestedTask);
  }
  useEffect(() => {
    if (openedRequestId === null || notifiedRequestIdRef.current === openedRequestId) return;
    notifiedRequestIdRef.current = openedRequestId;
    const rowIndex = rows.findIndex((row) => row.key === selection.focus);
    if (rowIndex >= 0) scrollToRow(rowIndex);
    window.focus();
    onExternalOpenHandled(openedRequestId);
  }, [openedRequestId, rows, selection.focus, scrollToRow, onExternalOpenHandled]);

  // 印刷モードにしたら、今日の位置へスクロールする（今の予定から印刷できるように）
  const wasPrintModeRef = useRef(isPrintMode);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (isPrintMode && !wasPrintModeRef.current && element) {
      element.scrollLeft = Math.max(0, scale.dateToX(now) - INITIAL_DAYS_BEFORE_TODAY * scale.pxPerDay);
      readViewport();
    }
    wasPrintModeRef.current = isPrintMode;
  }, [isPrintMode, scale, now, readViewport]);

  // ガントチャートを押したら、外（ツールバーのボタン・検索欄など）のフォーカスを外す。
  // ドラッグは押したときに preventDefault するのでフォーカスが移らず、ツールバーのボタンにフォーカスが
  // 残ったままだと、そこでキーが止められて Ctrl+Z などのショートカットが効かない
  const releaseOutsideFocus = (event: React.PointerEvent<HTMLDivElement>) => {
    const root = event.currentTarget;
    const active = document.activeElement;
    // ポータル（モーダルなど）の中の操作は、React のイベントとしてはここを通るが、触らない
    if (!root.contains(event.target as Node)) return;
    if (active instanceof HTMLElement && active !== document.body && !root.contains(active)) active.blur();
  };

  // --- 掴みスクロール（タイムラインの空き領域の左ドラッグ、どこでも中ボタンのドラッグ） ---
  const grabbedRef = useRef(false);
  const handleTimelinePointerDown = (event: React.PointerEvent) => {
    const target = event.target as Element;
    const isMiddle = event.button === 1;
    if (!isMiddle && (event.button !== 0 || target.closest(NON_GRAB_SELECTOR))) return;
    const element = scrollRef.current;
    if (!element) return;
    event.preventDefault();
    const origin = { x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop };
    grabbedRef.current = false;
    const handleMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - origin.x;
      const dy = moveEvent.clientY - origin.y;
      if (!grabbedRef.current && Math.abs(dx) <= GRAB_THRESHOLD_PX && Math.abs(dy) <= GRAB_THRESHOLD_PX) return;
      grabbedRef.current = true;
      element.classList.add('grabbing');
      element.scrollLeft = origin.left - dx;
      element.scrollTop = origin.top - dy;
    };
    const handleUp = () => {
      element.classList.remove('grabbing');
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      // 掴んで動かしたあとのクリックで選択を変えないよう、このイベントの処理が終わってから戻す
      window.setTimeout(() => {
        grabbedRef.current = false;
      }, 0);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const handleRowClick = (row: GanttRow, event: React.MouseEvent, fromList = false) => {
    if (rowDrag.consumeClickAfterDrag() || editing.consumeClickAfterDrag() || grabbedRef.current) return;
    // 工程のバーのクリックは工程を選ぶ（バーの onClick）。それ以外の所をクリックしたら工程の選択を外す
    if (!(event.target as Element).closest('.cg-step')) setSelectedStep(null);
    selectRow(row, event);
    if (fromList) revealBar(row);
  };
  /**
   * タスクリストの行をクリックしたら、そのバーの始まりが見えるようにタイムラインを横へスクロールする
   * （見えていれば動かさない）。工程行は、まだ終わっていない工程（進捗 100% 未満）の一番早い開始日から。
   * 工程がすべて終わっていれば、最初の工程から
   */
  const revealBar = (row: GanttRow) => {
    const element = scrollRef.current;
    if (!element) return;
    const steps = row.steps.map((step) => step.task);
    const active = steps.filter((task) => !isTaskDone(task));
    const starts = (steps.length > 0 ? (active.length > 0 ? active : steps) : [row.task])
      .map((task) => parseDateTime(String(task.start_date ?? '')))
      .filter((date) => !Number.isNaN(date.getTime()))
      .map((date) => scale.dateToX(date));
    if (starts.length === 0) return;
    const startX = Math.min(...starts);
    const left = element.scrollLeft;
    const right = left + element.clientWidth - gridPaneWidth;
    if (startX >= left && startX <= right - scale.pxPerDay) return;
    element.scrollLeft = Math.max(0, startX - 2 * scale.pxPerDay);
  };
  /** 選択の外の行を右クリックしたら、その行だけを選ぶ（選択の中なら選択のまま） */
  const selectForMenu = (row: GanttRow) => {
    if (!selection.keys.has(row.key)) setSelection({ keys: new Set([row.key]), anchor: row.key, focus: row.key });
  };
  const handleRowContextMenu = (row: GanttRow, event: React.MouseEvent) => {
    selectForMenu(row);
    menus.onRowContextMenu(event, row, null);
  };
  /** タイムラインの行の右クリック: バーの上なら行のメニュー、空いた所なら空き領域のメニュー */
  const handleTimelineRowContextMenu = (row: GanttRow, event: React.MouseEvent) => {
    const date = dateAtPoint(event.clientX);
    if ((event.target as Element).closest('.cg-bar')) {
      selectForMenu(row);
      menus.onRowContextMenu(event, row, date);
    } else {
      menus.onEmptyContextMenu(event, row, date);
    }
  };

  const handleScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    leftDateRef.current = scale.xToDate(element.scrollLeft);
    readViewport();
  };

  // 見えている範囲（タイムラインの座標）
  const timelineFrom = viewport.left - OVERSCAN_PX;
  const timelineTo = viewport.left + viewport.width - gridPaneWidth + OVERSCAN_PX;
  const [firstRow, lastRow] = visibleRowRange(offsets, viewport.top - OVERSCAN_PX, viewport.top + viewport.height + OVERSCAN_PX);
  const visibleRows = rows.slice(firstRow, lastRow);

  // --- 休日・出張 ---
  const tripMap = useMemo(
    () => new Map(businessTrips.filter((trip) => trip.date).map((trip) => [trip.date.trim(), trip.type])),
    [businessTrips],
  );
  const dayBackgrounds = useMemo(() => {
    const backgrounds: { key: string; x: number; className: string }[] = [];
    const showWeekends = scale.pxPerDay >= MIN_PX_PER_DAY_FOR_WEEKENDS;
    for (const day of scale.daysInRange(timelineFrom, timelineTo)) {
      const dateKey = formatDateToYMD(day);
      const trip = tripMap.get(dateKey);
      let className = '';
      if (trip === 'normal_trip') className = 'business-trip-normal';
      else if (trip === 'day_trip') className = 'business-trip-day';
      else if (showWeekends && (day.getDay() === 0 || day.getDay() === 6 || holidaySet.has(dateKey))) className = 'weekend';
      if (className) backgrounds.push({ key: dateKey, x: scale.dateToX(day), className });
    }
    return backgrounds;
  }, [scale, timelineFrom, timelineTo, tripMap, holidaySet]);

  const todayX = scale.dateToX(now);
  // 行が少ないときも、見えている所の下まで背景を敷く（行の下の空き領域の右クリックで、新しいプロジェクト・タスクを足せるように）。
  // 印刷では行の高さだけにする
  const paneHeight = isPrintMode ? bodyHeight : Math.max(bodyHeight, viewport.height - headerHeight);
  const linkViewBox = {
    left: Math.max(0, timelineFrom),
    top: Math.max(0, viewport.top - OVERSCAN_PX),
    width: Math.max(0, Math.min(scale.width, timelineTo) - Math.max(0, timelineFrom)),
    height: Math.max(0, Math.min(bodyHeight, viewport.top + viewport.height + OVERSCAN_PX) - Math.max(0, viewport.top - OVERSCAN_PX)),
  };
  const gridLines = cellsInRange(scale.bottomRow, timelineFrom, timelineTo);

  const rootStyle = {
    '--cg-grid-width': `${gridPaneWidth}px`,
    '--cg-row-height': `${rowHeight}px`,
    '--cg-bar-height': `${barHeight}px`,
    '--cg-font-size': `${Math.max(8, Math.round(12 * zoom))}px`,
    '--cg-bar-font-size': `${Math.max(8, Math.round(10 * zoom))}px`,
    '--cg-grid-font-size': `${Math.max(8, Math.round(listFontSize * zoom))}px`,
  } as CSSProperties;

  const barTop = (lane: number) => lane * rowHeight + Math.round((rowHeight - barHeight) / 2);

  /** 工程行の中の、工程と工程の間（前の工程 → 次の工程 のリンクがあるところだけ）。線は前の工程の終わりから次の工程の始まりまで */
  const stepGapsOf = (row: GanttRow) =>
    row.steps.slice(0, -1).flatMap((step, index) => {
      const next = row.steps[index + 1];
      const link = linkByPair.get(`${step.task.id}-${next.task.id}`);
      if (!link) return [];
      const from = barPosition(editing.previewTask(step.task, row.task.id), scale);
      const to = barPosition(editing.previewTask(next.task, row.task.id), scale);
      if (!from || !to) return [];
      const left = from.left + from.width;
      const width = Math.max(0, to.left - left);
      const label = link.label ?? '';
      if (!label && width < 4) return [];
      return [{ link, lane: step.lane, left, width, label }];
    });

  /**
   * 工程と工程の間の線のダブルクリックで、間の文字を入れる・変える。線のまわりの細い帯だけが受ける。
   * 工程のバーより先に描き、バーの下に置く（間に別の工程のバーがあれば、そのバーの方が受ける）。
   * 帯の高さは、線（段の下から 6px）を挟んで上下に少しずつ
   */
  const renderStepGapHits = (row: GanttRow) =>
    stepGapsOf(row).map(({ link, lane, left, width }) =>
      width < 4 ? null : (
        <div
          key={`gap-hit-${link.id}`}
          className="cg-step-gap-hit"
          data-link-id={link.id}
          title={link.label ? 'ダブルクリックで間の文字を変える' : 'ダブルクリックで間の文字を入れる'}
          style={{ left, width, top: (lane + 1) * rowHeight - 12, height: 10 }}
          onDoubleClick={(event) => {
            // 工程行の空いた所のダブルクリック（編集画面を開く）にしない
            event.stopPropagation();
            void editGapLabel(link);
          }}
        />
      ),
    );

  /**
   * 工程行の中の、工程と工程の間の線と文字。文字は間の真ん中に出す（間より長ければ、はみ出して出す）。
   * 文字をダブルクリック・右クリックすると、文字を変える・消す。線のダブルクリックは renderStepGapHits が受ける。
   * 線と文字はバーより上に描くが、クリックは文字だけが受ける（間に別の工程のバーがあっても、そのバーを選んだり右クリックしたりできるように）。
   * 間がなく文字もなければ何も出さない（文字を入れるのは工程の右クリックメニューから）
   */
  const renderStepGaps = (row: GanttRow) =>
    stepGapsOf(row).map(({ link, lane, left, width, label }) => {
      const edit = () => void editGapLabel(link);
      return (
        <div
          key={`gap-${link.id}`}
          className={`cg-step-gap${label ? ' labeled' : ''}`}
          data-link-id={link.id}
          // 工程の段の高さいっぱいに置き、点線と文字は下の方に出す（上の方には工程名を出すので重ならない）
          style={{ left, width, top: lane * rowHeight, height: rowHeight }}
        >
          {label && (
            <span
              className="cg-step-gap-label"
              title={`${label}（ダブルクリック・右クリックで変える）`}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
              onDoubleClick={(event) => {
                event.stopPropagation();
                edit();
              }}
              onContextMenu={(event) => {
                menus.showMenu(event, [
                  { label: '文字を変える…', icon: '💬', action: edit },
                  { label: '文字を消す', icon: '🗑️', action: () => void commands.setLinkLabel(link, '') },
                ]);
              }}
            >
              {label}
            </span>
          )}
        </div>
      );
    });

  /**
   * 工程名をバーの右に小さく出す（工程のバーは短いと名前が読めないため）。段の上の方に出し、下の方の点線・間の文字と
   * 重ならないようにする。次の工程のバーの下に隠れる（並び順で後ろのバーが上に描かれる）
   */
  const renderStepName = (row: GanttRow, step: StepBar) => {
    const position = barPosition(editing.previewTask(step.task, row.task.id), scale);
    if (!position) return null;
    const timing = stepTiming(step.task, step.current, now);
    return (
      <span
        key={`name-${step.task.id}`}
        className="cg-step-name"
        style={{ left: position.left + position.width + 3, top: step.lane * rowHeight }}
      >
        {step.task.text}
        {timing.overdueDays > 0 && <span className="cg-step-status overdue">{timing.overdueDays}日遅れ</span>}
        {timing.waitingDays > 0 && <span className="cg-step-status waiting">{timing.waitingDays}日待ち</span>}
      </span>
    );
  };

  /** 工程のバーのツールチップに足す、遅れと待ちの日数 */
  const stepTimingNote = (step: StepBar) => {
    const timing = stepTiming(step.task, step.current, now);
    const notes = [
      timing.overdueDays > 0 ? `${timing.overdueDays}日遅れ` : '',
      timing.waitingDays > 0 ? `${timing.waitingDays}日待ち` : '',
    ].filter(Boolean);
    return notes.length > 0 ? `\n${notes.join('・')}` : '';
  };

  const renderStep = (row: GanttRow, step: StepBar) => {
    const shown = editing.previewTask(step.task, row.task.id);
    const position = barPosition(shown, scale);
    if (!position) return null;
    const color = stepBarColor(step.task);
    const classes = ['cg-step'];
    if (step.done) classes.push('done');
    if (step.current) classes.push('current');
    if (stepTiming(step.task, step.current, now).overdueDays > 0) classes.push('overdue');
    if (activeStep && activeStep.rowKey === row.key && activeStep.stepId === step.task.id) classes.push('selected');
    return (
      <div
        key={step.task.id}
        className={classes.join(' ')}
        data-task-id={step.task.id}
        title={`[${step.task.id}] ${step.task.text}\n${getOwnerLabel(step.task.owner_id)}${stepTimingNote(step)}`}
        style={{
          left: position.left,
          width: position.width,
          top: barTop(step.lane),
          background: color,
          color: step.task.textColor || undefined,
        }}
        onPointerDown={(event) => editing.onStepPointerDown(event, row, step.task, 'move')}
        onClick={() => setSelectedStep({ rowKey: row.key, stepId: step.task.id })}
        onContextMenu={(event) => menus.onStepContextMenu(event, row, step.task, dateAtPoint(event.clientX))}
        onDoubleClick={(event) => {
          event.stopPropagation();
          menus.openEditor(row, step.task);
        }}
      >
        <span className="cg-step-text">{step.task.text}</span>
        <span
          className="cg-resize start"
          style={{ width: RESIZE_HANDLE_WIDTH }}
          onPointerDown={(event) => editing.onStepPointerDown(event, row, step.task, 'start')}
        />
        <span
          className="cg-resize end"
          style={{ width: RESIZE_HANDLE_WIDTH }}
          onPointerDown={(event) => editing.onStepPointerDown(event, row, step.task, 'end')}
        />
        {linkHandles(step.task)}
      </div>
    );
  };

  /** バーの両端の丸（ここから別のバーへドラッグするとリンクを作る） */
  const linkHandles = (task: Task) =>
    (['start', 'end'] as BarSide[]).map((side) => (
      <span
        key={side}
        className={`cg-link-handle ${side}`}
        title="ドラッグして別のバーへリンクを引く"
        onPointerDown={(event) => editing.onLinkHandlePointerDown(event, task, side)}
      />
    ));

  /** タスクのスケジュールの 📌（日のマスの真ん中。バーの期間の外の日にも出す） */
  const renderPins = (task: Task, top: number) => {
    if (!task.task_schedule || isPrintMode) return null;
    return parseSchedule(task.task_schedule).map((event) => {
      const sourceIndex = event.sourceIndex ?? 0;
      const pin: SchedulePinRef = { taskId: task.id, sourceIndex, date: event.date, text: event.text };
      const dragging = editing.preview?.kind === 'pin' && editing.preview.taskId === task.id && editing.preview.sourceIndex === sourceIndex
        ? editing.preview
        : null;
      const label = `${formatDateToYMD(event.date)} ${event.text.replace(/\d{2}:\d{2}:\d{2}/g, '').trim()}`;
      return (
        <div
          key={`pin-${task.id}-${sourceIndex}`}
          className={`cg-pin${dragging ? ' dragging' : ''}`}
          data-pin-task-id={task.id}
          style={{
            left: scale.dateToX(event.date) + scale.pxPerDay / 2 - PIN_HALF_WIDTH,
            top,
            transform: dragging ? `translate(${dragging.dx}px, ${dragging.dy}px)` : undefined,
          }}
          onPointerDown={(pointerEvent) => editing.onPinPointerDown(pointerEvent, pin)}
          onContextMenu={(menuEvent) => menus.onPinContextMenu(menuEvent, pin)}
        >
          📌
          <span className="cg-pin-tooltip">{label}</span>
        </div>
      );
    });
  };

  /**
   * ハイパーリンクか Redmine のチケットがあれば、クリックで開けるリンク。なければ文字だけ。
   * クリックはハイパーリンク（なければチケット）、Ctrl（Mac は ⌘ も）+クリックは Redmine のチケットを開く。
   * Mac の Ctrl+クリックは右クリックとして届くので、右クリックの方でも受ける。
   */
  const withHyperlink = (task: Task, text: string) => {
    const issue = redmineIssues.get(task.id);
    if (isPrintMode || (!task.hyperlink && !issue)) return text;
    const titleLines = [
      task.hyperlink ?? '',
      issue ? `${task.hyperlink ? 'Ctrl+クリック' : 'クリック'}: Redmine #${issue.issue_id}` : '',
    ].filter(Boolean);
    return (
      <a
        href="#"
        className="cg-hyperlink"
        title={titleLines.join('\n')}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (issue && (event.ctrlKey || event.metaKey || !task.hyperlink)) openRedmineIssue(issue.issue_id);
          else if (task.hyperlink) menus.openHyperlink(task.id, task.hyperlink);
        }}
        onContextMenu={(event) => {
          if (!issue || !event.ctrlKey) return; // ふつうの右クリックは行のメニュー
          event.preventDefault();
          event.stopPropagation();
          openRedmineIssue(issue.issue_id);
        }}
      >
        {text}
      </a>
    );
  };

  // 工程行を開いて出した工程の行は、バーのドラッグを工程の移動として扱う（工程行の中のバーと同じ。稼働日数を保ち、
  // 後ろの工程を押し出す）
  const processRowOf = (row: GanttRow): GanttRow | null => {
    const slash = row.key.lastIndexOf('/');
    const parent = slash > 0 ? rowsByKey.get(row.key.slice(0, slash)) : undefined;
    return parent && isProcessRow(parent.task) ? parent : null;
  };
  /** 複数選択の中の行をつかんで動かすときは、選択中の行をまとめて動かす（端で期間を変えるのはその行だけ） */
  const groupFor = (row: GanttRow) => {
    const targets = selectionFor(row);
    return targets.length > 1 ? planGroupMoves(targets, processRowOf) : null;
  };
  const onBarDrag = (event: React.PointerEvent, row: GanttRow, mode: 'move' | 'start' | 'end') => {
    const group = mode === 'move' ? groupFor(row) : null;
    if (group) {
      editing.onGroupPointerDown(event, group);
      return;
    }
    const processRow = processRowOf(row);
    if (processRow) editing.onStepPointerDown(event, processRow, row.task, mode);
    else editing.onBarPointerDown(event, row.task, mode);
  };

  /** 工程行の空いた所のドラッグ（複数選択の中なら、選択中の行をまとめて動かす） */
  const onProcessRowDrag = (event: React.PointerEvent, row: GanttRow) => {
    const group = groupFor(row);
    if (group) editing.onGroupPointerDown(event, group);
    else editing.onRowPointerDown(event, row);
  };

  const renderBar = (row: GanttRow) => {
    const task = editing.previewTask(row.task, row.task.id);
    const position = barPosition(task, scale);
    if (!position) return null;
    const kindClass = getTaskKindClass(task.kind_task);
    const isMilestone = Number(task.kind_task) === 3;
    const progress = Math.min(1, Math.max(0, task.progress || 0));
    const progressDragging = editing.preview?.kind === 'progress' && editing.preview.taskId === task.id;
    const isContainer = task.kind_task === 2 || isProcessRow(task);
    const parent = row.parentId ? tree.taskMap.get(row.parentId) : undefined;
    const sideLabel = isPrintMode
      ? task.text
      : `[${task.id}] ${task.text}${parent ? ` > [${parent.id}] ${parent.text}` : ''}`;
    return (
      <>
        <div
          className={`cg-bar ${kindClass}${task.is_pinned ? ' pinned-task' : ''}`}
          data-task-id={task.id}
          style={{
            left: position.left,
            width: position.width,
            top: barTop(0),
            background: task.color || undefined,
            color: task.textColor || undefined,
          }}
          // 工程行（工程がないとき）のバーは、工程行の空いた所と同じく工程行ごと動かす
          onPointerDown={isProcessRow(task) ? undefined : (event) => onBarDrag(event, row, 'move')}
        >
          <div className="cg-bar-progress" style={{ width: `${progress * 100}%` }} />
          {isContainer && !isPrintMode && <span className="cg-bar-label">{withHyperlink(task, taskLabel(task))}</span>}
          {!isProcessRow(task) && (
            <>
              {!isMilestone && (
                <>
                  <span
                    className="cg-resize start"
                    style={{ width: RESIZE_HANDLE_WIDTH }}
                    onPointerDown={(event) => onBarDrag(event, row, 'start')}
                  />
                  <span
                    className="cg-resize end"
                    style={{ width: RESIZE_HANDLE_WIDTH }}
                    onPointerDown={(event) => onBarDrag(event, row, 'end')}
                  />
                  <span
                    className={`cg-progress-handle${progressDragging ? ' dragging' : ''}`}
                    title={`進捗 ${Math.round(progress * 100)}%`}
                    style={{ '--cg-progress': `${progress * 100}%` } as React.CSSProperties}
                    onPointerDown={(event) => editing.onProgressPointerDown(event, row.task, position.width)}
                  >
                    <span className="cg-progress-hit" />
                    <span className="cg-progress-mark" />
                  </span>
                </>
              )}
              {linkHandles(row.task)}
            </>
          )}
        </div>
        {(!isContainer || isPrintMode) && (
          <div className="cg-side-label" style={{ left: position.left + position.width + 4, top: 0 }}>
            {withHyperlink(task, sideLabel)}
          </div>
        )}
        {renderPins(row.task, barTop(0))}
      </>
    );
  };

  const rowClassName = (row: GanttRow) => {
    const classes = ['cg-row'];
    if (selection.keys.has(row.key)) classes.push('selected');
    else if (selectedTaskIds.has(row.task.id)) classes.push('same-task');
    if (rowDrag.draggingKeys.has(row.key)) classes.push('dragging');
    const drop = rowDrag.indicator;
    if (drop && rows[drop.rowIndex]?.key === row.key) classes.push(`drop-${drop.position}`);
    // 検索パネルの結果を落とす位置（リレーションで置けないときは赤）
    if (searchTarget && searchTarget.rowIndex !== null && rows[searchTarget.rowIndex]?.key === row.key) {
      classes.push(`drop-${searchTarget.position}`);
      if (searchTarget.invalidReason) classes.push('drop-invalid');
    }
    if (isProcessRow(row.task)) classes.push('process-row');
    if (selection.focus === row.key) classes.push('focused');
    return classes.join(' ');
  };

  return (
    <div
      ref={rootRef}
      className={`custom-gantt${isPrintMode ? ' print' : ''}`}
      style={rootStyle}
      data-testid="custom-gantt"
      onPointerDownCapture={releaseOutsideFocus}
    >
      <div className="cg-scroll" ref={scrollRef} onScroll={handleScroll}>
        <div className="cg-canvas" style={{ width: gridPaneWidth + scale.width, height: headerHeight + paneHeight }}>
          {/* 上: 列名と目盛り（縦スクロールしても上に残る） */}
          <div className="cg-header" style={{ height: headerHeight, width: gridPaneWidth + scale.width }}>
            {gridPaneWidth > 0 && (
              <div className="cg-grid-head" style={{ width: gridPaneWidth, height: headerHeight }}>
                {([
                  ['text', 'cg-col-name', 'Task name', undefined],
                  ['id', 'cg-col-number', 'No.', numberWidth],
                  ['owner', 'cg-col-owner', 'owner', ownerWidth],
                ] as const).map(([field, className, label, width]) => (
                  <div
                    key={field}
                    className={`${className} cg-sortable`}
                    style={width ? { width } : undefined}
                    role="columnheader"
                    aria-sort={sort?.field === field ? (sort.direction === 1 ? 'ascending' : 'descending') : 'none'}
                    title="クリックで並べ替え（昇順 → 降順 → 元の並び順）"
                    onClick={() => toggleSort(field)}
                  >
                    {label}
                    {sort?.field === field && <span className="cg-sort-mark">{sort.direction === 1 ? '▲' : '▼'}</span>}
                    <span
                      className={`cg-col-resizer${resizingField === field ? ' active' : ''}`}
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={`${label} の幅`}
                      title="ドラッグで列の幅を変える"
                      onPointerDown={(event) => beginColumnResize(event, field)}
                      onClick={(event) => event.stopPropagation()}
                    />
                  </div>
                ))}
              </div>
            )}
            <div
              className="cg-scale"
              style={{ width: scale.width, height: headerHeight }}
              onContextMenu={(event) => {
                const date = dateAtPoint(event.clientX);
                if (date) menus.onHeaderContextMenu(event, date);
              }}
            >
              {/* 今日の線の上の「Now」 */}
              {!isPrintMode && (
                <div className="cg-now-label" style={{ left: todayX, top: headerHeight - scaleRowHeight }}>Now</div>
              )}
              {scale.headerRows.map((cells, rowIndex) => (
                <div key={rowIndex} className="cg-scale-row" style={{ top: rowIndex * scaleRowHeight, height: scaleRowHeight }}>
                  {cellsInRange(cells, timelineFrom, timelineTo).map((cell) => (
                    <div key={cell.key} className="cg-scale-cell" style={{ left: cell.x, width: cell.width }}>
                      <span className="cg-scale-label">{cell.label}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div className="cg-body" style={{ height: paneHeight }}>
            {/* 左: タスクリスト（横スクロールしても左に残る） */}
            {gridPaneWidth > 0 && (
              <div
                className="cg-grid"
                ref={gridBodyRef}
                style={{ width: gridPaneWidth, height: paneHeight }}
                // 行のない所の右クリック（行の上は行が受け取る）
                onContextMenu={(event) => {
                  if (event.target === event.currentTarget) menus.onEmptyContextMenu(event, null, null);
                }}
              >
                {visibleRows.map((row, index) => {
                  const rowIndex = firstRow + index;
                  const iconName = getTaskIconName(row.task, row.expanded, row.hasChildren);
                  const extension = iconName === 'excalidraw' ? 'ico' : 'svg';
                  return (
                    <div
                      key={row.key}
                      className={rowClassName(row)}
                      data-row-key={row.key}
                      title={rowTitle(row)}
                      // 名前が切れているかは幅しだいなので、マウスを載せたときに測ってツールチップを決める
                      onMouseEnter={(event) => {
                        const text = event.currentTarget.querySelector<HTMLElement>('.cg-text');
                        const truncated = !!text && text.scrollWidth > text.clientWidth;
                        const title = rowTitle(row, truncated);
                        if (title) event.currentTarget.title = title;
                        else event.currentTarget.removeAttribute('title');
                      }}
                      style={{ top: offsets[rowIndex], height: offsets[rowIndex + 1] - offsets[rowIndex] }}
                      onClick={(event) => handleRowClick(row, event, true)}
                      onDoubleClick={() => menus.openEditor(row)}
                      onContextMenu={(event) => handleRowContextMenu(row, event)}
                      onPointerDown={(event) => rowDrag.onGridRowPointerDown(event, row)}
                    >
                      <div className="cg-col-name" style={{ paddingLeft: row.depth * BASE_INDENT * zoom + 4 }}>
                        <button
                          type="button"
                          className={`cg-toggle${row.hasChildren ? '' : ' empty'}`}
                          aria-label={row.expanded ? '折りたたむ' : '展開する'}
                          tabIndex={-1}
                          onClick={(event) => {
                            event.stopPropagation();
                            if (row.hasChildren) toggleRow(row);
                          }}
                        >
                          {row.hasChildren ? (row.expanded ? '▾' : '▸') : ''}
                        </button>
                        <span className="cg-icon" style={{ backgroundImage: `url(${ICON_BASE_PATH}/${iconName}.${extension})` }} />
                        <span className="cg-text">{row.task.text}</span>
                        {redmineIssues.has(row.task.id) && !isPrintMode && (
                          <a
                            href="#"
                            className="cg-redmine-badge"
                            title={`Redmine #${redmineIssues.get(row.task.id)!.issue_id}${
                              redmineIssues.get(row.task.id)!.status_name ? ` ${redmineIssues.get(row.task.id)!.status_name}` : ''
                            }（クリックで開く）`}
                            onPointerDown={(event) => event.stopPropagation()}
                            onDoubleClick={(event) => event.stopPropagation()}
                            onClick={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              openRedmineIssue(redmineIssues.get(row.task.id)!.issue_id);
                            }}
                          >
                            R
                          </a>
                        )}
                        {redmineIssues.get(row.task.id)?.status_name && !isPrintMode && (
                          <span className="cg-redmine-status" title="Redmine のチケットのステータス">
                            {redmineIssues.get(row.task.id)!.status_name}
                          </span>
                        )}
                        {row.placeCount > 1 && (
                          <button
                            type="button"
                            className="cg-multi"
                            title={`${row.placeCount}か所に表示（クリックで、ほかの場所へ移る）`}
                            tabIndex={-1}
                            onPointerDown={(event) => event.stopPropagation()}
                            onDoubleClick={(event) => event.stopPropagation()}
                            onClick={(event) => showPlacesMenu(event, row)}
                          >
                            ⧉{row.placeCount}
                          </button>
                        )}
                      </div>
                      {/* No.: タスクID（バーの [id] と同じ）。リンクがあれば、クリックでリンクを開く */}
                      <div className="cg-col-number" style={{ width: numberWidth }}>{withHyperlink(row.task, String(row.task.id))}</div>
                      <div className="cg-col-owner" style={{ width: ownerWidth }}>{getOwnerLabel(ownerOfRow(row))}</div>
                    </div>
                  );
                })}
                {searchTarget?.position === 'end' && (
                  <div className={`cg-drop-end${searchTarget.invalidReason ? ' invalid' : ''}`} style={{ top: bodyHeight }} />
                )}
              </div>
            )}

            {/* 右: タイムライン */}
            <div
              className="cg-timeline"
              ref={timelineRef}
              style={{ width: scale.width, height: paneHeight }}
              onPointerDown={handleTimelinePointerDown}
              onPointerMove={(event) => {
                pointerRef.current = { x: event.clientX, y: event.clientY };
              }}
              onPointerLeave={() => {
                pointerRef.current = null;
              }}
              // 行のない所の右クリック（行の上は行が受け取る）
              onContextMenu={(event) => menus.onEmptyContextMenu(event, null, dateAtPoint(event.clientX))}
            >
              {dayBackgrounds.map((day) => (
                <div key={day.key} className={`cg-day ${day.className}`} style={{ left: day.x, width: scale.pxPerDay }} />
              ))}
              {gridLines.map((cell) => (
                <div key={cell.key} className="cg-grid-line" style={{ left: cell.x }} />
              ))}
              {visibleRows.map((row, index) => {
                const rowIndex = firstRow + index;
                return (
                  <div
                    key={row.key}
                    className={rowClassName(row)}
                    data-row-key={row.key}
                    style={{ top: offsets[rowIndex], height: offsets[rowIndex + 1] - offsets[rowIndex] }}
                    onClick={(event) => handleRowClick(row, event)}
                    onDoubleClick={() => menus.openEditor(row)}
                    onContextMenu={(event) => handleTimelineRowContextMenu(row, event)}
                    // 工程行の空いた所をドラッグすると、全工程をまとめて動かす
                    onPointerDown={isProcessRow(row.task) ? (event) => onProcessRowDrag(event, row) : undefined}
                  >
                    {row.steps.length > 0 ? (
                      <>
                        {renderStepGapHits(row)}
                        {row.steps.map((step) => (
                          <Fragment key={step.task.id}>
                            {renderStep(row, step)}
                            {renderStepName(row, step)}
                            {renderPins(step.task, barTop(step.lane))}
                          </Fragment>
                        ))}
                        {renderStepGaps(row)}
                        {/* 工程行のタスクそのもののスケジュール */}
                        {renderPins(row.task, barTop(0))}
                      </>
                    ) : (
                      renderBar(row)
                    )}
                  </div>
                );
              })}
              <LinkLayer
                links={links}
                placements={placements}
                taskMap={tree.taskMap}
                offsets={offsets}
                rowHeight={rowHeight}
                firstRow={firstRow}
                lastRow={lastRow}
                barPosition={(task, rowTaskId) => barPosition(editing.previewTask(task, rowTaskId), scale)}
                draft={editing.linkDraft}
                viewBox={linkViewBox}
                onLinkDelete={editing.onLinkDelete}
              />
              <div className="cg-today" style={{ left: todayX }} title="Now" />
              {searchTarget?.position === 'end' && (
                <div className={`cg-drop-end${searchTarget.invalidReason ? ' invalid' : ''}`} style={{ top: bodyHeight }} />
              )}
              {/* コピーで落とす日（その日を開始日にする） */}
              {placeMode === 'copy' && searchTarget?.date && (
                <div
                  className="cg-drop-date"
                  style={{ left: scale.dateToX(startOfDay(searchTarget.date)), width: Math.max(2, scale.pxPerDay) }}
                />
              )}
            </div>
          </div>
        </div>
      </div>
      {searchOpen && !isPrintMode && (
        <SearchPanel
          tree={tree}
          mode={placeMode}
          onModeChange={setPlaceMode}
          width={searchWidth}
          onWidthChange={setSearchWidth}
          focusRequest={searchFocusRequest}
          onClose={() => setSearchOpen(false)}
          onReveal={(task) => revealPlace(primaryPath(task, tree.taskMap))}
          onEdit={menus.openTaskEditor}
          onResultPointerDown={searchDrop.onResultPointerDown}
          consumeClickAfterDrag={searchDrop.consumeClickAfterDrag}
        />
      )}
      {searchDrop.drag && (
        <div
          className={`cg-search-ghost${searchTarget?.invalidReason ? ' invalid' : ''}`}
          style={{ left: searchDrop.drag.x + 14, top: searchDrop.drag.y + 12 }}
        >
          {placeMode === 'copy' ? '📋 コピー' : '🔗 リレーション'}:{' '}
          {searchDrop.drag.tasks.length === 1
            ? `[${searchDrop.drag.tasks[0].id}] ${searchDrop.drag.tasks[0].text}`
            : `${searchDrop.drag.tasks.length}件`}
          {placeMode === 'copy' && searchTarget?.date && ` → ${formatDateToYMD(searchTarget.date)} から`}
          {searchTarget?.invalidReason && <div className="cg-search-ghost-reason">{searchTarget.invalidReason}</div>}
        </div>
      )}
      {menus.overlay}
      {showShortcutHelp && <ShortcutHelpModal onClose={() => setShowShortcutHelp(false)} />}
    </div>
  );
}
