/**
 * バックエンドAPIとの通信を担当するサービスモジュール
 * 各関数は例外を投げず、成否を ApiResponse（success / data / error）で返す。
 * 失敗時の error には、バックエンドが返した詳細メッセージ（detail）があればそれを入れる。
 */
import axios from 'axios';
import type { AxiosResponse } from 'axios';
import type {
  ApiResponse,
  Task,
  Link,
  GanttData,
  CreateTaskRequest,
  UpdateTaskRequest,
  TaskOpenInputRequest,
  GridDiffItem,
  BusinessTripSettings,
  BusinessTripType,
  HolidaySettings,
  ObsidianCsvSyncSummary,
  ObsidianStepSyncResult,
  ObsidianCsvSyncSummaryNotFound,
  ResolvedTaskLink,
  Occurrence,
  ProcessRowChange,
  TrashEntry,
  StepInsertRequest,
  Owner,
  TaskTemplate,
  TemplateStep,
  TemplateInstantiateRequest,
  TemplateInstantiateResponse,
  RedmineApplyResult,
  RedmineConnectResult,
  RedmineDiff,
  RedmineImportResult,
  RedmineIssueRef,
  RedmineMyIssues,
  RedmineRegisterResult,
  RedmineSettings,
  RedmineSettingsUpdate,
  RedmineSyncAction,
  RedmineTarget,
} from '../types/gantt';

// バックエンドから配信時は同一オリジンのため空文字列
// 開発時はViteプロキシが/apiを転送
const API_BASE_URL = import.meta.env.VITE_API_URL || '';

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

const DEFAULT_ERROR_MESSAGE = '通信エラー';

// --- 更新シーケンス ---
// バックエンドは、すべてのAPI応答に現在の更新シーケンス番号を付ける。
// 変更系（GET以外）の応答で受け取った番号を、観測者（データ管理フック）へ渡す。

const UPDATE_SEQUENCE_HEADER = 'x-update-sequence';

type UpdateSequenceListener = (sequence: number) => void;
const updateSequenceListeners = new Set<UpdateSequenceListener>();

/** 変更系APIが成功するたびに、その応答時点の更新シーケンス番号を受け取る。戻り値は解除関数 */
export function observeMutationSequence(listener: UpdateSequenceListener): () => void {
  updateSequenceListeners.add(listener);
  return () => {
    updateSequenceListeners.delete(listener);
  };
}

api.interceptors.response.use((response) => {
  const method = response.config.method?.toLowerCase();
  const rawSequence = response.headers?.[UPDATE_SEQUENCE_HEADER];
  if (method && method !== 'get' && rawSequence !== undefined) {
    const sequence = Number(rawSequence);
    if (Number.isInteger(sequence)) {
      updateSequenceListeners.forEach((listener) => listener(sequence));
    }
  }
  return response;
});

/** 例外から画面表示用のエラーメッセージを取り出す */
export function describeApiError(error: unknown, fallback: string = DEFAULT_ERROR_MESSAGE): string {
  if (axios.isAxiosError(error)) {
    const detail: unknown = error.response?.data?.detail;
    if (typeof detail === 'string' && detail) {
      return detail;
    }
  }
  return error instanceof Error ? error.message : fallback;
}

/** API呼び出しを実行し、結果を ApiResponse に包んで返す */
async function request<T>(
  call: () => Promise<AxiosResponse<T>>,
  fallbackError: string = DEFAULT_ERROR_MESSAGE,
): Promise<ApiResponse<T>> {
  try {
    const response = await call();
    return { success: true, data: response.data };
  } catch (error) {
    return { success: false, error: describeApiError(error, fallbackError) };
  }
}

// --- タスク API ---

export function getTasks(): Promise<ApiResponse<GanttData>> {
  return request(() => api.get('/api/tasks'));
}

export function createTask(task: CreateTaskRequest): Promise<ApiResponse<Task>> {
  return request(() => api.post('/api/tasks', task));
}

export function updateTask(id: number, task: UpdateTaskRequest): Promise<ApiResponse<Task>> {
  return request(() => api.put(`/api/tasks/${id}`, task));
}

/**
 * タスクを削除する。ほかに親が残る子孫は消さない（reparented: 残ったが親が減ったタスク）。
 * trash なら、ゴミ箱に控えて trash_id を返す（元に戻す操作で、作ったばかりのものを消すときは false）
 */
export function deleteTask(
  id: number,
  trash = true,
): Promise<ApiResponse<{ deleted_id: number; deleted_children: number[]; reparented?: number[]; trash_id?: number | null }>> {
  return request(() => api.delete(`/api/tasks/${id}`, { params: { trash } }));
}

/** タスクを再帰的に複製する。targetId を指定するとそのタスクの直後に挿入する */
export function cloneTask(id: number, targetId?: number): Promise<ApiResponse<Task>> {
  const params = targetId !== undefined ? { target_id: targetId } : {};
  return request(() => api.post(`/api/tasks/${id}/clone`, null, { params }));
}

export function createObsidianNote(id: number, obsidianHome?: string): Promise<ApiResponse<Task>> {
  return request(() =>
    api.post(`/api/tasks/${id}/obsidian`, null, {
      params: obsidianHome ? { obsidian_home: obsidianHome } : undefined,
    })
  );
}

export function resolveTaskLink(id: number, obsidianHome?: string): Promise<ApiResponse<ResolvedTaskLink>> {
  return request(() =>
    api.post(`/api/tasks/${id}/resolve-link`, null, {
      params: obsidianHome ? { obsidian_home: obsidianHome } : undefined,
    })
  );
}

/** 現在のGanttデータ更新シーケンス番号を取得する */
export function getGanttUpdateSequence(): Promise<ApiResponse<{ sequence: number }>> {
  return request(() => api.get('/api/tasks/update-sequence'));
}

// --- タスクの編集画面の外部呼び出し API ---

export function getTaskInputOpenRequest(): Promise<ApiResponse<TaskOpenInputRequest | null>> {
  return request(() => api.get('/api/tasks/open-input-request'));
}

export function acknowledgeTaskInputOpenRequest(
  requestId: number
): Promise<ApiResponse<{ status: string; cleared: boolean; request_id: number }>> {
  return request(() => api.post(`/api/tasks/open-input-request/${requestId}/ack`));
}

export function sendTaskInputOpenClientHeartbeat(): Promise<ApiResponse<{ status: string }>> {
  return request(() => api.post('/api/tasks/open-input-client-heartbeat'));
}

// --- リンク API ---

export function createLink(link: Omit<Link, 'id'>): Promise<ApiResponse<Link>> {
  return request(() => api.post('/api/links', link));
}

export function updateLink(id: number, link: Partial<Link>): Promise<ApiResponse<Link>> {
  return request(() => api.put(`/api/links/${id}`, link));
}

export function deleteLink(id: number): Promise<ApiResponse<{ message: string }>> {
  return request(() => api.delete(`/api/links/${id}`));
}

// --- エクスポート/インポート API ---

export async function exportCSV(): Promise<Blob | null> {
  try {
    const response = await api.get('/api/export/csv', {
      responseType: 'blob',
    });
    return response.data;
  } catch (error) {
    console.error('CSV export error:', error);
    return null;
  }
}

export function importCSV(
  file: File
): Promise<ApiResponse<{ imported_count: number; skipped_count: number; errors: string[] }>> {
  const formData = new FormData();
  formData.append('file', file);
  return request(() =>
    api.post('/api/import/csv', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    })
  );
}

// --- Obsidian VaultへのCSV定期保存 API ---

export function syncObsidianCsv(obsidianHome: string): Promise<ApiResponse<ObsidianCsvSyncSummary>> {
  return request(() =>
    api.post('/api/obsidian/export-sync', null, {
      params: { obsidian_home: obsidianHome },
    })
  );
}

/**
 * 工程行のノート（Obsidian のタスクリスト）と工程を合わせる。画面を開いたときに1回呼ぶ。
 * ガントを起動していない間に Obsidian で入れたチェックを取り込み、Vault に一覧ノートが無ければ作る。
 */
export function syncObsidianSteps(obsidianHome: string): Promise<ApiResponse<ObsidianStepSyncResult>> {
  return request(() =>
    api.post('/api/obsidian/steps/sync', null, {
      params: obsidianHome ? { obsidian_home: obsidianHome } : undefined,
    })
  );
}

export function getObsidianCsvSyncSummary(
  obsidianHome: string
): Promise<ApiResponse<ObsidianCsvSyncSummary | ObsidianCsvSyncSummaryNotFound>> {
  return request(() =>
    api.get('/api/obsidian/export-sync-summary', {
      params: { obsidian_home: obsidianHome },
    })
  );
}

// --- 休日・出張・同義語 API ---

/** 稼働日の設定（weekends_off が false なら土日も稼働日。端末ごとの DB に持つ） */
export function getWorkdaySettings(): Promise<ApiResponse<{ weekends_off: boolean }>> {
  return request(() => api.get('/api/workday-settings'));
}

export function updateWorkdaySettings(weekendsOff: boolean): Promise<ApiResponse<{ weekends_off: boolean }>> {
  return request(() => api.put('/api/workday-settings', { weekends_off: weekendsOff }));
}

export function getHolidays(): Promise<ApiResponse<HolidaySettings>> {
  return request(() => api.get('/api/holidays'));
}

export function addHoliday(date: string): Promise<ApiResponse<HolidaySettings>> {
  return request(() => api.post('/api/holidays', { date }));
}

export function deleteHoliday(date: string): Promise<ApiResponse<HolidaySettings>> {
  return request(() => api.delete(`/api/holidays/${encodeURIComponent(date)}`));
}

export function updateHolidayRawText(rawText: string): Promise<ApiResponse<HolidaySettings>> {
  return request(() => api.put('/api/holidays/raw', { raw_text: rawText }));
}

export function getBusinessTrips(): Promise<ApiResponse<BusinessTripSettings>> {
  return request(() => api.get('/api/business-trips'));
}

export function addBusinessTrip(
  date: string,
  type: BusinessTripType
): Promise<ApiResponse<BusinessTripSettings>> {
  return request(() => api.post('/api/business-trips', { date, type }));
}

export function updateBusinessTripRawText(rawText: string): Promise<ApiResponse<BusinessTripSettings>> {
  return request(() => api.put('/api/business-trips/raw', { raw_text: rawText }));
}

export function getSynonyms(): Promise<ApiResponse<{ groups: string[][] }>> {
  return request(() => api.get('/api/synonyms'), '同義語APIエラー');
}

// --- オカレンス（親子の関係）API ---

/** タスクを別の親の下にも置く */
export function createOccurrence(body: {
  parent_id: number;
  child_id: number;
  sortorder?: number;
  find_no?: string | null;
  note?: string | null;
}): Promise<ApiResponse<Occurrence>> {
  return request(() => api.post('/api/occurrences', body));
}

/**
 * 行のドラッグでの並べ替え・親の付け替え。子の場所（今の親。最上位は 0）を、
 * 親 to_parent_id の下の before_child_id の前（省略時は末尾）へ、渡した順に移す
 */
export function moveOccurrences(body: {
  items: { child_id: number; from_parent_id: number }[];
  to_parent_id: number;
  before_child_id?: number | null;
}): Promise<ApiResponse<{ moved: number[] }>> {
  return request(() => api.post('/api/occurrences/move', body));
}

/** 検索パネルから落としたタスクの置き方（copy: 子孫ごと複製、relation: 同じタスクをその親の下にも置く） */
export type PlaceMode = 'copy' | 'relation';

/** 置いたタスク（copy は複製）と、その場所（最上位なら null） */
export interface PlacedTask {
  task_id: number;
  occurrence_id: number | null;
}

/**
 * 検索パネルから落としたタスクを、親 to_parent_id（最上位は 0）の下の before_child_id の前へ、渡した順に置く。
 * copy は shift_days 日だけ、複製したすべての日付をずらす
 */
export function placeTasks(body: {
  mode: PlaceMode;
  task_ids: number[];
  to_parent_id: number;
  before_child_id?: number | null;
  shift_days?: number;
}): Promise<ApiResponse<{ placed: PlacedTask[] }>> {
  return request(() => api.post('/api/occurrences/place', body));
}

/** 番号・メモを変える */
export function updateOccurrence(
  id: number,
  fields: { find_no?: string | null; note?: string | null }
): Promise<ApiResponse<Occurrence>> {
  return request(() => api.put(`/api/occurrences/${id}`, fields));
}

/** この親から外す（タスクは消さない）。外したあとのタスクを返す */
export function deleteOccurrence(id: number): Promise<ApiResponse<{ deleted_id: number; task: Task | null }>> {
  return request(() => api.delete(`/api/occurrences/${id}`));
}

// --- 工程行の操作 API（どれも、リンクでつながった後ろの工程が重なるなら後ろへずらす） ---

/** 工程を動かす・期間を変える */
export function scheduleProcessStep(
  rowId: number,
  stepId: number,
  period: { start_date: string; end_date: string },
): Promise<ApiResponse<ProcessRowChange>> {
  return request(() => api.put(`/api/process-rows/${rowId}/steps/${stepId}/schedule`, period));
}

/** 工程行の全工程を、暦の日数でまとめて動かす */
export function shiftProcessRow(rowId: number, days: number): Promise<ApiResponse<ProcessRowChange>> {
  return request(() => api.post(`/api/process-rows/${rowId}/shift`, { days }));
}

/** 工程を挟む（after_step_id がなければ末尾に足す） */
export function insertProcessStep(rowId: number, body: StepInsertRequest): Promise<ApiResponse<ProcessRowChange>> {
  return request(() => api.post(`/api/process-rows/${rowId}/steps`, body));
}

/** 工程の順番を変える（stepIds は工程行の全工程を新しい順に。リンクをつなぎ直し、日程を並べ直す） */
export function reorderProcessSteps(rowId: number, stepIds: number[]): Promise<ApiResponse<ProcessRowChange>> {
  return request(() => api.put(`/api/process-rows/${rowId}/steps/order`, { step_ids: stepIds }));
}

/** 工程を消し、前後の工程をリンクでつなぎ直す */
export function deleteProcessStep(rowId: number, stepId: number, trash = true): Promise<ApiResponse<ProcessRowChange>> {
  return request(() => api.delete(`/api/process-rows/${rowId}/steps/${stepId}`, { params: { trash } }));
}

// --- ゴミ箱 API ---

/** ゴミ箱の一覧（新しい順） */
export function getTrash(): Promise<ApiResponse<TrashEntry[]>> {
  return request(() => api.get('/api/trash'));
}

/** ゴミ箱から、同じ ID で戻す */
export function restoreTrash(id: number): Promise<ApiResponse<{ restored_ids: number[] }>> {
  return request(() => api.post(`/api/trash/${id}/restore`));
}

/** ゴミ箱の1件を完全に削除する */
export function deleteTrashEntry(id: number): Promise<ApiResponse<{ deleted_id: number }>> {
  return request(() => api.delete(`/api/trash/${id}`));
}

/** ゴミ箱を空にする */
export function emptyTrash(): Promise<ApiResponse<{ deleted_count: number }>> {
  return request(() => api.delete('/api/trash'));
}

// --- オーナー API ---

export function getOwners(): Promise<ApiResponse<Owner[]>> {
  return request(() => api.get('/api/owners'));
}

/** オーナーを足す（色はあとから updateOwner で付ける） */
export function createOwner(label: string): Promise<ApiResponse<Owner>> {
  return request(() => api.post('/api/owners', { label }));
}

export function updateOwner(
  id: number,
  fields: { label?: string; color?: string | null }
): Promise<ApiResponse<Owner>> {
  return request(() => api.put(`/api/owners/${id}`, fields));
}

/** オーナーを ids の順に並べ替える（ids には全オーナーのIDを入れる）。並べ替えた一覧を返す */
export function reorderOwners(ids: number[]): Promise<ApiResponse<Owner[]>> {
  return request(() => api.put('/api/owners/order', { ids }));
}

export function deleteOwner(id: number): Promise<ApiResponse<{ deleted_id: number }>> {
  return request(() => api.delete(`/api/owners/${id}`));
}

// --- テンプレート API ---

export function getTemplates(): Promise<ApiResponse<TaskTemplate[]>> {
  return request(() => api.get('/api/templates'));
}

export function updateTemplate(
  id: number,
  fields: { name?: string; steps?: TemplateStep[] }
): Promise<ApiResponse<TaskTemplate>> {
  return request(() => api.put(`/api/templates/${id}`, fields));
}

export function deleteTemplate(id: number): Promise<ApiResponse<{ deleted_id: number }>> {
  return request(() => api.delete(`/api/templates/${id}`));
}

/** テンプレートから工程行・工程・工程同士のリンクをまとめて作る */
export function instantiateTemplate(
  id: number,
  body: TemplateInstantiateRequest
): Promise<ApiResponse<TemplateInstantiateResponse>> {
  return request(() => api.post(`/api/templates/${id}/instantiate`, body));
}

/** 工程行から、工程の並びを取り出してテンプレートにする */
export function createTemplateFromTask(taskId: number, name: string): Promise<ApiResponse<TaskTemplate>> {
  return request(() => api.post(`/api/templates/from-task/${taskId}`, { name }));
}

// --- グリッド差分確認・アップロード API ---

/** ステージング初期化: tasks→grid_tasks, links→grid_links にコピー */
export function initGrid(): Promise<ApiResponse<{ tasks_count: number; links_count: number }>> {
  return request(() => api.post('/api/grid/init'));
}

/** ステージング上のタスクを更新 */
export function updateGridTask(
  id: number,
  data: Record<string, unknown>
): Promise<ApiResponse<{ status: string; id: number }>> {
  return request(() => api.put(`/api/grid/tasks/${id}`, data));
}

/** ステージング上のリンクを更新 */
export function updateGridLink(
  id: number,
  data: Record<string, unknown>
): Promise<ApiResponse<{ status: string; id: number }>> {
  return request(() => api.put(`/api/grid/links/${id}`, data));
}

/** ステージング上の親子の関係の番号・メモを更新（空文字は「なし」） */
export function updateGridOccurrence(
  id: number,
  data: { find_no?: string; note?: string }
): Promise<ApiResponse<{ status: string; id: number }>> {
  return request(() => api.put(`/api/grid/occurrences/${id}`, data));
}

/** 本テーブルとステージングの差分を取得 */
export function getGridDiff(): Promise<ApiResponse<{ diffs: GridDiffItem[] }>> {
  return request(() => api.get('/api/grid/diff'));
}

/** ステージングの変更を本テーブルに反映（一括アップロード） */
export function commitGrid(): Promise<
  ApiResponse<{ updated_tasks: number; updated_links: number; updated_occurrences?: number; errors: string[] }>
> {
  return request(() => api.post('/api/grid/commit'));
}

/** ステージングの指定した差分を本テーブルの値に戻す（元に戻す） */
export function revertGridDiff(
  table: string,
  id: number,
  field: string
): Promise<ApiResponse<{ status: string }>> {
  return request(() => api.post('/api/grid/revert', { table, id, field }));
}

// --- Redmine ---

export function getRedmineSettings(): Promise<ApiResponse<RedmineSettings>> {
  return request(() => api.get('/api/redmine/settings'));
}

export function updateRedmineSettings(body: RedmineSettingsUpdate): Promise<ApiResponse<RedmineSettings>> {
  return request(() => api.put('/api/redmine/settings', body));
}

/** 接続を確かめ、選べるプロジェクトとトラッカーを返す（url・apiKey を省くと保存してある値） */
export function connectRedmine(body: { url?: string; api_key?: string; verify_ssl?: boolean }): Promise<ApiResponse<RedmineConnectResult>> {
  return request(() => api.post('/api/redmine/connect', body));
}

export function getRedmineTarget(taskId: number): Promise<ApiResponse<RedmineTarget>> {
  return request(() => api.get(`/api/redmine/target/${taskId}`));
}

/** タスクをチケットにする。withChildren なら子孫（工程は除く）もまとめて */
export function registerRedmine(
  taskId: number,
  projectId: number | null,
  withChildren: boolean,
): Promise<ApiResponse<RedmineRegisterResult>> {
  return request(() =>
    api.post('/api/redmine/issues', { task_id: taskId, project_id: projectId, with_children: withChildren }),
  );
}

/** 既にあるチケットとつなぐ */
export function linkRedmine(taskId: number, issueId: number): Promise<ApiResponse<RedmineIssueRef>> {
  return request(() => api.put(`/api/redmine/links/${taskId}`, { issue_id: issueId }));
}

/** つながりを外す（チケットは消さない） */
export function unlinkRedmine(taskId: number): Promise<ApiResponse<{ task_id: number }>> {
  return request(() => api.delete(`/api/redmine/links/${taskId}`));
}

/** withComments なら、Redmine 側に変更があるチケットの新しいコメントも読む（同期の画面用） */
export function getRedmineDiff(withComments = false): Promise<ApiResponse<RedmineDiff>> {
  return request(() => api.get('/api/redmine/sync', withComments ? { params: { comments: true } } : undefined));
}

/** API キーの本人が担当のチケット（includeClosed なら終了したものも） */
export function getRedmineMyIssues(includeClosed = false): Promise<ApiResponse<RedmineMyIssues>> {
  return request(() => api.get('/api/redmine/my-issues', { params: { include_closed: includeClosed } }));
}

/** 選んだチケットをタスクにしてつなぐ（プロジェクト「Redmine の自分のチケット」の下へ） */
export function importRedmineMyIssues(issueIds: number[]): Promise<ApiResponse<RedmineImportResult>> {
  return request(() => api.post('/api/redmine/my-issues/import', { issue_ids: issueIds }));
}

export function applyRedmineSync(
  items: { task_id: number; field: string; action: RedmineSyncAction }[],
): Promise<ApiResponse<RedmineApplyResult>> {
  return request(() => api.post('/api/redmine/sync', { items }));
}

export default api;
