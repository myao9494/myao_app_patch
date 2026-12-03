/** WIP ボードのバックエンド（/api/wip/*）の呼び出し。API は常に同一オリジンの相対パス */
import type { CreateResult, PushUpdate } from './syncPlan';
import type { WipConfig, WipIssue } from './types';

export interface WipConfigResponse {
  /** false ならふつうの図面（WIP の画面を出さない） */
  exists: boolean;
  configPath: string;
  config: WipConfig | null;
  /** この PC の環境変数 REDMINE_API_KEY があるか（値は受け取らない） */
  tokenConfigured: boolean;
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

export const pullIssues = (filepath: string, boardIds: number[]): Promise<PullResponse> =>
  postJson('/api/wip/pull', { filepath, boardIds });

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
