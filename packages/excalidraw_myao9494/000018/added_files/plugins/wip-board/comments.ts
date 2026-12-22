/**
 * 同期で読み切れなかった最新のコメントの続き
 *
 * サーバーが 1 回の取得で読むコメントは 50 件まで（1 件ずつ Redmine に聞くため）。残りは、同期を反映したあとに
 * 画面が COMMENT_CHUNK 件ずつ順に読み（/api/wip/comments）、読めた分から付箋に書く。全部の付箋に出るまで続ける
 */
import type { PullResponse } from './api';
import { bump } from './elements';
import { commentKnownOf, type SyncPlan } from './syncPlan';
import { fitTaskInList, isTask, tasksOutsideBoard } from './taskSticky';
import { commentLines, commentLinesOf, setCommentLines, sourceTextOf } from './taskText';
import { isInTrash } from './trash';
import { centerOf } from './boardLayout';
import { wipDataOf, withCommentRead, type SceneElement, type TextMeasure, type WipComment, type WipTaskData } from './types';

/** 1 回に読む件数（少しずつ付箋に出す。Redmine へは 1 件ずつ順に聞く） */
export const COMMENT_CHUNK = 10;

export interface UnreadComment {
  id: number;
  /** 付箋が覚えているチケットの更新日時（この日時のコメントとして覚える） */
  updatedOn: string | null;
}

/** 今の更新日時のコメントをまだ読んでいない付箋。found は今の同期で Redmine にあったチケット（ないものを聞き続けない） */
export const unreadComments = (elements: readonly SceneElement[], found: ReadonlySet<number>): UnreadComment[] => {
  const known = commentKnownOf(elements);
  const outside = new Set(tasksOutsideBoard(elements).map((el) => el.id));
  const unread = new Map<number, UnreadComment>();
  for (const el of elements) {
    if (!isTask(el) || outside.has(el.id)) continue;
    const { redmineId: id, dates } = wipDataOf(el) as WipTaskData;
    if (id === null || !found.has(id) || !dates) continue;
    const { x, y } = centerOf(el);
    if (isInTrash(elements, x, y)) continue;
    if (id in known && known[id] === dates.updated) continue;
    unread.set(id, { id, updatedOn: dates.updated });
  }
  return Array.from(unread.values());
};

/** 読んだコメントを付箋に書き、読んだときの更新日時を覚える。comments に無いもの（読めなかったもの）は触らない */
export const applyComments = (
  elements: readonly SceneElement[],
  items: readonly UnreadComment[],
  comments: Readonly<Record<number, WipComment | null>>,
  today: string,
  measure?: TextMeasure,
): SceneElement[] => {
  const readAt = new Map(items.filter((item) => item.id in comments).map((item) => [item.id, item.updatedOn]));
  let result = [...elements];
  for (const el of elements) {
    if (!isTask(el)) continue;
    const data = wipDataOf(el) as WipTaskData;
    if (data.redmineId === null || !readAt.has(data.redmineId)) continue;
    const lines = commentLines(comments[data.redmineId], today);
    const rectIndex = result.findIndex((candidate) => candidate.id === el.id);
    result[rectIndex] = bump(result[rectIndex], {
      customData: { ...el.customData, wip: withCommentRead(data, readAt.get(data.redmineId) ?? null, lines.length === 0) },
    });
    const textIndex = result.findIndex((candidate) => candidate.containerId === el.id && !candidate.isDeleted);
    if (textIndex < 0) continue;
    const source = sourceTextOf(result[textIndex]);
    if (commentLinesOf(source).join('\n') === lines.join('\n')) continue;
    const caption = setCommentLines(source, lines);
    result[textIndex] = bump(result[textIndex], { text: caption, originalText: caption });
    result = fitTaskInList(result, el.id, measure);
  }
  return result;
};

export interface CommentSummary {
  /** この同期でコメントの行を書き直す付箋 */
  written: number;
  /** 同期のあとに続けて読む付箋 */
  rest: number;
  /** 読めなかったチケット */
  failed: number[];
}

/** 確認画面に出すコメントの件数（続きを読めない古いサーバーは commentFailed を返さないので、残りは 0 にする） */
export const commentSummary = (
  elements: readonly SceneElement[],
  plan: SyncPlan,
  remote: Pick<PullResponse, 'issues' | 'boardIssues' | 'commentFailed'>,
): CommentSummary => {
  const known = commentKnownOf(elements);
  const failed = remote.commentFailed ?? [];
  const rest = remote.commentFailed === undefined
    ? []
    : remote.boardIssues.filter(
        (issue) => issue.lastComment === undefined && !(issue.id in known && known[issue.id] === issue.updatedOn) && !failed.includes(issue.id),
      );
  return { written: plan.tasks.filter((task) => !task.trashed && task.comment !== undefined).length, rest: rest.length, failed: [...failed] };
};
