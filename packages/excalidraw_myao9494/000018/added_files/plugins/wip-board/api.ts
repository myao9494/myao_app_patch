/** WIP ボードのバックエンド（/api/wip/*）の呼び出し。API は常に同一オリジンの相対パス */
import type { Relatives } from './related';
import type { TimingStage } from './syncTiming';
import type { CreateResult, Descendant, PushUpdate } from './syncPlan';
import type { WipComment, WipConfig, WipIssue } from './types';

export interface WipConfigResponse {
  /** false ならふつうの図面（WIP の画面を出さない） */
  exists: boolean;
  configPath: string;
  config: WipConfig | null;
  /** この PC の環境変数 REDMINE_API_KEY があるか（値は受け取らない） */
  tokenConfigured: boolean;
  /** この PC の API キーを、この図面の Redmine に送ってよいか（この PC の REDMINE_URL と同じか）。false なら同期しない */
  redmineUrlMatches?: boolean;
}

const errorMessage = async (response: Response) => {
  try {
    const body = await response.json();
    return typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail);
  } catch {
    return `サーバーがエラーを返しました（${response.status}）`;
  }
};

export const fetchWipConfig = async (filepath: string): Promise<WipConfigResponse> => {
  const response = await fetch(`/api/wip/config?filepath=${encodeURIComponent(filepath)}`);
  if (!response.ok) {
    throw new Error(await errorMessage(response));
  }
  return response.json();
};

export interface PullResponse {
  /** ボードに載せる候補（設定したプロジェクトの未完了で、メンバーが担当か担当者なし） */
  issues: WipIssue[];
  /** ボードにあるチケットの今の状態（完了・メンバー以外の担当も含む） */
  boardIssues: WipIssue[];
  /** この取得の控えの名前（同期の実行の取得で since に送ると、その後に更新されたチケットだけを読む）。古いサーバーは返さない */
  snapshot?: string;
  /** コメントを読めなかった付箋のチケット。古いサーバーは返さない（そのときは続きの /api/wip/comments も無い） */
  commentFailed?: number[];
}

const postJson = async (url: string, body: unknown) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(await errorMessage(response));
  }
  return response.json();
};

/** commentKnown: 付箋がコメントを読んだときの更新日時（同じならサーバーはコメントを読み直さない。syncPlan.ts の commentKnownOf） */
export const pullIssues = (
  filepath: string,
  boardIds: number[],
  commentKnown: Record<number, string | null> = {},
  since?: string,
): Promise<PullResponse> => postJson('/api/wip/pull', { filepath, boardIds, commentKnown, ...(since ? { since } : {}) });

/** 同期で読み切れなかった最新のコメントを読む（チケット番号 → 付箋が覚えている更新日時。1 回 50 件まで）。読めなかった番号は failed */
export const readComments = (
  filepath: string,
  items: Record<number, string | null>,
): Promise<{ comments: Record<number, WipComment | null>; failed: number[] }> => postJson('/api/wip/comments', { filepath, items });

/** 画面で測った同期の段階ごとの時間を、サーバーの同期の時間のログに書いてもらう（失敗しても同期には関係ない） */
export const sendSyncTiming = (filepath: string, label: string, stages: TimingStage[]): void => {
  void fetch('/api/wip/sync-timing', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filepath, label, stages }),
  }).catch(() => undefined);
};

/** ゴミ箱に入れたチケットの未完了の子・孫（ID → 一覧） */
export const fetchDescendants = async (filepath: string, ids: number[]): Promise<Map<number, Descendant[]>> => {
  if (!ids.length) return new Map();
  const body = (await postJson('/api/wip/descendants', { filepath, ids })) as { descendants: Record<string, Descendant[]> };
  return new Map(Object.entries(body.descendants).map(([id, list]) => [Number(id), list]));
};

export interface PushResult {
  id: number;
  ok: boolean;
  error: string | null;
}

export const pushUpdates = async (filepath: string, updates: PushUpdate[]): Promise<PushResult[]> =>
  updates.length ? (await postJson('/api/wip/push', { filepath, updates })).results : [];

export interface CreateItem {
  elementId: string;
  subject: string;
  project: string;
  assigneeId: number | null;
  statusName: string | null;
  notes: string | null;
  /** 期日（YYYY-MM-DD） */
  dueDate: string | null;
}

/** 未登録のタスクを Redmine に登録する（共有フォルダの記録で二重登録を防ぐ） */
export const createIssues = async (filepath: string, items: CreateItem[]): Promise<CreateResult[]> =>
  items.length ? (await postJson('/api/wip/create', { filepath, items })).results : [];

/** 設定画面から .wip.json を保存する（形はバックエンドが確かめる） */
export const saveWipConfig = async (filepath: string, config: WipConfig): Promise<WipConfig> =>
  (await postJson('/api/wip/config', { filepath, config })).config;

/** 接続テスト（読み取りだけ） */
export const checkConnection = (filepath: string): Promise<{ ok: boolean; lines: string[] }> =>
  postJson('/api/wip/check', { filepath });

export interface MeResponse {
  userId: number | null;
  login: string | null;
  /** API キーの持ち主に当たる設定の人（いなければ null） */
  memberKey: string | null;
  memberName: string | null;
}

/** この PC の API キーの持ち主（「自分の作業」の表示に使う） */
export const fetchMe = async (filepath: string): Promise<MeResponse> => {
  const response = await fetch(`/api/wip/me?filepath=${encodeURIComponent(filepath)}`);
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json();
};

/** 保存のたびの、人ごとの控えを、この PC のローカルのフォルダに書く（saveBackup.ts。共有フォルダは読まない） */
export const postBackup = (filepath: string, member: string | null, data: unknown): Promise<{ path: string }> =>
  postJson('/api/wip/backup', { filepath, member, data });

// --- WIP ボードを始める（設定のない図面に .wip.json を作る） ---

export interface SetupDefaults {
  /** 各 PC の環境変数 REDMINE_URL（なければ空） */
  url: string;
  tokenConfigured: boolean;
}

export interface SetupProbe {
  me: { id: number; login: string; name: string };
  projects: { identifier: string; name: string }[];
  statuses: string[];
  /** 読めなければ空（登録は Redmine の既定のトラッカー） */
  trackers: { id: number; name: string }[];
}

export interface SetupMember {
  id: number;
  name: string;
}

export const fetchSetupDefaults = async (): Promise<SetupDefaults> => {
  const response = await fetch('/api/wip/setup/defaults');
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json();
};

/** API キーの持ち主・プロジェクト・ステータス名を読む（読むだけ） */
export const probeRedmine = (url: string): Promise<SetupProbe> => postJson('/api/wip/setup/probe', { url });

/** 選んだプロジェクトのメンバー（読むだけ） */
export const fetchProjectMembers = async (url: string, projects: string[]): Promise<SetupMember[]> =>
  (await postJson('/api/wip/setup/members', { url, projects })).members;

/** 設定ファイルを新しく作る（すでにあればエラーで、上書きしない） */
export const createWipConfig = async (filepath: string, config: WipConfig): Promise<WipConfig> =>
  (await postJson('/api/wip/setup/create', { filepath, config })).config;

export interface ApiKeyInfo {
  /** 保存のしかた（windows: ユーザー環境変数 / mac: シェルの設定ファイル / other: 画面からは保存できない） */
  platform: 'windows' | 'mac' | 'other';
  /** 保存先の説明（Mac はファイルのパス） */
  target: string | null;
  /** 今このサーバーに API キーがあるか（値は受け取らない） */
  configured: boolean;
}

export const fetchApiKeyInfo = async (): Promise<ApiKeyInfo> => {
  const response = await fetch('/api/wip/apikey');
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json();
};

/** API キーをこの PC の環境変数に保存する（url があれば、その Redmine で試してから。受け付けてもらえなければ保存しない） */
export const saveApiKey = (apiKey: string, url: string | null): Promise<{ target: string; userName: string | null }> =>
  postJson('/api/wip/apikey', { apiKey, url });

// --- タスクの編集（付箋の右クリック → タスクの編集。TaskEditDialog.tsx） ---

/** 編集画面のチケット（ボードの形に、進捗率・説明を足したもの） */
export interface WipIssueDetail extends WipIssue {
  /** 進捗率（0〜100） */
  doneRatio: number;
  description: string;
}

export interface IssueEditData {
  issue: WipIssueDetail;
  /** 選べるステータス（Redmine 5 以降はワークフローが許すものだけ） */
  statuses: { id: number; name: string }[];
  /** statuses がワークフローで絞ったものか（古い Redmine では false で、すべてのステータス） */
  statusesLimited: boolean;
}

/** 変える項目だけを入れる（startDate / dueDate / assigneeId の null は「なし」） */
export interface IssueChanges {
  subject?: string;
  startDate?: string | null;
  dueDate?: string | null;
  assigneeId?: number | null;
  statusId?: number;
  doneRatio?: number;
  description?: string;
}

/** 編集画面に出すチケットを Redmine から読む */
export const fetchIssue = async (filepath: string, id: number): Promise<IssueEditData> => {
  const response = await fetch(`/api/wip/issue?filepath=${encodeURIComponent(filepath)}&id=${id}`);
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json();
};

/** 関連タスクの強調: チケットの親・兄弟・子を Redmine から読む（related.ts） */
export const fetchRelatives = async (filepath: string, id: number): Promise<Relatives> => {
  const response = await fetch(`/api/wip/relatives?filepath=${encodeURIComponent(filepath)}&id=${id}`);
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json();
};

/**
 * 変えた項目を Redmine に保存し、読み直したチケットを返す。updatedOn は画面を開いたときの値
 * （ほかの人がその後に変えていたら、上書きせずにエラー）。warning は Redmine が黙って無視した項目
 */
export const updateIssue = (
  filepath: string,
  id: number,
  updatedOn: string | null,
  changes: IssueChanges,
): Promise<{ issue: WipIssueDetail; warning: string | null }> => postJson('/api/wip/issue/update', { filepath, id, updatedOn, changes });
