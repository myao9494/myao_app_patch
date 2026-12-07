/**
 * Redmine 同期の画面の、項目ごとの選べる操作と既定の操作。
 * 既定: Redmine だけが変わった → 取り込む / アプリだけが変わった → 送る / 両方・見つからない → 何もしない（選んでもらう）。
 */
import type { RedmineDiffItem, RedmineSyncAction } from '../types/gantt';

/** skip: 今回は何もしない（次の同期でまた出る） */
export type SyncChoice = RedmineSyncAction | 'skip';

export function itemKey(item: Pick<RedmineDiffItem, 'task_id' | 'field'>): string {
  return `${item.task_id}:${item.field}`;
}

/** 選べる操作（先頭が既定ではない。既定は defaultChoice） */
export function choicesFor(item: RedmineDiffItem): SyncChoice[] {
  if (item.state === 'missing') return ['skip', 'unlink'];
  return [
    ...(item.can_pull ? (['pull'] as SyncChoice[]) : []),
    ...(item.can_push ? (['push'] as SyncChoice[]) : []),
    'accept',
    'skip',
  ];
}

export function defaultChoice(item: RedmineDiffItem): SyncChoice {
  if (item.state === 'redmine' && item.can_pull) return 'pull';
  if (item.state === 'app' && item.can_push) return 'push';
  return 'skip';
}

