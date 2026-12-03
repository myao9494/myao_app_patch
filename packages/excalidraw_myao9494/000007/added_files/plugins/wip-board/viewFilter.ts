/**
 * 表示のフィルターと印（自分の画面だけ。図面のデータは変えない）
 *
 * 条件に合わないタスクは、画面の上に覆いを重ねて隠す（または薄くする）。覆いと印は ViewOverlay.tsx が描く。
 * 設定はこのブラウザに図面ごとに覚える（localStorage）。保存されず、ほかの人の画面にも影響しない。
 * - 担当者: 非表示にした人の段（枠と名前の四角）を丸ごと覆う。段の中のメモも見えなくなる
 * - 開始日: 指定した日以降に始まるタスクを隠す（開始日のないタスクは隠さない）
 * - Done・下書き（誰でもできる）を隠す
 * - 印: 期日を過ぎた・3 日以内のタスク、WIP 列で N 日更新がないタスク（隠したタスクには付けない）
 */
import { centerOf, findCellAt } from './boardLayout';
import { isTask } from './taskSticky';
import { wipDataOf, type SceneElement, type WipCellData, type WipConfig, type WipTaskData } from './types';

export interface ViewFilter {
  /** 隠す（見えなくする）か、薄くするか */
  mode: 'hide' | 'dim';
  hiddenMembers: string[];
  /** この日（YYYY-MM-DD）以降に始まるタスクを隠す。null なら隠さない */
  startFrom: string | null;
  hideDone: boolean;
  hideDrafts: boolean;
  markDue: boolean;
  markStale: boolean;
  staleDays: number;
}

export const DEFAULT_FILTER: ViewFilter = {
  mode: 'hide',
  hiddenMembers: [],
  startFrom: null,
  hideDone: false,
  hideDrafts: false,
  markDue: false,
  markStale: false,
  staleDays: 5,
};

export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ViewMark extends Region {
  rectId: string;
  kind: 'overdue' | 'dueSoon' | 'stale';
  label: string;
}

export interface ViewResult {
  /** 非表示にした人の段 */
  laneMasks: (Region & { member: string })[];
  /** 隠すタスク（非表示の段の中のものは含めない） */
  taskMasks: (Region & { rectId: string })[];
  marks: ViewMark[];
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
  const marks: ViewMark[] = [];
  let hiddenTaskCount = 0;
  for (const el of live) {
    if (!isTask(el)) continue;
    const { x, y } = centerOf(el);
    const cell = findCellAt(live, x, y);
    if (cell?.member && hidden.has(cell.member)) {
      hiddenTaskCount += 1;
      continue;
    }
    const dates = (wipDataOf(el) as WipTaskData).dates;
    const hide =
      (filter.hideDone && cell?.column === 'done') ||
      (filter.hideDrafts && cell?.column === 'pool') ||
      (filter.startFrom !== null && !!dates?.start && dates.start >= filter.startFrom);
    if (hide) {
      hiddenTaskCount += 1;
      taskMasks.push({ ...padded(el), rectId: el.id });
      continue;
    }
    const box = { x: el.x, y: el.y, width: el.width, height: el.height, rectId: el.id };
    if (filter.markDue && dates?.due) {
      if (dates.due < today) marks.push({ ...box, kind: 'overdue', label: `期日 ${monthDay(dates.due)} を過ぎています` });
      else if (dates.due <= addDays(today, DUE_SOON_DAYS)) marks.push({ ...box, kind: 'dueSoon', label: `期日 ${monthDay(dates.due)}` });
    }
    if (filter.markStale && cell?.column === 'wip' && dates?.updated) {
      const days = Math.floor((now - Date.parse(dates.updated)) / DAY_MS);
      if (days >= filter.staleDays) marks.push({ ...box, kind: 'stale', label: `${days} 日更新なし` });
    }
  }
  return { laneMasks, taskMasks, marks, hiddenTaskCount };
};

/** 朝会: 全員を表示し、Done を隠して、期日と止まっているタスクの印を出す */
export const morningPreset = (filter: ViewFilter): ViewFilter => ({
  ...filter,
  hiddenMembers: [],
  startFrom: null,
  hideDone: true,
  hideDrafts: false,
  markDue: true,
  markStale: true,
});

/** 自分の作業: 自分の段だけを表示し、明日以降に始まるものと Done を隠す */
export const myWorkPreset = (filter: ViewFilter, me: string, config: WipConfig, today: string): ViewFilter => ({
  ...filter,
  hiddenMembers: config.members.filter((member) => member.key !== me).map((member) => member.key),
  startFrom: addDays(today, 1),
  hideDone: true,
  hideDrafts: false,
  markDue: true,
});

/** すべて表示: 隠すものをなくす（隠し方と印の設定は残す） */
export const showAllPreset = (filter: ViewFilter): ViewFilter => ({
  ...filter,
  hiddenMembers: [],
  startFrom: null,
  hideDone: false,
  hideDrafts: false,
});

const storageKey = (filepath: string) => `wip-board:view:${filepath}`;

export const loadFilter = (filepath: string): ViewFilter => {
  try {
    const raw = localStorage.getItem(storageKey(filepath));
    return raw ? { ...DEFAULT_FILTER, ...JSON.parse(raw) } : DEFAULT_FILTER;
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
