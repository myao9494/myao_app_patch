/**
 * 自作ガントチャートの行の組み立て。
 *
 * - 行はタスクではなく「最上位から親をたどった道筋」ごとに1行。同じタスクが2つの親の下にあれば2行になる。
 *   行のキーは道筋のタスクIDを "/" でつないだもの（展開・折りたたみ・選択の単位）。
 * - 主の親は tasks.parent / sortorder から取る（画面でのドラッグなどですぐ変わるので、ローカルの tasks が新しい）。
 *   主でない親はオカレンスから取る。番号とメモはどちらもオカレンスから取る。
 * - 工程行の工程は別の行にせず、工程行の行の中にバーとして並べる。工程は工程行を親とする子（主でない親として
 *   置いたタスクも含む。processRows.ts の今の担当の判定と同じ）。期間が重なる工程は段を分ける。
 */
import { getOwnerColor } from '../../utils/ownerStore';
import { isProcessRow, isTaskDone, type ProcessRowState } from '../../utils/processRows';
import type { Occurrence, Task } from '../../types/gantt';

/** 親の下に置かれた子1つ分 */
export interface ChildEntry {
  task: Task;
  occurrence: Occurrence | null;
  sortorder: number;
}

/** 工程行の中の工程1つ分 */
export interface StepBar {
  task: Task;
  lane: number;
  done: boolean;
  current: boolean;
}

export interface GanttRow {
  key: string;
  task: Task;
  depth: number;
  /** この行での親のID（最上位は 0） */
  parentId: number;
  occurrence: Occurrence | null;
  /** このタスクが表示されうる場所の数（2以上なら複数の親を持つ） */
  placeCount: number;
  hasChildren: boolean;
  expanded: boolean;
  /** 工程行のときの工程（それ以外は空） */
  steps: StepBar[];
  /** 行の段数（工程行で工程が重なるときに増える。それ以外は1） */
  laneCount: number;
}

export interface OccurrenceTree {
  taskMap: Map<number, Task>;
  /** 親ID → 子（並び順） */
  children: Map<number, ChildEntry[]>;
  /** タスクID → 置かれている場所の数 */
  placeCounts: Map<number, number>;
}

function compareEntries(a: ChildEntry, b: ChildEntry): number {
  if (a.sortorder !== b.sortorder) return a.sortorder - b.sortorder;
  // 並び順が同じときはオカレンスIDの順（オカレンスがなければタスクID）
  return (a.occurrence?.id ?? a.task.id) - (b.occurrence?.id ?? b.task.id);
}

/** タスクとオカレンスから、親ごとの子の一覧を作る */
export function buildOccurrenceTree(tasks: readonly Task[], occurrences: readonly Occurrence[] = []): OccurrenceTree {
  const taskMap = new Map<number, Task>();
  for (const task of tasks) taskMap.set(task.id, task);

  const primaryOccurrence = new Map<number, Occurrence>();
  const secondary: Occurrence[] = [];
  for (const occurrence of occurrences) {
    const child = taskMap.get(occurrence.child_id);
    if (!child || !taskMap.has(occurrence.parent_id)) continue; // 消えたタスクを指すものは無視
    if (occurrence.parent_id === (child.parent || 0)) {
      primaryOccurrence.set(child.id, occurrence);
    } else if (!occurrence.is_primary) {
      secondary.push(occurrence);
    }
    // is_primary なのに tasks.parent と親が違うもの: tasks.parent を先に変えた直後。tasks.parent を正とする
  }

  const children = new Map<number, ChildEntry[]>();
  const placeCounts = new Map<number, number>();
  const add = (parentId: number, entry: ChildEntry) => {
    const list = children.get(parentId);
    if (list) list.push(entry);
    else children.set(parentId, [entry]);
    placeCounts.set(entry.task.id, (placeCounts.get(entry.task.id) ?? 0) + 1);
  };

  for (const task of tasks) {
    const parentId = task.parent && taskMap.has(task.parent) ? task.parent : 0;
    add(parentId, {
      task,
      occurrence: primaryOccurrence.get(task.id) ?? null,
      sortorder: task.sortorder || 0,
    });
  }
  for (const occurrence of secondary) {
    add(occurrence.parent_id, {
      task: taskMap.get(occurrence.child_id) as Task,
      occurrence,
      sortorder: occurrence.sortorder || 0,
    });
  }
  for (const list of children.values()) list.sort(compareEntries);

  return { taskMap, children, placeCounts };
}

function parseDateMs(value: string | undefined): number {
  if (!value) return Number.NaN;
  return new Date(String(value).replace(' ', 'T')).getTime();
}

/**
 * 工程を段に振り分ける。開始日の早い順に、前の工程と重ならない一番上の段に置く。
 * 戻り値は工程と同じ順（並び順）で、段数も返す。
 */
export function assignLanes(steps: readonly Task[]): { lanes: number[]; laneCount: number } {
  const order = steps
    .map((step, index) => ({ index, start: parseDateMs(step.start_date), end: parseDateMs(step.end_date) }))
    .sort((a, b) => (a.start - b.start) || (a.index - b.index));
  const laneEnds: number[] = [];
  const lanes = new Array<number>(steps.length).fill(0);
  for (const item of order) {
    if (Number.isNaN(item.start) || Number.isNaN(item.end)) continue; // 日付のない工程はバーを描かない
    let lane = laneEnds.findIndex((laneEnd) => laneEnd <= item.start);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(item.end);
    } else {
      laneEnds[lane] = item.end;
    }
    lanes[item.index] = lane;
  }
  return { lanes, laneCount: Math.max(1, laneEnds.length) };
}

export interface BuildRowsOptions {
  /** 表示するタスクID（null なら全部）。表示しないタスクの子は、条件に合えば出す */
  visibleTaskIds: ReadonlySet<number> | null;
  /** 行キー → 展開しているか（指定がない行は defaultExpanded。それもなければ開く） */
  expandedOverrides: ReadonlyMap<string, boolean>;
  /** 全展開/全折りたたみをしたあとの既定（null なら開く） */
  defaultExpanded: boolean | null;
  processRowStates: ReadonlyMap<number, ProcessRowState>;
  /** 工程行の工程を工程行の行にまとめるか（既定は true。グリッドは表なので false にして1工程1行で出す） */
  foldProcessSteps?: boolean;
  /** 工程行の ▸ で、工程をふつうの行としても下に出せるようにするか（既定は true。設定でオフにすると ▸ を出さない） */
  stepRowsExpandable?: boolean;
  /** 兄弟の並べ方（列見出しでの並べ替え。省略時は並び順のまま。工程行の工程の順は変えない） */
  sortEntries?: (entries: readonly ChildEntry[]) => ChildEntry[];
  /**
   * プロジェクト検索に合うタスク（filterUtils の buildProjectMatcher）。渡すと、合うタスクの下の場所と、
   * 合うタスクを下に持つ場所だけを出す（別の親の下にも置いたタスクが、検索した親の外に出ないように）
   */
  projectMatch?: ((task: Task) => boolean) | null;
}

/** 表示する行を上から順に返す */
export function buildRows(tree: OccurrenceTree, options: BuildRowsOptions): GanttRow[] {
  const {
    visibleTaskIds, expandedOverrides, defaultExpanded, processRowStates, foldProcessSteps = true, stepRowsExpandable = true, sortEntries, projectMatch,
  } = options;
  const isVisible = (task: Task) => !visibleTaskIds || visibleTaskIds.has(task.id);
  const rows: GanttRow[] = [];

  // プロジェクト検索に合うタスクを下に持つか（どの親の下に置いたものも数える。メモ化）
  const matchBelow = new Map<number, boolean>();
  const hasMatchBelow = (taskId: number): boolean => {
    const known = matchBelow.get(taskId);
    if (known !== undefined) return known;
    matchBelow.set(taskId, false); // 輪になっていても止まるように
    const result = (tree.children.get(taskId) ?? []).some(
      (child) => !!projectMatch?.(child.task) || hasMatchBelow(child.task.id),
    );
    matchBelow.set(taskId, result);
    return result;
  };

  const visit = (parentId: number, pathKey: string, pathIds: ReadonlySet<number>, depth: number, underMatch: boolean) => {
    const entries = tree.children.get(parentId) ?? [];
    for (const entry of sortEntries ? sortEntries(entries) : entries) {
      const { task } = entry;
      if (pathIds.has(task.id)) continue; // 循環はバックエンドで断るが、念のため
      const key = pathKey ? `${pathKey}/${task.id}` : String(task.id);
      // プロジェクト検索の外の場所は、その下も含めて出さない
      const matched = underMatch || !!projectMatch?.(task);
      if (projectMatch && !matched && !hasMatchBelow(task.id)) continue;
      const visible = isVisible(task);

      if (foldProcessSteps && isProcessRow(task)) {
        if (!visible) continue; // 工程は工程行の行の中に描くので、工程行が出ないなら工程も出さない
        const stepEntries = tree.children.get(task.id) ?? [];
        const stepTasks = stepEntries.map((child) => child.task);
        // 工程行を開くと、工程をふつうの行として下にも出す（工程を選んで編集・削除・ドラッグできるように）。
        // 既定は閉じる（全展開でも開かない。その行の ▸ を押したときだけ開く）
        const stepsExpanded = stepRowsExpandable && (expandedOverrides.get(key) ?? false);
        const { lanes, laneCount } = assignLanes(stepTasks);
        const currentStepId = processRowStates.get(task.id)?.currentStepId ?? null;
        rows.push({
          key,
          task,
          depth,
          parentId,
          occurrence: entry.occurrence,
          placeCount: tree.placeCounts.get(task.id) ?? 1,
          hasChildren: stepRowsExpandable && stepEntries.some((child) => isVisible(child.task)),
          expanded: stepsExpanded,
          steps: stepTasks.map((step, index) => ({
            task: step,
            lane: lanes[index],
            done: isTaskDone(step),
            current: step.id === currentStepId,
          })),
          laneCount,
        });
        if (stepsExpanded && stepEntries.length > 0) {
          visit(task.id, key, new Set([...pathIds, task.id]), depth + 1, matched);
        }
        continue;
      }

      const childEntries = tree.children.get(task.id) ?? [];
      const hasChildren = childEntries.some((child) => isVisible(child.task));
      const expanded = expandedOverrides.get(key) ?? defaultExpanded ?? true;
      if (visible) {
        rows.push({
          key,
          task,
          depth,
          parentId,
          occurrence: entry.occurrence,
          placeCount: tree.placeCounts.get(task.id) ?? 1,
          hasChildren,
          expanded,
          steps: [],
          laneCount: 1,
        });
      }
      // 親が絞り込みで消えても、条件に合う子は同じ深さで出す（どこの子か分かるように深さを変えない）。折りたたんだ親の下は出さない
      if (childEntries.length > 0 && expanded) {
        visit(task.id, key, new Set([...pathIds, task.id]), depth + 1, matched);
      }
    }
  };

  visit(0, '', new Set(), 0, false);
  return rows;
}

/** 行の上端の位置（offsets[i] が i 行目の上端、最後の要素が全体の高さ） */
export function buildRowOffsets(rows: readonly GanttRow[], rowHeight: number): number[] {
  const offsets = new Array<number>(rows.length + 1);
  offsets[0] = 0;
  for (let index = 0; index < rows.length; index += 1) {
    offsets[index + 1] = offsets[index] + rows[index].laneCount * rowHeight;
  }
  return offsets;
}

/** 縦位置 [top, bottom] にかかる行の範囲 [first, last) */
export function visibleRowRange(offsets: readonly number[], top: number, bottom: number): [number, number] {
  const rowCount = offsets.length - 1;
  let low = 0;
  let high = rowCount;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (offsets[mid + 1] <= top) low = mid + 1;
    else high = mid;
  }
  let last = low;
  while (last < rowCount && offsets[last] < bottom) last += 1;
  return [low, last];
}

/** 工程のバーの色: バーに付けた色 → オーナーの色 → 既定（undefined のときは CSS の色） */
export function stepBarColor(step: Pick<Task, 'color' | 'owner_id'>): string | undefined {
  return step.color || getOwnerColor(step.owner_id) || undefined;
}

/** 主の親（tasks.parent）をたどった、最上位からタスクまでのID（行のキーと同じ並び） */
export function primaryPath(task: Task, taskMap: ReadonlyMap<number, Task>): number[] {
  const path = [task.id];
  const seen = new Set(path);
  let current = task;
  while (current.parent && taskMap.has(current.parent) && !seen.has(current.parent)) {
    current = taskMap.get(current.parent) as Task;
    seen.add(current.id);
    path.unshift(current.id);
  }
  return path;
}

/** タスクの子孫（どの親子の関係でたどっても）のID */
export function descendantIds(tree: OccurrenceTree, taskId: number): Set<number> {
  const found = new Set<number>();
  const stack = [taskId];
  while (stack.length > 0) {
    const current = stack.pop() as number;
    for (const child of tree.children.get(current) ?? []) {
      if (!found.has(child.task.id) && child.task.id !== taskId) {
        found.add(child.task.id);
        stack.push(child.task.id);
      }
    }
  }
  return found;
}

/** タスクが置かれている親のID（最上位にあれば 0 を含む） */
export function parentIdsOf(tree: OccurrenceTree, taskId: number): Set<number> {
  const parents = new Set<number>();
  for (const [parentId, entries] of tree.children) {
    if (entries.some((entry) => entry.task.id === taskId)) parents.add(parentId);
  }
  return parents;
}

/** placePaths が返す場所の数の上限（⧉ のメニューに出す数） */
const MAX_PLACE_PATHS = 30;

/**
 * タスクが置かれているすべての場所（最上位からタスクまでのIDの並び。行のキーと同じ）。
 * 親が複数の親を持つときは、その分だけ場所が増える。多すぎるときは MAX_PLACE_PATHS 件まで
 */
export function placePaths(tree: OccurrenceTree, taskId: number): number[][] {
  const parentsOf = new Map<number, number[]>();
  for (const [parentId, entries] of tree.children) {
    for (const entry of entries) {
      parentsOf.set(entry.task.id, [...(parentsOf.get(entry.task.id) ?? []), parentId]);
    }
  }
  const results: number[][] = [];
  const walk = (id: number, below: number[], seen: ReadonlySet<number>) => {
    if (results.length >= MAX_PLACE_PATHS) return;
    for (const parentId of parentsOf.get(id) ?? [0]) {
      if (results.length >= MAX_PLACE_PATHS) return;
      if (parentId === 0) results.push([id, ...below]);
      else if (!seen.has(parentId)) walk(parentId, [id, ...below], new Set([...seen, parentId]));
    }
  };
  walk(taskId, [], new Set([taskId]));
  return results;
}
