/**
 * 「タスクの編集」画面（付箋の右クリック → タスクの編集。TaskEditDialog.tsx）の図面側の処理
 *
 * - editableTaskOf: メニューを出す付箋（Redmine とつながったタスクを 1 枚だけ選んでいるとき。未登録のタスクには出さず、
 *   この画面からは新しいチケットを作らない）
 * - pendingBoardChangesOf: その付箋の、ボードで変えてまだ同期していない変更（画面に注意として出す）
 * - applyIssueEdit: Redmine に保存した後、付箋を Redmine の値にそろえる
 *   - 題名・期日の行・見出し（プロジェクト名）を書き直し、同期時点の値（synced）・日付・優先度を Redmine の値にする
 *     （次の同期で書き戻すものが残らない）。待ちの理由の行は残す
 *   - 付箋を置く所は、前回そろえた所から始めて、担当者が変わっていれば段を、ステータスが変わっていれば列を移す
 *     （同期で Redmine の変更を取り込むときと同じ置き方。メンバー以外の担当なら段は動かさない。定期タスクの枠の付箋は枠のまま）。
 *     ボードで動かしたまま同期していなかった付箋は、その所へ置き直す（編集画面は Redmine の値を正として保存するため）
 *   - 前回の同期で付いた「反映できなかった」の印は消す
 *   付箋への書き込みは同期と同じ applyTaskSyncs（syncPlan.ts）を使う
 * Excalidraw に依存しない（テストで読めるように）
 */
import { centerOf, COMMON_COLOR, findCellAt } from './boardLayout';
import { formatDue, localDateString } from './dueDate';
import { bump } from './elements';
import { columnForStatus, showsProject } from './importPlan';
import { findMonthAt } from './recurring';
import { applyTaskSyncs, buildSyncPlan, type TaskPlace, type TaskSync } from './syncPlan';
import { rememberedIssueOf } from './syncStatus';
import { isTask, selectedTaskOf } from './taskSticky';
import { headingOf, parseTaskText, sourceTextOf, taskHeading } from './taskText';
import {
  datesOf,
  wipDataOf,
  type SceneElement,
  type TaskSnapshot,
  type TextMeasure,
  type WipConfig,
  type WipIssue,
  type WipTaskData,
} from './types';

/** 右クリックで「タスクの編集」を出す付箋（Redmine とつながったタスクを 1 枚だけ選んでいるとき） */
export const editableTaskOf = (
  elements: readonly SceneElement[],
  selectedIds: Readonly<Record<string, boolean>>,
): { rectId: string; redmineId: number } | null => {
  const rect = selectedTaskOf(elements, selectedIds);
  if (!rect) return null;
  const redmineId = (wipDataOf(rect) as WipTaskData).redmineId;
  return redmineId === null ? null : { rectId: rect.id, redmineId };
};

const taskRectOf = (elements: readonly SceneElement[], redmineId: number) =>
  elements.find((el) => isTask(el) && (wipDataOf(el) as WipTaskData).redmineId === redmineId);

/** この付箋の、ボードで変えてまだ同期していない変更（同期の確認画面と同じ書き方。なければ空） */
export const pendingBoardChangesOf = (
  elements: readonly SceneElement[],
  redmineId: number,
  config: WipConfig,
  now: number = Date.now(),
): string[] => {
  const rect = taskRectOf(elements, redmineId);
  const remembered = rect ? rememberedIssueOf(wipDataOf(rect) as WipTaskData) : null;
  if (!remembered) return [];
  return buildSyncPlan(elements, config, [], [remembered], now).tasks.find((task) => task.id === redmineId)?.describe ?? [];
};

const textOf = (elements: readonly SceneElement[], rect: SceneElement) => {
  const textId = rect.boundElements?.find((bound) => bound.type === 'text')?.id;
  return textId ? elements.find((el) => el.id === textId && !el.isDeleted) : undefined;
};

/** 前回そろえた所から、Redmine で変わった担当者・ステータスに合わせて置く所を決める（ボードの外なら null） */
const placeFor = (base: TaskSnapshot, issue: WipIssue, config: WipConfig): TaskPlace | null => {
  if (base.column === 'month') return base.month !== undefined ? { member: base.member, column: 'month', month: base.month } : null;
  if (base.column === null) return null;
  let place: TaskPlace = { member: base.member, column: base.column };
  if (issue.assigneeId !== base.assigneeId) {
    if (issue.assigneeId === null) {
      place = { member: null, column: 'new' };
    } else {
      const member = config.members.find((m) => m.redmineUserId === issue.assigneeId);
      if (member) {
        const column = place.column === 'new' ? (columnForStatus(config, issue.statusName) ?? 'todo') : place.column;
        place = { member: member.key, column };
      }
    }
  }
  if (issue.statusName !== base.statusName) {
    const column = columnForStatus(config, issue.statusName);
    if (column && place.member !== null) place = { ...place, column };
  }
  return place;
};

/** Redmine に保存した後、付箋を Redmine の値（issue）にそろえる。付箋がなければそのまま返す */
export const applyIssueEdit = (
  elements: readonly SceneElement[],
  rectId: string,
  issue: WipIssue,
  config: WipConfig,
  measure?: TextMeasure,
  now: number = Date.now(),
): SceneElement[] => {
  const rect = elements.find((el) => el.id === rectId);
  if (!rect || !isTask(rect)) return [...elements];
  const data = wipDataOf(rect) as WipTaskData;
  const today = localDateString(now);
  const source = sourceTextOf(textOf(elements, rect));
  const { reason } = parseTaskText(source);

  const { x, y } = centerOf(rect);
  const month = findMonthAt(elements, x, y);
  const cell = month === null ? findCellAt(elements, x, y) : null;
  const here: TaskPlace | null = month !== null ? { member: data.synced?.member ?? null, column: 'month', month } : cell;
  // 同期時点の値がない（古い付箋）ときは、今の所と Redmine の値を基準にする（付箋は動かさない）
  const base: TaskSnapshot = data.synced ?? {
    subject: issue.subject,
    assigneeId: issue.assigneeId,
    statusName: issue.statusName,
    projectId: issue.projectId,
    member: here?.member ?? null,
    column: here?.column ?? null,
    reason,
    due: issue.dueDate,
    ...(month !== null ? { month } : {}),
  };
  // 今ボードの外にある付箋は動かさない（同期も触らない）
  const place = here ? placeFor(base, issue, config) : null;
  const moves =
    place !== null &&
    here !== null &&
    (place.column === 'month' ? here.column !== 'month' || here.month !== place.month : here.member !== place.member || here.column !== place.column);

  const wantedHeading = taskHeading(issue.id, showsProject(config) ? issue.projectName : null);
  const task: TaskSync = {
    id: issue.id,
    rectId,
    changes: {},
    move: moves ? place : null,
    moveColor: moves ? (config.members.find((m) => m.key === place!.member)?.color ?? COMMON_COLOR) : null,
    subject: issue.subject,
    heading: headingOf(source) === wantedHeading ? null : wantedHeading,
    dueLine: issue.dueDate ? formatDue(issue.dueDate, today) : null,
    next: {
      subject: issue.subject,
      assigneeId: issue.assigneeId,
      statusName: issue.statusName,
      projectId: issue.projectId,
      member: place ? place.member : base.member,
      column: place ? place.column : base.column,
      reason: base.reason,
      due: issue.dueDate,
      ...(place?.column === 'month' ? { month: place.month } : base.column === 'month' ? { month: base.month } : {}),
    },
    dates: datesOf(issue),
    priority: issue.priorityHigh ? (issue.priorityName ?? null) : null,
    describe: [],
    remoteNotes: [],
    diff: [],
    remoteDiff: [],
  };

  const result = applyTaskSyncs(elements, [task], new Set(), measure);
  // 「反映できなかった」の印を消す（Redmine の値にそろえたので）
  const index = result.findIndex((el) => el.id === rectId);
  const wip = result[index].customData?.wip as WipTaskData;
  if (wip.syncError !== undefined) {
    const { syncError: _old, ...rest } = wip;
    result[index] = bump(result[index], { customData: { ...result[index].customData, wip: rest } });
  }
  return result;
};
