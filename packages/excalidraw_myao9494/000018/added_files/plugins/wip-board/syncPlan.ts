/**
 * Redmine との同期（第 2 段階: 双方向）
 *
 * タスクごとに「前回そろえた時点の値」（customData.wip.synced）と比べ、どちらが変わったかを決める。
 * - ボードで変わったもの → Redmine に書き戻す: 段 → 担当者、列 → ステータス（設定の columns）、件名、ペンディングの理由（注記）、
 *   期日の行 → 期日（行を消したら期日なし）
 * - Redmine で変わったもの → ボードに反映する: 担当者 → 段、ステータス → 列、題名 → 付箋の件名、期日 → 期日の行
 * - 両方で変わっていたらボードを優先する
 * - 未登録のタスク: 人の段（「誰でもできる」も）→ その人の担当・列のステータスで登録（「誰でもできる」は Redmine の既定の
 *   ステータス）。共通の領域 → 担当者なしで登録。登録した付箋は、チケット番号から決まる要素 ID の付箋に置き換える
 * - ゴミ箱（trash.ts）に入れたタスク: 注記「不要になったため完了」を付けて Done の列のステータスにし、付箋を消す。
 *   Redmine でもう完了・見つからないチケットと未登録のタスクは、付箋だけ消す。書き戻せなければ付箋を残して印を出す
 * - Done に入ってから設定の日数がたったタスクは、ボードから消す（メモは消さない）
 * - 定期タスクの枠（1月〜12月の箱。recurring.ts）に入れたタスク: 開始日を「今の開始日の 1 年後の、その月の 1 日」に、
 *   期日を同じだけずらし、ステータスを ToDo に戻す（Done にはしない）。箱に入れたら担当を外す（担当者なし）。
 *   箱の中のタスクは Redmine の変更で動かさない
 * - プロジェクトが 2 つ以上なら、付箋の見出しにプロジェクト名を書く（Redmine でプロジェクトを移したら書き直す）
 * - Redmine の最新のコメントを付箋の末尾に書く（変わったら書き直す。書き戻さない）
 * - 未完了の子を持つユニット（unitArea）は、取り込むときにユニットの領域（units.ts）に出す。そこでは担当・ステータスを書き戻さず、
 *   Redmine の題名・期日・コメントだけ付箋に反映する。子がすべて終わったら担当の人の段（担当者なしは共通の領域）へ出す。
 *   人の段・共通の領域にある付箋は、子ができてもユニットの領域へ移さない
 * - ボードにあるチケットに子ができたら、子は担当の人の段へ。親が同じ人の段にあれば、子のステータスの列の、
 *   親の付箋のすぐ下の高さに置く（importPlan.ts の underParent）
 * - 子・孫を持つチケットをゴミ箱に入れたら（withTrashDescendants）、子・孫を深い順に完了にしてから親を完了にする
 *   （Redmine は未完了の子がある親を完了にできない。エラーにせず黙ってステータスを変えない）
 * ボードの外のタスクは触らない。書き戻し・登録に失敗したタスクは位置も同期時点の値も変えず（次の同期でやり直す）、
 * 理由（customData.wip.syncError）を付けてボードに印を出す。反映できたら理由を消す。
 * - 確認画面では、書き戻す項目ごとに Redmine の今の値とボードの値を並べる（diff）。件ごとに「戻す」を選ぶと（withChoices の revert）、
 *   書き戻さずに付箋を Redmine の今の状態に合わせる（git の変更の取り消しと同じ）: 段・列は前回そろえた所
 *   （Redmine 側も変わっていれば Redmine の担当・ステータスの所）、件名・期日の行は Redmine の値、待ちの理由は前回の値
 * - Redmine の変更も、項目ごとにボードの値と Redmine の値を並べる（remoteDiff）。件ごとに「戻す」を選ぶと（keepBoard）、
 *   付箋は動かさず、Redmine の変更を取り消す（前回そろえた値 = ボードの値を Redmine に書き戻す）
 * - 取り込みは、件ごとに「取り込まない」を選べる（skipImports。次の同期でまた候補に出る）
 */
import { cellRectFor, centerOf, COMMON_COLOR, findCellAt } from './boardLayout';
import { formatDue, localDateString, parseDue } from './dueDate';
import { findMonthAt, MONTH_LABEL_SPACE, monthBoxFor, nextRecurringStart, shiftDue } from './recurring';
import { isInTrash, TRASH_NOTE } from './trash';
import { isInUnits, layoutUnits, UNIT_COLOR } from './units';
import { bump } from './elements';
import { applyImport, columnForStatus, defaultProjectOf, placeInCell, planImport, showsProject, statusForColumn, type ImportPlan } from './importPlan';
import { createTaskElements, fitTaskInList, fitTaskToText, isTask, taskIdFor, tasksOutsideBoard } from './taskSticky';
import {
  commentLines,
  commentLinesOf,
  formatTaskText,
  hasCommentLines,
  headingOf,
  parseTaskText,
  REASON_PREFIX,
  setCommentLines,
  setDueLine,
  setHeadingLine,
  sourceTextOf,
  taskHeading,
} from './taskText';
import {
  COLUMNS,
  datesOf,
  wipDataOf,
  withCommentRead,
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
  /** 期日（YYYY-MM-DD。null は期日なし） */
  dueDate?: string | null;
  /** 開始日（YYYY-MM-DD。定期タスクの枠に入れたとき） */
  startDate?: string | null;
}

export interface PushUpdate extends PushChanges {
  id: number;
}

/** 付箋を動かす先（column が 'month' なら定期タスクの month 月の箱） */
export interface TaskPlace {
  member: string | null;
  column: CellColumn;
  month?: number;
}

/** 確認画面に出す差分の 1 行（Redmine の今の値 → ボードの値） */
export interface TaskDiff {
  label: string;
  redmine: string;
  board: string;
}

/** 「戻す」を選んだときに置き換える中身（書き戻さず、付箋を Redmine の今の状態に合わせる） */
export interface TaskRevert {
  move: TaskPlace | null;
  moveColor: string | null;
  subject: string | null;
  dueLine: string | null | undefined;
  /** 書き直す待ちの理由（変えないなら undefined） */
  reason: string | undefined;
  next: TaskSnapshot;
  dates: TaskDates;
}

export interface TaskSync {
  id: number;
  rectId: string;
  /** Redmine に書き戻す項目（空なら書き戻さない） */
  changes: PushChanges;
  /** Redmine の変更に合わせて動かす先（動かさないなら null） */
  move: TaskPlace | null;
  moveColor: string | null;
  /** Redmine で変わった題名（付箋に書く。変わっていなければ null） */
  subject: string | null;
  /** 書き直す見出しの行（プロジェクト名の追加・変更。今のままなら null） */
  heading: string | null;
  /** 書き直す期日の行（書く形の期日。null は行を消す。今のままなら undefined） */
  dueLine?: string | null;
  /** 書き直す待ちの理由（「戻す」のとき。今のままなら undefined） */
  reason?: string;
  /** そろえた後の「同期時点の値」 */
  next: TaskSnapshot;
  /** Redmine の開始日・期日・更新日時（付箋に持たせる。変わっていなければ今のまま） */
  dates: TaskDates;
  /** 既定より上の優先度の名前（そうでなければ null） */
  priority: string | null;
  /** 管理対象外の理由（サブのプロジェクトで担当がボードの人でなくなった）。null なら印を外す。undefined なら今のまま */
  outOfScope?: string | null;
  /** ゴミ箱に入れたタスク（書き戻せたら付箋を消す） */
  trashed?: true;
  /** 書き直す最新のコメントの行（空なら消す。今のままなら undefined） */
  comment?: string[];
  /** ユニットの領域に置くユニットの親チケットの番号（付箋に持たせる。領域の外なら undefined） */
  unitParent?: number | null;
  /** コメントを読んだときの更新日時（付箋に持たせる。読まなかったら undefined） */
  commentFor?: string | null;
  /** 読んだらコメントが無かったか（commentFor があるときだけ） */
  commentNone?: boolean;
  /** 確認画面に出す説明（書き戻し / Redmine の変更） */
  describe: string[];
  remoteNotes: string[];
  /** 書き戻す項目の差分（Redmine の今の値 → ボードの値） */
  diff: TaskDiff[];
  /** 「戻す」を選んだときの中身（書き戻すものがある件だけ） */
  revert?: TaskRevert;
  /** Redmine の変更の差分（ボードの今の値 → Redmine の値） */
  remoteDiff: TaskDiff[];
  /** Redmine の変更を「戻す」を選んだときの中身（Redmine の変更を取り消し、ボードの値を書き戻す。Redmine の変更がある件だけ） */
  keepBoard?: TaskKeepBoard;
}

/** Redmine の変更を「戻す」ときに置き換える中身（付箋は動かさず、ボードの値を Redmine に書き戻す） */
export interface TaskKeepBoard {
  changes: PushChanges;
  move: null;
  moveColor: null;
  subject: null;
  dueLine: string | null | undefined;
  next: TaskSnapshot;
  dates: TaskDates;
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
  /** 期日（YYYY-MM-DD。期日の行がなければ null） */
  dueDate: string | null;
}

/** /api/wip/create の 1 件の結果 */
export interface CreateResult {
  elementId: string;
  ok: boolean;
  /** ほかの人の同期が先に登録していた */
  existed: boolean;
  error: string | null;
  /** 登録はできたが、列のステータスにできなかった（ワークフローの制限など）。パネルに出す */
  warning?: string | null;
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
  /** ゴミ箱に入れたタスク（同期で付箋を消す。id が null なら未登録。登録済みは tasks で完了にする） */
  trash: { rectId: string; id: number | null; subject: string }[];
  /** ゴミ箱に入れたチケットの未完了の子・孫（withTrashDescendants。先に完了にする。付箋があれば消す） */
  trashDescendants: TrashDescendant[];
  /** Done に入ってから設定の日数がたったので、ボードから消すタスク */
  cleanup: { rectId: string; id: number | null; subject: string }[];
  redmineUrl: string;
  /** 列 → Redmine のステータス名（設定の columns。登録の結果を同期時点の値にするときに使う） */
  columns: Record<string, string>;
  /** 確認画面に出す注意（読めない期日など） */
  warnings: string[];
  /** 今日（YYYY-MM-DD）。期日の読み書きに使う */
  today: string;
}

/** ゴミ箱に入れたチケットの未完了の子・孫の 1 件（/api/wip/descendants） */
export interface Descendant {
  id: number;
  subject: string;
  parentId: number | null;
  /** 子 = 1、孫 = 2… */
  depth: number;
  statusName: string;
}

export interface TrashDescendant extends Descendant {
  /** ゴミ箱に入れた親（いちばん上）の番号 */
  rootId: number;
  /** ボードにある付箋（なければ null） */
  rectId: string | null;
}

export const descendantNote = (rootId: number) => `親チケット #${rootId} をゴミ箱に入れたため完了`;

const DAY_MS = 24 * 60 * 60 * 1000;
const PLACEHOLDER_SUBJECT = 'タスクを入力';
const DUE_EXAMPLE = '例: 期日: 12/10';

const columnLabel = (column: CellColumn | null, month?: number) =>
  column === 'new'
    ? 'Redmine 新規'
    : column === 'unit'
      ? 'ユニット'
      : column === 'month'
      ? `定期 ${month}月`
      : (COLUMNS.find((c) => c.key === column)?.label ?? 'ボードの外');

const MONTH_UNREGISTERED = '定期タスクの枠では登録しません。ToDo などで登録してから入れてください';
const UNITS_UNREGISTERED = 'ユニットの領域では登録しません。人の段か共通の領域に置いてください（子を持つユニットは同期でここに出ます）';

const memberName = (config: WipConfig, key: string | null) =>
  key ? (config.members.find((m) => m.key === key)?.name ?? key) : '担当者なし';

const colorOf = (config: WipConfig, member: string | null) =>
  config.members.find((m) => m.key === member)?.color ?? COMMON_COLOR;

/** 期日は、覚えていない（undefined）と期日なし（null）を同じとみなす（古い付箋を同期のたびに書き換えないように） */
const sameSnapshot = (a: TaskSnapshot | undefined, b: TaskSnapshot) =>
  !!a && (Object.keys(b) as (keyof TaskSnapshot)[]).every((key) => (key === 'due' ? (a.due ?? null) === (b.due ?? null) : a[key] === b[key]));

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
  const warnings: string[] = [];
  const today = localDateString(now);
  const trash: SyncPlan['trash'] = [];

  for (const el of elements) {
    if (!isTask(el) || outsideIds.has(el.id)) continue;
    const data = wipDataOf(el) as WipTaskData;
    const center = centerOf(el);
    if (isInTrash(elements, center.x, center.y)) {
      const subject = parseTaskText(sourceTextOf(textElementOf(elements, el))).subject;
      trash.push({ rectId: el.id, id: data.redmineId, subject });
      const remote = data.redmineId === null ? undefined : remoteById.get(data.redmineId);
      const doneStatus = config.columns.done;
      // Redmine でもう完了・見つからないものは、付箋だけ消す
      if (!remote || !doneStatus || columnForStatus(config, remote.statusName) === 'done') continue;
      tasks.push({
        id: remote.id,
        rectId: el.id,
        changes: { statusName: doneStatus, notes: TRASH_NOTE },
        move: null,
        moveColor: null,
        subject: null,
        heading: null,
        next: {
          subject: remote.subject,
          assigneeId: remote.assigneeId,
          statusName: doneStatus,
          projectId: remote.projectId,
          member: null,
          column: 'done',
          reason: '',
          due: remote.dueDate,
        },
        dates: datesOf(remote),
        priority: data.priority ?? null,
        trashed: true,
        describe: [`ゴミ箱 → 完了（${doneStatus}。注記「${TRASH_NOTE}」）。付箋は消す`],
        remoteNotes: [],
        diff: [
          { label: '状態', redmine: remote.statusName, board: `${doneStatus}（ゴミ箱）` },
          { label: '注記', redmine: '', board: TRASH_NOTE },
        ],
        remoteDiff: [],
      });
      continue;
    }
    if (data.redmineId === null) {
      const { x, y } = center;
      if (findMonthAt(elements, x, y) !== null) {
        skipped.push({ rectId: el.id, reason: MONTH_UNREGISTERED });
        continue;
      }
      if (isInUnits(elements, x, y)) {
        skipped.push({ rectId: el.id, reason: UNITS_UNREGISTERED });
        continue;
      }
      const cell = findCellAt(elements, x, y)!;
      const { subject, reason, due } = parseTaskText(sourceTextOf(textElementOf(elements, el)));
      const member = cell.member === null ? null : config.members.find((m) => m.key === cell.member);
      const parsedDue = parseDue(due ?? '', today);
      if (!subject || subject === PLACEHOLDER_SUBJECT) {
        skipped.push({ rectId: el.id, reason: '件名が書かれていません' });
      } else if (!parsedDue.ok) {
        skipped.push({ rectId: el.id, reason: `期日を読めません（${DUE_EXAMPLE}）` });
      } else if (member && member.redmineUserId === null) {
        skipped.push({ rectId: el.id, reason: `設定で ${member.name} の Redmine のユーザー ID が空です` });
      } else {
        registrations.push({
          rectId: el.id,
          subject,
          reason,
          project: data.project ?? defaultProjectOf(config),
          member: cell.member,
          column: cell.column,
          assigneeId: member ? member.redmineUserId : null,
          statusName: statusForColumn(config, cell.column),
          notes: cell.column === 'pending' && reason ? `${REASON_PREFIX}${reason}` : null,
          dueDate: parsedDue.date,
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
    const currentSource = sourceTextOf(textElementOf(elements, el));
    // 最新のコメントの行（古いサーバーで lastComment が無ければ触らない）
    const wantedComment = remote.lastComment === undefined ? undefined : commentLines(remote.lastComment, today);
    const comment =
      wantedComment !== undefined && wantedComment.join('\n') !== commentLinesOf(currentSource).join('\n') ? wantedComment : undefined;
    // コメントを読んだら、そのときの更新日時を付箋に覚える（次の同期で、変わっていなければサーバーが読み直さない）
    const commentFor = remote.lastComment !== undefined ? remote.updatedOn : undefined;
    const commentNone = wantedComment?.length === 0;
    const commentForChanged =
      commentFor !== undefined && ((data.commentFor ?? null) !== (commentFor ?? null) || (data.commentNone ?? false) !== commentNone);

    // ユニットの領域にある付箋: 担当・ステータスは書き戻さず、子が終わったら人の段へ出す。
    // 人の段・共通の領域にある付箋は、子ができてもユニットの領域へ移さない（今の場所で、ふつうのタスクとして同期する）
    const unitsHere = isInUnits(elements, x, y);
    if (unitsHere) {
      const assigneeKey = config.members.find((m) => m.redmineUserId === remote.assigneeId)?.key ?? null;
      const target: TaskPlace = remote.unitArea
        ? { member: null, column: 'unit' }
        : assigneeKey
          ? { member: assigneeKey, column: columnForStatus(config, remote.statusName) ?? 'todo' }
          : { member: null, column: 'new' };
      const move = target.column === 'unit' ? (unitsHere ? null : target) : target;
      const parsed = parseTaskText(currentSource);
      const wantedHeading = taskHeading(data.redmineId, showsProject(config) ? remote.projectName : null);
      const heading = headingOf(currentSource) === wantedHeading ? null : wantedHeading;
      const remoteDueLine = remote.dueDate ? formatDue(remote.dueDate, today) : null;
      const dueLine = (parsed.due ?? null) === remoteDueLine || (parsed.due === undefined && remoteDueLine === null) ? undefined : remoteDueLine;
      const next: TaskSnapshot = {
        subject: remote.subject,
        assigneeId: remote.assigneeId,
        statusName: remote.statusName,
        projectId: remote.projectId,
        member: target.member,
        column: target.column,
        reason: parsed.reason,
        due: remote.dueDate,
      };
      const dates = datesOf(remote);
      const priority = remote.priorityHigh ? (remote.priorityName ?? null) : null;
      const unitParent = target.column === 'unit' ? (remote.parentId ?? null) : undefined;
      const subjectChanged = parsed.subject !== remote.subject;
      const changed =
        move ||
        subjectChanged ||
        heading ||
        dueLine !== undefined ||
        comment !== undefined ||
        commentForChanged ||
        JSON.stringify(data.dates ?? null) !== JSON.stringify(dates) ||
        (data.priority ?? null) !== priority ||
        (unitParent !== undefined && (data.unitParent ?? null) !== unitParent) ||
        !sameSnapshot(data.synced, next);
      if (changed) {
        tasks.push({
          id: data.redmineId,
          rectId: el.id,
          changes: {},
          move,
          moveColor: move ? (move.column === 'unit' ? UNIT_COLOR : colorOf(config, move.member)) : null,
          subject: subjectChanged ? remote.subject : null,
          heading,
          ...(dueLine !== undefined ? { dueLine } : {}),
          ...(comment !== undefined ? { comment } : {}),
          ...(commentFor !== undefined ? { commentFor, commentNone } : {}),
          ...(unitParent !== undefined ? { unitParent } : {}),
          next,
          dates,
          priority,
          outOfScope: null,
          describe: [],
          remoteNotes: move
            ? [move.column === 'unit' ? '子を持つユニットなので、ユニットの領域へ移します' : 'ユニットの子がすべて終わったので、ユニットの領域から出します']
            : [],
          diff: [],
          remoteDiff: [],
        });
      }
      continue;
    }
    // 定期タスクの月の箱なら、担当は前回そろえたときの人のまま（箱では担当を決めない）
    const month = findMonthAt(elements, x, y);
    const found = month === null ? findCellAt(elements, x, y)! : null;
    const assigneeKey = config.members.find((m) => m.redmineUserId === remote.assigneeId)?.key ?? null;
    const source = sourceTextOf(textElementOf(elements, el));
    const { subject, reason, due } = parseTaskText(source);
    const wantedHeading = taskHeading(data.redmineId, showsProject(config) ? remote.projectName : null);
    const heading = headingOf(source) === wantedHeading ? null : wantedHeading;
    // 同期時点の値がない（古い付箋）ときは、今の状態を基準にする
    const base: TaskSnapshot = data.synced ?? {
      subject: remote.subject,
      assigneeId: remote.assigneeId,
      statusName: remote.statusName,
      projectId: remote.projectId,
      member: found ? found.member : assigneeKey,
      column: found ? found.column : 'month',
      reason,
      due: remote.dueDate,
      ...(month !== null ? { month } : {}),
    };
    const cell: { member: string | null; column: CellColumn } = found ?? { member: base.member, column: 'month' };
    // 期日を覚えていない古い付箋は、Redmine の期日を基準にする（期日の行がなければ、ボードは期日について何も言っていない）
    const knowsDue = base.due !== undefined;
    const baseDue = knowsDue ? (base.due ?? null) : remote.dueDate;

    const boardLane = cell.member !== base.member;
    const boardColumn = cell.column !== base.column;
    const boardSubject = subject !== '' && subject !== base.subject;
    const changes: PushChanges = {};
    const describe: string[] = [];
    const remoteNotes: string[] = [];
    const remoteMemberName = remote.assigneeId === null ? '担当者なし' : (config.members.find((m) => m.redmineUserId === remote.assigneeId)?.name ?? remote.assigneeName ?? `ユーザー ${remote.assigneeId}`);
    const dueText = (date: string | null | undefined) => (date ? formatDue(date, today) : 'なし');
    const userName = (userId: number | null) =>
      userId === remote.assigneeId
        ? remoteMemberName
        : userId === null
          ? '担当者なし'
          : (config.members.find((m) => m.redmineUserId === userId)?.name ?? `ユーザー ${userId}`);
    // Redmine の変更を「戻す」ときに書き戻す値（前回そろえた値 = ボードの値）と、その差分
    const remotePush: PushChanges = {};
    const remoteDiff: TaskDiff[] = [];
    let remoteDueChanged = false;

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
        describe.push(`状態 ${columnLabel(base.column, base.month)} → ${columnLabel(cell.column, month ?? undefined)}（${wanted}）`);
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
    const parsedDue = due !== undefined ? parseDue(due, today, baseDue) : knowsDue ? ({ ok: true, date: null } as const) : null;
    const dueUnreadable = parsedDue !== null && !parsedDue.ok;
    if (dueUnreadable) warnings.push(`#${data.redmineId} 期日「${due}」を読めません（${DUE_EXAMPLE}）。期日は書き戻しません`);
    const boardDue = parsedDue?.ok ? parsedDue.date : baseDue;
    const boardDueChanged = boardDue !== baseDue;
    if (boardDueChanged && boardDue !== remote.dueDate) {
      changes.dueDate = boardDue;
      describe.push(boardDue ? `期日 → ${formatDue(boardDue, today)}` : '期日を消す');
    }

    // 定期タスクの月の箱に入れた・別の月の箱へ移した → 開始日を来年のその月の 1 日に、期日を同じだけずらす
    const enteringMonth = month !== null && (base.column !== 'month' || base.month !== month);
    let monthDue: string | null | undefined;
    if (month !== null && enteringMonth) {
      if (base.column === 'month') describe.push(`定期 ${base.month}月 → ${month}月`);
      // 箱の外から入れたら担当を外す（来年だれがやるかは、そのときに人の段へ出して決める）
      if (base.column !== 'month' && remote.assigneeId !== null) {
        changes.assigneeId = null;
        describe.push(`担当 ${remoteMemberName} → 担当者なし`);
      }
      const nextStart = nextRecurringStart({ month, start: remote.startDate, fromMonthBox: base.column === 'month', today });
      if (nextStart !== remote.startDate) {
        changes.startDate = nextStart;
        describe.push(`開始日 → ${formatDue(nextStart, today)}`);
      }
      monthDue = shiftDue({ due: boardDue, start: remote.startDate, nextStart });
      // 期日の行を書き換えていても、ずらした期日にする（書き戻しの説明も 1 つにまとめる）
      delete changes.dueDate;
      for (let i = describe.length - 1; i >= 0; i -= 1) if (describe[i].startsWith('期日')) describe.splice(i, 1);
      if (monthDue !== remote.dueDate) {
        changes.dueDate = monthDue;
        describe.push(monthDue ? `期日 → ${formatDue(monthDue, today)}` : '期日を消す');
      }
    }

    // サブのプロジェクトのチケットは、ボードの人の担当でなくなったら管理対象外（付箋は消さず、動かさずに印を出す）。
    // ボードで人の段へ移したなら、その人を書き戻すので対象のまま
    const assigneeAfter = 'assigneeId' in changes ? (changes.assigneeId ?? null) : remote.assigneeId;
    // 定期タスクの箱の中は担当者なしにするので、対象外にしない
    const subOutOfScope =
      remote.scope === 'sub' && month === null && !config.members.some((m) => m.redmineUserId !== null && m.redmineUserId === assigneeAfter);
    const outOfScopeReason = `サブのプロジェクト（${remote.projectName}）で担当がボードの人ではなくなったので、管理対象外です。` +
      `付箋は残しています（要らなければ消してください）`;
    const outOfScopeChanged = (data.outOfScope ?? null) !== (subOutOfScope ? outOfScopeReason : null);
    if (subOutOfScope && outOfScopeChanged && (remote.assigneeId === base.assigneeId || boardLane || month !== null)) {
      remoteNotes.push(`${outOfScopeReason}（付箋は動かしません）`);
    }

    // Redmine で変わったもの（ボードで変えていない項目だけ）。月の箱の中のタスクは動かさない
    let target: { member: string | null; column: CellColumn } = { member: cell.member, column: cell.column };
    if (remote.assigneeId !== base.assigneeId && (month !== null || !boardLane)) {
      remotePush.assigneeId = base.assigneeId;
      remoteDiff.push({ label: '担当', board: userName(base.assigneeId), redmine: remoteMemberName });
    }
    if (!boardColumn && remote.statusName !== base.statusName) {
      remotePush.statusName = base.statusName;
      remoteDiff.push({ label: '状態', board: `${base.statusName}（${columnLabel(base.column, base.month)}）`, redmine: remote.statusName });
    }
    if (month !== null) {
      if (remote.assigneeId !== base.assigneeId) {
        target = { member: assigneeKey, column: 'month' };
        remoteNotes.push(`Redmine で担当が ${memberName(config, assigneeKey)} に変わりました（定期タスクの枠に置いたまま）`);
      }
      if (!boardColumn && remote.statusName !== base.statusName) {
        remoteNotes.push(`Redmine でステータスが ${remote.statusName} に変わりました（定期タスクの枠に置いたまま）`);
      }
    } else if (!boardLane && remote.assigneeId !== base.assigneeId) {
      if (subOutOfScope) {
        remoteNotes.push(`${outOfScopeReason}（付箋は動かしません）`);
      } else if (remote.assigneeId === null) {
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
    if (month === null && !boardColumn && remote.statusName !== base.statusName) {
      const column = columnForStatus(config, remote.statusName);
      if (column && target.member !== null) target = { ...target, column };
      remoteNotes.push(`Redmine でステータスが ${remote.statusName} に変わりました`);
    }
    const remoteSubject = !boardSubject && remote.subject !== base.subject ? remote.subject : null;
    if (remoteSubject) {
      remoteNotes.push(`Redmine で題名が「${remote.subject}」に変わりました`);
      remotePush.subject = base.subject;
      remoteDiff.push({ label: '件名', board: base.subject, redmine: remote.subject });
    }
    const nextDue = 'dueDate' in changes ? (changes.dueDate ?? null) : remote.dueDate;
    let dueLine: string | null | undefined;
    if (monthDue !== undefined) {
      // ずらした期日を行に書く（期日がなく、行もなければそのまま）
      dueLine = monthDue ? formatDue(monthDue, today) : due === undefined ? undefined : null;
    } else if (!dueUnreadable && !boardDueChanged && remote.dueDate !== baseDue) {
      dueLine = remote.dueDate ? formatDue(remote.dueDate, today) : null;
      remoteNotes.push(remote.dueDate ? `Redmine で期日が ${dueLine} に変わりました` : 'Redmine で期日が消えました');
      remoteDueChanged = true;
      remotePush.dueDate = baseDue;
      remoteDiff.push({ label: '期日', board: dueText(baseDue), redmine: dueText(remote.dueDate) });
    } else if (due === undefined && nextDue !== null) {
      // 期日の行のない古い付箋に、Redmine の期日を書き足す
      dueLine = formatDue(nextDue, today);
    }

    // ステータスが変わって列を動かすときも、管理対象外なら動かさない
    if (subOutOfScope) target = { member: cell.member, column: cell.column };
    // 箱に入れて担当を外すなら、同期時点の段も担当者なしにする（箱から人の段へ出したら、その人を書き戻す）
    if (month !== null && changes.assigneeId === null) target = { member: null, column: 'month' };
    const move = month === null && (target.member !== cell.member || target.column !== cell.column) ? target : null;
    if (cell.column === 'done' && !move) doneCandidates.push({ el, data, subject });
    const next: TaskSnapshot = {
      subject: changes.subject ?? remote.subject,
      assigneeId: 'assigneeId' in changes ? (changes.assigneeId ?? null) : remote.assigneeId,
      statusName: changes.statusName ?? remote.statusName,
      projectId: remote.projectId,
      member: target.member,
      column: target.column,
      reason,
      due: nextDue,
      ...(month !== null ? { month } : {}),
    };
    const nextStart = 'startDate' in changes ? (changes.startDate ?? null) : remote.startDate;
    const dates = { ...datesOf(remote), start: nextStart, due: nextDue };
    const datesChanged = JSON.stringify(data.dates ?? null) !== JSON.stringify(dates);
    const priority = remote.priorityHigh ? (remote.priorityName ?? null) : null;
    const priorityChanged = (data.priority ?? null) !== priority;

    // 確認画面の差分（Redmine の今の値 → ボードの値）
    const diff: TaskDiff[] = [];
    if ('assigneeId' in changes) {
      diff.push({ label: '担当', redmine: remoteMemberName, board: memberName(config, changes.assigneeId === null ? null : cell.member) });
    }
    if (changes.statusName) {
      diff.push({ label: '状態', redmine: remote.statusName, board: `${changes.statusName}（${columnLabel(cell.column, month ?? undefined)}）` });
    }
    if (changes.subject !== undefined) diff.push({ label: '件名', redmine: remote.subject, board: changes.subject });
    if (changes.notes !== undefined) diff.push({ label: '注記', redmine: '（なし）', board: changes.notes });
    if ('startDate' in changes) diff.push({ label: '開始日', redmine: dueText(remote.startDate), board: dueText(changes.startDate) });
    if ('dueDate' in changes) diff.push({ label: '期日', redmine: dueText(remote.dueDate), board: dueText(changes.dueDate) });

    // 「戻す」: 書き戻さず、付箋を Redmine の今の状態に合わせる。Redmine の担当・ステータスが前回のままなら前回そろえた所、
    // 変わっていれば Redmine の担当・ステータスの所へ置く
    let revert: TaskRevert | undefined;
    if (Object.keys(changes).length) {
      const redmineSame = remote.statusName === base.statusName && remote.assigneeId === base.assigneeId;
      const fallbackColumn: CellColumn = base.column === 'month' || base.column === 'new' ? 'todo' : base.column;
      const place: TaskPlace = redmineSame
        ? { member: base.member, column: base.column, ...(base.column === 'month' ? { month: base.month } : {}) }
        : remote.assigneeId === null
          ? { member: null, column: 'new' }
          : { member: assigneeKey ?? base.member, column: columnForStatus(config, remote.statusName) ?? fallbackColumn };
      const here: TaskPlace = month !== null ? { member: base.member, column: 'month', month } : cell;
      const moves = place.column === 'month' ? here.column !== 'month' || here.month !== place.month : here.column !== place.column || here.member !== place.member;
      const revertReason = changes.notes !== undefined ? base.reason : undefined;
      revert = {
        move: moves ? place : null,
        moveColor: moves ? colorOf(config, place.member) : null,
        subject: changes.subject !== undefined || remoteSubject ? remote.subject : null,
        // 期日の行はボードで書き換えたときだけ Redmine の期日に戻す（定期タスクの箱でずらした期日の行は書かない）
        dueLine:
          boardDueChanged && boardDue !== remote.dueDate
            ? remote.dueDate ? formatDue(remote.dueDate, today) : due === undefined ? undefined : null
            : monthDue !== undefined ? undefined : dueLine,
        reason: revertReason,
        next: {
          subject: remote.subject,
          assigneeId: remote.assigneeId,
          statusName: remote.statusName,
          projectId: remote.projectId,
          member: place.member,
          column: place.column,
          reason: revertReason ?? reason,
          due: remote.dueDate,
          ...(place.column === 'month' ? { month: place.month } : {}),
        },
        dates: datesOf(remote),
      };
    }

    // Redmine の変更を「戻す」: 付箋は動かさず、Redmine の変更を取り消す（ボードで変えた項目もそのまま書き戻す）
    let keepBoard: TaskKeepBoard | undefined;
    if (Object.keys(remotePush).length) {
      const merged: PushChanges = { ...remotePush, ...changes };
      const keptDue = 'dueDate' in merged ? (merged.dueDate ?? null) : remote.dueDate;
      keepBoard = {
        changes: merged,
        move: null,
        moveColor: null,
        subject: null,
        dueLine: remoteDueChanged ? undefined : dueLine,
        next: {
          subject: merged.subject ?? remote.subject,
          assigneeId: 'assigneeId' in merged ? (merged.assigneeId ?? null) : remote.assigneeId,
          statusName: merged.statusName ?? remote.statusName,
          projectId: remote.projectId,
          member: cell.member,
          column: cell.column,
          reason,
          due: keptDue,
          ...(month !== null ? { month } : {}),
        },
        dates: { ...datesOf(remote), start: nextStart, due: keptDue },
      };
    }
    if (
      Object.keys(changes).length ||
      move ||
      remoteSubject ||
      heading ||
      dueLine !== undefined ||
      comment !== undefined ||
      commentForChanged ||
      datesChanged ||
      priorityChanged ||
      outOfScopeChanged ||
      !sameSnapshot(data.synced, next)
    ) {
      tasks.push({
        id: data.redmineId,
        rectId: el.id,
        changes,
        move,
        moveColor: move ? colorOf(config, move.member) : null,
        subject: remoteSubject,
        heading,
        ...(dueLine !== undefined ? { dueLine } : {}),
        ...(comment !== undefined ? { comment } : {}),
        ...(commentFor !== undefined ? { commentFor, commentNone } : {}),
        next,
        dates,
        priority,
        outOfScope: subOutOfScope ? outOfScopeReason : null,
        describe,
        remoteNotes,
        diff,
        ...(revert ? { revert } : {}),
        remoteDiff,
        ...(keepBoard ? { keepBoard } : {}),
      });
    }
  }

  const retention = config.doneRetentionDays * DAY_MS;
  const cleanup = doneCandidates
    .filter(({ data }) => data.doneAt !== undefined && now - data.doneAt >= retention)
    .map(({ el, data, subject }) => ({ rectId: el.id, id: data.redmineId, subject }));

  return {
    tasks,
    imports: planImport(elements, config, issues, today),
    outside,
    missing,
    registrations,
    skipped,
    trash,
    trashDescendants: [],
    cleanup,
    redmineUrl: config.redmine.url,
    columns: config.columns,
    warnings,
    today,
  };
};

/** Redmine に登録する内容（/api/wip/create に送る） */
export const createItemsOf = (plan: SyncPlan) =>
  plan.registrations.map(({ rectId, subject, project, assigneeId, statusName, notes, dueDate }) => ({
    elementId: rectId,
    subject,
    project,
    assigneeId,
    statusName,
    notes,
    dueDate,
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

    // Redmine が列のステータスにしてくれなかった（ワークフローの制限）ときは、実際のステータスの列を同期時点の値にする。
    // 付箋は置いた列のままなので、次の同期で書き戻しをやり直し、断られれば理由が出る（黙ってずれたままにしない）
    const refused = item.statusName !== null && issue.statusName !== item.statusName;
    const syncedColumn = refused
      ? ((Object.entries(plan.columns).find(([, name]) => name === issue.statusName)?.[0] as CellColumn | undefined) ?? null)
      : item.column;
    let [newRect, newText] = createTaskElements({
      x: rect.x,
      y: rect.y,
      subject: item.subject,
      color: rect.backgroundColor ?? '#ffffff',
      issue,
      placed: { member: item.member, column: syncedColumn as CellColumn },
    });
    // 期日の行は書いたまま（Redmine が期日を受け付けなかったら、同期時点の期日との違いとして次の同期で書き戻しをやり直す）
    const caption = formatTaskText(
      issue.id,
      item.subject,
      item.reason,
      plan.imports.showProject ? issue.projectName : null,
      item.dueDate ? formatDue(item.dueDate, plan.today) : null,
    );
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

/** 確認画面で選んだもの（どれもチケット番号） */
export interface SyncChoices {
  /** ボードの変更を戻す（書き戻さず、付箋を Redmine の今の状態に合わせる） */
  revert?: ReadonlySet<number>;
  /** Redmine の変更を戻す（付箋は動かさず、ボードの値を Redmine に書き戻す） */
  keepBoard?: ReadonlySet<number>;
  /** 取り込まない */
  skipImports?: ReadonlySet<number>;
}

/** 確認画面で選んだとおりに計画を置き換える。同じ件で両方の「戻す」を選んだら、ボードの変更を戻す方にする */
export const withChoices = (plan: SyncPlan, choices: SyncChoices): SyncPlan => ({
  ...plan,
  tasks: plan.tasks.map((task) => {
    if (choices.revert?.has(task.id) && task.revert) {
      return { ...task, ...task.revert, changes: {}, describe: [], diff: [], revert: undefined, keepBoard: undefined };
    }
    if (choices.keepBoard?.has(task.id) && task.keepBoard) {
      return { ...task, ...task.keepBoard, remoteNotes: [], remoteDiff: [], revert: undefined, keepBoard: undefined };
    }
    return task;
  }),
  imports: choices.skipImports?.size
    ? { ...plan.imports, items: plan.imports.items.filter((item) => !choices.skipImports!.has(item.issue.id)) }
    : plan.imports,
});

/** 「戻す」を選んだ件を、書き戻さずに付箋を Redmine の今の状態に合わせる中身に置き換える */
export const withReverts = (plan: SyncPlan, ids: ReadonlySet<number>): SyncPlan => withChoices(plan, { revert: ids });

/**
 * 同期の取得（/api/wip/pull）で送る、付箋がコメントを読んだときの更新日時（チケット番号 → 更新日時）。
 * サーバーは Redmine の更新日時が同じチケットのコメントを読み直さない。
 * 読んだのに付箋にコメントの行が無いもの（手で消した・ほかの人の編集と重なって消えた）は送らず、読み直してもらう
 */
export const commentKnownOf = (elements: readonly SceneElement[]): Record<number, string | null> => {
  const known: Record<number, string | null> = {};
  const withLines = new Set(
    elements.filter((el) => el.containerId && !el.isDeleted && hasCommentLines(sourceTextOf(el))).map((el) => el.containerId),
  );
  for (const el of elements) {
    if (!isTask(el)) continue;
    const data = wipDataOf(el) as WipTaskData;
    if (data.redmineId === null || data.commentFor === undefined) continue;
    if (data.commentNone || withLines.has(el.id)) known[data.redmineId] = data.commentFor;
  }
  return known;
};

/** Redmine に書き戻す内容（/api/wip/push に送る） */
export const pushUpdatesOf = (plan: SyncPlan): PushUpdate[] => {
  const done = plan.columns.done;
  // ゴミ箱の子・孫は親より先に、深い順に完了にする（Redmine は未完了の子がある親を完了にできない）
  const descendants = [...(plan.trashDescendants ?? [])]
    .sort((a, b) => b.depth - a.depth)
    .map((d) => ({ id: d.id, statusName: done, notes: descendantNote(d.rootId) }));
  return [
    ...descendants,
    ...plan.tasks.filter((task) => Object.keys(task.changes).length).map((task) => ({ id: task.id, ...task.changes })),
  ];
};

const CONFIRM_LINES = 20;

/** 子・孫も完了にしてよいかを聞く文（ブラウザの確認のポップアップに出す。多ければ先頭だけ） */
export const trashConfirmMessage = (plan: SyncPlan) => {
  const list = plan.trashDescendants ?? [];
  const lines = list.map((d) => `${'　'.repeat(d.depth - 1)}・#${d.id} ${d.subject}（${d.statusName}）← #${d.rootId} の${d.depth === 1 ? '子' : '子孫'}`);
  return [
    `ゴミ箱に入れたチケットに、まだ終わっていない子・孫が ${list.length} 件あります。`,
    `Redmine は子が終わっていない親を完了にできないため、子・孫も「${plan.columns.done}」にしてから親を完了にします（注記「${descendantNote(list[0]?.rootId ?? 0).replace(/#\d+/, '#…')}」）。`,
    '',
    ...lines.slice(0, CONFIRM_LINES),
    ...(lines.length > CONFIRM_LINES ? [`ほか ${lines.length - CONFIRM_LINES} 件`] : []),
    '',
    'OK: 子・孫も含めて完了にして同期する / キャンセル: 同期しない（何も変えない）',
  ].join('\n');
};

/**
 * ゴミ箱に入れたチケットの未完了の子・孫（ID → 一覧。/api/wip/descendants）を計画に足す。
 * Done の列のステータスのもの・ほかのゴミ箱の子と重なるものは 1 度だけ。子・孫の付箋の同期（書き戻し・Redmine の変更の反映）はやめ、
 * 完了にできたら付箋を消す
 */
export const withTrashDescendants = (
  plan: SyncPlan,
  elements: readonly SceneElement[],
  descendants: ReadonlyMap<number, readonly Descendant[]>,
): SyncPlan => {
  const done = plan.columns.done;
  const trashedIds = new Set(plan.tasks.filter((task) => task.trashed).map((task) => task.id));
  const rectOf = new Map<number, string>();
  for (const el of elements) {
    if (!isTask(el)) continue;
    const id = (wipDataOf(el) as WipTaskData).redmineId;
    if (id !== null) rectOf.set(id, el.id);
  }
  const seen = new Set<number>();
  const found: TrashDescendant[] = [];
  for (const [rootId, list] of Array.from(descendants.entries())) {
    if (!trashedIds.has(rootId)) continue;
    for (const d of list) {
      if (seen.has(d.id) || d.statusName === done) continue;
      seen.add(d.id);
      found.push({ ...d, rootId, rectId: rectOf.get(d.id) ?? null });
    }
  }
  if (!found.length) return plan;
  // ゴミ箱に一緒に入れた子は、子・孫として先に完了にする（付箋はゴミ箱の片付けで消す）
  return {
    ...plan,
    tasks: plan.tasks.filter((task) => !seen.has(task.id)),
    trashDescendants: found,
  };
};

const FAILED_MESSAGE = 'Redmine に書き戻せませんでした';

/**
 * 反映できなかった理由を付箋に付け、反映できた付箋からは外す（ボードの印になる）。
 * 同期で扱わなかった付箋（元に戻して書き戻すものがなくなったなど）も、理由が残っていれば外す
 */
const markSyncErrors = (elements: SceneElement[], errors: ReadonlyMap<string, string>): SceneElement[] =>
  elements.map((el) => {
    if (!isTask(el)) return el;
    const wip = wipDataOf(el) as WipTaskData;
    const wanted = errors.get(el.id);
    if ((wip.syncError ?? undefined) === wanted) return el;
    const { syncError: _old, ...rest } = wip;
    return bump(el, { customData: { ...el.customData, wip: wanted ? { ...rest, syncError: wanted } : rest } });
  });

/**
 * タスクごとの結果（同期時点の値・日付・優先度、題名・見出し・期日の行・待ちの理由の書き直し、段・列の移動）を付箋に反映する。
 * 同期（applySync）と「タスクの編集」画面の保存（taskEdit.ts）が使う。failed のチケットは飛ばす
 */
/** 管理対象外の印を付ける / 外す（undefined なら今のまま） */
const withOutOfScope = (wip: WipTaskData, outOfScope: string | null | undefined): WipTaskData => {
  if (outOfScope === undefined) return wip;
  const { outOfScope: _old, ...rest } = wip;
  return outOfScope === null ? rest : { ...rest, outOfScope };
};

export const applyTaskSyncs = (
  elements: readonly SceneElement[],
  tasks: readonly TaskSync[],
  failed: ReadonlySet<number> | ReadonlyMap<number, string> = new Set(),
  measure?: TextMeasure,
): SceneElement[] => {
  let result = [...elements];
  const indexOf = new Map(result.map((el, i) => [el.id, i]));

  for (const task of tasks) {
    if (failed.has(task.id)) continue;
    const rectIndex = indexOf.get(task.rectId);
    if (rectIndex === undefined) continue;
    const original = result[rectIndex];
    const before = original.customData?.wip as WipTaskData;
    const wip = task.commentFor !== undefined ? withCommentRead(before, task.commentFor, task.commentNone ?? false) : before;
    const unitParent = task.unitParent !== undefined ? { unitParent: task.unitParent } : {};
    const { unitParent: _oldParent, ...wipRest } = wip;
    result[rectIndex] = bump(original, {
      customData: {
        ...original.customData,
        wip: withOutOfScope(
          { ...(task.next.column === 'unit' ? wip : wipRest), ...unitParent, synced: task.next, dates: task.dates, priority: task.priority },
          task.outOfScope,
        ),
      },
    });

    // 題名・見出しが変わったら付箋の文字を書き換え、高さを合わせる（動かす前に。動かす先で次の付箋と重ならないように）
    const text = textElementOf(result, original);
    const textIndex = text ? indexOf.get(text.id) : undefined;
    const rewrites =
      task.subject !== null || task.heading !== null || task.dueLine !== undefined || task.reason !== undefined || task.comment !== undefined;
    if (text && textIndex !== undefined && rewrites) {
      const source = sourceTextOf(text);
      const heading = task.heading ?? headingOf(source) ?? taskHeading(task.id);
      const parsed = parseTaskText(source);
      const due = task.dueLine !== undefined ? task.dueLine : (parsed.due ?? null);
      const comment = task.comment ?? commentLinesOf(source);
      const caption = setCommentLines(
        task.subject !== null || task.reason !== undefined
          ? setHeadingLine(formatTaskText(task.id, task.subject ?? parsed.subject, task.reason ?? parsed.reason, null, due), heading)
          : task.dueLine !== undefined
            ? setDueLine(setHeadingLine(source, heading), due)
            : setHeadingLine(source, heading),
        comment,
      );
      result[textIndex] = bump(text, { text: caption, originalText: caption });
      result = fitTaskInList(result, task.rectId, measure);
    }

    if (task.move?.column === 'unit') {
      // ユニットの領域の中に入れる（並びは最後に layoutUnits が決める）
      const box = result.find((el) => !el.isDeleted && wipDataOf(el)?.kind === 'units');
      if (box) {
        const rect = result[rectIndex];
        const dx = box.x + 20 - rect.x;
        const dy = box.y + 60 - rect.y;
        result[rectIndex] = { ...rect, x: rect.x + dx, y: rect.y + dy, backgroundColor: task.moveColor ?? rect.backgroundColor };
        const movedText = textElementOf(result, rect);
        const movedTextIndex = movedText ? indexOf.get(movedText.id) : undefined;
        if (movedText && movedTextIndex !== undefined) {
          result[movedTextIndex] = bump(movedText, { x: movedText.x + dx, y: movedText.y + dy });
        }
      }
    } else if (task.move) {
      // 定期タスクの箱は、上の月の名前に重ねないよう、名前の下を枠とみなして置く
      const box = task.move.column === 'month' && task.move.month !== undefined ? monthBoxFor(result, task.move.month) : null;
      const cell = box
        ? { ...box, y: box.y + MONTH_LABEL_SPACE - 20, height: box.height - MONTH_LABEL_SPACE + 20 }
        : cellRectFor(result, task.move.member, task.move.column);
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
  return result;
};

/**
 * 同期の結果を図面に反映する。failed は書き戻しに失敗したチケット（Map なら理由付き）。位置と同期時点の値は変えず、
 * 理由を付けてボードに印を出す。measure があれば、題名を書き換えた付箋と取り込んだ付箋の高さを文字に合わせる
 */
export const applySync = (
  elements: readonly SceneElement[],
  plan: SyncPlan,
  failed: ReadonlySet<number> | ReadonlyMap<number, string>,
  measure?: TextMeasure,
  created: readonly CreateResult[] = [],
): SceneElement[] => {
  let result = applyTaskSyncs(elements, plan.tasks, failed, measure);
  result = replaceRegistered(result, plan, created, measure);

  // Done の片付けと、ゴミ箱のタスク（タスクの四角と文字だけ。メモは消さない）。ゴミ箱で書き戻せなかったものは残す（印を出す）
  const removing = [
    ...plan.cleanup.map(({ rectId }) => rectId),
    ...plan.trash.filter(({ id }) => id === null || !failed.has(id)).map(({ rectId }) => rectId),
    ...(plan.trashDescendants ?? []).filter(({ id, rectId }) => rectId !== null && !failed.has(id)).map(({ rectId }) => rectId as string),
  ];
  for (const rectId of removing) {
    const rectIndex = result.findIndex((el) => el.id === rectId);
    if (rectIndex < 0 || result[rectIndex].isDeleted) continue;
    const text = textElementOf(result, result[rectIndex]);
    result[rectIndex] = bump(result[rectIndex], { isDeleted: true });
    if (text) {
      const textIndex = result.findIndex((el) => el.id === text.id);
      result[textIndex] = bump(text, { isDeleted: true });
    }
  }
  result = applyImport(result, plan.imports, measure);
  // ユニットの領域を階層で並べ直す（中で動かしたもの・移したもの・子の増減）
  result = layoutUnits(result);

  const errors = new Map<string, string>();
  for (const task of plan.tasks) {
    if (failed.has(task.id)) errors.set(task.rectId, (failed instanceof Map ? failed.get(task.id) : undefined) || FAILED_MESSAGE);
  }
  for (const d of plan.trashDescendants ?? []) {
    if (d.rectId !== null && failed.has(d.id)) {
      errors.set(d.rectId, `ゴミ箱の #${d.rootId} の子として完了にできませんでした（${(failed instanceof Map ? failed.get(d.id) : undefined) || FAILED_MESSAGE}）`);
    }
  }
  for (const outcome of created) {
    if (!outcome.ok) errors.set(outcome.elementId, `登録できませんでした（${outcome.error ?? '理由不明'}）`);
    else if (outcome.warning && outcome.issue) errors.set(taskIdFor(outcome.issue.id), outcome.warning);
  }
  return markSyncErrors(result, errors);
};
