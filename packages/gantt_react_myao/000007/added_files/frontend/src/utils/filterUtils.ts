/**
 * フィルタ処理の高速化ユーティリティ
 * - 事前にMap（インデックス）を構築し、O(n²)の走査をO(n)に改善する
 * - タスク名・同義語だけでなくID番号での検索（searchText / searchProject）に対応
 * - 先祖・子孫コンテキストの維持（条件に合うタスクの親も出す）
 */
import { parseTaskDate } from './dateUtils';
import { getOwnerLabel } from './ownerStore';
import { buildProcessRowStates, isProcessRow, isTaskDone, stepTiming, type ProcessRowState, type StepTiming } from './processRows';
import type { Occurrence, Owner, Task, TaskFilter } from '../types/gantt';

export interface TaskFilterIndexes {
  taskMap: Map<number, Task>;
  /** 主の親（tasks.parent）での子 */
  childrenMap: Map<number, Task[]>;
  /**
   * どの親の下の子も含めた子（オカレンスの親子の関係と tasks.parent を合わせたもの）。
   * 絞り込みで「条件に合う子の親も出す」ときに使う。主でない親の下に置いた子でも、その親を出すため
   */
  placeChildrenMap?: Map<number, Task[]>;
  /** タスクID → 親のID（どの親も。placeChildrenMap の逆） */
  parentIdsMap?: Map<number, number[]>;
  textLowerMap: Map<number, string>;
  /** 絞り込みに使うオーナー名。工程行とその工程は、工程行の今の担当になる */
  ownerLabelMap: Map<number, string>;
  /** 工程行ID → 今の担当と完了 */
  processRowStates?: Map<number, ProcessRowState>;
  startDateMsMap: Map<number, number | null>;
  endDateMsMap: Map<number, number | null>;
  synonymMap?: Map<string, string[]>;
  normalizedSynonymGroups?: string[][];
}

interface FilterDateBounds {
  beforeTodayEndMs?: number;
  limitedStartMs?: number;
  limitedEndMs?: number;
}

/** 検索語1つ分。candidates には検索語自身とその同義語が入る */
interface SearchTerm {
  token: string;
  candidates: string[];
}

/**
 * 親ID → 子タスク配列のMapを構築する
 * sortorderでソート済みの状態で格納する
 * @param tasks 全タスク配列
 * @returns Map<parentId, Task[]>
 */
export function buildChildrenMap(tasks: Task[]): Map<number, Task[]> {
  const map = new Map<number, Task[]>();
  for (const task of tasks) {
    const parentId = task.parent ?? 0;
    let children = map.get(parentId);
    if (!children) {
      children = [];
      map.set(parentId, children);
    }
    children.push(task);
  }
  // 各子タスク配列をsortorderでソート
  for (const children of map.values()) {
    children.sort((a, b) => (a.sortorder || 0) - (b.sortorder || 0));
  }
  return map;
}

/** プロジェクトか工程行（子をまとめる親）か */
function isContainerKind(task: Task): boolean {
  return task.kind_task === 2 || isProcessRow(task);
}

/**
 * フィルタ判定用のインデックスを作る。
 * @param owners オーナー一覧。名前を変えたときに作り直せるよう、呼び出し側が useOwners() の値を渡す
 *               （省略時は ownerStore の今の一覧）
 * @param occurrences 親子の関係。渡すと、主でない親として工程行の下に置いたタスクも工程として今の担当を決める
 */
/** 日付文字列を、その日の 0 時のミリ秒にする（日付がなければ null） */
function dayMs(value: string | null | undefined): number | null {
  const date = parseTaskDate(value);
  return date ? date.setHours(0, 0, 0, 0) : null;
}

/** 工程行の工程か（どれかの親が工程行） */
function isStepOfProcessRow(task: Task, indexes: TaskFilterIndexes): boolean {
  const parentIds = indexes.parentIdsMap?.get(task.id) ?? [task.parent ?? 0];
  return parentIds.some((parentId) => !!indexes.processRowStates?.has(parentId));
}

/**
 * 表示期間の判定に使う開始日・終了日（ミリ秒）。
 * 「完了工程表示」がオフなら、工程行は未完了の工程の期間で見る（完了した工程の日付は数えない）
 */
function periodMsOf(task: Task, filter: TaskFilter, indexes: TaskFilterIndexes): [number | null, number | null] {
  const open = filter.showDoneSteps ? null : indexes.processRowStates?.get(task.id)?.openPeriod;
  if (open) return [dayMs(open.start_date), dayMs(open.end_date)];
  return [indexes.startDateMsMap.get(task.id) ?? null, indexes.endDateMsMap.get(task.id) ?? null];
}

export function buildTaskFilterIndexes(
  tasks: Task[],
  synonymGroups?: string[][],
  owners?: readonly Owner[],
  occurrences?: readonly Occurrence[],
): TaskFilterIndexes {
  const ownerLabels = owners ? new Map(owners.map((owner) => [owner.id, owner.label])) : null;
  const labelOf = (ownerId: number) => ownerLabels?.get(ownerId) ?? getOwnerLabel(ownerId);
  const taskMap = new Map<number, Task>();
  const textLowerMap = new Map<number, string>();
  const ownerLabelMap = new Map<number, string>();
  const startDateMsMap = new Map<number, number | null>();
  const endDateMsMap = new Map<number, number | null>();
  const childrenMap = buildChildrenMap(tasks);
  const processRowStates = buildProcessRowStates(tasks, childrenMap, occurrences);
  const { placeChildrenMap, parentIdsMap } = buildPlaceMaps(tasks, childrenMap, occurrences);

  for (const task of tasks) {
    taskMap.set(task.id, task);
    textLowerMap.set(task.id, task.text?.toLowerCase() ?? '');
    // 工程行とその工程は、工程行の今の担当で絞り込む（相手に回した行は、自分の一覧から工程ごと消える）
    const rowState = processRowStates.get(task.id) ?? processRowStates.get(task.parent ?? 0);
    ownerLabelMap.set(task.id, labelOf(Number(rowState ? rowState.currentOwnerId : task.owner_id) || 0));

    startDateMsMap.set(task.id, dayMs(task.start_date));
    endDateMsMap.set(task.id, dayMs(task.end_date));
  }

  // 同義語マップの構築
  let synonymMap: Map<string, string[]> | undefined;
  if (synonymGroups && synonymGroups.length > 0) {
    synonymMap = new Map<string, string[]>();
    for (const group of synonymGroups) {
      const normalizedGroup = group
        .map((word) => word.toLowerCase().trim())
        .filter(Boolean);
      if (normalizedGroup.length === 0) continue;
      for (const word of normalizedGroup) {
        synonymMap.set(word, normalizedGroup);
      }
    }
  }

  return {
    taskMap,
    childrenMap,
    placeChildrenMap,
    parentIdsMap,
    textLowerMap,
    ownerLabelMap,
    processRowStates,
    startDateMsMap,
    endDateMsMap,
    synonymMap,
    normalizedSynonymGroups: synonymGroups
      ?.map((group) => group.map((word) => word.toLowerCase().trim()).filter(Boolean))
      .filter((group) => group.length > 0),
  };
}

/** どの親の下の子も含めた子と、その逆（親のID）を作る。主の親（tasks.parent）とオカレンスを合わせる */
function buildPlaceMaps(
  tasks: readonly Task[],
  childrenMap: Map<number, Task[]>,
  occurrences: readonly Occurrence[] = [],
): { placeChildrenMap: Map<number, Task[]>; parentIdsMap: Map<number, number[]> } {
  const taskMap = new Map(tasks.map((task) => [task.id, task]));
  const placeChildrenMap = new Map<number, Task[]>();
  const parentIdsMap = new Map<number, number[]>();
  const add = (parentId: number, child: Task) => {
    const children = placeChildrenMap.get(parentId) ?? [];
    if (children.includes(child)) return;
    children.push(child);
    placeChildrenMap.set(parentId, children);
    if (parentId) parentIdsMap.set(child.id, [...(parentIdsMap.get(child.id) ?? []), parentId]);
  };
  for (const [parentId, children] of childrenMap) {
    for (const child of children) add(parentId, child);
  }
  for (const occurrence of occurrences) {
    const child = taskMap.get(occurrence.child_id);
    if (child && taskMap.has(occurrence.parent_id)) add(occurrence.parent_id, child);
  }
  return { placeChildrenMap, parentIdsMap };
}

function expandSearchToken(token: string, indexes: TaskFilterIndexes): string[] {
  const normalizedToken = token.toLowerCase().trim();
  if (!normalizedToken) return [];

  const expansions = new Set<string>([normalizedToken]);
  const directSynonyms = indexes.synonymMap?.get(normalizedToken);
  if (directSynonyms) {
    for (const word of directSynonyms) {
      expansions.add(word);
    }
  }

  for (const group of indexes.normalizedSynonymGroups ?? []) {
    if (group.some((word) => word.includes(normalizedToken) || normalizedToken.includes(word))) {
      for (const word of group) {
        expansions.add(word);
      }
    }
  }

  return Array.from(expansions);
}

/**
 * ボトムアップ方式で各タスクの子孫にマッチするものがあるかを事前計算する
 * 再帰的に子→親へ結果を伝播させ、各タスクIDに対して結果をMapに格納する
 * @param tasks 全タスク配列
 * @param childrenMap buildChildrenMapの結果
 * @param matchFn マッチ判定関数
 * @returns Map<taskId, boolean> (trueなら子孫にマッチあり)
 */
export function buildDescendantMatchMap(
  tasks: Task[],
  childrenMap: Map<number, Task[]>,
  matchFn: (task: Task) => boolean,
): Map<number, boolean> {
  const resultMap = new Map<number, boolean>();

  // 再帰的にチェック（メモ化付き）
  const check = (taskId: number): boolean => {
    if (resultMap.has(taskId)) {
      return resultMap.get(taskId)!;
    }

    const children = childrenMap.get(taskId);
    if (!children || children.length === 0) {
      resultMap.set(taskId, false);
      return false;
    }

    // 親子の関係が輪になっていても止まるよう、調べている間は false にしておく（輪はバックエンドで断るが念のため）
    resultMap.set(taskId, false);
    let hasMatch = false;
    for (const child of children) {
      // 子自身がマッチするか
      if (matchFn(child)) {
        hasMatch = true;
        // 早期リターンせず、全子のキャッシュを構築する
      }
      // 子の子孫がマッチするか
      if (check(child.id)) {
        hasMatch = true;
      }
    }

    resultMap.set(taskId, hasMatch);
    return hasMatch;
  };

  // 全タスクについてチェック（メモ化で重複計算回避）
  for (const task of tasks) {
    check(task.id);
  }

  return resultMap;
}

/**
 * 各タスクの先祖にマッチするものがあるかをメモ化計算する
 * 親チェインを1度辿り、結果をキャッシュする
 * @param tasks 全タスク配列
 * @param taskMap Map<taskId, Task>（ID→タスクの高速参照用）
 * @param matchFn マッチ判定関数
 * @param parentIdsMap タスクID → 親のID（どの親も）。省略時は主の親（tasks.parent）だけをたどる
 * @returns Map<taskId, boolean> (trueなら先祖にマッチあり)
 */
export function buildAncestorMatchMap(
  tasks: Task[],
  taskMap: Map<number, Task>,
  matchFn: (task: Task) => boolean,
  parentIdsMap?: Map<number, number[]>,
): Map<number, boolean> {
  const resultMap = new Map<number, boolean>();
  const visiting = new Set<number>();

  // 各タスクについて先祖をたどる（メモ化付き。親が複数あれば、どれかの先祖がマッチすればよい）
  const check = (taskId: number): boolean => {
    if (resultMap.has(taskId)) {
      return resultMap.get(taskId)!;
    }
    const task = taskMap.get(taskId);
    if (!task || visiting.has(taskId)) {
      return false;
    }
    visiting.add(taskId);
    const parentIds = parentIdsMap?.get(taskId) ?? (task.parent ? [task.parent] : []);
    let result = false;
    for (const parentId of parentIds) {
      const parent = taskMap.get(parentId);
      // 親自身がマッチするか、または親の先祖がマッチするか
      if (parent && (matchFn(parent) || check(parentId))) {
        result = true;
        break;
      }
    }
    visiting.delete(taskId);
    resultMap.set(taskId, result);
    return result;
  };

  for (const task of tasks) {
    check(task.id);
  }

  return resultMap;
}

function buildDefaultFilter(): TaskFilter {
  return {
    searchText: '',
    searchProject: '',
    showCompleted: true,
    showType: 'all',
    pinnedMode: 'all',
    owner: '',
    periodMode: 'all',
    attention: 'all',
    dateRangeStart: 0,
    dateRangeEnd: 0,
  };
}

const NO_TIMING: StepTiming = { overdueDays: 0, waitingDays: 0 };

/**
 * タスクの遅れと待ちの日数（「遅れ」「人待ち」の絞り込みと並び順に使う。工程の表示と同じ数え方）。
 * - プロジェクトは数えない（子を見る）
 * - 工程行は、工程のうち最も遅れているものの日数と、今の担当の工程の待ちの日数
 * - 工程行の工程は、今の担当の工程だけが待ち
 * - ふつうのタスクは、自分以外のオーナーで、始まっていれば待ち
 */
export function taskTiming(
  task: Task,
  indexes: Pick<TaskFilterIndexes, 'taskMap' | 'processRowStates' | 'placeChildrenMap' | 'childrenMap'>,
  now: Date,
): StepTiming {
  if (isContainerKind(task) && !isProcessRow(task)) return NO_TIMING;
  const states = indexes.processRowStates;
  const rowState = states?.get(task.id);
  if (rowState) {
    const steps = (indexes.placeChildrenMap ?? indexes.childrenMap).get(task.id) ?? [];
    if (steps.length === 0) return stepTiming(task, true, now);
    const overdueDays = Math.max(0, ...steps.map((step) => stepTiming(step, false, now).overdueDays));
    const current = rowState.currentStepId !== null ? indexes.taskMap.get(rowState.currentStepId) : undefined;
    return { overdueDays, waitingDays: current ? stepTiming(current, true, now).waitingDays : 0 };
  }
  const parentState = states?.get(task.parent ?? 0);
  const current = parentState ? parentState.currentStepId === task.id : true;
  return stepTiming(task, current, now);
}

function resolveFilterDateBounds(filter: TaskFilter): FilterDateBounds {
  if (filter.periodMode === 'before_today') {
    const today = new Date();
    today.setHours(23, 59, 59, 999);
    return { beforeTodayEndMs: today.getTime() };
  }

  if (filter.periodMode === 'limited') {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const startBoundary = new Date(today);
    startBoundary.setDate(startBoundary.getDate() + (filter.dateRangeStart || 0));
    const endBoundary = new Date(today);
    endBoundary.setDate(endBoundary.getDate() + (filter.dateRangeEnd || 0));
    return {
      limitedStartMs: startBoundary.getTime(),
      limitedEndMs: endBoundary.getTime(),
    };
  }

  return {};
}

/**
 * 検索文字列を空白（全角含む）で区切り、各語を同義語込みの候補に展開する。
 * タスクごとではなくフィルタ変更ごとに1度だけ計算する。
 */
function buildSearchTerms(searchText: string | undefined, indexes: TaskFilterIndexes): SearchTerm[] {
  if (!searchText) return [];
  return searchText
    .toLowerCase()
    .split(/[\s\u3000]+/)
    .map((token) => token.trim())
    .filter(Boolean)
    .map((token) => ({ token, candidates: expandSearchToken(token, indexes) }));
}

function matchesDirectFilters(
  task: Task,
  filter: TaskFilter,
  indexes: TaskFilterIndexes,
  dateBounds: FilterDateBounds,
  searchTerms: SearchTerm[],
  now: Date,
): boolean {
  // 工程行は、工程がすべて完了したら完了
  const done = indexes.processRowStates?.get(task.id)?.done ?? isTaskDone(task);
  if (!filter.showCompleted && done) {
    return false;
  }

  if (filter.owner && filter.owner !== '' && indexes.ownerLabelMap.get(task.id) !== filter.owner) {
    return false;
  }

  if (filter.attention === 'overdue' && taskTiming(task, indexes, now).overdueDays === 0) {
    return false;
  }
  if (filter.attention === 'waiting' && taskTiming(task, indexes, now).waitingDays === 0) {
    return false;
  }

  if (searchTerms.length > 0) {
    // すべての検索語が、タスク名（同義語含む）またはID番号のどちらかに含まれること（AND検索）
    const taskTextLower = indexes.textLowerMap.get(task.id) ?? '';
    const taskIdStr = String(task.id);

    for (const { token, candidates } of searchTerms) {
      const matched =
        taskIdStr.includes(token) ||
        candidates.some((candidate) => taskTextLower.includes(candidate) || taskIdStr.includes(candidate));
      if (!matched) {
        return false;
      }
    }
  }

  if (filter.showType && filter.showType !== 'all') {
    // 工程行は工程を持つタスクなので、タスクとして扱う
    const matchesType = filter.showType === 'task'
      ? task.kind_task === 1 || isProcessRow(task)
      : task.kind_task === 2;
    if (!matchesType) {
      return false;
    }
  }

  if (filter.pinnedMode === 'pinned' && !task.is_pinned) {
    return false;
  }

  if (filter.pinnedMode === 'unpinned' && task.is_pinned) {
    return false;
  }

  // 完了工程表示がオフなら、表示期間の絞り込みでは完了した工程を数えない
  // （「完了も含む」でも、過ぎた完了工程で工程行を出さない。全期間なら関係ないので、そのまま出す）
  if (filter.periodMode !== 'all' && !filter.showDoneSteps && done && isStepOfProcessRow(task, indexes)) {
    return false;
  }
  const [taskStartDateMs, taskEndDateMs] = periodMsOf(task, filter, indexes);
  if (filter.periodMode === 'before_today') {
    if (taskStartDateMs != null && dateBounds.beforeTodayEndMs != null && taskStartDateMs > dateBounds.beforeTodayEndMs) {
      return false;
    }
  } else if (filter.periodMode === 'limited') {
    if (taskStartDateMs != null && taskEndDateMs != null) {
      if (
        (dateBounds.limitedStartMs != null && taskEndDateMs < dateBounds.limitedStartMs) ||
        (dateBounds.limitedEndMs != null && taskStartDateMs > dateBounds.limitedEndMs)
      ) {
        return false;
      }
    }
  }

  return true;
}

/**
 * プロジェクト検索（searchProject）に合うタスクの判定。プロジェクト検索をしていなければ null。
 * 行（場所）ごとに「合うタスクの下か、合うタスクを下に持つ場所か」を決めるときにも使う（rowModel の projectMatch）
 */
export function buildProjectMatcher(
  filter: TaskFilter | undefined,
  indexes: Pick<TaskFilterIndexes, 'textLowerMap'>,
): ((task: Task) => boolean) | null {
  const searchLower = filter?.searchProject?.toLowerCase();
  if (!searchLower) return null;
  return (task: Task) =>
    isContainerKind(task) &&
    (!!indexes.textLowerMap.get(task.id)?.includes(searchLower) || String(task.id).includes(searchLower));
}

export function computeVisibleTaskIds(
  tasks: Task[],
  filter?: TaskFilter,
  indexes?: TaskFilterIndexes,
  synonymGroups?: string[][],
): Set<number> {
  if (tasks.length === 0) return new Set();

  const effectiveFilter = { ...buildDefaultFilter(), ...filter };
  const effectiveIndexes = indexes ?? buildTaskFilterIndexes(tasks, synonymGroups);
  const { taskMap, parentIdsMap } = effectiveIndexes;
  // 条件に合う子の親を出すときは、主でない親の下に置いた子もたどる
  const childrenMap = effectiveIndexes.placeChildrenMap ?? effectiveIndexes.childrenMap;
  const dateBounds = resolveFilterDateBounds(effectiveFilter);
  const now = new Date();
  const searchTerms = buildSearchTerms(effectiveFilter.searchText, effectiveIndexes);

  const projectScopeMap = new Map<number, boolean>();
  const projectMatchFn = buildProjectMatcher(effectiveFilter, effectiveIndexes);
  if (projectMatchFn) {

    const ancestorProjectMap = buildAncestorMatchMap(tasks, taskMap, projectMatchFn, parentIdsMap);
    const descendantProjectMap = buildDescendantMatchMap(tasks, childrenMap, projectMatchFn);

    for (const task of tasks) {
      const inProjectScope =
        projectMatchFn(task) ||
        !!ancestorProjectMap.get(task.id) ||
        !!descendantProjectMap.get(task.id);
      projectScopeMap.set(task.id, inProjectScope);
    }
  } else {
    for (const task of tasks) {
      projectScopeMap.set(task.id, true);
    }
  }

  const hasDirectFilter =
    !!effectiveFilter.searchText ||
    !effectiveFilter.showCompleted ||
    !!effectiveFilter.owner ||
    effectiveFilter.showType !== 'all' ||
    effectiveFilter.pinnedMode !== 'all' ||
    effectiveFilter.periodMode !== 'all' ||
    (effectiveFilter.attention ?? 'all') !== 'all';
  // 遅れ・人待ちは、どのプロジェクトのものか分かるよう、親も出す
  const keepAncestorContext =
    !!effectiveFilter.searchText ||
    effectiveFilter.pinnedMode !== 'all' ||
    effectiveFilter.periodMode !== 'all' ||
    (effectiveFilter.attention ?? 'all') !== 'all';

  const directMatchMap = new Map<number, boolean>();
  for (const task of tasks) {
    const directMatch =
      !!projectScopeMap.get(task.id) &&
      matchesDirectFilters(task, effectiveFilter, effectiveIndexes, dateBounds, searchTerms, now);
    directMatchMap.set(task.id, directMatch);
  }

  const descendantMatchMap = buildDescendantMatchMap(
    tasks,
    childrenMap,
    (task) => !!directMatchMap.get(task.id),
  );
  const visibleTaskIds = new Set<number>();

  if (!hasDirectFilter && effectiveFilter.searchProject) {
    for (const task of tasks) {
      if (projectScopeMap.get(task.id)) {
        visibleTaskIds.add(task.id);
      }
    }
    return visibleTaskIds;
  }

  for (const task of tasks) {
    if (!projectScopeMap.get(task.id)) {
      continue;
    }

    if (
      directMatchMap.get(task.id) ||
      (keepAncestorContext && descendantMatchMap.get(task.id))
    ) {
      visibleTaskIds.add(task.id);
    }
  }

  return visibleTaskIds;
}
