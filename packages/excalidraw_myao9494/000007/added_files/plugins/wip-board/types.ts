/**
 * WIP ボード（Redmine 同期）の型
 *
 * 図面に入る WIP の情報は、要素の customData.wip だけ（図面の形式は変えない）。
 */

/** 人の段の列。「誰でもできる」= pool は Redmine 未登録の置き場 */
export type ColumnKey = 'pool' | 'todo' | 'wip' | 'pending' | 'done';
/** 共通の「Redmine 新規（担当者なし）」を含めた枠の種類 */
export type CellColumn = ColumnKey | 'new';

export const COLUMNS: { key: ColumnKey; label: string }[] = [
  { key: 'pool', label: '誰でもできる' },
  { key: 'todo', label: 'ToDo' },
  { key: 'wip', label: 'WIP' },
  { key: 'pending', label: 'ペンディング' },
  { key: 'done', label: 'Done' },
];

export interface WipMember {
  key: string;
  name: string;
  color: string;
  redmineUserId: number | null;
  wipLimit: number;
}

/** 図面の隣の <図面名>.wip.json（3 人共通）。API トークンは入れない */
export interface WipConfig {
  version: number;
  redmine: {
    url: string;
    projects: string[];
    defaultProject: string | null;
    trackerId: number | null;
    customFields: Record<string, string>;
  };
  members: WipMember[];
  columns: Record<string, string>;
  doneRetentionDays: number;
}

/** バックエンド（/api/wip/pull）が返すチケット */
export interface WipIssue {
  id: number;
  subject: string;
  projectId: number | null;
  projectName: string;
  assigneeId: number | null;
  assigneeName: string | null;
  statusId: number | null;
  statusName: string;
  updatedOn: string | null;
  url: string;
  /** 開始日・期日（YYYY-MM-DD。なければ null）。表示のフィルターと印に使う */
  startDate: string | null;
  dueDate: string | null;
}

/** 付箋に持たせる日付（Redmine から。表示のフィルターと印だけに使い、書き戻しの判定には使わない） */
export interface TaskDates {
  start: string | null;
  due: string | null;
  updated: string | null;
}

export const datesOf = (issue: Pick<WipIssue, 'startDate' | 'dueDate' | 'updatedOn'>): TaskDates => ({
  start: issue.startDate ?? null,
  due: issue.dueDate ?? null,
  updated: issue.updatedOn ?? null,
});

/** 段・列の枠（四角）の customData.wip */
export interface WipCellData {
  kind: 'cell';
  member: string | null;
  column: CellColumn;
}

/** 段の名前の四角とその文字（member が null なら共通の「Redmine 新規」）の customData.wip */
export interface WipLabelData {
  kind: 'label';
  member: string | null;
}

/** 列の見出しの customData.wip */
export interface WipHeaderData {
  kind: 'header';
  column: ColumnKey;
}

export type WipData = WipCellData | WipLabelData | WipHeaderData | WipTaskData;

/** タスク付箋の四角の customData.wip */
export interface WipTaskData {
  kind: 'task';
  redmineId: number | null;
  /** 最後に Redmine とそろえた時点の値。ボードと Redmine のどちらが変わったかの判定に使う */
  synced?: TaskSnapshot;
  /** 未登録のタスクの登録先のプロジェクト（識別子）。なければ設定の既定 */
  project?: string;
  /** Done の列に入った日時（ミリ秒）。設定の日数がたったら同期でボードから消す */
  doneAt?: number;
  /** Redmine の開始日・期日・更新日時（同期のたびに最新にする） */
  dates?: TaskDates;
}

export interface TaskSnapshot {
  subject: string;
  assigneeId: number | null;
  statusName: string;
  projectId: number | null;
  /** そろえた時点で付箋があった段と列 */
  member: string | null;
  column: CellColumn | null;
  /** ペンディングの理由（Redmine の注記に書いたもの） */
  reason: string;
}

/** 図面の要素（Excalidraw の要素のうち、WIP が読み書きする項目） */
export interface SceneElement {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  version: number;
  versionNonce: number;
  isDeleted?: boolean;
  locked?: boolean;
  customData?: Record<string, any> | null;
  backgroundColor?: string;
  strokeStyle?: string;
  link?: string | null;
  boundElements?: readonly { type: string; id: string }[] | null;
  containerId?: string | null;
  text?: string;
  [key: string]: any;
}

export const wipDataOf = (element: SceneElement): WipData | null =>
  (element.customData?.wip as WipData | undefined) ?? null;

/** 付箋の文字を、付箋の幅で折り返したときの文字と寸法（本番は Excalidraw の restoreElements で測る） */
export type TextMeasure = (rect: SceneElement, text: SceneElement) => { text: string; width: number; height: number };
