/**
 * Redmine との同期（第 2 段階: 双方向）
 *
 * タスクごとに「前回そろえた時点の値」（customData.wip.synced）と比べ、どちらが変わったかを決める。
 * - ボードで変わったもの → Redmine に書き戻す: 段 → 担当者、列 → ステータス（設定の columns）、件名、ペンディングの理由（注記）
 * - Redmine で変わったもの → ボードに反映する: 担当者 → 段、ステータス → 列、題名 → 付箋の件名
 * - 両方で変わっていたらボードを優先する
 * - 未登録のタスク: 人の段の ToDo 以降 → その人の担当・列のステータスで登録。共通の領域 → 担当者なしで登録。
 *   「誰でもできる」は合意前の下書きなので登録しない。登録した付箋は、チケット番号から決まる要素 ID の付箋に置き換える
 * - Done に入ってから設定の日数がたったタスクは、ボードから消す（メモは消さない）
 * ボードの外のタスクは触らない。書き戻し・登録に失敗したタスクは何も変えない（次の同期でやり直す）。
 */
import { cellRectFor, centerOf, COMMON_COLOR, findCellAt } from './boardLayout';
import { bump } from './elements';
import { applyImport, columnForStatus, placeInCell, planImport, statusForColumn, type ImportPlan } from './importPlan';
import { createTaskElements, fitTaskInList, fitTaskToText, isTask, taskIdFor, tasksOutsideBoard } from './taskSticky';
import { formatTaskText, parseTaskText, REASON_PREFIX, sourceTextOf } from './taskText';
import {
  COLUMNS,
  datesOf,
  wipDataOf,
  type CellColumn,
  type SceneElement,
  type TaskDates,
  type TaskSnapshot,
  type TextMeasure,
  type WipConfig,
  type WipIssue,
  type WipTaskData,
} from './types';

export interface PushChanges {
  /** null は担当者なし */
  assigneeId?: number | null;
  statusName?: string;
  subject?: string;
  notes?: string;
}

export interface PushUpdate extends PushChanges {
  id: number;
}

export interface TaskSync {
  id: number;
  rectId: string;
  /** Redmine に書き戻す項目（空なら書き戻さない） */
  changes: PushChanges;
  /** Redmine の変更に合わせて動かす先（動かさないなら null） */
  move: { member: string | null; column: CellColumn } | null;
  moveColor: string | null;
  /** Redmine で変わった題名（付箋に書く。変わっていなければ null） */
  subject: string | null;
  /** そろえた後の「同期時点の値」 */
  next: TaskSnapshot;
  /** Redmine の開始日・期日・更新日時（付箋に持たせる。変わっていなければ今のまま） */
  dates: TaskDates;
  /** 確認画面に出す説明（書き戻し / Redmine の変更） */
  describe: string[];
  remoteNotes: string[];
}

export interface RegisterItem {
  rectId: string;
  subject: string;
  reason: string;
  /** 登録先のプロジェクト（識別子） */
  project: string;
  member: string | null;
  column: CellColumn;
  assigneeId: number | null;
  /** null は Redmine の既定のステータス */
  statusName: string | null;
  notes: string | null;
}

/** /api/wip/create の 1 件の結果 */
export interface CreateResult {
  elementId: string;
  ok: boolean;
  /** ほかの人の同期が先に登録していた */
  existed: boolean;
  error: string | null;
  issue: (Partial<WipIssue> & { id: number }) | null;
}

export interface SyncPlan {
  tasks: TaskSync[];
  imports: ImportPlan;
  outside: SceneElement[];
  /** ボードにあるが Redmine で見つからない（消された・見る権限がない）チケット */
  missing: number[];
  /** 登録する未登録のタスク */
  registrations: RegisterItem[];
  /** 登録できない未登録のタスクと理由 */
  skipped: { rectId: string; reason: string }[];
  /** 「誰でもできる」にある下書き（登録しない）の数 */
  unregistered: number;
  /** Done に入ってから設定の日数がたったので、ボードから消すタスク */
  cleanup: { rectId: string; id: number | null; subject: string }[];
  redmineUrl: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const PLACEHOLDER_SUBJECT = 'タスクを入力';

const columnLabel = (column: CellColumn | null) =>
  column === 'new' ? 'Redmine 新規' : (COLUMNS.find((c) => c.key === column)?.label ?? 'ボードの外');

const memberName = (config: WipConfig, key: string | null) =>
  key ? (config.members.find((m) => m.key === key)?.name ?? key) : '担当者なし';

const colorOf = (config: WipConfig, member: string | null) =>
  config.members.find((m) => m.key === member)?.color ?? COMMON_COLOR;

const sameSnapshot = (a: TaskSnapshot | undefined, b: TaskSnapshot) =>
  !!a && (Object.keys(b) as (keyof TaskSnapshot)[]).every((key) => a[key] === b[key]);

const textElementOf = (elements: readonly SceneElement[], rect: SceneElement) => {
  const textId = rect.boundElements?.find((bound) => bound.type === 'text')?.id;
  return textId ? elements.find((el) => el.id === textId && !el.isDeleted) : undefined;
};

export const buildSyncPlan = (
  elements: readonly SceneElement[],
  config: WipConfig,
  issues: readonly WipIssue[],
  boardIssues: readonly WipIssue[],
  now: number = Date.now(),
): SyncPlan => {
  const remoteById = new Map(boardIssues.map((issue) => [issue.id, issue]));
  const outside = tasksOutsideBoard(elements);
  const outsideIds = new Set(outside.map((el) => el.id));
  const tasks: TaskSync[] = [];
  const missing: number[] = [];
  const registrations: RegisterItem[] = [];
  const skipped: { rectId: string; reason: string }[] = [];
  const doneCandidates: { el: SceneElement; data: WipTaskData; subject: string }[] = [];
  let unregistered = 0;

  for (const el of elements) {
    if (!isTask(el) || outsideIds.has(el.id)) continue;
    const data = wipDataOf(el) as WipTaskData;
    if (data.redmineId === null) {
      const { x, y } = centerOf(el);
      const cell = findCellAt(elements, x, y)!;
      if (cell.column === 'pool') {
        unregistered += 1;
        continue;
      }
      const { subject, reason } = parseTaskText(sourceTextOf(textElementOf(elements, el)));
      const member = cell.member === null ? null : config.members.find((m) => m.key === cell.member);
      if (!subject || subject === PLACEHOLDER_SUBJECT) {
        skipped.push({ rectId: el.id, reason: '件名が書かれていません' });
      } else if (member && member.redmineUserId === null) {
        skipped.push({ rectId: el.id, reason: `設定で ${member.name} の Redmine のユーザー ID が空です` });
      } else {
        registrations.push({
          rectId: el.id,
          subject,
          reason,
          project: data.project ?? config.redmine.defaultProject ?? config.redmine.projects[0],
          member: cell.member,
          column: cell.column,
          assigneeId: member ? member.redmineUserId : null,
          statusName: statusForColumn(config, cell.column),
          notes: cell.column === 'pending' && reason ? `${REASON_PREFIX}${reason}` : null,
        });
      }
      continue;
    }
    const remote = remoteById.get(data.redmineId);
    if (!remote) {
      missing.push(data.redmineId);
      continue;
    }
    const { x, y } = centerOf(el);
    const cell = findCellAt(elements, x, y)!;
    const { subject, reason } = parseTaskText(sourceTextOf(textElementOf(elements, el)));
    // 同期時点の値がない（古い付箋）ときは、今の状態を基準にする
    const base: TaskSnapshot = data.synced ?? {
      subject: remote.subject,
      assigneeId: remote.assigneeId,
      statusName: remote.statusName,
      projectId: remote.projectId,
      member: cell.member,
      column: cell.column,
      reason,
    };

    const boardLane = cell.member !== base.member;
    const boardColumn = cell.column !== base.column;
    const boardSubject = subject !== '' && subject !== base.subject;
    const changes: PushChanges = {};
    const describe: string[] = [];
    const remoteNotes: string[] = [];

    if (boardLane) {
      const assignee =
        cell.member === null ? null : (config.members.find((m) => m.key === cell.member)?.redmineUserId ?? undefined);
      if (assignee !== undefined && assignee !== remote.assigneeId) {
        changes.assigneeId = assignee;
        describe.push(`担当 ${memberName(config, base.member)} → ${memberName(config, cell.member)}`);
      }
    }
    if (boardColumn) {
      const wanted = statusForColumn(config, cell.column);
      if (wanted && wanted !== remote.statusName) {
        changes.statusName = wanted;
        describe.push(`状態 ${columnLabel(base.column)} → ${columnLabel(cell.column)}（${wanted}）`);
      }
    }
    if (boardSubject && subject !== remote.subject) {
      changes.subject = subject;
      describe.push(`件名 → ${subject}`);
    }
    if (cell.column === 'pending' && reason && reason !== base.reason) {
      changes.notes = `${REASON_PREFIX}${reason}`;
      describe.push(`注記「${changes.notes}」`);
    }

    // Redmine で変わったもの（ボードで変えていない項目だけ）
    let target: { member: string | null; column: CellColumn } = { member: cell.member, column: cell.column };
    if (!boardLane && remote.assigneeId !== base.assigneeId) {
      if (remote.assigneeId === null) {
        target = { member: null, column: 'new' };
        remoteNotes.push('Redmine で担当者なしになりました');
      } else {
        const member = config.members.find((m) => m.redmineUserId === remote.assigneeId);
        if (member) {
          const column = target.column === 'new' ? (columnForStatus(config, remote.statusName) ?? 'todo') : target.column;
          target = { member: member.key, column };
          remoteNotes.push(`Redmine で担当が ${member.name} に変わりました`);
        } else {
          remoteNotes.push(`Redmine で担当がメンバー以外（${remote.assigneeName ?? remote.assigneeId}）に変わりました。付箋は動かしません`);
        }
      }
    }
    if (!boardColumn && remote.statusName !== base.statusName) {
      const column = columnForStatus(config, remote.statusName);
      if (column && target.member !== null) target = { ...target, column };
      remoteNotes.push(`Redmine でステータスが ${remote.statusName} に変わりました`);
    }
    const remoteSubject = !boardSubject && remote.subject !== base.subject ? remote.subject : null;
    if (remoteSubject) remoteNotes.push(`Redmine で題名が「${remote.subject}」に変わりました`);

    const move = target.member !== cell.member || target.column !== cell.column ? target : null;
    if (cell.column === 'done' && !move) doneCandidates.push({ el, data, subject });
    const next: TaskSnapshot = {
      subject: changes.subject ?? remote.subject,
      assigneeId: 'assigneeId' in changes ? (changes.assigneeId ?? null) : remote.assigneeId,
      statusName: changes.statusName ?? remote.statusName,
      projectId: remote.projectId,
      member: target.member,
      column: target.column,
      reason,
    };
    const dates = datesOf(remote);
    const datesChanged = JSON.stringify(data.dates ?? null) !== JSON.stringify(dates);
    if (Object.keys(changes).length || move || remoteSubject || datesChanged || !sameSnapshot(data.synced, next)) {
      tasks.push({
        id: data.redmineId,
        rectId: el.id,
        changes,
        move,
        moveColor: move ? colorOf(config, move.member) : null,
        subject: remoteSubject,
        next,
        dates,
        describe,
        remoteNotes,
      });
    }
  }

  const retention = config.doneRetentionDays * DAY_MS;
  const cleanup = doneCandidates
    .filter(({ data }) => data.doneAt !== undefined && now - data.doneAt >= retention)
    .map(({ el, data, subject }) => ({ rectId: el.id, id: data.redmineId, subject }));

  return {
    tasks,
    imports: planImport(elements, config, issues),
    outside,
    missing,
    registrations,
    skipped,
    unregistered,
    cleanup,
    redmineUrl: config.redmine.url,
  };
};

/** Redmine に登録する内容（/api/wip/create に送る） */
export const createItemsOf = (plan: SyncPlan) =>
  plan.registrations.map(({ rectId, subject, project, assigneeId, statusName, notes }) => ({
    elementId: rectId,
    subject,
    project,
    assigneeId,
    statusName,
    notes,
  }));

/** 登録の結果（Redmine の応答）を、付箋に使うチケットの形にそろえる。応答に無い項目は登録した内容で埋める */
const issueFromResult = (result: NonNullable<CreateResult['issue']>, item: RegisterItem, redmineUrl: string): WipIssue => ({
  id: result.id,
  subject: result.subject ?? item.subject,
  projectId: result.projectId ?? null,
  projectName: result.projectName ?? item.project,
  assigneeId: result.assigneeId !== undefined ? result.assigneeId : item.assigneeId,
  assigneeName: result.assigneeName ?? null,
  statusId: result.statusId ?? null,
  statusName: result.statusName ?? item.statusName ?? '',
  updatedOn: result.updatedOn ?? null,
  url: result.url ?? `${redmineUrl.replace(/\/$/, '')}/issues/${result.id}`,
  startDate: result.startDate ?? null,
  dueDate: result.dueDate ?? null,
});

/** 登録できた付箋を、同じ場所のチケット番号の付箋に置き換える */
const replaceRegistered = (
  elements: SceneElement[],
  plan: SyncPlan,
  created: readonly CreateResult[],
  measure: TextMeasure | undefined,
): SceneElement[] => {
  const result = [...elements];
  const byElement = new Map(created.map((c) => [c.elementId, c]));
  for (const item of plan.registrations) {
    const outcome = byElement.get(item.rectId);
    if (!outcome?.ok || !outcome.issue) continue;
    const rectIndex = result.findIndex((el) => el.id === item.rectId);
    if (rectIndex < 0) continue;
    const rect = result[rectIndex];
    const text = textElementOf(result, rect);
    result[rectIndex] = bump(rect, { isDeleted: true });
    if (text) {
      const textIndex = result.findIndex((el) => el.id === text.id);
      result[textIndex] = bump(text, { isDeleted: true });
    }

    const issue = issueFromResult(outcome.issue, item, plan.redmineUrl);
    const newId = taskIdFor(issue.id);
    const existing = result.findIndex((el) => el.id === newId);
    if (existing >= 0 && !result[existing].isDeleted) continue; // ほかの人の同期が先に置いていた

    let [newRect, newText] = createTaskElements({
      x: rect.x,
      y: rect.y,
      subject: item.subject,
      color: rect.backgroundColor ?? '#ffffff',
      issue,
      placed: { member: item.member, column: item.column },
    });
    const caption = formatTaskText(issue.id, item.subject, item.reason);
    newText = { ...newText, text: caption, originalText: caption };
    const wip = newRect.customData!.wip as WipTaskData;
    newRect = { ...newRect, customData: { wip: { ...wip, synced: { ...wip.synced!, reason: item.reason } } } };
    if (measure) [newRect, newText] = fitTaskToText(newRect, newText, measure);

    for (const el of [newRect, newText]) {
      const index = result.findIndex((candidate) => candidate.id === el.id);
      if (index >= 0) result[index] = { ...el, version: result[index].version + 1 };
      else result.push(el);
    }
  }
  return result;
};

/** Redmine に書き戻す内容（/api/wip/push に送る） */
export const pushUpdatesOf = (plan: SyncPlan): PushUpdate[] =>
  plan.tasks.filter((task) => Object.keys(task.changes).length).map((task) => ({ id: task.id, ...task.changes }));

/**
 * 同期の結果を図面に反映する。failedIds は書き戻しに失敗したチケット（何も変えない）。
 * measure があれば、題名を書き換えた付箋と取り込んだ付箋の高さを文字に合わせる
 */
export const applySync = (
  elements: readonly SceneElement[],
  plan: SyncPlan,
  failedIds: ReadonlySet<number>,
  measure?: TextMeasure,
  created: readonly CreateResult[] = [],
): SceneElement[] => {
  let result = [...elements];
  const indexOf = new Map(result.map((el, i) => [el.id, i]));

  for (const task of plan.tasks) {
    if (failedIds.has(task.id)) continue;
    const rectIndex = indexOf.get(task.rectId);
    if (rectIndex === undefined) continue;
    const original = result[rectIndex];
    const wip = original.customData?.wip as WipTaskData;
    result[rectIndex] = bump(original, {
      customData: { ...original.customData, wip: { ...wip, synced: task.next, dates: task.dates } },
    });

    // 題名が変わったら付箋の文字を書き換え、高さを合わせる（動かす前に。動かす先で次の付箋と重ならないように）
    const text = textElementOf(result, original);
    const textIndex = text ? indexOf.get(text.id) : undefined;
    if (text && textIndex !== undefined && task.subject !== null) {
      const caption = formatTaskText(task.id, task.subject, parseTaskText(sourceTextOf(text)).reason);
      result[textIndex] = bump(text, { text: caption, originalText: caption });
      result = fitTaskInList(result, task.rectId, measure);
    }

    if (task.move) {
      const cell = cellRectFor(result, task.move.member, task.move.column);
      if (cell) {
        const placed = placeInCell(result, cell, result[rectIndex]);
        result = placed.elements;
        const rect = result[rectIndex]; // 段が伸びて動いていることもあるので、置いた後の位置から差を取る
        const dx = placed.x - rect.x;
        const dy = placed.y - rect.y;
        result[rectIndex] = { ...rect, x: placed.x, y: placed.y, backgroundColor: task.moveColor ?? rect.backgroundColor };
        const movedText = textElementOf(result, rect);
        const movedTextIndex = movedText ? indexOf.get(movedText.id) : undefined;
        if (movedText && movedTextIndex !== undefined) {
          result[movedTextIndex] = bump(movedText, { x: movedText.x + dx, y: movedText.y + dy });
        }
      }
    }
  }
  result = replaceRegistered(result, plan, created, measure);

  // Done の片付け（タスクの四角と文字だけ。メモは消さない）
  for (const { rectId } of plan.cleanup) {
    const rectIndex = result.findIndex((el) => el.id === rectId);
    if (rectIndex < 0 || result[rectIndex].isDeleted) continue;
    const text = textElementOf(result, result[rectIndex]);
    result[rectIndex] = bump(result[rectIndex], { isDeleted: true });
    if (text) {
      const textIndex = result.findIndex((el) => el.id === text.id);
      result[textIndex] = bump(text, { isDeleted: true });
    }
  }
  return applyImport(result, plan.imports, measure);
};
