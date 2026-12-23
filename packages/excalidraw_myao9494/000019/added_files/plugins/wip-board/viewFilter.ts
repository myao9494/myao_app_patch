/**
 * 表示のフィルターと印（自分の画面だけ。図面のデータは変えない）
 *
 * 条件に合わないタスクは、画面の上に覆いを重ねて隠す（または薄くする）。覆いと印は ViewOverlay.tsx が描く。
 * 設定はこのブラウザに図面ごとに覚える（localStorage）。保存されず、ほかの人の画面にも影響しない。
 * - 担当者: 非表示にした人の段（枠と名前の四角）を丸ごと覆う。段の中のメモも見えなくなる
 * - 開始日: 今日から N 日より先に始まるタスクを隠す（「自分の作業」で入れる。開始日のないタスクは隠さない。日がたてば境目も動く）
 * - Done・下書き（誰でもできる）を隠す
 * - 印: 期日を過ぎた・3 日以内のタスク、WIP・ペンディングに N 日以上いるタスク（隠したタスクには付けない）。
 *   Redmine に反映できなかったタスク（customData.wip.syncError）と、管理対象外のタスク（customData.wip.outOfScope。
 *   サブのプロジェクトで担当がボードの人でなくなった）には、印の設定にかかわらず必ず付ける
 * - 定期タスク: 定期タスクの枠（recurring.ts）の箱のタスクで、開始日が来たもの（今月の箱なら「今月の定期タスク」）
 * - 札（付箋の右下）: WIP・ペンディングに入ってからの日数（「WIP 3 日」）と、既定より上の優先度（「急いで」）。それぞれ出す・出さないを選べる（既定は出す）
 * - 列の名前（columnNames.ts）: 人の段の枠の中に、いつも薄く出す（非表示にした人の段には出さない）
 * - showMarks を外すと、印と札をすべて出さない（Redmine に反映できなかった印だけは出す）。個々の設定は残るので、戻せば元どおり
 */
import { centerOf, findCellAt } from './boardLayout';
import { columnNamesOf, type ColumnName } from './columnNames';
import { findMonthAt } from './recurring';
import { isTask } from './taskSticky';
import { wipDataOf, type CellColumn, type SceneElement, type WipCellData, type WipConfig, type WipTaskData } from './types';

export interface ViewFilter {
  /** 隠す（見えなくする）か、薄くするか */
  mode: 'hide' | 'dim';
  hiddenMembers: string[];
  /** 今日から startWindowDays 日より先に始まるタスクを隠すか（「自分の作業」で入れる） */
  hideLaterStarts: boolean;
  /** 「自分の作業」で、今日から何日先までに始まるタスクを出すか（それより先に始まるものを隠す） */
  startWindowDays: number;
  hideDone: boolean;
  hideDrafts: boolean;
  /** 印と札をまとめて出すか（外すと Redmine に反映できなかった印のほかは出さない） */
  showMarks: boolean;
  markDue: boolean;
  markStale: boolean;
  staleDays: number;
  /** 札: WIP・ペンディングに入ってからの日数 */
  showAge: boolean;
  /** 札: 既定より上の優先度 */
  showPriority: boolean;
}

export const DEFAULT_FILTER: ViewFilter = {
  mode: 'hide',
  hiddenMembers: [],
  hideLaterStarts: false,
  startWindowDays: 7,
  hideDone: false,
  hideDrafts: false,
  showMarks: true,
  markDue: false,
  markStale: false,
  staleDays: 5,
  showAge: true,
  showPriority: true,
};

export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ViewMark extends Region {
  rectId: string;
  kind: 'overdue' | 'dueSoon' | 'stale' | 'syncError' | 'outOfScope' | 'thisMonth';
  label: string;
}

/** 付箋の右下に出す小さな札 */
export interface ViewChips extends Region {
  rectId: string;
  items: { kind: 'age' | 'priority'; label: string }[];
}

export interface ViewResult {
  /** 非表示にした人の段 */
  laneMasks: (Region & { member: string })[];
  /** 隠すタスク（非表示の段の中のものは含めない） */
  taskMasks: (Region & { rectId: string })[];
  marks: ViewMark[];
  chips: ViewChips[];
  /** 枠の中に薄く出す列の名前（非表示の段の中のものは含めない） */
  columnNames: ColumnName[];
  /** 隠しているタスクの数（非表示の段の中のものも含む） */
  hiddenTaskCount: number;
}

const MASK_PADDING = 14;
const LANE_PADDING = 12;
const DUE_SOON_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/** YYYY-MM-DD に日数を足す */
export const addDays = (date: string, days: number) => {
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  return next.toISOString().slice(0, 10);
};

/** このブラウザの今日（YYYY-MM-DD） */
export const todayString = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

const monthDay = (date: string) => `${date.slice(5, 7)}/${date.slice(8, 10)}`;

const startOfDay = (time: number) => {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};

/** 今の列に入ってからの暦の日数（入った日は 0）。覚えていなければ Redmine の更新日時から。分からなければ null */
const daysInColumn = (data: WipTaskData, column: CellColumn, now: number) => {
  const since = data.columnSince?.column === column ? data.columnSince.at : data.dates?.updated ? Date.parse(data.dates.updated) : NaN;
  if (Number.isNaN(since)) return null;
  return Math.max(0, Math.round((startOfDay(now) - startOfDay(since)) / DAY_MS));
};

const AGE_PREFIX: Partial<Record<CellColumn, string>> = { wip: 'WIP', pending: '待ち' };

const union = (regions: Region[]): Region => {
  const left = Math.min(...regions.map((r) => r.x));
  const top = Math.min(...regions.map((r) => r.y));
  return {
    x: left,
    y: top,
    width: Math.max(...regions.map((r) => r.x + r.width)) - left,
    height: Math.max(...regions.map((r) => r.y + r.height)) - top,
  };
};

const padded = (el: SceneElement): Region => ({
  x: el.x - MASK_PADDING,
  y: el.y - MASK_PADDING,
  width: el.width + MASK_PADDING * 2,
  height: el.height + MASK_PADDING * 2,
});

export const computeView = (
  elements: readonly SceneElement[],
  config: WipConfig,
  filter: ViewFilter,
  today: string,
  now: number,
): ViewResult => {
  const live = elements.filter((el) => !el.isDeleted);
  const hidden = new Set(filter.hiddenMembers);
  const laneMasks = config.members
    .filter((member) => hidden.has(member.key))
    .map((member) => {
      const parts = live.filter((el) => {
        const data = wipDataOf(el);
        return (data?.kind === 'cell' && (data as WipCellData).member === member.key) ||
          (data?.kind === 'label' && el.type === 'rectangle' && data.member === member.key);
      });
      if (!parts.length) return null;
      // 付箋のリンクの印は枠の少し外に描かれるので、段の覆いも少し大きくする（段の中の付箋は枠から 20 離れている）
      const lane = union(parts);
      return {
        x: lane.x - LANE_PADDING,
        y: lane.y - LANE_PADDING,
        width: lane.width + LANE_PADDING * 2,
        height: lane.height + LANE_PADDING * 2,
        member: member.key,
      };
    })
    .filter((mask): mask is Region & { member: string } => mask !== null);

  const taskMasks: ViewResult['taskMasks'] = [];
  const thisMonth = Number(today.slice(5, 7));
  const marks: ViewMark[] = [];
  const chips: ViewChips[] = [];
  /** これより後に始まるタスクを隠す（hideLaterStarts のとき） */
  const lastStart = filter.hideLaterStarts ? addDays(today, filter.startWindowDays) : null;
  let hiddenTaskCount = 0;
  for (const el of live) {
    if (!isTask(el)) continue;
    const { x, y } = centerOf(el);
    const cell = findCellAt(live, x, y);
    if (cell?.member && hidden.has(cell.member)) {
      hiddenTaskCount += 1;
      continue;
    }
    const data = wipDataOf(el) as WipTaskData;
    const { dates, syncError, outOfScope } = data;
    const hide =
      (filter.hideDone && cell?.column === 'done') ||
      (filter.hideDrafts && cell?.column === 'pool') ||
      (lastStart !== null && !!dates?.start && dates.start > lastStart);
    if (hide) {
      hiddenTaskCount += 1;
      taskMasks.push({ ...padded(el), rectId: el.id });
      continue;
    }
    const box = { x: el.x, y: el.y, width: el.width, height: el.height, rectId: el.id };
    if (syncError) marks.push({ ...box, kind: 'syncError', label: 'Redmine に反映できず' });
    if (outOfScope) marks.push({ ...box, kind: 'outOfScope', label: '管理対象外' });
    if (!filter.showMarks) continue;
    // 定期タスクの枠の箱で、開始日が来たタスク: 始める仕事（人が自分の ToDo へ動かして始める）。
    // 今年の分を終えて箱に入れ直したタスクは、開始日が来年なので付けない。
    // 同期でその箱に入れた（開始日をその月にした）タスクだけ。入れたばかりでまだ同期していないものは、開始日が古いままなので付けない
    const month = cell ? null : findMonthAt(live, x, y);
    const syncedHere = data.synced?.column === 'month' && data.synced.month === month;
    if (month !== null && syncedHere && dates?.start && dates.start <= today) {
      const label = month === thisMonth ? '今月の定期タスク' : `${month}月の定期タスク（始める時期を過ぎています）`;
      marks.push({ ...box, kind: 'thisMonth', label });
    }
    if (filter.markDue && dates?.due) {
      if (dates.due < today) marks.push({ ...box, kind: 'overdue', label: `期日 ${monthDay(dates.due)} を過ぎています` });
      else if (dates.due <= addDays(today, DUE_SOON_DAYS)) marks.push({ ...box, kind: 'dueSoon', label: `期日 ${monthDay(dates.due)}` });
    }
    const items: ViewChips['items'] = [];
    const prefix = cell ? AGE_PREFIX[cell.column] : undefined;
    const days = cell && prefix ? daysInColumn(data, cell.column, now) : null;
    if (prefix && days !== null && days >= 1) {
      const label = `${prefix} ${days} 日`;
      if (filter.markStale && days >= filter.staleDays) marks.push({ ...box, kind: 'stale', label });
      else if (filter.showAge) items.push({ kind: 'age', label });
    }
    if (data.priority && filter.showPriority) items.push({ kind: 'priority', label: data.priority });
    if (items.length) chips.push({ ...box, items });
  }
  return { laneMasks, taskMasks, marks, chips, columnNames: columnNamesOf(live, filter.hiddenMembers), hiddenTaskCount };
};

/** 朝会: 全員を表示し、Done を隠して、期日と止まっているタスクの印を出す */
export const morningPreset = (filter: ViewFilter): ViewFilter => ({
  ...filter,
  hiddenMembers: [],
  hideLaterStarts: false,
  hideDone: true,
  hideDrafts: false,
  showMarks: true,
  markDue: true,
  markStale: true,
});

/** 自分の作業: 自分の段だけを表示し、startWindowDays 日より先に始まるものと Done を隠す */
export const myWorkPreset = (filter: ViewFilter, me: string, config: WipConfig): ViewFilter => ({
  ...filter,
  hiddenMembers: config.members.filter((member) => member.key !== me).map((member) => member.key),
  hideLaterStarts: true,
  hideDone: true,
  hideDrafts: false,
  showMarks: true,
  markDue: true,
});

/** すべて表示: 隠すものをなくす（隠し方と印の設定は残す） */
export const showAllPreset = (filter: ViewFilter): ViewFilter => ({
  ...filter,
  hiddenMembers: [],
  hideLaterStarts: false,
  hideDone: false,
  hideDrafts: false,
});

const storageKey = (filepath: string) => `wip-board:view:${filepath}`;

export const loadFilter = (filepath: string): ViewFilter => {
  try {
    const raw = localStorage.getItem(storageKey(filepath));
    if (!raw) return DEFAULT_FILTER;
    // 前の形: 日付の境目（startFrom）と「次にやる」の件数（nextCount。やめた）
    const { startFrom, nextCount: _nextCount, ...saved } = JSON.parse(raw);
    return { ...DEFAULT_FILTER, ...(startFrom !== undefined ? { hideLaterStarts: startFrom !== null } : {}), ...saved };
  } catch {
    return DEFAULT_FILTER;
  }
};

export const saveFilter = (filepath: string, filter: ViewFilter) => {
  try {
    localStorage.setItem(storageKey(filepath), JSON.stringify(filter));
  } catch {
    // 保存できなくても表示はそのまま（次に開いたときに既定に戻るだけ）
  }
};
