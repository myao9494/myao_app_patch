/**
 * WIP ボードのパネル（右上）
 *
 * 開いている図面の隣に <図面名>.wip.json があるときだけ出る。ふつうの図面では何も描かない。
 * - 人ごとの WIP 件数（上限を超えたら赤）
 * - ボードを描く（段と列の枠。まだ無いときだけ）
 * - 枠の大きさを変える（高さは人ごと、幅は列ごとで全員共通）
 * - 整列: 枠の中のタスクを、今の並び順のまま左上から詰めて並べ直す（元に戻すで 1 回分戻せる）
 * - Redmine と同期: 書き戻し・Redmine の変更の反映・未登録タスクの登録・Done の片付け・取り込みの一覧を確認してから実行する
 * - 選んだタスク: 未登録なら登録先のプロジェクトを選ぶ。登録済みなら Redmine で開く
 * - 設定（.wip.json の編集と接続テスト）、設定に足した人の段を足す
 * - 表示（自分の画面だけ）: 担当者・開始日・Done・下書きで隠す（または薄くする）、期日と止まっているタスクの印、
 *   「朝会」「自分の作業」「すべて表示」の切り替え。覆いと印は ViewOverlay が重ねて描き、図面のデータは変えない
 * - その場の整え: 段を移したタスクの色を塗り直し、コピーしたタスクを未登録にする（操作が終わってから）
 * - Shift + N: タスクを作る / メモを選んで Shift + N: タスクに変える
 * 図面への反映は updateScene だけで、保存と同時編集は既存の仕組み（useFileSync）がそのまま行う。
 * 「元に戻す」の履歴: 同期とその場の整えは入れない（NEVER）。入れると次の自分の操作と一緒に取り消され、取り込んだ付箋が消える。
 * ボードを描く・枠の大きさ・段を足す・プロジェクトを選ぶは、自分の操作として 1 回分入れる（IMMEDIATELY）。
 */
import React, { useCallback, useEffect, useState } from 'react';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';

import { createIssues, fetchMe, fetchWipConfig, pullIssues, pushUpdates, type PullResponse, type WipConfigResponse } from './api';
import { arrangeTasks } from './arrange';
import { growToFit } from './autoGrow';
import { addMissingLanes, buildBoardElements, hasBoard, membersWithoutLane } from './boardLayout';
import { bump } from './elements';
import type { ImportPlan } from './importPlan';
import { measureBoundText } from './measureText';
import { normalizeTasks } from './normalize';
import { COLUMN_STEP, LANE_STEP, resizeColumn, resizeLane } from './resizeBoard';
import { applySync, buildSyncPlan, createItemsOf, pushUpdatesOf, type SyncPlan } from './syncPlan';
import { countWip, isTask, selectedTaskOf, taskHeading } from './taskSticky';
import { COLUMNS, wipDataOf, type CellColumn, type ColumnKey, type SceneElement, type WipConfig, type WipTaskData } from './types';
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

interface WipBoardPanelProps {
  excalidrawAPI: ExcalidrawImperativeAPI | null;
  currentFilePath: string | null;
}

interface SyncPreview {
  remote: PullResponse;
  plan: SyncPlan;
}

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

/**
 * キーボードの入力先を図面に戻す。パネルのボタンを押すと入力先がボタンに移り、Excalidraw は自分の画面の中で押された
 * キーしか受け取らないので、そのままだと直後の「元に戻す」（Cmd/Ctrl + Z）やショートカットが効かない
 */
const focusDrawing = () => (document.querySelector('.excalidraw-container') as HTMLElement | null)?.focus();

const placeLabel = (config: WipConfig, member: string | null, column: CellColumn) =>
  member === null
    ? 'Redmine 新規（担当者なし）'
    : `${config.members.find((m) => m.key === member)?.name ?? member}の ${COLUMNS.find((c) => c.key === column)?.label ?? column}`;

interface SelectedTask {
  rectId: string;
  redmineId: number | null;
  project: string | null;
  link: string | null;
}

/** 今選んでいるタスク（ちょうど 1 枚のときだけ） */
const currentSelection = (api: ExcalidrawImperativeAPI): SelectedTask | null => {
  const elements = api.getSceneElements() as unknown as SceneElement[];
  const rect = selectedTaskOf(elements, api.getAppState().selectedElementIds);
  if (!rect) return null;
  const data = wipDataOf(rect) as WipTaskData;
  return { rectId: rect.id, redmineId: data.redmineId, project: data.project ?? null, link: rect.link ?? null };
};

export const WipBoardPanel: React.FC<WipBoardPanelProps> = ({ excalidrawAPI, currentFilePath }) => {
  const [settings, setSettings] = useState<WipConfigResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [wipCounts, setWipCounts] = useState<Record<string, number>>({});
  const [boardDrawn, setBoardDrawn] = useState(false);
  const [preview, setPreview] = useState<SyncPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [resizing, setResizing] = useState(false);
  const [selected, setSelected] = useState<SelectedTask | null>(null);
  const [missingLanes, setMissingLanes] = useState<string[]>([]);
  const [editingSettings, setEditingSettings] = useState(false);
  const [filter, setFilterState] = useState<ViewFilter>(DEFAULT_FILTER);
  const [view, setView] = useState<ViewResult | null>(null);
  const [viewDetails, setViewDetails] = useState(false);
  const filterRef = React.useRef(filter);
  filterRef.current = filter;

  const config = settings?.exists ? settings.config : null;
  const notify = useCallback((text: string) => setMessage({ text }), []);
  useTaskShortcut(excalidrawAPI, config, notify);

  // 図面が変わったら設定を読み直す
  useEffect(() => {
    setSettings(null);
    setLoadError(null);
    setPreview(null);
    setFilterState(currentFilePath ? loadFilter(currentFilePath) : DEFAULT_FILTER);
    if (!currentFilePath) return undefined;
    let cancelled = false;
    fetchWipConfig(currentFilePath)
      .then((response) => !cancelled && setSettings(response))
      .catch((error: Error) => !cancelled && setLoadError(error.message));
    return () => {
      cancelled = true;
    };
  }, [currentFilePath]);

  // 図面の変化に合わせて、その場の整えと WIP 件数の数え直しをする（間引いて 300 ms ごと）
  useEffect(() => {
    if (!excalidrawAPI || !config) return undefined;
    let timer: number | undefined;
    const recount = () => {
      timer = undefined;
      if (!isInteracting(excalidrawAPI.getAppState())) {
        const current = excalidrawAPI.getSceneElementsIncludingDeleted() as unknown as SceneElement[];
        const normalized = normalizeTasks(current, config, measureBoundText);
        // はみ出した付箋・メモに合わせて枠を大きくする（縮めるのは人が手で行う）
        const grown = growToFit(normalized ?? current);
        const next = grown ?? normalized;
        if (next) {
          excalidrawAPI.updateScene({ elements: next as any, captureUpdate: 'NEVER' });
        }
      }
      const elements = excalidrawAPI.getSceneElements() as unknown as SceneElement[];
      const counts = countWip(elements);
      setWipCounts((previous) => (JSON.stringify(previous) === JSON.stringify(counts) ? previous : counts));
      setBoardDrawn(hasBoard(elements));
      const nextView = computeView(elements, config, filterRef.current, todayString(), Date.now());
      setView((previous) => (JSON.stringify(previous) === JSON.stringify(nextView) ? previous : nextView));
      const missing = hasBoard(elements) ? membersWithoutLane(elements, config).map((m) => m.name) : [];
      setMissingLanes((previous) => (previous.join() === missing.join() ? previous : missing));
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
    return () => {
      unsubscribe();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [excalidrawAPI, config]);

  // フィルターを変えたら、すぐに覆いと印を作り直す（このブラウザに図面ごとに覚える）
  useEffect(() => {
    if (!excalidrawAPI || !config) return;
    const elements = excalidrawAPI.getSceneElements() as unknown as SceneElement[];
    setView(computeView(elements, config, filter, todayString(), Date.now()));
  }, [excalidrawAPI, config, filter]);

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

  const drawBoard = useCallback(() => {
    if (!excalidrawAPI || !config) return;
    const elements = sceneElements();
    const live = elements.filter((el) => !el.isDeleted);
    // 既存の書き込みに重ならないよう、いちばん下の下に描く。枠は後ろ（先頭）に置く
    const origin = live.length
      ? { x: Math.min(...live.map((el) => el.x)), y: Math.max(...live.map((el) => el.y + el.height)) + BOARD_MARGIN }
      : { x: 0, y: 0 };
    const board = buildBoardElements(config, origin);
    excalidrawAPI.updateScene({ elements: [...board, ...elements] as any, captureUpdate: 'IMMEDIATELY' });
    excalidrawAPI.scrollToContent(board as any, { fitToContent: true });
    focusDrawing();
    setMessage({ text: 'ボードを描きました。Shift + N でタスクを作れます' });
  }, [excalidrawAPI, config, sceneElements]);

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
      setFilter(myWorkPreset(filterRef.current, me.memberKey, config, todayString()));
      const lane = sceneElements().filter((el) => !el.isDeleted && el.customData?.wip?.kind === 'cell' && el.customData.wip.member === me.memberKey);
      if (lane.length) excalidrawAPI.scrollToContent(lane as any, { fitToContent: true, animate: true });
      focusDrawing();
      setMessage({ text: `${me.memberName}さんの作業の表示にしました（自分の画面だけ）` });
    } catch (error) {
      setMessage({ text: (error as Error).message, error: true });
    }
  }, [excalidrawAPI, config, currentFilePath, sceneElements, setFilter]);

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

  const startSync = useCallback(async () => {
    if (!excalidrawAPI || !config || !currentFilePath) return;
    if (!hasBoard(sceneElements())) {
      setMessage({ text: '先に「ボードを描く」で段と列を作ってください', error: true });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const remote = await pullIssues(currentFilePath, registeredIds(sceneElements()));
      setPreview({ remote, plan: buildSyncPlan(sceneElements(), config, remote.issues, remote.boardIssues) });
    } catch (error) {
      setMessage({ text: (error as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  }, [excalidrawAPI, config, currentFilePath, sceneElements]);

  const confirmSync = useCallback(async () => {
    if (!excalidrawAPI || !config || !preview || !currentFilePath) return;
    setBusy(true);
    try {
      // 確認している間にほかの人の変更が入っているかもしれないので、今の図面で計画を作り直す
      const plan = buildSyncPlan(sceneElements(), config, preview.remote.issues, preview.remote.boardIssues);
      const results = await pushUpdates(currentFilePath, pushUpdatesOf(plan));
      const failed = results.filter((result) => !result.ok);
      const created = await createIssues(currentFilePath, createItemsOf(plan));
      const failedCreate = created.filter((result) => !result.ok);
      excalidrawAPI.updateScene({
        elements: applySync(sceneElements(), plan, new Set(failed.map((f) => f.id)), measureBoundText, created) as any,
        // Redmine とそろえた結果は「元に戻す」の履歴に入れない（取り消すと Redmine とずれ、取り込んだ付箋が消える）
        captureUpdate: 'NEVER',
      });
      setPreview(null);
      focusDrawing();
      const pushed = results.length - failed.length;
      const reflected = plan.tasks.filter((task) => task.move || task.subject !== null).length;
      const summary = [
        `書き戻し ${pushed} 件`,
        `Redmine の変更の反映 ${reflected} 件`,
        `登録 ${created.length - failedCreate.length} 件`,
        `片付け ${plan.cleanup.length} 件`,
        `取り込み ${plan.imports.items.length} 件`,
      ].join('・');
      const subjectOf = (elementId: string) => plan.registrations.find((r) => r.rectId === elementId)?.subject ?? '';
      const failures = [
        ...failed.map((f) => `#${f.id} ${f.error}`),
        ...failedCreate.map((f) => `登録「${subjectOf(f.elementId)}」${f.error}`),
      ];
      setMessage(
        failures.length
          ? { text: `${summary}。失敗 ${failures.length} 件: ${failures.join(' / ')}`, error: true }
          : { text: `同期しました（${summary}）` },
      );
    } catch (error) {
      setMessage({ text: (error as Error).message, error: true });
      setPreview(null);
    } finally {
      setBusy(false);
    }
  }, [excalidrawAPI, config, preview, currentFilePath, sceneElements]);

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
  const pushCount = preview ? preview.plan.tasks.filter((task) => task.describe.length).length : 0;
  const remoteCount = preview ? preview.plan.tasks.filter((task) => task.remoteNotes.length).length : 0;

  return (
    <>
      {excalidrawAPI && view && boardDrawn && <ViewOverlay excalidrawAPI={excalidrawAPI} view={view} mode={filter.mode} />}
      <div className="wip-panel" aria-label="WIP ボード">
        <button type="button" className="wip-panel__title" onClick={() => setCollapsed((value) => !value)}>
          WIP ボード {collapsed ? '▸' : '▾'}
        </button>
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
            {selected && (
              <div className="wip-panel__selected" aria-label="選んでいるタスク" data-task-id={selected.rectId}>
                {selected.redmineId === null ? (
                  <label>
                    登録先のプロジェクト
                    <select
                      aria-label="登録先のプロジェクト"
                      value={selected.project ?? config.redmine.defaultProject ?? config.redmine.projects[0]}
                      onChange={(e) => chooseProject(e.target.value)}
                    >
                      {config.redmine.projects.map((project) => (
                        <option key={project} value={project}>
                          {project}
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
                      この日以降に始まるタスクを隠す
                    </label>
                    <label>
                      <input
                        type="date"
                        aria-label="この日以降に始まるタスクを隠す"
                        value={filter.startFrom ?? ''}
                        onChange={(e) => setFilter({ ...filter, startFrom: e.target.value || null })}
                      />
                      {filter.startFrom && (
                        <button type="button" onClick={() => setFilter({ ...filter, startFrom: null })}>
                          なし
                        </button>
                      )}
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
                      <input type="checkbox" checked={filter.markDue} onChange={(e) => setFilter({ ...filter, markDue: e.target.checked })} />
                      期日を過ぎた・近いタスク
                    </label>
                    <label>
                      <input type="checkbox" checked={filter.markStale} onChange={(e) => setFilter({ ...filter, markStale: e.target.checked })} />
                      WIP で
                      <input
                        type="number"
                        min={1}
                        aria-label="更新がない日数"
                        value={filter.staleDays}
                        style={{ width: 44 }}
                        onChange={(e) => setFilter({ ...filter, staleDays: Math.max(1, Number(e.target.value) || 1) })}
                      />
                      日以上更新がないタスク
                    </label>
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
                <button type="button" onClick={arrange}>
                  整列（付箋を並べ直す）
                </button>
              )}
              {boardDrawn && (
                <button type="button" onClick={() => setResizing((value) => !value)} aria-expanded={resizing}>
                  {resizing ? '枠の大きさの変更を終える' : '枠の大きさを変える'}
                </button>
              )}
              <button type="button" onClick={() => void startSync()} disabled={busy}>
                {busy ? 'Redmine に問い合わせ中…' : 'Redmine と同期'}
              </button>
              <button type="button" onClick={() => setEditingSettings(true)}>
                設定
              </button>
            </div>
            {!settings.tokenConfigured && (
              <p className="wip-panel__warning">
                この PC に環境変数 REDMINE_API_KEY がありません。設定してからサーバーを起動し直してください
              </p>
            )}
            {message && <p className={message.error ? 'wip-panel__message wip-panel__message--error' : 'wip-panel__message'}>{message.text}</p>}
            <p className="wip-panel__hint">Shift + N: タスクを作る（メモを選んで押すとタスクに変える）</p>
          </>
        )}
      </div>

      {preview && (
        <div className="wip-dialog-backdrop">
          <div className="wip-dialog" role="dialog" aria-modal="true" aria-label="Redmine と同期">
            <h2>Redmine と同期します</h2>
            <section>
              <h3>
                Redmine へ書き戻す <span>{pushCount} 件</span>
              </h3>
              {pushCount ? (
                <ul>
                  {preview.plan.tasks
                    .filter((task) => task.describe.length)
                    .map((task) => (
                      <li key={task.id}>
                        #{task.id} {task.next.subject}：{task.describe.join('、')}
                      </li>
                    ))}
                </ul>
              ) : (
                <p>ありません</p>
              )}
            </section>
            <section>
              <h3>
                Redmine の変更をボードに反映 <span>{remoteCount} 件</span>
              </h3>
              {remoteCount ? (
                <ul>
                  {preview.plan.tasks
                    .filter((task) => task.remoteNotes.length)
                    .map((task) => (
                      <li key={task.id}>
                        #{task.id} {task.next.subject}：{task.remoteNotes.join('、')}
                      </li>
                    ))}
                </ul>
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
            <section>
              <h3>
                Redmine から取り込む <span>{preview.plan.imports.items.length} 件</span>
              </h3>
              {preview.plan.imports.items.length ? (
                <ul>
                  {preview.plan.imports.items.map((item) => (
                    <li key={item.issue.id}>
                      #{item.issue.id} {item.issue.subject} → {destination(item)}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>新しいチケットはありません</p>
              )}
            </section>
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
            {preview.plan.unregistered > 0 && (
              <p className="wip-dialog__note">
                「誰でもできる」の下書き {preview.plan.unregistered} 件は登録しません（ToDo 以降か共通の領域に移すと登録します）
              </p>
            )}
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

      {editingSettings && currentFilePath && (
        <WipSettingsDialog
          filepath={currentFilePath}
          config={config}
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
