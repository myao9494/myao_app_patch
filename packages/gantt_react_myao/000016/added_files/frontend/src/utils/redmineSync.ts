/**
 * Redmine 同期の画面の、項目ごとの選べる操作と既定の操作。
 * 既定: 開始日・期日・進捗 → このままにする（アプリで組んだ予定や、チェックリストで決まる進捗を崩さないよう、
 * 選んだときだけ動かす）。
 * それ以外: Redmine だけが変わった → 取り込む / アプリだけが変わった → 送る / 両方・見つからない → 何もしない（選んでもらう）。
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

/** 既定を「このままにする」にする項目 */
const ACCEPT_BY_DEFAULT_FIELDS: ReadonlySet<string> = new Set(['start_date', 'due_date', 'progress']);

export function defaultChoice(item: RedmineDiffItem): SyncChoice {
  if (ACCEPT_BY_DEFAULT_FIELDS.has(item.field) && choicesFor(item).includes('accept')) return 'accept';
  if (item.state === 'redmine' && item.can_pull) return 'pull';
  if (item.state === 'app' && item.can_push) return 'push';
  return 'skip';
}

