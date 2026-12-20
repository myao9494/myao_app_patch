/**
 * FastAPI バックエンドと通信するための API クライアント。
 * 階層指定（index_depth）は未指定（無制限）を許容するため、パラメータをオプショナルとして扱う。
 **/
import type {
  AppSettings,
  FailedFileListResponse,
  MissingTargetFolderListResponse,
  SkippedFolderLinkListResponse,
  IndexedTargetListResponse,
  IndexStatus,
  SearchTargetListResponse,
  SearchTargetCoverage,
  SchedulerSettings,
  SearchResponse,
  LauncherStatus,
  SearchSourceDocument,
  SearchSourceListResponse,
  SearchSourceSearchResponse,
} from "../types";

const API_BASE = (import.meta as ImportMeta & { env?: { VITE_API_BASE_URL?: string } }).env?.VITE_API_BASE_URL ?? "";
const SEARCH_PAGE_SIZE = 50;

type ApiErrorDetail = {
  msg?: string;
};

function getErrorMessage(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { detail?: string | ApiErrorDetail[] };
    if (typeof parsed.detail === "string" && parsed.detail.trim()) {
      return parsed.detail;
    }
    if (Array.isArray(parsed.detail) && parsed.detail.length > 0) {
      return parsed.detail.map((item) => item.msg ?? "入力内容を確認してください。").join(" ");
    }
  } catch {
    return raw || "Request failed.";
  }
  return raw || "Request failed.";
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  if (!response.ok) {
    throw new Error(getErrorMessage(await response.text()));
  }
  return (await response.json()) as T;
}

export async function fetchIndexStatus(): Promise<IndexStatus> {
  return request<IndexStatus>("/api/index/status");
}

export async function fetchAppSettings(): Promise<AppSettings> {
  return request<AppSettings>("/api/index/settings");
}

export async function fetchSchedulerSettings(): Promise<SchedulerSettings> {
  return request<SchedulerSettings>("/api/index/scheduler");
}

export async function startScheduler(payload: { paths: string[]; start_at: string }): Promise<SchedulerSettings> {
  return request<SchedulerSettings>("/api/index/scheduler/start", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchLauncherStatus(): Promise<LauncherStatus> {
  return request<LauncherStatus>("/api/launcher/status");
}

export async function startLauncher(): Promise<LauncherStatus> {
  return request<LauncherStatus>("/api/launcher/start", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export async function stopLauncher(): Promise<LauncherStatus> {
  return request<LauncherStatus>("/api/launcher/stop", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export async function restartLauncher(): Promise<LauncherStatus> {
  return request<LauncherStatus>("/api/launcher/restart", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export async function updateAppSettings(payload: {
  exclude_keywords?: string;
  web_exclude_keywords?: string;
  web_fetch_mode?: "http" | "edge" | "chrome";
  hidden_indexed_targets?: string;
  synonym_groups?: string;
  obsidian_sidebar_explorer_data_path?: string;
  gantt_parent?: number;
  launcher_hotkey?: "command_option" | "double_shift";
  opencode_working_dir?: string;
  python_venv_path?: string;
  launcher_memo?: string;
  index_selected_extensions?: string;
  custom_content_extensions?: string;
  custom_filename_extensions?: string;
  confirm_index_deletion?: boolean;
  clean_excluded_files?: boolean;
}): Promise<AppSettings> {
  return request<AppSettings>("/api/index/settings", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export async function fetchFailedFiles(): Promise<FailedFileListResponse> {
  return request<FailedFileListResponse>("/api/index/failed-files");
}

export async function fetchSkippedLinks(): Promise<SkippedFolderLinkListResponse> {
  return request<SkippedFolderLinkListResponse>("/api/index/skipped-links");
}

export async function acknowledgeSkippedLinks(linkPaths: string[]): Promise<{ acknowledged_count: number }> {
  return request<{ acknowledged_count: number }>("/api/index/skipped-links/acknowledge", {
    method: "POST",
    body: JSON.stringify({ link_paths: linkPaths }),
  });
}

export async function fetchMissingTargets(): Promise<MissingTargetFolderListResponse> {
  return request<MissingTargetFolderListResponse>("/api/index/missing-targets");
}

export async function acknowledgeMissingTargets(fullPaths: string[]): Promise<{ acknowledged_count: number }> {
  return request<{ acknowledged_count: number }>("/api/index/missing-targets/acknowledge", {
    method: "POST",
    body: JSON.stringify({ full_paths: fullPaths }),
  });
}

export async function fetchIndexedTargets(sourceType: "local" | "web" = "local"): Promise<IndexedTargetListResponse> {
  const query = new URLSearchParams({ source_type: sourceType });
  return request<IndexedTargetListResponse>(`/api/index/targets?${query.toString()}`);
}

export async function deleteIndexedTargets(folderPaths: string[]): Promise<{ deleted_count: number }> {
  return request<{ deleted_count: number }>("/api/index/targets", {
    method: "DELETE",
    body: JSON.stringify({ target_paths: folderPaths }),
  });
}

export async function fetchSearchTargets(): Promise<SearchTargetListResponse> {
  return request<SearchTargetListResponse>("/api/index/search-targets");
}

export async function fetchSearchTargetCoverage(folderPath: string): Promise<SearchTargetCoverage> {
  const query = new URLSearchParams({ folder_path: folderPath });
  return request<SearchTargetCoverage>(`/api/index/search-targets/coverage?${query.toString()}`);
}

export async function setSearchTargetEnabled(payload: {
  folder_path: string;
  is_enabled: boolean;
}): Promise<SearchTargetListResponse> {
  return request<SearchTargetListResponse>("/api/index/search-targets", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

/** 検索対象を追加する。indexDepth が null なら階層を無制限として登録する（省略時はサーバーの既定値）。 */
export async function addSearchTarget(folderPath: string, indexDepth?: number | null): Promise<SearchTargetListResponse> {
  return request<SearchTargetListResponse>("/api/index/search-targets", {
    method: "POST",
    body: JSON.stringify({ folder_path: folderPath, index_depth: indexDepth }),
  });
}

export async function deleteSearchTargets(folderPaths: string[]): Promise<{ deleted_count: number }> {
  return request<{ deleted_count: number }>("/api/index/search-targets", {
    method: "DELETE",
    body: JSON.stringify({ folder_paths: folderPaths }),
  });
}

export async function reindexSearchTargets(folderPaths: string[]): Promise<{ reindexed_count: number }> {
  return request<{ reindexed_count: number }>("/api/index/search-targets/reindex", {
    method: "POST",
    body: JSON.stringify({ folder_paths: folderPaths }),
  });
}

export async function resetDatabase(): Promise<{ message: string; status: IndexStatus }> {
  return request<{ message: string; status: IndexStatus }>("/api/index/reset", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export async function cancelIndexing(): Promise<{ message: string; status: IndexStatus }> {
  return request<{ message: string; status: IndexStatus }>("/api/index/cancel", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export async function pickFolder(): Promise<{ full_path: string }> {
  return request<{ full_path: string }>("/api/folders/pick", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

/**
 * 検索 API へ渡すパラメータ。先頭ページ取得（search）と追加ページ取得（fetchSearchPage）で共通。
 */
export type SearchRequestParams = {
  q: string;
  full_path: string;
  search_all_enabled?: boolean;
  skip_refresh?: boolean;
  source_type?: "local" | "web" | "gantt";
  index_depth?: number;
  refresh_window_minutes: number;
  regex_enabled?: boolean;
  search_target?: "all" | "body" | "filename" | "folder" | "filename_and_folder";
  include_path_in_filename?: boolean;
  index_types?: string;
  types?: string;
  exclude_keywords?: string;
  date_field?: "created" | "modified";
  sort_by?: "default" | "hybrid_score" | "vector_score" | "keyword_score" | "created" | "modified" | "click_count";
  sort_order?: "asc" | "desc";
  created_from?: string;
  created_to?: string;
  limit?: number;
  offset?: number;
  include_snippets?: boolean;
  include_gantt_tasks?: boolean;
  search_type?: "hybrid" | "vector" | "keyword";
};

export async function fetchSearchPage(params: SearchRequestParams): Promise<SearchResponse> {
  return request<SearchResponse>("/api/search", {
    method: "POST",
    body: JSON.stringify({
      ...params,
      limit: params.limit ?? SEARCH_PAGE_SIZE,
      offset: params.offset ?? 0,
      include_snippets: params.include_snippets ?? true,
      search_type: params.search_type ?? "hybrid",
    }),
  });
}

export async function search(params: SearchRequestParams, options?: {
  onProgress?: (response: SearchResponse) => void;
}): Promise<SearchResponse> {
  const response = await fetchSearchPage(params);
  options?.onProgress?.(response);
  return response;
}

export async function fetchVectorModelStatus(): Promise<import("../types").VectorModelStatus> {
  return request<import("../types").VectorModelStatus>("/api/vector/model/status");
}

export async function loadVectorModel(modelPath?: string, useMock = false, mockDim = 256): Promise<any> {
  return request<any>("/api/vector/model/load", {
    method: "POST",
    body: JSON.stringify({ model_path: modelPath, use_mock: useMock, mock_dim: mockDim }),
  });
}

export async function fetchVectorPendingDeletions(
  targetFolders?: string[],
  modelPath?: string,
): Promise<import("../types").VectorPendingDeletionsResponse> {
  return request<import("../types").VectorPendingDeletionsResponse>("/api/vector/index/pending-deletions", {
    method: "POST",
    body: JSON.stringify({ target_folders: targetFolders, model_path: modelPath }),
  });
}

export async function startVectorIndex(
  forceReindex = false,
  targetFolders?: string[],
  modelPath?: string,
  cleanDeletedFiles = false,
): Promise<any> {
  return request<any>("/api/vector/index/start", {
    method: "POST",
    body: JSON.stringify({
      force_reindex: forceReindex,
      clean_deleted_files: cleanDeletedFiles,
      target_folders: targetFolders,
      model_path: modelPath,
    }),
  });
}

export async function fetchVectorIndexProgress(): Promise<import("../types").VectorIndexProgress> {
  return request<import("../types").VectorIndexProgress>("/api/vector/index/progress");
}

export async function fetchVectorIndexStats(): Promise<import("../types").VectorIndexStats> {
  return request<import("../types").VectorIndexStats>("/api/vector/index/stats");
}

export async function cancelVectorIndex(): Promise<{ cancel_requested: boolean }> {
  return request<{ cancel_requested: boolean }>("/api/vector/index/cancel", { method: "POST" });
}

/** サーバー上のファイル 1 件のベクトルインデックスを差分更新し、各工程の所要時間を返す。 */
export async function updateVectorSingleFile(filePath: string): Promise<import("../types").VectorBenchmarkResult> {
  return request<import("../types").VectorBenchmarkResult>("/api/vector/index/update-file", {
    method: "POST",
    body: JSON.stringify({ file_path: filePath }),
  });
}

/** 渡した本文のチャンク化と推論にかかる時間を測る（ファイルもインデックスも変更しない）。 */
export async function measureVectorText(name: string, content: string): Promise<import("../types").VectorBenchmarkResult> {
  return request<import("../types").VectorBenchmarkResult>("/api/vector/benchmark/text", {
    method: "POST",
    body: JSON.stringify({ name, content }),
  });
}

export async function generateAiHtml(payload: {
  file_paths?: string[];
  file_depths?: Record<string, number>;
  vault_path?: string;
  relative_paths?: string[];
  excluded_file_paths?: string[];
  prompt?: string;
  title?: string;
  include_raw_markdown?: boolean;
  include_images?: boolean;
  include_linked_emails?: boolean;
  optimize_tokens?: boolean;
  /** リンクされたメールの宛先（To・CC・BCC）を含めるか。省略時は含めない。 */
  include_email_recipients?: boolean;
}): Promise<import("../types").AiHtmlExportResponse> {
  return request<import("../types").AiHtmlExportResponse>("/api/export/ai-html", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function downloadAiHtml(payload: {
  file_paths?: string[];
  file_depths?: Record<string, number>;
  vault_path?: string;
  relative_paths?: string[];
  excluded_file_paths?: string[];
  prompt?: string;
  title?: string;
  include_raw_markdown?: boolean;
  include_images?: boolean;
  include_linked_emails?: boolean;
  optimize_tokens?: boolean;
  /** リンクされたメールの宛先（To・CC・BCC）を含めるか。省略時は含めない。 */
  include_email_recipients?: boolean;
}): Promise<void> {
  const response = await fetch(`${API_BASE}/api/export/ai-html/download`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(getErrorMessage(await response.text()));
  }
  const blob = await response.blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "ai_context_document.html";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.URL.revokeObjectURL(url);
}

export async function saveAiHtmlToFile(payload: {
  html_content: string;
  file_name?: string;
  target_dir?: string;
}): Promise<{ success: boolean; saved_path: string; file_name: string; size_bytes: number }> {
  return request<{ success: boolean; saved_path: string; file_name: string; size_bytes: number }>(
    "/api/export/ai-html/save",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

/** 上限に合わせて分割した HTML をまとめて保存する（1 つなら {名前}.html、複数なら {名前}_part{n}of{m}.html） */
export async function saveAiHtmlParts(payload: {
  html_parts: string[];
  file_name?: string;
  target_dir?: string;
}): Promise<{
  success: boolean;
  saved_paths: string[];
  file_names: string[];
  sizes: number[];
  problems: string[];
  attachment_warning: string;
}> {
  return request("/api/export/ai-html/save-parts", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** 「2 ファイルを保存」の結果。マークダウンは 20 万文字ごと、図面 PDF は最大サイズごとに分割されることがある */
export type AiBundleSaveResponse = {
  success: boolean;
  folder_path: string;
  markdown_path: string;
  markdown_name: string;
  markdown_names?: string[];
  figure_pdf_paths?: string[];
  figure_pdf_names?: string[];
  figure_pdf_sizes?: number[];
  figure_pdf_max_bytes?: number;
  has_images: boolean;
  text_parts?: { index: number; total: number; chars: number }[];
  problems?: string[];
  attachment_warning?: string;
  stats: any;
};

export async function saveAiBundleToFile(payload: {
  file_paths: string[];
  file_depths?: Record<string, number>;
  vault_path?: string;
  excluded_file_paths?: string[];
  title?: string;
  file_base_name?: string;
  target_dir?: string;
  optimize_tokens?: boolean;
  include_linked_emails?: boolean;
  include_email_recipients?: boolean;
  figure_pdf_max_mb?: number;
}): Promise<AiBundleSaveResponse> {
  return request<AiBundleSaveResponse>("/api/export/ai-bundle/save", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function resolveAiLinks(payload: {
  file_paths: string[];
  file_depths?: Record<string, number>;
  vault_path?: string;
}): Promise<{ success: boolean; expanded_file_paths: string[]; stats: any }> {
  return request<{ success: boolean; expanded_file_paths: string[]; stats: any }>("/api/export/resolve-links", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function openExportFolder(folderPath?: string): Promise<{ success: boolean; opened_path: string }> {
  return request<{ success: boolean; opened_path: string }>("/api/export/open-folder", {
    method: "POST",
    body: JSON.stringify({ folder_path: folderPath || "" }),
  });
}

/**
 * AIインプット保存先フォルダ設定およびデフォルト選択数をサーバーから取得する
 */
export async function getAiExportConfig(): Promise<{ export_folder: string; default_select_count?: number; figure_pdf_max_mb?: number }> {
  return request<{ export_folder: string; default_select_count?: number; figure_pdf_max_mb?: number }>("/api/export/config");
}

/**
 * AIインプット保存先フォルダ設定およびデフォルト選択数をサーバーに永続保存する
 */
export async function saveAiExportConfig(payload: {
  export_folder?: string;
  default_select_count?: number;
  /** 図面 PDF の最大サイズ（MB）。これを超えると図の境目で分割する */
  figure_pdf_max_mb?: number;
} | string): Promise<{ success: boolean; export_folder: string; default_select_count?: number; figure_pdf_max_mb?: number }> {
  const body = typeof payload === "string" ? { export_folder: payload } : payload;
  return request<{ success: boolean; export_folder: string; default_select_count?: number; figure_pdf_max_mb?: number }>("/api/export/config", {
    method: "POST",
    body: JSON.stringify(body),
  });
}


export async function recordSearchClick(fileId: number, query = ""): Promise<{ file_id: number; click_count: number }> {
  return request<{ file_id: number; click_count: number }>("/api/search/click", {
    method: "POST",
    keepalive: true,
    body: JSON.stringify({ file_id: fileId, query }),
  });
}

/**
 * 検索結果のファイルを物理削除する。
 * 画面に表示しているパスを expected_path として送り、サーバー側で file_id の指すファイルと一致する場合だけ削除させる。
 */
export async function deleteFile(fileId: number, fullPath: string): Promise<{ status: string; file_id: number }> {
  const query = new URLSearchParams({ expected_path: fullPath });
  const path = `/api/files/${fileId}?${query.toString()}`;
  const send = async (token: string) =>
    fetch(`${API_BASE}${path}`, { method: "DELETE", headers: { "X-Session-Token": token } });
  let response = await send(sessionToken ?? (await fetchSessionToken()));
  if (response.status === 403) {
    // サーバーを起動し直すとトークンが変わる。取り直して1回だけ送り直す
    response = await send(await fetchSessionToken());
  }
  if (!response.ok) {
    throw new Error(getErrorMessage(await response.text()));
  }
  return (await response.json()) as { status: string; file_id: number };
}

// ファイルの削除に付けるトークン（GET /api/session。バックエンドは同じオリジンの画面にだけ渡す。app/security.py）
let sessionToken: string | null = null;

async function fetchSessionToken(): Promise<string> {
  const response = await fetch(`${API_BASE}/api/session`);
  if (!response.ok) {
    throw new Error(getErrorMessage(await response.text()));
  }
  sessionToken = String(((await response.json()) as { token?: string }).token ?? "");
  return sessionToken;
}

export async function openFileLocation(path: string): Promise<{ status: string }> {
  return request<{ status: string }>("/api/files/open-location", {
    method: "POST",
    body: JSON.stringify({ path }),
  });
}

export async function openGanttTaskInput(taskId: number): Promise<{ status: string; task_id: number }> {
  return request<{ status: string; task_id: number }>(`/api/gantt/tasks/${taskId}/open-input`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

// --- 追加の検索対象（docs/search_sources_spec.md） ---

export async function fetchSearchSources(): Promise<SearchSourceListResponse> {
  return request<SearchSourceListResponse>("/api/search-sources");
}

export async function saveSearchSourceSelection(checked: string[], unchecked: string[]): Promise<{ last_checked: string[] }> {
  return request<{ last_checked: string[] }>("/api/search-sources/selection", {
    method: "PUT",
    body: JSON.stringify({ checked, unchecked }),
  });
}

export async function searchInSource(sourceId: string, query: string, limit = 20): Promise<SearchSourceSearchResponse> {
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  return request<SearchSourceSearchResponse>(`/api/search-sources/${encodeURIComponent(sourceId)}/search?${params.toString()}`);
}

export async function openInSource(sourceId: string, ref: string): Promise<SearchSourceDocument> {
  const params = new URLSearchParams({ ref });
  return request<SearchSourceDocument>(`/api/search-sources/${encodeURIComponent(sourceId)}/open?${params.toString()}`);
}
