/**
 * WIP ボードのパネル（右上）
 *
 * 開いている図面の隣に <図面名>.wip.json があるときだけ出る。ふつうの図面では何も描かない。
 * - 人ごとの WIP 件数（上限を超えたら赤）
 * - ボードを描く（段と列の枠。まだ無いときだけ）
 * - 枠の大きさを変える（高さは人ごと、幅は列ごとで全員共通）
 * - 整列: 枠の中のタスクを、今の並び順のまま左上から詰めて並べ直す（元に戻すで 1 回分戻せる）
 * - ボード全体を見る: このパネルと左のプロパティの欄に隠れない範囲にボードを収める。パネルを畳むと細くなり、
 *   見出しの横の「全体」で、空いた分だけボードを大きく見せられる（ボードを描いた直後と同期の後にも行う。boardView.ts）
 * - Redmine と同期: 書き戻し・Redmine の変更の反映・未登録タスクの登録・Done の片付け・取り込みの一覧を確認してから実行する。
 *   1 回の取得で読み切れなかった最新のコメントは、同期のあとに少しずつ続けて読み、全部の付箋に出す（comments.ts）。
 *   反映できなかった付箋はボードに印を付け（ViewOverlay）、パネルには短い一覧と対処を 1 回だけ出す
 * - 選んだタスク: 未登録なら登録先のプロジェクトを選ぶ。登録済みなら Redmine で開く。反映できなかった付箋なら理由を出す
 * - 設定（.wip.json の編集と接続テスト）、設定に足した人の段を足す
 * - 表示（自分の画面だけ）: 担当者・開始日・Done・下書きで隠す（または薄くする）、期日と止まっているタスクの印、
 *   「朝会」「自分の作業」「すべて表示」の切り替え。覆いと印は ViewOverlay が重ねて描き、図面のデータは変えない
 * - その場の整え: 段を移したタスクの色を塗り直し、コピーしたタスクを未登録にし、ほかのタスクに重ねて置いた付箋を
 *   近くの空いている所へずらす（操作が終わってから。overlap.ts）
 * - Shift + N: タスクを作る / メモを選んで Shift + N: タスクに変える
 * 図面への反映は updateScene だけで、保存と同時編集は既存の仕組み（useFileSync）がそのまま行う。
 * 「元に戻す」の履歴: 同期とその場の整えは入れない（NEVER）。入れると次の自分の操作と一緒に取り消され、取り込んだ付箋が消える。
 * ボードを描く・枠の大きさ・段を足す・プロジェクトを選ぶは、自分の操作として 1 回分入れる（IMMEDIATELY）。
 */
import React, { useCallback, useEffect, useState } from 'react';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';

import { createStopwatch } from './syncTiming';
import { createIssues, fetchDescendants, fetchMe, fetchRelatives, fetchWipConfig, pullIssues, pushUpdates, readComments, sendSyncTiming, type PullResponse, type WipConfigResponse, type WipIssueDetail } from './api';
import { ApiKeyDialog } from './ApiKeyDialog';
import { arrangeTasks } from './arrange';
import { addMonthBlock, hasMonthBlock } from './recurring';
import { addTrash, hasTrash, TRASH_NOTE } from './trash';
import { addUnits, hasUnits } from './units';
import { boardBounds, fitCamera, mainBoardBounds, type Bounds } from './boardView';
import { alignBoard } from './alignBoard';
import { growToFit } from './autoGrow';
import { addMissingLanes, buildBoardElements, hasBoard, membersWithoutLane } from './boardLayout';
import { applyComments, COMMENT_CHUNK, commentSummary, unreadComments } from './comments';
import { localDateString } from './dueDate';
import { bump } from './elements';
import { allProjectsOf, defaultProjectOf, type ImportPlan } from './importPlan';
import { measureBoundText } from './measureText';
import { normalizeTasks } from './normalize';
import { computeRelated, hiddenTaskIdsOf, type RelatedView, type Relatives } from './related';
import { relinkPastedTasks } from './relink';
import { resolveOverlaps } from './overlap';
import { COLUMN_STEP, LANE_STEP, resizeColumn, resizeLane } from './resizeBoard';
import {
  applySync,
  buildSyncPlan,
  commentKnownOf,
  createItemsOf,
  pushUpdatesOf,
  trashConfirmMessage,
  withChoices,
  withTrashDescendants,
  type CreateResult,
  type SyncPlan,
} from './syncPlan';
import { formatLastSync, lastSyncOf, markSynced, pendingChanges } from './syncStatus';
import { countDoneThisWeek, countWip, isTask, selectedTaskOf, taskHeading } from './taskSticky';
import { COLUMNS, wipDataOf, type CellColumn, type ColumnKey, type SceneElement, type WipConfig, type WipTaskData } from './types';
import { applyIssueEdit, pendingBoardChangesOf } from './taskEdit';
import { TaskEditDialog } from './TaskEditDialog';
import { useTaskEditMenu } from './useTaskEditMenu';
import { useTaskShortcut } from './useTaskShortcut';
import { ViewOverlay } from './ViewOverlay';
import {
  DEFAULT_FILTER,
  computeView,
  loadFilter,
  morningPreset,
  myWorkPreset,
  saveFilter,
  showAllPreset,
  todayString,
  type ViewFilter,
  type ViewResult,
} from './viewFilter';
import { WipSettingsDialog } from './WipSettingsDialog';

import './wipBoard.scss';

/** 設定ファイルの状態（exists: WIP ボードの図面 / none: ふつうの図面 / unknown: 読み込み中・読めない） */
export type ConfigState = 'exists' | 'none' | 'unknown';

export interface WipBoardPanelProps {
  excalidrawAPI: ExcalidrawImperativeAPI | null;
  currentFilePath: string | null;
  /** 変わったら設定を読み直す（「WIP ボードを始める」で作った直後など） */
  reloadKey?: number;
  /** 変わったら設定画面を開く（ハンバーガーメニューの「WIP の設定を開く」） */
  settingsRequest?: number;
  /** 変わったら、設定を読めた時点でボードを描く（まだ描いていなければ） */
  drawBoardRequest?: number;
  /** 設定ファイルの状態が分かったとき */
  onConfigState?: (state: ConfigState) => void;
  /**
   * 図面をすぐ保存する。同期の直後に使う（自動保存の 10 秒の間にほかの人が同期すると、
   * まだ ID の付いていない付箋をもう一度登録してしまうため）
   */
  requestSave?: () => Promise<boolean>;
}

interface SyncPreview {
  remote: PullResponse;
  plan: SyncPlan;
  /** 確認画面で選んだもの（ボードの変更を戻す・Redmine の変更を戻す・取り込まない） */
  choices: { revert: Set<number>; keepBoard: Set<number>; skipImports: Set<number> };
}

type ChoiceKind = keyof SyncPreview['choices'];
const emptyChoices = (): SyncPreview['choices'] => ({ revert: new Set(), keepBoard: new Set(), skipImports: new Set() });

/** 操作中（ドラッグ・描画・大きさの変更・文字の入力）なら、その場の整えをしない */
const isInteracting = (appState: Record<string, any>) =>
  Boolean(
    appState.selectedElementsAreBeingDragged ||
      appState.newElement ||
      appState.resizingElement ||
      appState.editingTextElement ||
      appState.multiElement ||
      appState.isRotating,
  );

const registeredIds = (elements: readonly SceneElement[]) =>
  elements
    .filter((el) => isTask(el))
    .map((el) => (wipDataOf(el) as WipTaskData).redmineId)
    .filter((id): id is number => id !== null);

const BOARD_MARGIN = 200;
/** ボード全体を見るときの、画面の端・上のツールバー・下のズームのボタンからの間 */
const VIEW_GAP = 24;
const VIEW_TOP = 80;
const VIEW_BOTTOM = 64;
/**
 * 左の Excalidraw のプロパティ（線・背景などの設定）の欄の右端。図形を選ぶと出て、共通の領域「Redmine 新規」に重なるので、
 * 出ていなくても空けておく（出ていればその右端、なければ標準の幅）
 */
const LEFT_MENU_RIGHT = 232;

/** パネルの左側・左のプロパティの欄の右側の範囲（キャンバスの左上からのピクセル）に bounds を収める */
const fitIntoView = (api: ExcalidrawImperativeAPI, bounds: Bounds | null, panel: HTMLElement | null) => {
  if (!bounds) return;
  const state = api.getAppState();
  const right = panel ? panel.getBoundingClientRect().left - state.offsetLeft : state.width;
  const menu = document.querySelector('.App-menu__left');
  const left = Math.max(LEFT_MENU_RIGHT, menu ? menu.getBoundingClientRect().right - state.offsetLeft : 0) + VIEW_GAP;
  const area = {
    x: left,
    y: VIEW_TOP,
    width: Math.max(200, right - VIEW_GAP - left),
    height: Math.max(200, state.height - VIEW_TOP - VIEW_BOTTOM),
  };
  const { zoom, scrollX, scrollY } = fitCamera(bounds, area);
  api.updateScene({ appState: { zoom: { value: zoom as any }, scrollX, scrollY } });
};

/** 未反映の一覧をマウスを載せて見るときの最大の行数 */
const PENDING_TITLE_LINES = 15;
/** ほかの人が変えた設定（.wip.json）を読み直す間隔 */
const CONFIG_POLL_MS = 10_000;

/** 反映できなかったときの対処（パネルに 1 回だけ出す） */
const SYNC_ERROR_HINT =
  '印の付箋は位置をそのままにして、次の同期でやり直します。権限で断られた変更は、権限のある人（管理者など）が同期すると反映されます';

/**
 * キーボードの入力先を図面に戻す。パネルのボタンを押すと入力先がボタンに移り、Excalidraw は自分の画面の中で押された
 * キーしか受け取らないので、そのままだと直後の「元に戻す」（Cmd/Ctrl + Z）やショートカットが効かない
 */
const focusDrawing = () => (document.querySelector('.excalidraw-container') as HTMLElement | null)?.focus();

const placeLabel = (config: WipConfig, member: string | null, column: CellColumn) =>
  column === 'unit'
    ? 'ユニットの領域'
    : member === null
    ? 'Redmine 新規（担当者なし）'
    : `${config.members.find((m) => m.key === member)?.name ?? member}の ${COLUMNS.find((c) => c.key === column)?.label ?? column}`;

interface SelectedTask {
  rectId: string;
  redmineId: number | null;
  project: string | null;
  link: string | null;
  /** 前回の同期で反映できなかった理由 */
  syncError: string | null;
  /** 管理対象外の理由（サブのプロジェクトで担当がボードの人でなくなった） */
  outOfScope: string | null;
}

interface PanelMessage {
  text: string;
  error?: boolean;
  /** 反映できなかったものの一覧（1 件 1 行） */
  details?: string[];
}

/** 今選んでいるタスク（ちょうど 1 枚のときだけ） */
const currentSelection = (api: ExcalidrawImperativeAPI): SelectedTask | null => {
  const elements = api.getSceneElements() as unknown as SceneElement[];
  const rect = selectedTaskOf(elements, api.getAppState().selectedElementIds);
  if (!rect) return null;
  const data = wipDataOf(rect) as WipTaskData;
  return {
    rectId: rect.id,
    redmineId: data.redmineId,
    project: data.project ?? null,
    link: rect.link ?? null,
    syncError: data.syncError ?? null,
    outOfScope: data.outOfScope ?? null,
  };
};

export const WipBoardPanel: React.FC<WipBoardPanelProps> = ({
  excalidrawAPI,
  currentFilePath,
  reloadKey = 0,
  settingsRequest = 0,
  drawBoardRequest = 0,
  onConfigState,
  requestSave,
}) => {
  const [settings, setSettings] = useState<WipConfigResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [wipCounts, setWipCounts] = useState<Record<string, number>>({});
  const [doneCounts, setDoneCounts] = useState<Record<string, number>>({});
  const [boardDrawn, setBoardDrawn] = useState(false);
  const [monthBlockMissing, setMonthBlockMissing] = useState(false);
  const [trashMissing, setTrashMissing] = useState(false);
  const [unitsMissing, setUnitsMissing] = useState(false);
  const [preview, setPreview] = useState<SyncPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<PanelMessage | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [resizing, setResizing] = useState(false);
  const [selected, setSelected] = useState<SelectedTask | null>(null);
  const [missingLanes, setMissingLanes] = useState<string[]>([]);
  const [editingSettings, setEditingSettings] = useState(false);
  const [settingApiKey, setSettingApiKey] = useState(false);
  const [filter, setFilterState] = useState<ViewFilter>(DEFAULT_FILTER);
  const [view, setView] = useState<ViewResult | null>(null);
  const [viewDetails, setViewDetails] = useState(false);
  // 右クリックの「タスクの編集」で開いている付箋（TaskEditDialog）
  const [editingTask, setEditingTask] = useState<{ rectId: string; redmineId: number; pending: string[] } | null>(null);
  // Redmine に未反映の変更（1 件 1 行）と前回の同期の日時。図面から数えるので 3 人とも同じ
  const [syncStatus, setSyncStatus] = useState<{ pending: string[]; lastSyncAt: number | null }>({ pending: [], lastSyncAt: null });
  // 関連タスクの強調（右クリック「関連タスクを強調」・フィルターの「関連タスク #」。自分の画面だけ。related.ts）
  const [relatedInput, setRelatedInput] = useState('');
  const [related, setRelated] = useState<{ id: number; relatives: Relatives | null; error: string | null } | null>(null);
  const [relatedView, setRelatedView] = useState<RelatedView | null>(null);
  const relativesRef = React.useRef<Relatives | null>(null);
  relativesRef.current = related?.relatives ?? null;
  const filterRef = React.useRef(filter);
  filterRef.current = filter;
  const onConfigStateRef = React.useRef(onConfigState);
  onConfigStateRef.current = onConfigState;
  const pendingDrawRef = React.useRef(false);
  // 同期のあとに続けて読んでいる最新のコメント（commentRun が変わったら、読んでいる途中でもやめる）
  const [commentNote, setCommentNote] = useState<{ text: string; error?: boolean } | null>(null);
  const commentRun = React.useRef(0);
  const panelRef = React.useRef<HTMLDivElement>(null);

  const config = settings?.exists ? settings.config : null;
  const notify = useCallback((text: string) => setMessage({ text }), []);
  useTaskShortcut(excalidrawAPI, config, notify);

  // 図面が変わったら設定を読み直す
  useEffect(() => {
    setSettings(null);
    setLoadError(null);
    setPreview(null);
    setFilterState(currentFilePath ? loadFilter(currentFilePath) : DEFAULT_FILTER);
    setRelated(null);
    setRelatedInput('');
    onConfigStateRef.current?.('unknown');
    if (!currentFilePath) return undefined;
    let cancelled = false;
    fetchWipConfig(currentFilePath)
      .then((response) => {
        if (cancelled) return;
        setSettings(response);
        onConfigStateRef.current?.(response.exists ? 'exists' : 'none');
      })
      .catch((error: Error) => !cancelled && setLoadError(error.message));
    return () => {
      cancelled = true;
    };
  }, [currentFilePath, reloadKey]);

  // ほかの人が設定（.wip.json）を変えたら、開いたままのこの画面も新しい設定にする（10 秒ごとに読み直し、変わったときだけ入れ替える）。
  // 古い設定のままだと、その場の整えが付箋・名前の四角を古い色に塗り直し、新しい設定の人の画面と塗り合って保存を繰り返す
  useEffect(() => {
    if (!currentFilePath || !settings) return undefined;
    let cancelled = false;
    const tick = window.setInterval(() => {
      fetchWipConfig(currentFilePath)
        .then((response) => {
          if (!cancelled) setSettings((previous) => (JSON.stringify(previous) === JSON.stringify(response) ? previous : response));
        })
        .catch(() => undefined); // 読めないときは今の設定のまま（次にまた読む）
    }, CONFIG_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(tick);
    };
  }, [currentFilePath, settings !== null]);

  // ハンバーガーメニューの「WIP の設定を開く」
  useEffect(() => {
    if (settingsRequest > 0) setEditingSettings(true);
  }, [settingsRequest]);

  // 図面の変化に合わせて、その場の整えと WIP 件数の数え直しをする（間引いて 300 ms ごと）
  useEffect(() => {
    if (!excalidrawAPI || !config) return undefined;
    let timer: number | undefined;
    const recount = () => {
      timer = undefined;
      if (!isInteracting(excalidrawAPI.getAppState())) {
        const scene = excalidrawAPI.getSceneElementsIncludingDeleted() as unknown as SceneElement[];
        // 切り取り → 貼り付けたタスクを元の要素 ID に付け直す（整えがコピーとみなしてチケット番号を外す前に）
        const relinked = relinkPastedTasks(scene);
        const current = relinked?.elements ?? scene;
        const normalized = normalizeTasks(current, config, measureBoundText) ?? relinked?.elements ?? null;
        // 同時に段・列の大きさを変えて 1 つだけずれた枠を、段・列にそろえ直す
        const aligned = alignBoard(normalized ?? current);
        // はみ出した付箋・メモに合わせて枠を大きくする（縮めるのは人が手で行う。上限を超える付箋は右の新しい列へ）
        const grown = growToFit(aligned ?? normalized ?? current);
        // ほかのタスクに重ねて置いた付箋を、近くの空いている所へずらす（後から置いた方だけ）。
        // ずらした先が枠からはみ出せば、次の整え（この updateScene の onChange）で枠を大きくする
        const spread = resolveOverlaps(grown ?? aligned ?? normalized ?? current);
        const next = spread ?? grown ?? aligned ?? normalized;
        if (next) {
          // 付け直したタスクを選んでいたら、付け直した後の ID を選んだままにする
          const renamed = relinked?.renamed ?? {};
          const selection = excalidrawAPI.getAppState().selectedElementIds;
          const keepSelection = Object.keys(renamed).some((id) => selection[id]);
          excalidrawAPI.updateScene({
            elements: next as any,
            captureUpdate: 'NEVER',
            ...(keepSelection
              ? { appState: { selectedElementIds: Object.fromEntries(Object.keys(selection).map((id) => [renamed[id] ?? id, true])) } as any }
              : {}),
          });
        }
      }
      const elements = excalidrawAPI.getSceneElements() as unknown as SceneElement[];
      const counts = countWip(elements);
      setWipCounts((previous) => (JSON.stringify(previous) === JSON.stringify(counts) ? previous : counts));
      const done = countDoneThisWeek(elements);
      setDoneCounts((previous) => (JSON.stringify(previous) === JSON.stringify(done) ? previous : done));
      setBoardDrawn(hasBoard(elements));
      setMonthBlockMissing(hasBoard(elements) && !hasMonthBlock(elements));
      setTrashMissing(hasBoard(elements) && !hasTrash(elements));
      setUnitsMissing(hasBoard(elements) && !hasUnits(elements));
      const nextView = computeView(elements, config, filterRef.current, todayString(), Date.now());
      setView((previous) => (JSON.stringify(previous) === JSON.stringify(nextView) ? previous : nextView));
      const relatives = relativesRef.current;
      const nextRelated = relatives ? computeRelated(elements, relatives, hiddenTaskIdsOf(elements, nextView)) : null;
      setRelatedView((previous) => (JSON.stringify(previous) === JSON.stringify(nextRelated) ? previous : nextRelated));
      const missing = hasBoard(elements) ? membersWithoutLane(elements, config).map((m) => m.name) : [];
      setMissingLanes((previous) => (previous.join() === missing.join() ? previous : missing));
      const nextStatus = { pending: pendingChanges(elements, config), lastSyncAt: lastSyncOf(elements) };
      setSyncStatus((previous) => (JSON.stringify(previous) === JSON.stringify(nextStatus) ? previous : nextStatus));
    };
    // 選んでいるタスクの欄は間引かずにすぐ更新する（前に選んでいたタスクの欄が残らないように）
    const updateSelection = () => {
      const next = currentSelection(excalidrawAPI);
      setSelected((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
    };
    recount();
    updateSelection();
    const unsubscribe = excalidrawAPI.onChange(() => {
      updateSelection();
      timer ??= window.setTimeout(recount, 300);
    });
    // 日がたつと始める時期の塗り（斜線）と印が変わるので、図面が動かなくても 1 分ごとに整え直す（変わるものがなければ何もしない）
    const tick = window.setInterval(() => {
      timer ??= window.setTimeout(recount, 0);
    }, 60_000);
    return () => {
      unsubscribe();
      window.clearInterval(tick);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [excalidrawAPI, config]);

  // フィルターを変えたら、すぐに覆いと印を作り直す（このブラウザに図面ごとに覚える）
  useEffect(() => {
    if (!excalidrawAPI || !config) return;
    const elements = excalidrawAPI.getSceneElements() as unknown as SceneElement[];
    const nextView = computeView(elements, config, filter, todayString(), Date.now());
    setView(nextView);
    const relatives = related?.relatives ?? null;
    setRelatedView(relatives ? computeRelated(elements, relatives, hiddenTaskIdsOf(elements, nextView)) : null);
  }, [excalidrawAPI, config, filter, related]);

  /** 関連タスクの強調を始める（Redmine から親・兄弟・子を読む）。読めなければ欄の下に理由を出す */
  const showRelated = useCallback(
    (id: number) => {
      if (!currentFilePath) return;
      setRelatedInput(String(id));
      setRelated({ id, relatives: null, error: null });
      fetchRelatives(currentFilePath, id)
        .then((relatives) => setRelated((current) => (current?.id === id ? { id, relatives, error: null } : current)))
        .catch((error: Error) =>
          setRelated((current) => (current?.id === id ? { id, relatives: null, error: `#${id} の親子を読めません: ${error.message}` } : current)),
        );
    },
    [currentFilePath],
  );

  const clearRelated = useCallback(() => {
    setRelated(null);
    setRelatedInput('');
  }, []);

  const setFilter = useCallback(
    (next: ViewFilter) => {
      setFilterState(next);
      if (currentFilePath) saveFilter(currentFilePath, next);
    },
    [currentFilePath],
  );

  const sceneElements = useCallback(
    () => (excalidrawAPI?.getSceneElementsIncludingDeleted() ?? []) as unknown as SceneElement[],
    [excalidrawAPI],
  );

  // 右クリックの「タスクの編集」（Redmine とつながったタスクだけ）。開くときに、その付箋の未同期の変更を数えておく
  useTaskEditMenu(excalidrawAPI, config, (target) => {
    if (!config) return;
    setEditingTask({ ...target, pending: pendingBoardChangesOf(sceneElements(), target.redmineId, config) });
  }, showRelated);

  /** 「タスクの編集」で Redmine に保存できたら、付箋を Redmine の値にそろえ、ほかの人へすぐ伝える */
  const handleTaskEdited = useCallback(
    (issue: WipIssueDetail, warning: string | null) => {
      const target = editingTask;
      setEditingTask(null);
      if (!excalidrawAPI || !config || !target) return;
      excalidrawAPI.updateScene({
        elements: applyIssueEdit(sceneElements(), target.rectId, issue, config, measureBoundText) as any,
        // Redmine とそろえた結果は「元に戻す」の履歴に入れない（同期と同じ。取り消すと Redmine とずれる）
        captureUpdate: 'NEVER',
      });
      void requestSave?.();
      focusDrawing();
      setMessage(
        warning
          ? { text: `#${issue.id} を Redmine に保存しました。ただし反映されなかった項目があります（付箋は Redmine の実際の値にそろえました）:`, error: true, details: [warning] }
          : { text: `#${issue.id} を Redmine に保存しました` },
      );
    },
    [editingTask, excalidrawAPI, config, sceneElements, requestSave],
  );

  const drawBoard = useCallback(() => {
    if (!excalidrawAPI || !config) return;
    const elements = sceneElements();
    const live = elements.filter((el) => !el.isDeleted);
    // 既存の書き込みに重ならないよう、いちばん下の下に描く。枠は後ろ（先頭）に置く
    const origin = live.length
      ? { x: Math.min(...live.map((el) => el.x)), y: Math.max(...live.map((el) => el.y + el.height)) + BOARD_MARGIN }
      : { x: 0, y: 0 };
    const board = addMonthBlock(buildBoardElements(config, origin)) as SceneElement[];
    excalidrawAPI.updateScene({ elements: [...board, ...elements] as any, captureUpdate: 'IMMEDIATELY' });
    fitIntoView(excalidrawAPI, mainBoardBounds(board), panelRef.current);
    focusDrawing();
    setMessage({ text: 'ボードを描きました。Shift + N でタスクを作れます' });
  }, [excalidrawAPI, config, sceneElements]);

  // 「WIP ボードを始める」で作った直後: 設定を読めたら、まだ描いていなければボードを描く
  useEffect(() => {
    if (drawBoardRequest > 0) pendingDrawRef.current = true;
  }, [drawBoardRequest]);
  useEffect(() => {
    if (!pendingDrawRef.current || !config || !excalidrawAPI) return;
    pendingDrawRef.current = false;
    if (!hasBoard(sceneElements())) drawBoard();
  }, [config, excalidrawAPI, drawBoard, sceneElements, drawBoardRequest]);

  /** 未登録のタスクの登録先のプロジェクトを付箋に記録する（選んだ瞬間に選ばれているタスクに記録する） */
  const chooseProject = useCallback(
    (project: string) => {
      if (!excalidrawAPI) return;
      const target = currentSelection(excalidrawAPI);
      if (!target || target.redmineId !== null) return;
      const rectId = target.rectId;
      const elements = sceneElements().map((el) =>
        el.id === rectId
          ? bump(el, { customData: { ...el.customData, wip: { ...(el.customData?.wip as WipTaskData), project } } })
          : el,
      );
      excalidrawAPI.updateScene({ elements: elements as any, captureUpdate: 'IMMEDIATELY' });
      focusDrawing();
    },
    [excalidrawAPI, sceneElements],
  );

  /** ボード全体を、パネルに隠れない範囲に収める */
  const showWholeBoard = useCallback(() => {
    if (!excalidrawAPI) return;
    fitIntoView(excalidrawAPI, boardBounds(sceneElements()), panelRef.current);
    focusDrawing();
  }, [excalidrawAPI, sceneElements]);

  const arrange = useCallback(() => {
    if (!excalidrawAPI) return;
    excalidrawAPI.updateScene({ elements: arrangeTasks(sceneElements()) as any, captureUpdate: 'IMMEDIATELY' });
    focusDrawing();
    setMessage({ text: '付箋を並べ直しました（元に戻すで戻せます）' });
  }, [excalidrawAPI, sceneElements]);

  /** 自分の作業: API キーの持ち主の段だけを表示し、その段へ画面を移す */
  const showMyWork = useCallback(async () => {
    if (!excalidrawAPI || !config || !currentFilePath) return;
    try {
      const me = await fetchMe(currentFilePath);
      if (!me.memberKey) {
        setMessage({ text: `API キーの持ち主（${me.login ?? '不明'}）が設定の人にいません。設定の Redmine のユーザー ID を確認してください`, error: true });
        return;
      }
      setFilter(myWorkPreset(filterRef.current, me.memberKey, config));
      const lane = sceneElements().filter((el) => !el.isDeleted && el.customData?.wip?.kind === 'cell' && el.customData.wip.member === me.memberKey);
      if (lane.length) fitIntoView(excalidrawAPI, boardBounds(lane), panelRef.current);
      focusDrawing();
      setMessage({ text: `${me.memberName}さんの作業の表示にしました（自分の画面だけ）` });
    } catch (error) {
      setMessage({ text: (error as Error).message, error: true });
    }
  }, [excalidrawAPI, config, currentFilePath, sceneElements, setFilter]);

  /** 前に描いたボードに、ゴミ箱を共通の領域の上に足す */
  const addTrashBox = useCallback(() => {
    if (!excalidrawAPI) return;
    excalidrawAPI.updateScene({ elements: addTrash(sceneElements()) as any, captureUpdate: 'IMMEDIATELY' });
    fitIntoView(excalidrawAPI, boardBounds(sceneElements()), panelRef.current);
    focusDrawing();
    setMessage({ text: `ゴミ箱を足しました。要らなくなったタスクを入れて同期すると、Redmine で「${TRASH_NOTE}」にして付箋を消します` });
  }, [excalidrawAPI, sceneElements]);

  /** 前に描いたボードに、ユニットの領域を共通の領域の左に足す */
  const addUnitsBox = useCallback(() => {
    if (!excalidrawAPI) return;
    excalidrawAPI.updateScene({ elements: addUnits(sceneElements()) as any, captureUpdate: 'IMMEDIATELY' });
    fitIntoView(excalidrawAPI, boardBounds(sceneElements()), panelRef.current);
    focusDrawing();
    setMessage({ text: 'ユニットの領域を足しました。次の同期で、子を持つユニットをここに階層で並べます' });
  }, [excalidrawAPI, sceneElements]);

  /** 前に描いたボードに、定期タスクの枠（1月〜12月）を Done の右に足す */
  const addMonths = useCallback(() => {
    if (!excalidrawAPI) return;
    excalidrawAPI.updateScene({ elements: addMonthBlock(sceneElements()) as any, captureUpdate: 'IMMEDIATELY' });
    fitIntoView(excalidrawAPI, boardBounds(sceneElements()), panelRef.current);
    focusDrawing();
    setMessage({ text: '定期タスクの枠を足しました。毎年の仕事の付箋を、その月の箱に入れて同期すると、来年のその月に始まるようにします' });
  }, [excalidrawAPI, sceneElements]);

  const addLanes = useCallback(() => {
    if (!excalidrawAPI || !config) return;
    excalidrawAPI.updateScene({ elements: addMissingLanes(sceneElements(), config) as any, captureUpdate: 'IMMEDIATELY' });
    focusDrawing();
    setMessage({ text: '段を足しました' });
  }, [excalidrawAPI, config, sceneElements]);

  /** 段の高さ（人ごと）・列の幅（全員共通）を変える */
  const resize = useCallback(
    (target: { lane: string } | { column: ColumnKey }, delta: number) => {
      if (!excalidrawAPI) return;
      const elements = sceneElements();
      const { elements: next, applied } =
        'lane' in target ? resizeLane(elements, target.lane, delta) : resizeColumn(elements, target.column, delta);
      if (applied === 0) {
        setMessage({ text: '中の付箋がはみ出すか、最小の大きさなので、これ以上狭くできません', error: true });
        return;
      }
      excalidrawAPI.updateScene({ elements: next as any, captureUpdate: 'IMMEDIATELY' });
      focusDrawing();
      setMessage(null);
    },
    [excalidrawAPI, sceneElements],
  );

  const stepButtons = (label: string, onChange: (delta: number) => void, step: number, smaller: string, larger: string) => (
    <span className="wip-panel__steps">
      <button type="button" aria-label={`${label}を${smaller}`} title={smaller} onClick={() => onChange(-step)}>
        −
      </button>
      <button type="button" aria-label={`${label}を${larger}`} title={larger} onClick={() => onChange(step)}>
        ＋
      </button>
    </span>
  );

  const stopComments = useCallback(() => {
    commentRun.current += 1;
    setCommentNote(null);
  }, []);
  // 図面を替えた・閉じたら、読みかけのコメントを別の図面に書かない
  useEffect(() => stopComments, [currentFilePath, stopComments]);

  /** 同期の取得で読み切れなかった最新のコメントを、残りが無くなるまで少しずつ順に読んで付箋に書く（found は Redmine にあったチケット） */
  const readRestComments = useCallback(async (found: ReadonlySet<number>) => {
    if (!excalidrawAPI || !currentFilePath) return;
    commentRun.current += 1;
    const run = commentRun.current;
    const alive = () => commentRun.current === run;
    const rest = unreadComments(sceneElements(), found);
    const failed: number[] = [];
    let stopped: string | null = null;
    let written = false;
    for (let at = 0; at < rest.length && !stopped; at += COMMENT_CHUNK) {
      setCommentNote({ text: `最新のコメントを読んでいます（残り ${rest.length - at} 件）` });
      const chunk = rest.slice(at, at + COMMENT_CHUNK);
      try {
        const result = await readComments(currentFilePath, Object.fromEntries(chunk.map((item) => [item.id, item.updatedOn])));
        // 文字の入力中・ドラッグ中の付箋を書き換えない
        while (alive() && isInteracting(excalidrawAPI.getAppState())) await new Promise((resolve) => window.setTimeout(resolve, 300));
        if (!alive()) return;
        excalidrawAPI.updateScene({
          elements: applyComments(sceneElements(), chunk, result.comments, localDateString(), measureBoundText) as any,
          captureUpdate: 'NEVER',
        });
        written = true;
        failed.push(...result.failed);
        // まるごと読めなければ Redmine につながらないとみなし、残りを聞き続けない
        if (chunk.length > 1 && result.failed.length === chunk.length) stopped = 'Redmine から続けて読めませんでした';
      } catch (error) {
        if (!alive()) return;
        stopped = (error as Error).message;
      }
    }
    if (written) void requestSave?.();
    const missing = failed.length ? `読めなかったチケット: ${failed.map((id) => `#${id}`).join('、')}` : '';
    setCommentNote(
      stopped || missing
        ? { text: `最新のコメントを読めない付箋があります（${[stopped, missing].filter(Boolean).join('。')}）。次の同期でもう一度読みます`, error: true }
        : null,
    );
  }, [excalidrawAPI, currentFilePath, sceneElements, requestSave]);

  const startSync = useCallback(async () => {
    if (!excalidrawAPI || !config || !currentFilePath) return;
    stopComments();
    if (!hasBoard(sceneElements())) {
      setMessage({ text: '先に「ボードを描く」で段と列を作ってください', error: true });
      return;
    }
    setBusy(true);
    setMessage(null);
    // 段階ごとの時間を、サーバーの同期の時間のログ（logs/wip-sync.log）に送る
    const watch = createStopwatch();
    try {
      // 同期は最新の設定で行う（ほかの人が列のステータスなどを変えたばかりかもしれない）
      const fresh = await fetchWipConfig(currentFilePath);
      const latest = fresh.config ?? config;
      setSettings((previous) => (JSON.stringify(previous) === JSON.stringify(fresh) ? previous : fresh));
      watch.lap('設定の読み込み');
      const remote = await pullIssues(currentFilePath, registeredIds(sceneElements()), commentKnownOf(sceneElements()));
      watch.lap(`Redmine から取得（${remote.issues.length + remote.boardIssues.length} 件）`);
      const plan = buildSyncPlan(sceneElements(), latest, remote.issues, remote.boardIssues);
      watch.lap('計画づくり');
      setPreview({ remote, plan, choices: emptyChoices() });
      sendSyncTiming(currentFilePath, '確認画面を開く', watch.withTotal());
    } catch (error) {
      setMessage({ text: (error as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  }, [excalidrawAPI, config, currentFilePath, sceneElements, stopComments]);

  const confirmSync = useCallback(async () => {
    if (!excalidrawAPI || !config || !preview || !currentFilePath) return;
    setBusy(true);
    try {
      // 確認している間にほかの人が同期しているかもしれないので、Redmine を読み直し、今の図面で計画を作り直して、
      // 確認画面で選んだとおりにする（確認画面を開いた時点の Redmine のままだと、ほかの人の同期で進んだ付箋を
      // 「Redmine で戻された」とみなして前の列へ戻してしまう）
      const watch = createStopwatch();
      // 確認画面の取得の控え（snapshot）を送り、その後に更新されたチケットだけを読む（控えが無ければサーバーが全部読む）
      const remote = await pullIssues(
        currentFilePath, registeredIds(sceneElements()), commentKnownOf(sceneElements()), preview.remote.snapshot,
      );
      watch.lap('Redmine から取得（確認画面からの差分）');
      const built = buildSyncPlan(sceneElements(), config, remote.issues, remote.boardIssues);
      watch.lap('計画づくり');
      const { choices } = preview;
      const revertedCount = built.tasks.filter((task) => task.revert && choices.revert.has(task.id)).length;
      const keptCount = built.tasks.filter((task) => task.keepBoard && choices.keepBoard.has(task.id) && !choices.revert.has(task.id)).length;
      const skippedCount = built.imports.items.filter((item) => choices.skipImports.has(item.issue.id)).length;
      let plan = withChoices(built, choices);
      // ゴミ箱に入れたチケットに未完了の子・孫があれば、子・孫も完了にしてよいかを聞く（Redmine は子が終わっていない親を完了にできない）
      const trashedIds = plan.tasks.filter((task) => task.trashed).map((task) => task.id);
      if (trashedIds.length) {
        const withChildren = withTrashDescendants(plan, sceneElements(), await fetchDescendants(currentFilePath, trashedIds));
        watch.lap('ゴミ箱の子・孫の取得');
        if (withChildren.trashDescendants.length) {
          if (!window.confirm(trashConfirmMessage(withChildren))) {
            setPreview(null);
            setMessage({ text: '同期をやめました（何も変えていません）。子・孫を残したいときは、親をゴミ箱から出してください' });
            return;
          }
          plan = withChildren;
        }
      }
      const results = await pushUpdates(currentFilePath, pushUpdatesOf(plan));
      watch.lap(`書き戻し（${results.length} 件）`);
      const failed = results.filter((result) => !result.ok);
      // 書き戻しはもう Redmine に入っているので、登録だけ失敗しても（ほかの人が登録中の 423 など）付箋への反映まで進める。
      // 止めると同期時点の値が古いままになり、待ちの理由の注記などを次の同期でもう一度書いてしまう
      let created: CreateResult[];
      try {
        created = await createIssues(currentFilePath, createItemsOf(plan));
      } catch (error) {
        const reason = (error as Error).message;
        created = plan.registrations.map((item) => ({ elementId: item.rectId, ok: false, existed: false, error: reason, issue: null }));
      }
      watch.lap(`登録（${created.length} 件）`);
      const failedCreate = created.filter((result) => !result.ok);
      const failedReasons = new Map(failed.map((f) => [f.id, f.error ?? '']));
      excalidrawAPI.updateScene({
        // 同期した日時を見出しに書く（3 人とも「前回の同期」が分かる）
        elements: markSynced(applySync(sceneElements(), plan, failedReasons, measureBoundText, created), Date.now()) as any,
        // Redmine とそろえた結果は「元に戻す」の履歴に入れない（取り消すと Redmine とずれ、取り込んだ付箋が消える）
        captureUpdate: 'NEVER',
      });
      watch.lap('図面への反映');
      sendSyncTiming(currentFilePath, '同期の実行', watch.withTotal());
      // 登録で付いた ID を、ほかの人へすぐ伝える
      void requestSave?.();
      setPreview(null);
      fitIntoView(excalidrawAPI, mainBoardBounds(sceneElements()), panelRef.current);
      focusDrawing();
      // 続きを読めるサーバーなら、残りのコメントも読む（待たない。読めた分から付箋に出る）
      if (remote.commentFailed) void readRestComments(new Set([...remote.issues, ...remote.boardIssues].map((issue) => issue.id)));
      const pushed = results.length - failed.length;
      const reflected = plan.tasks.filter((task) => task.remoteNotes.length).length;
      const summary = [
        `書き戻し ${pushed} 件`,
        ...(revertedCount ? [`ボードの変更を戻した ${revertedCount} 件`] : []),
        ...(keptCount ? [`Redmine の変更を戻した ${keptCount} 件`] : []),
        ...(skippedCount ? [`取り込まなかった ${skippedCount} 件`] : []),
        `Redmine の変更の反映 ${reflected} 件`,
        `登録 ${created.length - failedCreate.length} 件`,
        `片付け ${plan.cleanup.length} 件`,
        ...(plan.trash.length ? [`ゴミ箱 ${plan.trash.length - plan.tasks.filter((task) => task.trashed && failedReasons.has(task.id)).length} 件`] : []),
        ...(plan.trashDescendants.length
          ? [`ゴミ箱の子・孫を完了 ${plan.trashDescendants.filter((d) => !failedReasons.has(d.id)).length} 件`]
          : []),
        `取り込み ${plan.imports.items.length} 件`,
      ].join('・');
      const subjectOf = (elementId: string) => plan.registrations.find((r) => r.rectId === elementId)?.subject ?? '';
      const failures = [
        ...failed.map((f) => `#${f.id} ${f.error}`),
        ...failedCreate.map((f) => `登録「${subjectOf(f.elementId)}」${f.error}`),
        // 登録はできたが列のステータスにできなかった（次の同期でやり直す）
        ...created.filter((c) => c.ok && c.warning).map((c) => c.warning as string),
      ];
      setMessage(
        failures.length
          ? { text: `${summary}。Redmine に反映できなかったもの ${failures.length} 件（ボードに印を付けました）:`, error: true, details: failures }
          : { text: `同期しました（${summary}）` },
      );
    } catch (error) {
      setMessage({ text: (error as Error).message, error: true });
      setPreview(null);
    } finally {
      setBusy(false);
    }
  }, [excalidrawAPI, config, preview, currentFilePath, sceneElements, requestSave, readRestComments]);

  if (loadError) {
    return (
      <div className="wip-panel wip-panel--error" role="alert">
        <strong>WIP ボードの設定を読めません</strong>
        <p>{loadError}</p>
      </div>
    );
  }
  if (!config || !settings) return null;

  const destination = (item: ImportPlan['items'][number]) => placeLabel(config, item.member?.key ?? null, item.column);
  const previewComments = preview ? commentSummary(sceneElements(), preview.plan, preview.remote) : null;
  const pushTasks = preview ? preview.plan.tasks.filter((task) => task.revert) : [];
  const pushCount = pushTasks.length;
  const revertCount = pushTasks.filter((task) => preview?.choices.revert.has(task.id)).length;
  const remoteTasks = preview ? preview.plan.tasks.filter((task) => task.remoteNotes.length) : [];
  const keepTasks = remoteTasks.filter((task) => task.keepBoard);
  const keepCount = keepTasks.filter((task) => preview?.choices.keepBoard.has(task.id)).length;
  const importItems = preview ? preview.plan.imports.items : [];
  const skipCount = importItems.filter((item) => preview?.choices.skipImports.has(item.issue.id)).length;
  // ボードの変更を戻すと Redmine の変更を戻すは、同じ件ではどちらか一方（片方を選ぶともう片方を外す）
  const choose = (kind: ChoiceKind, ids: number[], on: boolean) =>
    setPreview((current) => {
      if (!current) return current;
      const next = { revert: new Set(current.choices.revert), keepBoard: new Set(current.choices.keepBoard), skipImports: new Set(current.choices.skipImports) };
      const other = kind === 'revert' ? next.keepBoard : kind === 'keepBoard' ? next.revert : null;
      for (const id of ids) {
        if (on) {
          next[kind].add(id);
          other?.delete(id);
        } else next[kind].delete(id);
      }
      return { ...current, choices: next };
    });
  const setReverted = (ids: number[], on: boolean) => choose('revert', ids, on);
  const pendingCount = syncStatus.pending.length;
  // 未反映の一覧（ボタンにマウスを載せると出る。多すぎるときは先頭だけ）
  const pendingTitle = pendingCount
    ? [...syncStatus.pending.slice(0, PENDING_TITLE_LINES), ...(pendingCount > PENDING_TITLE_LINES ? [`ほか ${pendingCount - PENDING_TITLE_LINES} 件`] : [])].join('\n')
    : undefined;
  const remoteCount = preview ? preview.plan.tasks.filter((task) => task.remoteNotes.length).length : 0;

  return (
    <>
      {excalidrawAPI && view && boardDrawn && <ViewOverlay excalidrawAPI={excalidrawAPI} view={view} mode={filter.mode} related={relatedView} />}
      {related?.relatives && relatedView && (
        <div className="wip-related-banner" role="status" data-testid="wip-related-banner">
          {related.relatives.parent ? (
            <a href={related.relatives.parent.url} target="_blank" rel="noreferrer" title="Redmine で親チケットを開く">
              親 #{related.relatives.parent.id} {related.relatives.parent.subject ?? '（読めません）'}
            </a>
          ) : (
            <span>#{related.relatives.issue.id} に親はありません</span>
          )}
          <span className="wip-related-banner__note">
            {[
              related.relatives.parent && !relatedView.counts.parentOnBoard ? '親はボードにありません' : null,
              related.relatives.parent ? `同じ親 ${relatedView.counts.siblingsTotal} 件（ボード上 ${relatedView.counts.siblingsOnBoard} 件）` : null,
              relatedView.counts.childrenTotal ? `子 ${relatedView.counts.childrenTotal} 件（ボード上 ${relatedView.counts.childrenOnBoard} 件）` : null,
            ]
              .filter(Boolean)
              .join(' ／ ')}
          </span>
          <button type="button" onClick={clearRelated} aria-label="関連タスクの強調を解除" title="強調を解除">
            ×
          </button>
        </div>
      )}
      <div className={collapsed ? 'wip-panel wip-panel--collapsed' : 'wip-panel'} aria-label="WIP ボード" ref={panelRef}>
        <div className="wip-panel__head">
          <button type="button" className="wip-panel__title" aria-expanded={!collapsed} onClick={() => setCollapsed((value) => !value)}>
            WIP ボード {collapsed ? '▸' : '▾'}
          </button>
          {/* 畳んだときもボード全体を見られる（畳むとパネルが細くなり、その分ボードを大きく見せられる） */}
          {collapsed && boardDrawn && (
            <button type="button" className="wip-panel__whole" onClick={showWholeBoard} title="ボード全体を見る">
              全体
            </button>
          )}
          {/* 畳んでいても、同期を忘れていることに気づけるように */}
          {collapsed && pendingCount > 0 && (
            <span className="wip-panel__pending-badge" title={pendingTitle}>
              未反映 {pendingCount}
            </span>
          )}
        </div>
        {!collapsed && (
          <>
            <ul className="wip-panel__members">
              {config.members.map((member) => {
                const count = wipCounts[member.key] ?? 0;
                return (
                  <li key={member.key}>
                    <span className="wip-panel__swatch" style={{ background: member.color }} />
                    <span className="wip-panel__name">{member.name}</span>
                    <span className={count > member.wipLimit ? 'wip-panel__count wip-panel__count--over' : 'wip-panel__count'}>
                      WIP {count}/{member.wipLimit}
                    </span>
                    <span className="wip-panel__done" title="今週（月曜から）Done に入ったタスク">
                      今週 Done {doneCounts[member.key] ?? 0}
                    </span>
                    {resizing &&
                      stepButtons(`${member.name}の段の高さ`, (delta) => resize({ lane: member.key }, delta), LANE_STEP, '低くする', '高くする')}
                  </li>
                );
              })}
            </ul>
            {resizing && (
              <ul className="wip-panel__columns" aria-label="列の幅（全員共通）">
                {COLUMNS.map((column) => (
                  <li key={column.key}>
                    <span className="wip-panel__name">{column.label}</span>
                    {stepButtons(`${column.label}の列の幅`, (delta) => resize({ column: column.key }, delta), COLUMN_STEP, '狭くする', '広くする')}
                  </li>
                ))}
              </ul>
            )}
            {missingLanes.length > 0 && (
              <p className="wip-panel__warning">
                段がない人がいます（{missingLanes.join('、')}）{' '}
                <button type="button" onClick={addLanes}>
                  段を足す
                </button>
              </p>
            )}
            {unitsMissing && (
              <p className="wip-panel__hint">
                子を持つユニットは、ユニットの領域に階層で出せます{' '}
                <button type="button" onClick={addUnitsBox}>
                  ユニットの領域を足す
                </button>
              </p>
            )}
            {trashMissing && (
              <p className="wip-panel__hint">
                要らなくなったタスクは、ゴミ箱に入れて同期すると完了にできます{' '}
                <button type="button" onClick={addTrashBox}>
                  ゴミ箱を足す
                </button>
              </p>
            )}
            {monthBlockMissing && (
              <p className="wip-panel__hint">
                毎年同じ月にやる仕事は、定期タスクの枠（1月〜12月）に入れておけます{' '}
                <button type="button" onClick={addMonths}>
                  定期タスクの枠を足す
                </button>
              </p>
            )}
            {selected && (
              <div className="wip-panel__selected" aria-label="選んでいるタスク" data-task-id={selected.rectId}>
                {selected.redmineId === null ? (
                  <label>
                    登録先のプロジェクト
                    <select
                      aria-label="登録先のプロジェクト"
                      value={selected.project ?? defaultProjectOf(config)}
                      onChange={(e) => chooseProject(e.target.value)}
                    >
                      {allProjectsOf(config).map((project) => (
                        <option key={project} value={project}>
                          {/* サブは担当者なしでは取り込まないので、人の段に置いて登録する */}
                          {config.redmine.projects.includes(project) ? project : `${project}（サブ）`}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  selected.link && (
                    <a href={selected.link} target="_blank" rel="noreferrer">
                      #{selected.redmineId} を Redmine で開く
                    </a>
                  )
                )}
                {selected.syncError && (
                  <p className="wip-panel__sync-error">前回の同期で Redmine に反映できませんでした: {selected.syncError}</p>
                )}
                {selected.outOfScope && <p className="wip-panel__sync-error">{selected.outOfScope}</p>}
              </div>
            )}
            {boardDrawn && (
              <div className="wip-panel__view" aria-label="表示（自分の画面だけ）">
                <div
                  className={
                    view?.hiddenTaskCount || filter.hiddenMembers.length
                      ? 'wip-panel__view-summary wip-panel__view-summary--active'
                      : 'wip-panel__view-summary'
                  }
                >
                  <span>
                    {view?.hiddenTaskCount || filter.hiddenMembers.length
                      ? `${view?.hiddenTaskCount ?? 0} 件を${filter.mode === 'hide' ? '隠して' : '薄くして'}います（自分の画面だけ）`
                      : '表示: すべて'}
                  </span>
                  <button type="button" aria-expanded={viewDetails} onClick={() => setViewDetails((v) => !v)}>
                    {viewDetails ? '閉じる' : '絞り込み'}
                  </button>
                </div>
                <div className="wip-panel__presets">
                  <button type="button" onClick={() => setFilter(morningPreset(filter))}>
                    朝会
                  </button>
                  <button type="button" onClick={() => void showMyWork()}>
                    自分の作業
                  </button>
                  <button type="button" onClick={() => setFilter(showAllPreset(filter))}>
                    すべて表示
                  </button>
                </div>
                <form
                  className="wip-panel__related"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const id = Number(relatedInput.replace(/^#/, '').trim());
                    if (Number.isInteger(id) && id > 0) showRelated(id);
                    else clearRelated();
                  }}
                >
                  <label htmlFor="wip-related-input">関連タスク #</label>
                  <input
                    id="wip-related-input"
                    inputMode="numeric"
                    placeholder="番号"
                    value={relatedInput}
                    onChange={(event) => {
                      setRelatedInput(event.target.value);
                      if (!event.target.value.trim()) setRelated(null);
                    }}
                  />
                  <button type="submit">強調</button>
                  {related && (
                    <button type="button" onClick={clearRelated}>
                      解除
                    </button>
                  )}
                </form>
                {related && !related.relatives && !related.error && <p className="wip-panel__related-error">#{related.id} の親子を読んでいます…</p>}
                {related?.error && <p className="wip-panel__related-error">{related.error}</p>}
                {viewDetails && (
                  <div className="wip-panel__view-details">
                    <h4>隠し方</h4>
                    <label>
                      <input type="radio" name="wip-view-mode" checked={filter.mode === 'hide'} onChange={() => setFilter({ ...filter, mode: 'hide' })} />
                      隠す
                    </label>
                    <label>
                      <input type="radio" name="wip-view-mode" checked={filter.mode === 'dim'} onChange={() => setFilter({ ...filter, mode: 'dim' })} />
                      薄くする
                    </label>
                    <h4>担当者（チェックした人を表示）</h4>
                    {config.members.map((member) => (
                      <label key={member.key}>
                        <input
                          type="checkbox"
                          aria-label={`${member.name}を表示`}
                          checked={!filter.hiddenMembers.includes(member.key)}
                          onChange={(e) =>
                            setFilter({
                              ...filter,
                              hiddenMembers: e.target.checked
                                ? filter.hiddenMembers.filter((key) => key !== member.key)
                                : [...filter.hiddenMembers, member.key],
                            })
                          }
                        />
                        {member.name}
                      </label>
                    ))}
                    <h4>開始日</h4>
                    <label>
                      <input
                        type="checkbox"
                        aria-label="先に始まるタスクを隠す"
                        checked={filter.hideLaterStarts}
                        onChange={(e) => setFilter({ ...filter, hideLaterStarts: e.target.checked })}
                      />
                      今日から
                      <input
                        type="number"
                        min={0}
                        aria-label="自分の作業で出す開始日の日数"
                        value={filter.startWindowDays}
                        style={{ width: 44 }}
                        onChange={(e) => setFilter({ ...filter, startWindowDays: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
                      />
                      日より先に始まるタスクを隠す（「自分の作業」で入る）
                    </label>
                    <h4>列</h4>
                    <label>
                      <input type="checkbox" checked={filter.hideDone} onChange={(e) => setFilter({ ...filter, hideDone: e.target.checked })} />
                      Done を隠す
                    </label>
                    <label>
                      <input type="checkbox" checked={filter.hideDrafts} onChange={(e) => setFilter({ ...filter, hideDrafts: e.target.checked })} />
                      下書き（誰でもできる）を隠す
                    </label>
                    <h4>印</h4>
                    <label>
                      <input
                        type="checkbox"
                        aria-label="印と札をすべて表示"
                        checked={filter.showMarks}
                        onChange={(e) => setFilter({ ...filter, showMarks: e.target.checked })}
                      />
                      <strong>印と札をすべて表示</strong>（外すと下の設定にかかわらず出さない）
                    </label>
                    <fieldset className="wip-panel__marks" disabled={!filter.showMarks}>
                      <label>
                        <input type="checkbox" checked={filter.markDue} onChange={(e) => setFilter({ ...filter, markDue: e.target.checked })} />
                        期日を過ぎた・近いタスク
                      </label>
                      <label>
                        <input type="checkbox" checked={filter.markStale} onChange={(e) => setFilter({ ...filter, markStale: e.target.checked })} />
                        WIP・ペンディングに
                        <input
                          type="number"
                          min={1}
                          aria-label="止まっているとみなす日数"
                          value={filter.staleDays}
                          style={{ width: 44 }}
                          onChange={(e) => setFilter({ ...filter, staleDays: Math.max(1, Number(e.target.value) || 1) })}
                        />
                        日以上いるタスク
                      </label>
                      <label>
                        <input type="checkbox" checked={filter.showAge} onChange={(e) => setFilter({ ...filter, showAge: e.target.checked })} />
                        札: WIP・ペンディングにいる日数（「WIP 1 日」）
                      </label>
                      <label>
                        <input type="checkbox" checked={filter.showPriority} onChange={(e) => setFilter({ ...filter, showPriority: e.target.checked })} />
                        札: 優先度（「高め」「急いで」）
                      </label>
                    </fieldset>
                  </div>
                )}
              </div>
            )}
            <div className="wip-panel__actions">
              {!boardDrawn && (
                <button type="button" onClick={drawBoard}>
                  ボードを描く
                </button>
              )}
              {boardDrawn && (
                <button type="button" onClick={showWholeBoard}>
                  ボード全体を見る
                </button>
              )}
              {boardDrawn && (
                <button type="button" onClick={arrange}>
                  整列（付箋を並べ直す）
                </button>
              )}
              {boardDrawn && (
                <button type="button" onClick={() => setResizing((value) => !value)} aria-expanded={resizing}>
                  {resizing ? '枠の大きさの変更を終える' : '枠の大きさを変える'}
                </button>
              )}
              <button type="button" onClick={() => void startSync()} disabled={busy} title={pendingTitle}>
                {busy ? 'Redmine に問い合わせ中…' : 'Redmine と同期'}
              </button>
              {boardDrawn && (
                <p className="wip-panel__sync-status" aria-label="同期の状態" title={pendingTitle}>
                  {pendingCount ? (
                    <strong className="wip-panel__sync-pending">Redmine に未反映 {pendingCount} 件</strong>
                  ) : (
                    <span>Redmine に未反映なし</span>
                  )}
                  <span> ・ 前回の同期 {formatLastSync(syncStatus.lastSyncAt)}</span>
                </p>
              )}
              <button type="button" onClick={() => setEditingSettings(true)}>
                設定
              </button>
            </div>
            {!settings.tokenConfigured && (
              <p className="wip-panel__warning">
                この PC に Redmine の API キー（環境変数 REDMINE_API_KEY）がありません
                <button type="button" onClick={() => setSettingApiKey(true)}>
                  API キーを設定
                </button>
              </p>
            )}
            {settings.tokenConfigured && settings.redmineUrlMatches === false && (
              <p className="wip-panel__warning">
                この図面の Redmine（{config.redmine.url}）は、この PC の REDMINE_URL（API キーを送ってよい Redmine）と違うか、まだ決まっていないので同期しません。
                この Redmine でよければ、キーを入れ直すと URL もいっしょに保存します
                <button type="button" onClick={() => setSettingApiKey(true)}>
                  API キーを設定
                </button>
              </p>
            )}
            {commentNote && (
              <p className={commentNote.error ? 'wip-panel__comments wip-panel__comments--error' : 'wip-panel__comments'} role="status" aria-label="最新のコメント">
                {commentNote.text}
              </p>
            )}
            {message && (
              <div className={message.error ? 'wip-panel__message wip-panel__message--error' : 'wip-panel__message'} role="status">
                <p>{message.text}</p>
                {message.details && (
                  <>
                    <ul>
                      {message.details.map((detail, i) => (
                        <li key={i}>{detail}</li>
                      ))}
                    </ul>
                    <p className="wip-panel__hint">{SYNC_ERROR_HINT}</p>
                  </>
                )}
              </div>
            )}
            <p className="wip-panel__hint">Shift + N: タスクを作る（メモを選んで押すとタスクに変える）</p>
            <p className="wip-panel__hint">付箋に「期日: 12/10」の行を書くと、同期で Redmine の期日になる</p>
          </>
        )}
      </div>

      {preview && (
        <div className="wip-dialog-backdrop">
          <div className="wip-dialog" role="dialog" aria-modal="true" aria-label="Redmine と同期">
            <h2>Redmine と同期します</h2>
            <section>
              <h3>
                Redmine へ書き戻す{' '}
                <span>
                  {pushCount - revertCount} 件{revertCount ? `（戻す ${revertCount} 件）` : ''}
                </span>
              </h3>
              {pushCount ? (
                <>
                  <p className="wip-dialog__note">
                    「- 」が Redmine の今の値、「+ 」がボードの値。「戻す」を選ぶと書き戻さず、付箋を Redmine の今の状態に合わせます
                    {pushCount > 1 && (
                      <>
                        {' '}
                        <button type="button" className="wip-sync__all" onClick={() => setReverted(pushTasks.map((t) => t.id), revertCount < pushCount)}>
                          {revertCount < pushCount ? 'すべて戻す' : 'すべて書き戻す'}
                        </button>
                      </>
                    )}
                  </p>
                  <ul className="wip-sync__list">
                    {pushTasks.map((task) => {
                      const reverted = preview.choices.revert.has(task.id);
                      return (
                        <li
                          key={task.id}
                          className={reverted ? 'wip-sync__item wip-sync__item--reverted' : 'wip-sync__item'}
                          aria-label={`#${task.id} の変更`}
                        >
                          <div className="wip-sync__head">
                            <span>
                              #{task.id} {task.next.subject}：{task.describe.join('、')}
                            </span>
                            <span className="wip-sync__choice" role="group" aria-label={`#${task.id} の扱い`}>
                              <button type="button" aria-pressed={!reverted} onClick={() => setReverted([task.id], false)}>
                                書き戻す
                              </button>
                              <button type="button" aria-pressed={reverted} onClick={() => setReverted([task.id], true)}>
                                戻す
                              </button>
                            </span>
                          </div>
                          <div className="wip-sync__diff">
                            {task.diff.map((line) => (
                              <React.Fragment key={line.label}>
                                <div className="wip-sync__line wip-sync__line--redmine">
                                  - {line.label}: {line.redmine}
                                </div>
                                <div className="wip-sync__line wip-sync__line--board">
                                  + {line.label}: {line.board}
                                </div>
                              </React.Fragment>
                            ))}
                          </div>
                          {reverted && <p className="wip-sync__reverted">書き戻さず、付箋を Redmine の今の状態に戻します</p>}
                        </li>
                      );
                    })}
                  </ul>
                </>
              ) : (
                <p>ありません</p>
              )}
            </section>
            <section>
              <h3>
                Redmine の変更をボードに反映{' '}
                <span>
                  {remoteTasks.length - keepCount} 件{keepCount ? `（戻す ${keepCount} 件）` : ''}
                </span>
              </h3>
              {remoteTasks.length ? (
                <>
                  {keepTasks.length > 0 && (
                    <p className="wip-dialog__note">
                      「- 」がボードの今の値、「+ 」が Redmine の値。「戻す」を選ぶと付箋は動かさず、Redmine の変更を取り消します（ボードの値を書き戻す）
                      {keepTasks.length > 1 && (
                        <>
                          {' '}
                          <button
                            type="button"
                            className="wip-sync__all"
                            onClick={() => choose('keepBoard', keepTasks.map((t) => t.id), keepCount < keepTasks.length)}
                          >
                            {keepCount < keepTasks.length ? 'Redmine の変更をすべて戻す' : 'Redmine の変更をすべて反映する'}
                          </button>
                        </>
                      )}
                    </p>
                  )}
                  <ul className="wip-sync__list">
                    {remoteTasks.map((task) => {
                      const kept = preview.choices.keepBoard.has(task.id);
                      return (
                        <li
                          key={task.id}
                          className={kept ? 'wip-sync__item wip-sync__item--reverted' : 'wip-sync__item'}
                          aria-label={`#${task.id} の Redmine の変更`}
                        >
                          <div className="wip-sync__head">
                            <span>
                              #{task.id} {task.next.subject}：{task.remoteNotes.join('、')}
                            </span>
                            {task.keepBoard && (
                              <span className="wip-sync__choice" role="group" aria-label={`#${task.id} の Redmine の変更の扱い`}>
                                <button type="button" aria-pressed={!kept} onClick={() => choose('keepBoard', [task.id], false)}>
                                  反映する
                                </button>
                                <button type="button" aria-pressed={kept} onClick={() => choose('keepBoard', [task.id], true)}>
                                  戻す
                                </button>
                              </span>
                            )}
                          </div>
                          {task.remoteDiff.length > 0 && (
                            <div className="wip-sync__diff">
                              {task.remoteDiff.map((line) => (
                                <React.Fragment key={line.label}>
                                  <div className="wip-sync__line wip-sync__line--old">
                                    - {line.label}: {line.board}
                                  </div>
                                  <div className="wip-sync__line wip-sync__line--new">
                                    + {line.label}: {line.redmine}
                                  </div>
                                </React.Fragment>
                              ))}
                            </div>
                          )}
                          {kept && <p className="wip-sync__reverted">付箋は動かさず、Redmine の変更を取り消します（ボードの値を書き戻す）</p>}
                        </li>
                      );
                    })}
                  </ul>
                </>
              ) : (
                <p>ありません</p>
              )}
            </section>
            <section>
              <h3>
                Redmine に登録する <span>{preview.plan.registrations.length} 件</span>
              </h3>
              {preview.plan.registrations.length ? (
                <ul>
                  {preview.plan.registrations.map((item) => (
                    <li key={item.rectId}>
                      {item.subject} → {placeLabel(config, item.member, item.column)}（プロジェクト {item.project}
                      {item.statusName ? `、${item.statusName}` : ''}）
                    </li>
                  ))}
                </ul>
              ) : (
                <p>ありません</p>
              )}
              {preview.plan.skipped.length > 0 && (
                <p className="wip-dialog__warning">
                  登録できない未登録のタスクが {preview.plan.skipped.length} 件あります（
                  {Array.from(new Set(preview.plan.skipped.map((s) => s.reason))).join('、')}）
                </p>
              )}
            </section>
            {preview.plan.cleanup.length > 0 && (
              <section>
                <h3>
                  ボードから消す（Done から {config.doneRetentionDays} 日） <span>{preview.plan.cleanup.length} 件</span>
                </h3>
                <ul>
                  {preview.plan.cleanup.map((item) => (
                    <li key={item.rectId}>
                      {taskHeading(item.id)} {item.subject}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {preview.plan.trash.length > 0 && (
              <section>
                <h3>
                  ゴミ箱（完了にして付箋を消す） <span>{preview.plan.trash.length} 件</span>
                </h3>
                <p className="wip-dialog__note">
                  Redmine のチケットは注記「{TRASH_NOTE}」を付けて {config.columns.done} にします（もう完了・見つからないものと未登録のタスクは付箋だけ消します）
                </p>
                <ul aria-label="ゴミ箱のタスク">
                  {preview.plan.trash.map((item) => (
                    <li key={item.rectId}>
                      {taskHeading(item.id)} {item.subject}
                      {item.id !== null && preview.plan.tasks.some((task) => task.trashed && task.id === item.id) ? ` → ${config.columns.done}` : '（付箋だけ消す）'}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section>
              <h3>
                Redmine から取り込む{' '}
                <span>
                  {importItems.length - skipCount} 件{skipCount ? `（取り込まない ${skipCount} 件）` : ''}
                </span>
              </h3>
              {importItems.length ? (
                <>
                  {importItems.length > 1 && (
                    <p className="wip-dialog__note">
                      「取り込まない」を選んだチケットは付箋にしません（次の同期でまた候補に出ます）{' '}
                      <button
                        type="button"
                        className="wip-sync__all"
                        onClick={() => choose('skipImports', importItems.map((item) => item.issue.id), skipCount < importItems.length)}
                      >
                        {skipCount < importItems.length ? 'すべて取り込まない' : 'すべて取り込む'}
                      </button>
                    </p>
                  )}
                  <ul className="wip-sync__list">
                    {importItems.map((item) => {
                      const skipped = preview.choices.skipImports.has(item.issue.id);
                      return (
                        <li
                          key={item.issue.id}
                          className={skipped ? 'wip-sync__item wip-sync__item--reverted' : 'wip-sync__item'}
                          aria-label={`#${item.issue.id} の取り込み`}
                        >
                          <div className="wip-sync__head">
                            <span className="wip-sync__line--new wip-sync__import">
                              + #{item.issue.id} {item.issue.subject} → {destination(item)}
                            </span>
                            <span className="wip-sync__choice" role="group" aria-label={`#${item.issue.id} の取り込みの扱い`}>
                              <button type="button" aria-pressed={!skipped} onClick={() => choose('skipImports', [item.issue.id], false)}>
                                取り込む
                              </button>
                              <button type="button" aria-pressed={skipped} onClick={() => choose('skipImports', [item.issue.id], true)}>
                                取り込まない
                              </button>
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </>
              ) : (
                <p>新しいチケットはありません</p>
              )}
            </section>
            {previewComments && (previewComments.written > 0 || previewComments.rest > 0 || previewComments.failed.length > 0) && (
              <section aria-label="最新のコメント">
                <h3>
                  最新のコメントを付箋に出す <span>{previewComments.written} 件</span>
                </h3>
                {previewComments.rest > 0 && <p>あと {previewComments.rest} 件は、「同期する」のあとに続けて読んで付箋に出します</p>}
                {previewComments.failed.length > 0 && (
                  <p className="wip-dialog__warning">
                    コメントを読めないチケットがあります（{previewComments.failed.map((id) => `#${id}`).join('、')}）。同期のあとにもう一度読みます
                  </p>
                )}
              </section>
            )}
            {preview.plan.outside.length > 0 && (
              <p className="wip-dialog__warning">
                ボードの外にあるタスクが {preview.plan.outside.length} 件あります（
                {preview.plan.outside
                  .map((el) => taskHeading((wipDataOf(el) as WipTaskData).redmineId))
                  .join('、')}
                ）。このタスクは何も同期しません
              </p>
            )}
            {preview.plan.missing.length > 0 && (
              <p className="wip-dialog__warning">
                Redmine で見つからないチケットがあります（{preview.plan.missing.map((id) => `#${id}`).join('、')}
                ）。消されたか、見る権限がない可能性があります。付箋はそのままにします
              </p>
            )}
            {preview.plan.warnings.map((warning) => (
              <p key={warning} className="wip-dialog__warning">
                {warning}
              </p>
            ))}
            <div className="wip-dialog__buttons">
              <button type="button" onClick={() => setPreview(null)}>
                キャンセル
              </button>
              <button type="button" onClick={() => void confirmSync()} disabled={busy}>
                {busy ? '同期中…' : '同期する'}
              </button>
            </div>
          </div>
        </div>
      )}

      {settingApiKey && (
        <ApiKeyDialog
          url={config.redmine.url}
          onClose={() => setSettingApiKey(false)}
          onSaved={({ userName }) => {
            setSettings({ ...settings, tokenConfigured: true, redmineUrlMatches: true });
            setSettingApiKey(false);
            setMessage({ text: `API キーを保存しました${userName ? `（${userName} さんのキー）` : ''}。サーバーを起動し直さなくても使えます` });
          }}
        />
      )}

      {editingTask && currentFilePath && (
        <TaskEditDialog
          filepath={currentFilePath}
          config={config}
          redmineId={editingTask.redmineId}
          pendingChanges={editingTask.pending}
          onSaved={handleTaskEdited}
          onClose={() => {
            setEditingTask(null);
            focusDrawing();
          }}
        />
      )}

      {editingSettings && currentFilePath && (
        <WipSettingsDialog
          filepath={currentFilePath}
          config={config}
          tokenConfigured={settings.tokenConfigured}
          onApiKeySaved={() => setSettings({ ...settings, tokenConfigured: true, redmineUrlMatches: true })}
          onClose={() => setEditingSettings(false)}
          onSaved={(saved) => {
            setSettings({ ...settings, config: saved });
            setEditingSettings(false);
            setMessage({ text: '設定を保存しました' });
          }}
        />
      )}
    </>
  );
};
