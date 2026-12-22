/**
 * タスク付箋
 *
 * Shift + N で作った付箋（customData.wip.kind === 'task' の四角）だけがタスク。それ以外の付箋・文字・矢印はメモで、
 * 同期の対象にしない。タスクは人の色で塗り、上に「#ID」（未登録は「未登録」）の行を置く。未登録の枠は点線。
 * 取り込んだチケットの要素 ID は Redmine の ID から決める（2 人が同時に取り込んでも 1 枚にまとまる）。
 */
import { COMMON_COLOR, centerOf, findCellAt } from './boardLayout';
import { isInTrash } from './trash';
import { isInUnits } from './units';
import { findMonthAt } from './recurring';
import { bump, randomId, rectangle, TASK_FONT_FAMILY, TASK_LINE_HEIGHT, text } from './elements';
import { formatDue, localDateString } from './dueDate';
import { commentLines, formatTaskText, replaceHeading, sourceTextOf, taskHeading, UNREGISTERED_LABEL } from './taskText';
import {
  datesOf,
  wipDataOf,
  type CellColumn,
  type SceneElement,
  type TextMeasure,
  type WipConfig,
  type WipIssue,
  type WipTaskData,
} from './types';

export const TASK_WIDTH = 300;
export const TASK_HEIGHT = 90;
/** Excalidraw が枠に入った文字の周りに取る余白 */
export const BOUND_TEXT_PADDING = 5;

export const taskIdFor = (redmineId: number) => `wip-redmine-${redmineId}`;
export { taskHeading, UNREGISTERED_LABEL };

export const isTask = (element: SceneElement) => !element.isDeleted && wipDataOf(element)?.kind === 'task';

export interface TaskOptions {
  /** 左上の座標 */
  x: number;
  y: number;
  subject: string;
  color: string;
  issue?: WipIssue;
  /** 置いた段と列（取り込んだときの同期時点の値として残す） */
  placed?: { member: string | null; column: CellColumn; month?: number };
  /** 見出しに出すプロジェクト名（プロジェクトが 2 つ以上のとき。出さないなら null） */
  projectLabel?: string | null;
  /** 今日（YYYY-MM-DD）。期日の行の書き方（年を省くか）を決める */
  today?: string;
}

/** タスク付箋（四角 + 文字）を作る */
export const createTaskElements = ({
  x,
  y,
  subject,
  color,
  issue,
  placed,
  projectLabel = null,
  today = localDateString(),
}: TaskOptions): [SceneElement, SceneElement] => {
  const rectId = issue ? taskIdFor(issue.id) : randomId();
  const textId = `${rectId}-text`;
  const data: WipTaskData = issue
    ? {
        kind: 'task',
        redmineId: issue.id,
        synced: {
          subject: issue.subject,
          assigneeId: issue.assigneeId,
          statusName: issue.statusName,
          projectId: issue.projectId,
          member: placed?.member ?? null,
          column: placed?.column ?? null,
          ...(placed?.month ? { month: placed.month } : {}),
          reason: '',
          due: issue.dueDate ?? null,
        },
        dates: datesOf(issue),
        priority: issue.priorityHigh ? (issue.priorityName ?? null) : null,
        ...(placed?.column === 'unit' ? { unitParent: issue.parentId ?? null } : {}),
        ...(issue.lastComment !== undefined ? { commentFor: issue.updatedOn } : {}),
        ...(issue.lastComment !== undefined && !commentLines(issue.lastComment, today).length ? { commentNone: true as const } : {}),
      }
    : { kind: 'task', redmineId: null };
  const due = issue?.dueDate ? formatDue(issue.dueDate, today) : null;
  const caption = formatTaskText(issue?.id ?? null, subject, '', issue ? projectLabel : null, due, commentLines(issue?.lastComment, today));

  const rect = rectangle({
    id: rectId,
    x,
    y,
    width: TASK_WIDTH,
    height: TASK_HEIGHT,
    backgroundColor: color,
    strokeWidth: 2,
    strokeStyle: issue ? 'solid' : 'dashed',
    roundness: { type: 3 },
    boundElements: [{ type: 'text', id: textId }],
    link: issue?.url ?? null,
    customData: { wip: data },
  });
  const label = text({
    id: textId,
    x: x + 10,
    y: y + 10,
    width: TASK_WIDTH - 20,
    height: TASK_HEIGHT - 20,
    text: caption,
    containerId: rectId,
    fontFamily: TASK_FONT_FAMILY,
    lineHeight: TASK_LINE_HEIGHT,
  });
  return [rect, label];
};

/** 選択の中から、メモの付箋（文字の入った四角で、タスクではないもの）をすべて探す（四角と文字の両方を選んでいても 1 枚） */
export const findMemoStickies = (
  elements: readonly SceneElement[],
  selectedIds: Readonly<Record<string, boolean>>,
): SceneElement[] => {
  const found: SceneElement[] = [];
  for (const element of elements) {
    if (!selectedIds[element.id] || element.isDeleted) {
      continue;
    }
    const container =
      element.type === 'text' && element.containerId
        ? elements.find((el) => el.id === element.containerId && !el.isDeleted)
        : element;
    if (
      container &&
      container.type === 'rectangle' &&
      !isTask(container) &&
      wipDataOf(container) === null &&
      container.boundElements?.some((bound) => bound.type === 'text') &&
      !found.includes(container)
    ) {
      found.push(container);
    }
  }
  return found;
};

/** 選択の中から、メモの付箋を 1 枚探す */
export const findMemoSticky = (
  elements: readonly SceneElement[],
  selectedIds: Readonly<Record<string, boolean>>,
): SceneElement | null => findMemoStickies(elements, selectedIds)[0] ?? null;

/**
 * 付箋（四角）の高さを文字に合わせる。文字の大きさは変えない
 * - 高さ = 折り返した文字の高さ + 上下の余白。標準の高さ（TASK_HEIGHT）より低くはしない
 * - 文字は付箋の左上（余白の分だけ内側）に置く
 */
export const fitTaskToText = (rect: SceneElement, text: SceneElement, measure: TextMeasure): [SceneElement, SceneElement] => {
  const measured = measure(rect, text);
  const height = Math.max(TASK_HEIGHT, Math.ceil(measured.height + BOUND_TEXT_PADDING * 2));
  const nextRect = height === rect.height ? rect : bump(rect, { height });
  const target: Partial<SceneElement> = {
    text: measured.text,
    width: measured.width,
    height: measured.height,
    x: rect.x + BOUND_TEXT_PADDING,
    y: rect.y + BOUND_TEXT_PADDING,
  };
  const unchanged = Object.entries(target).every(([key, value]) => text[key] === value);
  return [nextRect, unchanged ? text : bump(text, target)];
};

/** 要素の一覧の中で、付箋（四角とその文字）の高さを文字に合わせる */
export const fitTaskInList = (elements: SceneElement[], rectId: string, measure: TextMeasure | undefined): SceneElement[] => {
  if (!measure) return elements;
  const rectIndex = elements.findIndex((el) => el.id === rectId);
  const textId = elements[rectIndex]?.boundElements?.find((bound) => bound.type === 'text')?.id;
  const textIndex = textId ? elements.findIndex((el) => el.id === textId && !el.isDeleted) : -1;
  if (rectIndex < 0 || textIndex < 0) return elements;
  const [rect, text] = fitTaskToText(elements[rectIndex], elements[textIndex], measure);
  const result = [...elements];
  result[rectIndex] = rect;
  result[textIndex] = text;
  return result;
};

/** メモの付箋を、文字を残したまま未登録のタスクに変える */
export const convertMemoToTask = (
  elements: readonly SceneElement[],
  rectId: string,
  color: string,
  measure?: TextMeasure,
): SceneElement[] => {
  const rect = elements.find((el) => el.id === rectId);
  const textId = rect?.boundElements?.find((bound) => bound.type === 'text')?.id;
  const converted = elements.map((el) => {
    if (el.id === rectId) {
      return bump(el, {
        backgroundColor: color,
        strokeWidth: 2,
        strokeStyle: 'dashed',
        customData: { ...(el.customData ?? {}), wip: { kind: 'task', redmineId: null } satisfies WipTaskData },
      });
    }
    if (el.id === textId) {
      const caption = `${UNREGISTERED_LABEL}\n${sourceTextOf(el)}`;
      return bump(el, { text: caption, originalText: caption });
    }
    return el;
  });
  return fitTaskInList(converted, rectId, measure);
};

/** メモの付箋をまとめて未登録のタスクに変える。色は置いてある枠の人の色（ボードの外・共通の領域は共通の色） */
export const convertMemosToTasks = (
  elements: readonly SceneElement[],
  rectIds: readonly string[],
  config: WipConfig,
  measure?: TextMeasure,
): SceneElement[] => {
  let result = [...elements];
  for (const rectId of rectIds) {
    const rect = result.find((el) => el.id === rectId);
    if (!rect) continue;
    const { x, y } = centerOf(rect);
    result = convertMemoToTask(result, rectId, colorAt(result, config, x, y), measure);
  }
  return result;
};

export { replaceHeading };

/** 人ごとの WIP 列のタスク数（枠のある人は 0 件でも載せる） */
export const countWip = (elements: readonly SceneElement[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const el of elements) {
    const data = wipDataOf(el);
    if (!el.isDeleted && data?.kind === 'cell' && data.member) {
      counts[data.member] ??= 0;
    }
  }
  for (const el of elements) {
    if (!isTask(el)) continue;
    const { x, y } = centerOf(el);
    const cell = findCellAt(elements, x, y);
    if (cell?.member && cell.column === 'wip') {
      counts[cell.member] = (counts[cell.member] ?? 0) + 1;
    }
  }
  return counts;
};

/** 今週（この PC の月曜 0 時から）の始まり */
const startOfWeek = (now: number) => {
  const date = new Date(now);
  const sinceMonday = (date.getDay() + 6) % 7;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - sinceMonday).getTime();
};

/**
 * 人ごとの今週の Done の数（今週 Done の列に入ったタスク。枠のある人は 0 件でも載せる）。
 * 設定の日数で片付けたタスクは数えられないので、日数が 7 日より短いと少なく出る
 */
export const countDoneThisWeek = (elements: readonly SceneElement[], now: number = Date.now()): Record<string, number> => {
  const since = startOfWeek(now);
  const counts: Record<string, number> = {};
  for (const el of elements) {
    const data = wipDataOf(el);
    if (!el.isDeleted && data?.kind === 'cell' && data.member) counts[data.member] ??= 0;
  }
  for (const el of elements) {
    if (!isTask(el)) continue;
    const { doneAt } = wipDataOf(el) as WipTaskData;
    const { x, y } = centerOf(el);
    const cell = findCellAt(elements, x, y);
    if (cell?.member && cell.column === 'done' && doneAt !== undefined && doneAt >= since) {
      counts[cell.member] = (counts[cell.member] ?? 0) + 1;
    }
  }
  return counts;
};

/** どの枠にも（定期タスクの月の箱・ゴミ箱・ユニットの領域にも）入っていないタスク */
export const tasksOutsideBoard = (elements: readonly SceneElement[]): SceneElement[] =>
  elements.filter((el) => {
    if (!isTask(el)) return false;
    const { x, y } = centerOf(el);
    return !findCellAt(elements, x, y) && findMonthAt(elements, x, y) === null && !isInTrash(elements, x, y) && !isInUnits(elements, x, y);
  });

/** タスクを作るキー（Shift + N） */
export const isTaskShortcut = (event: KeyboardEvent) =>
  event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && event.code === 'KeyN';

/** 位置の枠の人の色（どの人の枠でもなければ共通の色） */
export const colorAt = (elements: readonly SceneElement[], config: WipConfig, x: number, y: number) => {
  const cell = findCellAt(elements, x, y);
  return config.members.find((member) => member.key === cell?.member)?.color ?? COMMON_COLOR;
};

/** 選んでいるタスクがちょうど 1 枚ならその四角を返す（付箋の文字を選んでいても、その付箋を返す） */
export const selectedTaskOf = (
  elements: readonly SceneElement[],
  selectedIds: Readonly<Record<string, boolean>>,
): SceneElement | null => {
  const byId = new Map(elements.map((el) => [el.id, el]));
  const rects = new Set<string>();
  for (const id of Object.keys(selectedIds)) {
    if (!selectedIds[id]) continue;
    const el = byId.get(id);
    if (!el || el.isDeleted) continue;
    const rect = el.containerId ? byId.get(el.containerId) : el;
    if (!rect || !isTask(rect)) return null;
    rects.add(rect.id);
  }
  return rects.size === 1 ? byId.get(Array.from(rects)[0])! : null;
};
