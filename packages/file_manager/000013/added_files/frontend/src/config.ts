/**
 * アプリケーション設定
 * プラットフォーム依存の設定を管理
 * ツールバーの「ネットワークドライブ」ボタンの行き先はサーバーの OS で決める（getQuickDriveTarget）
 * バックエンドの/api/configから設定を取得
 * PWA配信時は同一オリジンのため空文字列を使用
 */

import {
  normalizeMarkdownOpenMode,
  normalizeTextFileOpenMode,
  type MarkdownOpenMode,
  type TextFileOpenMode,
} from "./utils/editorPreferences";

export const API_BASE_URL = "";

/**
 * バックエンドから取得した設定のキャッシュ
 */
/** サーバー（ファイルを実際に読む側）の OS */
export type ServerPlatform = "windows" | "mac" | "linux";

interface AppConfig {
  defaultBasePath: string;
  isWindows: boolean;
  platform: ServerPlatform;
  textFileOpenMode: TextFileOpenMode;
  markdownOpenMode: MarkdownOpenMode;
  apiTimeout: number;
  folderLatestModifiedMaxEntries: number;
  defaultTextFileExtension: string;
  pathMappings: Record<string, string>;
  loadedFromServer: boolean;
}

let configCache: AppConfig | null = null;
let configPromise: Promise<AppConfig> | null = null;

/**
 * バックエンドから設定を取得（キャッシュあり）
 */
export async function getConfig(): Promise<AppConfig> {
  if (configCache) {
    return configCache;
  }

  if (configPromise) {
    return configPromise;
  }

  configPromise = fetch(`${API_BASE_URL}/api/config`)
    .then((res) => {
      if (!res.ok) {
        throw new Error("設定の取得に失敗しました");
      }
      return res.json();
    })
    .then((data) => {
      configCache = {
        defaultBasePath: data.defaultBasePath,
        isWindows: data.isWindows,
        platform: normalizeServerPlatform(data.platform, data.isWindows === true),
        textFileOpenMode: normalizeTextFileOpenMode(data.textFileOpenMode),
        markdownOpenMode: normalizeMarkdownOpenMode(data.markdownOpenMode),
        apiTimeout: typeof data.apiTimeout === 'number' ? data.apiTimeout : 10,
        folderLatestModifiedMaxEntries: typeof data.folderLatestModifiedMaxEntries === 'number'
          ? data.folderLatestModifiedMaxEntries
          : 20_000,
        defaultTextFileExtension: typeof data.defaultTextFileExtension === 'string'
          ? data.defaultTextFileExtension
          : "txt",
        pathMappings: typeof data.pathMappings === 'object' && data.pathMappings !== null ? data.pathMappings : {},
        loadedFromServer: true,
      };
      return configCache;
    })
    .catch((err) => {
      console.error("設定取得エラー:", err);
      const fallback: AppConfig = {
        defaultBasePath: getFallbackPath(),
        isWindows: navigator.userAgent.toLowerCase().includes("win"),
        platform: guessPlatformFromBrowser(),
        textFileOpenMode: "web",
        markdownOpenMode: "web",
        apiTimeout: 10,
        folderLatestModifiedMaxEntries: 20_000,
        defaultTextFileExtension: "txt",
        pathMappings: {},
        loadedFromServer: false,
      };
      return fallback;
    })
    .finally(() => {
      // 一時的な接続失敗時は次回呼び出しで再取得できるようにする。
      configPromise = null;
    });

  return configPromise;
}

/**
 * エディタ設定をバックエンド設定ファイルへ保存する
 */
export async function saveEditorPreferences(
  textFileOpenMode: TextFileOpenMode,
  markdownOpenMode: MarkdownOpenMode,
  apiTimeout?: number,
  pathMappings?: Record<string, string>,
  folderLatestModifiedMaxEntries?: number,
  defaultTextFileExtension?: string,
): Promise<void> {
  const currentTimeout = apiTimeout ?? getApiTimeout();
  const currentMappings = pathMappings ?? getPathMappings();
  const currentFolderLatestModifiedMaxEntries = folderLatestModifiedMaxEntries
    ?? getFolderLatestModifiedMaxEntries();
  const currentDefaultTextFileExtension = defaultTextFileExtension ?? getDefaultTextFileExtension();
  const response = await fetch(`${API_BASE_URL}/api/config/preferences`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      textFileOpenMode,
      markdownOpenMode,
      apiTimeout: currentTimeout,
      folderLatestModifiedMaxEntries: currentFolderLatestModifiedMaxEntries,
      defaultTextFileExtension: currentDefaultTextFileExtension,
      pathMappings: currentMappings,
    }),
  });

  if (!response.ok) {
    throw new Error("設定の保存に失敗しました");
  }

  const data = await response.json();
  configCache = {
    defaultBasePath: configCache?.defaultBasePath ?? getFallbackPath(),
    isWindows: configCache?.isWindows ?? navigator.userAgent.toLowerCase().includes("win"),
    platform: configCache?.platform ?? guessPlatformFromBrowser(),
    textFileOpenMode: normalizeTextFileOpenMode(data.textFileOpenMode),
    markdownOpenMode: normalizeMarkdownOpenMode(data.markdownOpenMode),
    apiTimeout: typeof data.apiTimeout === 'number' ? data.apiTimeout : currentTimeout,
    folderLatestModifiedMaxEntries: typeof data.folderLatestModifiedMaxEntries === 'number'
      ? data.folderLatestModifiedMaxEntries
      : currentFolderLatestModifiedMaxEntries,
    defaultTextFileExtension: typeof data.defaultTextFileExtension === 'string'
      ? data.defaultTextFileExtension
      : currentDefaultTextFileExtension,
    pathMappings: typeof data.pathMappings === 'object' && data.pathMappings !== null ? data.pathMappings : currentMappings,
    loadedFromServer: true,
  };
}

/**
 * 現在のAPIタイムアウト値（秒）を取得
 */
export function getApiTimeout(): number {
  return configCache?.apiTimeout ?? 10;
}

/** フォルダ最新日時の再帰走査上限を取得 */
export function getFolderLatestModifiedMaxEntries(): number {
  return configCache?.folderLatestModifiedMaxEntries ?? 20_000;
}

/** テキストファイル作成ダイアログの既定拡張子を取得 */
export function getDefaultTextFileExtension(): string {
  return configCache?.defaultTextFileExtension ?? "txt";
}

/**
 * 現在のリンク置換マッピングを取得
 */
export function getPathMappings(): Record<string, string> {
  return configCache?.pathMappings ?? {};
}

/**
 * テスト用に設定キャッシュをリセットする（テスト専用）
 */
export function resetConfigCacheForTesting(): void {
  configCache = null;
  configPromise = null;
}

/**
 * フォールバック用のデフォルトパス
 */
function getFallbackPath(): string {
  const userAgent = window.navigator.userAgent.toLowerCase();
  if (userAgent.includes("win")) {
    return "C:\\Users";
  }
  return "/Users";
}

/**
 * 同期的にデフォルトパスを取得（キャッシュから）
 * 未取得の場合はフォールバック値を返す
 */
export function getDefaultBasePath(): string {
  return configCache?.defaultBasePath ?? getFallbackPath();
}

/**
 * プラットフォームを判定してネットワークドライブのパスを返す
 */
export function getNetworkDrivePath(): string {
  const userAgent = window.navigator.userAgent.toLowerCase();
  const isWindows = userAgent.includes("win");
  const isMac = userAgent.includes("mac");

  if (isWindows) {
    return import.meta.env.VITE_NETWORK_DRIVE_PATH_WINDOWS || "\\\\vnau12\\xxx\\yyy";
  } else if (isMac) {
    return import.meta.env.VITE_NETWORK_DRIVE_PATH_MAC || "/Volumes/mine_nas";
  } else {
    return import.meta.env.VITE_NETWORK_DRIVE_PATH_MAC || "/Volumes/mine_nas";
  }
}

/** バックエンドの platform を検証する（古いバックエンドで無いときは isWindows から決める） */
function normalizeServerPlatform(value: unknown, isWindows: boolean): ServerPlatform {
  if (value === "windows" || value === "mac" || value === "linux") return value;
  return isWindows ? "windows" : guessPlatformFromBrowser() === "mac" ? "mac" : "linux";
}

/** サーバーから設定を取れないときだけ使う、ブラウザの OS からの推測 */
function guessPlatformFromBrowser(): ServerPlatform {
  const userAgent = navigator.userAgent.toLowerCase();
  if (userAgent.includes("win")) return "windows";
  if (userAgent.includes("mac")) return "mac";
  return "linux";
}

/** サーバーの OS（設定の取得前はブラウザの OS から推測） */
export function getServerPlatform(): ServerPlatform {
  return configCache?.platform ?? guessPlatformFromBrowser();
}

/**
 * ツールバーの「ネットワークドライブ」ボタンの行き先（サーバーの OS で決める）
 * - Windows: ネットワークドライブ（VITE_NETWORK_DRIVE_PATH_WINDOWS。従来どおり）
 * - Mac: iCloud Drive（他の Mac とのデータ受け渡し用。場所と有無は /api/icloud-drive で確かめる）
 * - Linux: VITE_NETWORK_DRIVE_PATH_MAC（従来どおり）
 */
export type QuickDriveTarget = { kind: "network"; path: string } | { kind: "icloud" };

export function getQuickDriveTarget(platform: ServerPlatform): QuickDriveTarget {
  if (platform === "mac") return { kind: "icloud" };
  if (platform === "windows") {
    return { kind: "network", path: import.meta.env.VITE_NETWORK_DRIVE_PATH_WINDOWS || "\\\\vnau12\\xxx\\yyy" };
  }
  return { kind: "network", path: import.meta.env.VITE_NETWORK_DRIVE_PATH_MAC || "/Volumes/mine_nas" };
}

/**
 * ネットワークドライブの表示名
 */
export const NETWORK_DRIVE_LABEL = "NAS";

/**
 * 複合拡張子のリスト
 * これらに一致する末尾を持つファイルは、その部分全体を拡張子として扱う
 */
export const COMPOUND_EXTENSIONS = [
  ".excalidraw.md",
  ".excalidraw.svg",
  ".excalidraw.png",
  ".ipynb.json",
];
