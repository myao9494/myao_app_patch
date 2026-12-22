/**
 * バックエンドAPIクライアント
 * - ファイル検索（全文検索スニペット取得 + ファイル名検索フォールバック）
 * - ファイル内容の取得・更新
 * - 画像・SVGビューワー用URL生成
 * - 動的ホスト（Tailscale・ローカル）対応
 */
import { AppSettings, SearchResultItem, FileContentResponse } from '../types';
import { getApiBaseUrl } from '../utils/config';

/** ファイル名検索で入らないフォルダと拡張子（ファイルマネージャー本体の Live 検索と同じ） */
const NAME_SEARCH_IGNORE = 'node_modules,*.pyc,.venv,dist,build';

/** 検索APIを1つ呼び、応答のJSONを返す。失敗しても、もう片方の検索の結果は出せるよう空の応答にする */
async function fetchSearch(url: string, params: Record<string, string>, signal?: AbortSignal) {
  try {
    const res = await fetch(`${url}?${new URLSearchParams(params).toString()}`, { signal });
    if (res.ok) return await res.json();
  } catch (err) {
    if (!signal?.aborted) console.warn('Search failed or not available:', url, err);
  }
  return {};
}

/**
 * ファイル検索
 * - 全文検索（/api/fulltext-search。中身のキーワードとスニペット）とファイル名検索（/api/search）を同時に行い、
 *   結果を統合して重複を除く
 * - signal で中止した検索は、応答が届いていても結果を返さずに例外を投げる
 */
export async function searchFiles(
  query: string,
  settings: AppSettings,
  signal?: AbortSignal
): Promise<SearchResultItem[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const baseUrl = getApiBaseUrl(settings);
  const path = settings.basePath;
  const [contentData, nameData] = await Promise.all([
    // 深さ20階層まで再帰検索
    fetchSearch(`${baseUrl}/api/fulltext-search`, { search: trimmed, path, depth: '20', count: '100' }, signal),
    // depth=0 は階層の制限なし
    fetchSearch(`${baseUrl}/api/search`, { path, query: trimmed, depth: '0', ignore: NAME_SEARCH_IGNORE }, signal),
  ]);
  signal?.throwIfAborted();

  const results: SearchResultItem[] = [];
  const seenPaths = new Set<string>();

  for (const item of contentData.results ?? []) {
    if (seenPaths.has(item.path)) continue;
    seenPaths.add(item.path);
    results.push({
      name: item.name,
      path: item.path,
      is_directory: item.type === 'directory',
      size: item.size,
      modified: item.date_modified,
      snippet: item.snippet,
    });
  }

  for (const item of nameData.items ?? nameData.results ?? []) {
    const itemPath = item.path || item.full_path;
    if (!itemPath || seenPaths.has(itemPath)) continue;
    seenPaths.add(itemPath);
    results.push({
      name: item.name || itemPath.split('/').pop() || '',
      path: itemPath,
      is_directory: item.is_directory ?? (item.type === 'directory'),
      size: item.size,
      modified: item.modified,
    });
  }

  return results;
}

/**
 * ファイル内容を取得
 */
export async function fetchFileContent(
  filePath: string,
  settings: AppSettings
): Promise<FileContentResponse> {
  const baseUrl = getApiBaseUrl(settings);
  const params = new URLSearchParams({ path: filePath });

  const res = await fetch(`${baseUrl}/api/file-content?${params.toString()}`);
  if (!res.ok) {
    const errData = await res.json().catch(() => ({ detail: 'ファイルの取得に失敗しました' }));
    throw new Error(errData.detail || `HTTP ${res.status}`);
  }

  const data = await res.json();
  const name = filePath.split('/').pop() || '';
  const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() || '' : '';

  return {
    path: filePath,
    name,
    content: data.content ?? '',
    extension: ext,
    is_editable: !data.is_binary,
  };
}

/**
 * ファイル内容を更新・保存
 */
export async function saveFileContent(
  filePath: string,
  content: string,
  settings: AppSettings
): Promise<void> {
  const baseUrl = getApiBaseUrl(settings);

  const res = await fetch(`${baseUrl}/api/update-file`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      path: filePath,
      content,
    }),
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({ detail: 'ファイルの保存に失敗しました' }));
    throw new Error(errData.detail || `HTTP ${res.status}`);
  }
}

/**
 * 画像・SVG・Excalidraw図面の表示用URLを生成
 * - baseDir が指定されている場合、Obsidian Vault 相対パスや Vault ルートの探索のためにクエリパラメータとして付与
 */
export function getImageViewUrl(filePath: string, settings: AppSettings, baseDir?: string): string {
  const baseUrl = getApiBaseUrl(settings);
  let url = `${baseUrl}/api/view-image?path=${encodeURIComponent(filePath)}`;
  if (baseDir) {
    url += `&baseDir=${encodeURIComponent(baseDir)}`;
  }
  return url;
}

