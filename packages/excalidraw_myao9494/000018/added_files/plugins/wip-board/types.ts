/**
 * WIP ボード（Redmine 同期）の型
 *
 * 図面に入る WIP の情報は、要素の customData.wip だけ（図面の形式は変えない）。
 */

/** 人の段の列。「誰でもできる」= pool は Redmine 未登録の置き場 */
export type ColumnKey = 'pool' | 'todo' | 'wip' | 'pending' | 'done';
/** 共通の「Redmine 新規（担当者なし）」を含めた枠の種類 */
/** month は定期タスクの月の箱（段・列の枠ではない。同期時点の値で「どこにあったか」に使う） */
/** unit は子を持つユニットの領域（units.ts。段・列の枠ではない。そこに置いたことを同期時点の値に残す） */
export type CellColumn = ColumnKey | 'new' | 'month' | 'unit';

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
    /** メインのプロジェクト: 担当者を問わず（担当者なし・ボードの人以外も）、未完了のタスクをすべて取り込む */
    projects: string[];
    /** サブのプロジェクト: ボードの人それぞれにアサインされたタスクだけを取り込む（なければ空。メインと重なればメイン） */
    subProjects?: string[];
    defaultProject: string | null;
    trackerId: number | null;
    customFields: Record<string, string>;
    /** 未完了の子チケットを持つ親（まとめ役）も付箋にする（既定は載せない） */
    includeParentIssues?: boolean;
    /** 同期の対象にするトラッカー（名前）。ボードに取り込むのはこのトラッカーのチケットだけ。空ならすべて（なければ「タスク」「ユニット」） */
    syncTrackers?: string[];
    /** 未完了の子を持てば「ユニット」の領域に階層で出す親のトラッカー（名前。いくつでも）。なければ「ユニット」。空なら出さない */
    unitTrackers?: string[];
  };
  members: WipMember[];
  columns: Record<string, string>;
  doneRetentionDays: number;
  /** 開始日の何日前から「始める仕事」としてベタ塗りにするか（それより前は斜線。なければ 7） */
  startSoonDays?: number;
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
  /** 優先度の名前と、Redmine の既定より上か（上なら付箋に札を出す） */
  priorityName?: string | null;
  priorityHigh?: boolean;
  /** メイン / サブのプロジェクトの未完了チケットか（完了・設定外のプロジェクトなら null。古いサーバーなら無い） */
  scope?: 'main' | 'sub' | null;
  /** 親チケットの番号（なければ null）。ユニットの領域の階層に使う（古いサーバーなら無い） */
  parentId?: number | null;
  trackerName?: string | null;
  /** 未完了の子を持つユニット（ボードでは「ユニット」の領域に階層で出す） */
  unitArea?: boolean;
  /** 誰が書いたかを問わず最新のコメント（注記）。なければ null。古いサーバーなら無い（そのときは付箋のコメントの行に触らない） */
  lastComment?: WipComment | null;
}

export interface WipComment {
  author: string;
  /** 書いた日時（ISO 8601） */
  createdOn: string | null;
  text: string;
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
  /** 前回 Redmine と同期した日時（ミリ秒。「誰でもできる」の見出しに書く。syncStatus.ts） */
  lastSyncAt?: number;
}

/** 定期タスクの月の箱（四角）の customData.wip（recurring.ts） */
export interface WipMonthData {
  kind: 'month';
  /** 1〜12 */
  month: number;
}

/** 月の箱の「1月」の文字と、定期タスクの枠の見出し（month: 0）の customData.wip */
export interface WipMonthLabelData {
  kind: 'monthLabel';
  month: number;
}

/** ゴミ箱の箱（四角）とその見出しの customData.wip（trash.ts） */
export interface WipTrashData {
  kind: 'trash' | 'trashLabel';
}

/** ユニットの領域の箱（四角）とその見出しの customData.wip（units.ts） */
export interface WipUnitsData {
  kind: 'units' | 'unitsLabel';
}

export type WipData = WipCellData | WipLabelData | WipHeaderData | WipTaskData | WipMonthData | WipMonthLabelData | WipTrashData | WipUnitsData;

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
  /**
   * 前回の同期で Redmine に反映できなかった理由（書き戻し・登録の失敗、列のステータスにできなかった登録）。
   * ボードに印を出し、選ぶとパネルに理由を出す。次の同期で反映できたら消す。図面に入るので 3 人とも見える
   */
  syncError?: string;
  /**
   * 管理対象外になった理由（サブのプロジェクトで、担当がボードの人でなくなった）。付箋は消さずに印を出し、
   * 選ぶとパネルに理由を出す。ボードの人の担当に戻れば消す。図面に入るので 3 人とも見える
   */
  outOfScope?: string;
  /**
   * 今の列に入った日時（ミリ秒）。その場の整え（normalize.ts）が列を移るたびに覚え直し、WIP・ペンディングに
   * 「WIP 3 日」の札を出す（段 = 人を移っても列が同じなら続く）
   */
  columnSince?: { column: CellColumn; at: number };
  /** Redmine の既定より上の優先度の名前（「急いで」など。そうでなければ null）。同期のたびに最新にする */
  priority?: string | null;
  /** ユニットの領域に置いたユニットの親チケットの番号（階層で並べるのに使う。同期のたびに最新にする） */
  unitParent?: number | null;
  /**
   * 最新のコメントを読んだときのチケットの更新日時。同期の取得で送り、Redmine の更新日時が同じならサーバーはコメントを読み直さない
   * （コメントを書くと更新日時が変わる。図面に入るので、ほかの PC・サーバーの再起動でも読み直さない）
   */
  commentFor?: string | null;
  /**
   * 読んだらコメントが無かった（あるなら付けない）。commentFor があるのに付箋にコメントの行も無くこれも無ければ、
   * 行が消えた（手で消した・ほかの人の編集と重なった）とみなして読み直す
   */
  commentNone?: true;
}

/** コメントを読んだことを付箋に覚える（none はコメントが無かった） */
export const withCommentRead = (data: WipTaskData, updatedOn: string | null, none: boolean): WipTaskData => {
  const { commentNone: _old, ...rest } = data;
  return { ...rest, commentFor: updatedOn, ...(none ? { commentNone: true as const } : {}) };
};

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
  /**
   * 期日（YYYY-MM-DD。null は期日なし）。undefined は期日を覚える前に作った古い付箋で、
   * そのときは期日の行がなければ Redmine の期日を書き足すだけにする（Redmine の期日を消さない）
   */
  due?: string | null;
  /** 定期タスクの月の箱（column: 'month'）に置いていたときの月（1〜12） */
  month?: number;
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
