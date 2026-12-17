/**
 * WIP ボードを始める画面の値から、.wip.json の中身を作る（Excalidraw に依存しない）
 *
 * - 人の段は選んだ順（API キーの持ち主がいちばん上）。key は Redmine のユーザー ID から作る（u5 など。重ならない）
 * - 色は SETUP_COLORS を順に割り当てる。登録の既定のプロジェクトは最初に選んだメイン（メインがなければサブの先頭）
 * - プロジェクトはメイン（担当者を問わず全部取り込む）とサブ（ボードの人にアサインされたものだけ）。重なればメイン
 * - 列とステータスの対応は、既定の名前が Redmine にあればそれを下書きにする
 * - 登録のトラッカーは「タスク」「機能」があればそれを下書きにする（なければ Redmine の既定）
 * - 同期の対象にするトラッカーは「タスク」「ユニット」（設定の画面で選び直せる）
 * - 前回作ったときの URL は、このブラウザに覚えて次の下書きに使う（API キーは扱わない）
 */
import { COLUMNS, type WipConfig } from './types';

export const SETUP_COLORS = ['#d0bfff', '#99e9f2', '#b2f2bb', '#ffec99', '#ffc9c9', '#a5d8ff', '#eebefa', '#ffd8a8'];
const DEFAULT_STATUS: Record<string, string> = { todo: '新規', wip: '進行中', pending: 'フィードバック', done: '終了' };
/** Redmine のステータスに対応させる列（「誰でもできる」は Redmine に登録しない） */
export const STATUS_COLUMNS = COLUMNS.filter((column) => column.key !== 'pool');
const LAST_URL_KEY = 'wip-board:last-redmine-url';

export interface SetupMemberInput {
  id: number;
  name: string;
  wipLimit: number;
}

export interface SetupInput {
  url: string;
  /** メインのプロジェクト（識別子）。最初のものが登録の既定 */
  projects: string[];
  /** サブのプロジェクト（ボードの人にアサインされたタスクだけを取り込む） */
  subProjects?: string[];
  /** 段にする人（この順に上から） */
  members: SetupMemberInput[];
  columns: Record<string, string>;
  /** ボードから登録するときのトラッカー（null なら Redmine の既定） */
  trackerId?: number | null;
}

/** 同期の対象にするトラッカーの既定（バックエンドの config.py の DEFAULT_SYNC_TRACKERS と同じ） */
export const DEFAULT_SYNC_TRACKERS = ['タスク', 'ユニット'];

/**
 * 設定の画面で選べるトラッカー: Redmine の一覧の順に、選んであるのに一覧に無いもの（読めない・Redmine から消えた）を後ろに足す。
 * 保存するときは、この並びのうち選んであるものだけを送る。
 */
export const syncTrackerOptions = (remote: readonly string[], selected: readonly string[]): string[] =>
  [...remote, ...selected].filter((name, index, all) => all.indexOf(name) === index);

const normalizeUrl = (url: string) => url.trim().replace(/\/+$/, '');

export const buildSetupConfig = (input: SetupInput): WipConfig => ({
  version: 1,
  redmine: {
    url: normalizeUrl(input.url),
    projects: [...input.projects],
    subProjects: (input.subProjects ?? []).filter((project) => !input.projects.includes(project)),
    defaultProject: input.projects[0] ?? input.subProjects?.[0] ?? null,
    trackerId: input.trackerId ?? null,
    customFields: {},
    syncTrackers: [...DEFAULT_SYNC_TRACKERS],
  },
  members: input.members.map((member, index) => ({
    key: `u${member.id}`,
    name: member.name.trim(),
    color: SETUP_COLORS[index % SETUP_COLORS.length],
    redmineUserId: member.id,
    wipLimit: member.wipLimit,
  })),
  columns: Object.fromEntries(STATUS_COLUMNS.map((column) => [column.key, input.columns[column.key] ?? ''])),
  doneRetentionDays: 7,
});

/** 作成の前に足りないもの（なければ空） */
export const setupProblems = (input: SetupInput): string[] => {
  const problems: string[] = [];
  if (!normalizeUrl(input.url)) problems.push('Redmine の URL を入れてください');
  if (!input.projects.length && !input.subProjects?.length) problems.push('取り込むプロジェクト（メインかサブ）を 1 つ以上選んでください');
  if (!input.members.length) {
    problems.push('人を 1 人以上選んでください');
  } else {
    if (input.members.some((m) => !m.name.trim())) problems.push('名前のない人がいます');
    for (const member of input.members) {
      if (!Number.isInteger(member.id) || member.id <= 0) {
        problems.push(`${member.name.trim() || '名前のない人'}さんの Redmine のユーザー ID を数で入れてください`);
      }
    }
    const ids = input.members.map((m) => m.id).filter((id) => Number.isInteger(id));
    const duplicated = Array.from(new Set(ids.filter((id, index) => ids.indexOf(id) !== index)));
    if (duplicated.length) problems.push(`Redmine のユーザー ID が重なっています（${duplicated.join('、')}）`);
    if (input.members.some((m) => !Number.isInteger(m.wipLimit) || m.wipLimit < 1)) problems.push('WIP 上限は 1 以上にしてください');
  }
  for (const column of STATUS_COLUMNS) {
    if (!input.columns[column.key]?.trim()) problems.push(`${column.label} の列の Redmine のステータスを選んでください`);
  }
  return problems;
};

export const defaultColumns = (statuses: readonly string[]): Record<string, string> =>
  Object.fromEntries(
    STATUS_COLUMNS.map((column) => {
      const name = DEFAULT_STATUS[column.key];
      return [column.key, statuses.includes(name) ? name : ''];
    }),
  );

/** トラッカーの下書きにする名前（この順に探す）。Redmine の既定は先頭の「バグ」のことが多いので、作業向けを選ぶ */
const PREFERRED_TRACKERS = ['タスク', 'Task', '機能', 'Feature'];

export const defaultTracker = (trackers: readonly { id: number; name: string }[]): number | null => {
  for (const name of PREFERRED_TRACKERS) {
    const found = trackers.find((tracker) => tracker.name === name);
    if (found) return found.id;
  }
  return null;
};

export const orderWithMeFirst = <T extends { id: number }>(members: readonly T[], meId: number | null): T[] => {
  const me = members.find((m) => m.id === meId);
  return me ? [me, ...members.filter((m) => m !== me)] : [...members];
};

export const loadLastUrl = (): string => {
  try {
    return localStorage.getItem(LAST_URL_KEY) ?? '';
  } catch {
    return '';
  }
};

export const saveLastUrl = (url: string) => {
  try {
    localStorage.setItem(LAST_URL_KEY, normalizeUrl(url));
  } catch {
    // 覚えられなくても作成はできる
  }
};
