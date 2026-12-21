/**
 * Redmine からの取り込み（第 1 段階: 読み取りだけ）
 *
 * - ボードにないチケットを付箋にする。担当者がメンバーならその人の段のステータスに合う列（なければ ToDo）、
 *   担当者なしは共通の「Redmine 新規」
 * - ボードで消したチケットも、Redmine で未完了なら戻す（Redmine が正）
 * - 置き場所: 人の列は、すでにある付箋の一番下の下。共通の枠は左から横に並べる
 * - 未完了の子を持つユニット（unitArea）は、ユニットの領域（units.ts）に階層で並べる（領域のない古いボードでは今までどおり）
 * - 親の付箋が同じ人の段にある子（ボードにあるチケットに子ができた）は、子のステータスの列の、親の付箋のすぐ下の高さに置く
 *   （同じ列なら親の真下。下にある付箋は下へずらす。孫も同じ）。担当が違う・親が共通の領域にあるときは、列の末尾
 */
import { COMMON_COLOR, COMMON_LABEL_SPACE, cellRectFor, centerOf, findCellAt } from './boardLayout';
import { localDateString } from './dueDate';
import { bump } from './elements';
import { resizeColumn, resizeLane } from './resizeBoard';
import { createTaskElements, fitTaskToText, isTask, TASK_HEIGHT, TASK_WIDTH } from './taskSticky';
import { findUnits, hasUnits, layoutUnits, UNIT_COLOR } from './units';
import {
  wipDataOf,
  type CellColumn,
  type ColumnKey,
  type SceneElement,
  type WipCellData,
  type WipConfig,
  type WipIssue,
  type TextMeasure,
  type WipMember,
  type WipTaskData,
} from './types';

/** 枠と付箋の間の余白 */
export const MARGIN = 20;
export const GAP = 16;
/** 段は付箋この枚数分の高さまで自動で伸ばす。それを超えるときは列を横に広げる（縦に長くなりすぎないように） */
export const AUTO_ROWS = 12;
const STEP_X = TASK_WIDTH + MARGIN;
const STEP_Y = TASK_HEIGHT + GAP;
/** 付箋 AUTO_ROWS 枚分の段の高さ（自動で伸ばす上限） */
export const AUTO_LANE_HEIGHT = 2 * MARGIN - GAP + AUTO_ROWS * STEP_Y;

export interface ImportItem {
  issue: WipIssue;
  member: WipMember | null;
  column: CellColumn;
}

export interface ImportPlan {
  items: ImportItem[];
  /** Done の列に当たるステータス・サブでボードの人以外の担当などで取り込まなかった件数 */
  ignored: number;
  /** 付箋の見出しにプロジェクト名を出す（設定のプロジェクトが 2 つ以上） */
  showProject?: boolean;
  /** 今日（YYYY-MM-DD）。期日の行の書き方に使う */
  today?: string;
}

/** 付箋の見出しにプロジェクト名を出すか（1 つだけなら出さない。どれも同じで邪魔になる） */
export const showsProject = (config: WipConfig) => allProjectsOf(config).length > 1;

/** メイン → サブの順のすべてのプロジェクト（設定でサブが無ければメインだけ） */
export const allProjectsOf = (config: WipConfig): string[] => [...config.redmine.projects, ...(config.redmine.subProjects ?? [])];

/** ボードから登録するときの既定のプロジェクト（設定の defaultProject → メインの先頭 → サブの先頭） */
export const defaultProjectOf = (config: WipConfig): string =>
  config.redmine.defaultProject ?? config.redmine.projects[0] ?? config.redmine.subProjects?.[0] ?? '';

/** Redmine のステータス名に合う列（設定の columns。なければ null） */
export const columnForStatus = (config: WipConfig, statusName: string): ColumnKey | null =>
  (Object.entries(config.columns).find(([, name]) => name === statusName)?.[0] as ColumnKey | undefined) ?? null;

/** 列に対応する Redmine のステータス名（「誰でもできる」・共通の枠・ボードの外は null） */
export const statusForColumn = (config: WipConfig, column: CellColumn | null): string | null =>
  column === 'month'
    ? (config.columns.todo ?? null) // 定期タスクの月の箱は、来年また始めるので ToDo の状態
    : column && column !== 'pool' && column !== 'new'
      ? (config.columns[column] ?? null)
      : null;

const liveTaskIds = (elements: readonly SceneElement[]) =>
  new Set(
    elements
      .filter((el) => isTask(el))
      .map((el) => (wipDataOf(el) as { redmineId: number | null }).redmineId)
      .filter((id): id is number => id !== null),
  );

export const planImport = (
  elements: readonly SceneElement[],
  config: WipConfig,
  issues: readonly WipIssue[],
  today: string = localDateString(),
): ImportPlan => {
  const onBoard = liveTaskIds(elements);
  const withUnits = hasUnits(elements);
  const items: ImportItem[] = [];
  let ignored = 0;
  for (const issue of issues) {
    if (onBoard.has(issue.id)) {
      continue;
    }
    // Done の列に当たるステータスのものは取り込まない（片付けた付箋が戻ってこないように）
    if (columnForStatus(config, issue.statusName) === 'done') {
      ignored += 1;
      continue;
    }
    const member = issue.assigneeId === null ? undefined : config.members.find((m) => m.redmineUserId === issue.assigneeId);
    if (issue.unitArea && withUnits) {
      items.push({ issue, member: null, column: 'unit' });
    } else if (member) {
      items.push({ issue, member, column: columnForStatus(config, issue.statusName) ?? 'todo' });
    } else if (issue.scope === 'sub') {
      // サブはボードの人の担当だけ（サーバーで絞っているので、ふつうは来ない）
      ignored += 1;
    } else {
      // メインは担当者なしも、ボードの人以外の担当も共通の領域へ（担当は変えない。人の段へ移せばその人を書き戻す）
      items.push({ issue, member: null, column: 'new' });
    }
  }
  return { items, ignored, showProject: showsProject(config), today };
};

const tasksInside = (elements: readonly SceneElement[], cell: SceneElement) =>
  elements.filter((el) => {
    if (!isTask(el)) return false;
    const c = centerOf(el);
    return c.x >= cell.x && c.x <= cell.x + cell.width && c.y >= cell.y && c.y <= cell.y + cell.height;
  });

/**
 * 枠の中に付箋を置く場所を決め、入りきらなければ枠を伸ばす
 * - 人の列: 上から下へ詰め、下まで来たら右へ進む（最後の付箋の次 = 末尾に置く）。段は付箋 AUTO_ROWS 枚分の高さまで
 *   自動で伸ばし、それでも入らなければ、その列を全員分、付箋 1 枚分ずつ横に広げる
 * - 共通の領域: 見出しの下から、領域の幅に合わせて左から空いている所に置き、足りなければ下へ伸ばす
 * 付箋が下の人の段にはみ出すと、その人の担当と判定されて Redmine の担当者まで書き換わるため、必ず枠の中に置く
 */
export const placeInCell = (
  elements: SceneElement[],
  cell: SceneElement,
  size: { width: number; height: number },
  options: { maxRows?: number } = {},
): { elements: SceneElement[]; x: number; y: number } => {
  const inside = tasksInside(elements, cell);
  const data = wipDataOf(cell) as WipCellData;
  const isCommon = data.column === 'new';
  const top = cell.y + (isCommon ? COMMON_LABEL_SPACE : MARGIN);
  const left = cell.x + MARGIN;
  const free = (x: number, y: number) =>
    !inside.some((el) => el.x < x + size.width && el.x + el.width > x && el.y < y + size.height && el.y + el.height > y);

  let result = elements;
  let position: { x: number; y: number } | null = null;
  if (isCommon) {
    const perRow = Math.max(1, Math.floor((cell.width - MARGIN) / STEP_X));
    for (let slot = 0; !position; slot += 1) {
      const x = left + (slot % perRow) * STEP_X;
      const y = top + Math.floor(slot / perRow) * STEP_Y;
      if (free(x, y)) position = { x, y };
    }
  } else {
    const fitRows = Math.floor((cell.height - 2 * MARGIN + GAP) / STEP_Y);
    // 整列のときは付箋 AUTO_ROWS 枚分で折り返す。ふだんは今の段の高さまでは縦に詰める
    const rows = options.maxRows ?? Math.max(fitRows, AUTO_ROWS);
    const columns = Math.max(1, Math.floor((cell.width - MARGIN) / STEP_X));
    // 末尾 = 今ある付箋のうち、左の列から上から下へ数えていちばん後ろのものの次
    const slotOf = (el: SceneElement) =>
      Math.max(0, Math.round((el.x - left) / STEP_X)) * rows + Math.max(0, Math.round((el.y - top) / STEP_Y));
    const start = inside.length ? Math.max(...inside.map(slotOf)) + 1 : 0;
    for (let slot = start; slot < columns * rows && !position; slot += 1) {
      const x = left + Math.floor(slot / rows) * STEP_X;
      const y = top + (slot % rows) * STEP_Y;
      if (free(x, y)) position = { x, y };
    }
    if (!position) {
      // 段の高さの上限まで埋まった: 列を横に広げて、新しい列のいちばん上に置く
      const used = Math.max(columns, Math.ceil(start / rows));
      const needed = left + (used + 1) * STEP_X - (cell.x + cell.width);
      if (needed > 0) result = resizeColumn(result, data.column as ColumnKey, needed).elements;
      position = { x: left + used * STEP_X, y: top };
    }
  }

  const neededBottom = position.y + size.height + MARGIN;
  const cellBottom = cell.y + cell.height;
  if (neededBottom <= cellBottom) return { elements: result, ...position };
  const grown = isCommon
    ? result.map((el) => (el.id === cell.id ? bump(el, { height: neededBottom - cell.y }) : el))
    : resizeLane(result, data.member!, neededBottom - cellBottom).elements;
  return { elements: grown, ...position };
};

/**
 * 親の付箋が同じ人の段にあれば、子の付箋を親のすぐ下の高さに置く（子の列 = 子のステータスの列。ステータスは変えない）。
 * 同じ列なら親の真下に入れ、その下の付箋（文字も）を子の高さ分だけ下へずらす。段に収まらなければ段を伸ばす。
 * 親が無い・ほかの人の段・共通の領域にあるときは null（ふつうに列の末尾へ）
 */
const underParent = (
  elements: SceneElement[],
  issue: WipIssue,
  cell: SceneElement,
  size: { width: number; height: number },
): { elements: SceneElement[]; x: number; y: number } | null => {
  const { member, column } = wipDataOf(cell) as WipCellData;
  if (issue.parentId === null || issue.parentId === undefined || member === null) return null;
  const parent = elements.find(
    (el) => isTask(el) && !el.isDeleted && (wipDataOf(el) as WipTaskData).redmineId === issue.parentId,
  );
  if (!parent) return null;
  const center = centerOf(parent);
  const parentCell = findCellAt(elements, center.x, center.y);
  if (!parentCell || parentCell.member !== member) return null;
  const x = parentCell.column === column ? parent.x : cell.x + MARGIN;
  const wanted = parent.y + parent.height + GAP;
  // 同じ縦の並び（横に重なる付箋）。親の高さより上から始まる付箋はそのまま、その下に入れる
  const lane = tasksInside(elements, cell).filter((el) => el.id !== parent.id && el.x < x + size.width && el.x + el.width > x);
  const y = Math.max(wanted, ...lane.filter((el) => el.y < wanted).map((el) => el.y + el.height + GAP));
  const below = new Set(lane.filter((el) => el.y >= y).map((el) => el.id));
  const shift = size.height + GAP;
  // 先に段を伸ばす（段の下にあるものは伸ばした分だけ下がるので、ずらした付箋が巻き込まれないように）
  const bottoms = [y + size.height, ...lane.filter((el) => below.has(el.id)).map((el) => el.y + el.height + shift)];
  const needed = Math.max(...bottoms) + MARGIN - (cell.y + cell.height);
  const grown = needed > 0 ? resizeLane(elements, member, needed).elements : elements;
  const result = grown.map((el) =>
    below.has(el.id) || (el.containerId !== null && el.containerId !== undefined && below.has(el.containerId))
      ? bump(el, { y: el.y + shift })
      : el,
  );
  return { elements: result, x, y };
};

/** 取り込み計画を図面に反映した要素の一覧を返す（measure があれば付箋の高さを題名に合わせる） */
export const applyImport = (elements: readonly SceneElement[], plan: ImportPlan, measure?: TextMeasure): SceneElement[] => {
  let result = [...elements];
  for (const { issue, member, column } of plan.items) {
    if (column === 'unit') {
      result = importUnit(result, issue, plan, measure);
      continue;
    }
    const cell = (member && cellRectFor(result, member.key, column)) || cellRectFor(result, null, 'new');
    if (!cell) continue;
    const color = member && cellRectFor(result, member.key, column) ? member.color : COMMON_COLOR;
    const { member: placedMember, column: placedColumn } = wipDataOf(cell) as WipCellData;
    // 原点に作って高さを文字に合わせてから、実際の大きさで置き場所を決める
    let [newRect, newText] = createTaskElements({
      x: 0,
      y: 0,
      subject: issue.subject,
      color,
      issue,
      placed: { member: placedMember, column: placedColumn },
      projectLabel: plan.showProject ? issue.projectName : null,
      today: plan.today,
    });
    if (measure) [newRect, newText] = fitTaskToText(newRect, newText, measure);
    const placed = underParent(result, issue, cell, newRect) ?? placeInCell(result, cell, newRect);
    result = placed.elements;
    const created = [newRect, newText].map((el) => ({ ...el, x: el.x + placed.x, y: el.y + placed.y }));

    result = putElements(result, created);
  }
  return plan.items.some((item) => item.column === 'unit') ? layoutUnits(result) : result;
};

/** 消してあった同じ ID の要素は、版を上げて置き換える（同時編集のマージで復活が勝つように） */
const putElements = (elements: SceneElement[], created: readonly SceneElement[]): SceneElement[] => {
  const result = [...elements];
  for (const element of created) {
    const index = result.findIndex((el) => el.id === element.id);
    if (index >= 0) {
      result[index] = { ...element, version: result[index].version + 1 };
    } else {
      result.push(element);
    }
  }
  return result;
};

/** ユニットを領域の中に置く（並びは後で layoutUnits が決める） */
const importUnit = (elements: SceneElement[], issue: WipIssue, plan: ImportPlan, measure?: TextMeasure): SceneElement[] => {
  const box = findUnits(elements);
  if (!box) return elements;
  let [rect, label] = createTaskElements({
    x: box.x + MARGIN,
    y: box.y + MARGIN,
    subject: issue.subject,
    color: UNIT_COLOR,
    issue,
    placed: { member: null, column: 'unit' },
    projectLabel: plan.showProject ? issue.projectName : null,
    today: plan.today,
  });
  if (measure) [rect, label] = fitTaskToText(rect, label, measure);
  return putElements(elements, [rect, label]);
};
