/**
 * 図面ファイルの読み込み・自動保存・外部更新の取り込みを担うフック
 *
 * ■ 読み込み（ページ表示時に1回だけ）
 *   - URL の `?filepath=` があればバックエンドから読み込む。なければ localStorage を使う。
 *   - Excalidraw 以外のファイルが指定された場合は OS の既定アプリで開く。
 *   - Vault 内の .excalidraw は .excalidraw.md に変換し、元ファイルを backup/ へ移動する。
 *   - 読み込みに失敗したファイルは、空の図面で上書きしないよう保存を停止する。
 *
 * ■ 自動保存
 *   - 要素が変わってから 10 秒後に、内容が保存済みと異なれば保存する
 *     （10 秒以内の変更はまとめて 1 回で保存）。
 *   - タブが非表示になったときは、保存待ちの変更をすぐに保存する。
 *   - 手動保存（Ctrl/Cmd+S・保存ボタン）は内容が同じでも保存し、バックアップを強制する。
 *
 * ■ 同時編集（ファイルサーバー上の 1 ファイルを複数人が各自の localhost から編集する）
 *   - 画面を表示している間は 3 秒に 1 回、保存前には毎回、リビジョンと更新日時を確認する。
 *     リビジョンは保存のたびに変わる値で、SMB の更新日時キャッシュに左右されない。
 *   - ほかの人（Obsidian・別タブを含む）の更新があれば最新を読み込み、画面と要素単位でマージする
 *     （utils/sceneMerge.ts）。画面を置き換えないので、自分の未保存の編集や入力中の文字は消えない。
 *     取り込みは元に戻す（Undo）の履歴に入れず、通知も出さない。
 *   - 保存は削除済みの要素（isDeleted の印）も送る。バックエンドもロックの内側でディスクの最新と
 *     マージしてから書く（backend/scene_sync.py）。応答でほかの人の変更をマージしたと分かったら取り込む。
 *   - ほかの人が保存中（ロック）で保存できなければ、10 秒後に保存し直す。
 *
 * 保存・外部更新の確認は1つのキューで直列に実行する。
 * 自分の保存による更新日時の変化を「外部更新」と誤検知しないため。
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type {
  AppState,
  BinaryFileData,
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
} from '@excalidraw/excalidraw/types';
import type { NonDeletedExcalidrawElement } from '@excalidraw/excalidraw/element/types';

import initialData from '../initialData';
import {
  archiveFile,
  formatLoadFileError,
  getFileInfo,
  isLoadFileError,
  loadExcalidrawFile,
  saveExcalidrawFile,
  type ExcalidrawFileData,
  type LoadFileResponse,
} from '../utils/backendApi';
import { hydrateEmbeddedMarkdownFiles, resolveEmbeddedMarkdownSources } from '../utils/embeddedMarkdown';
import { fetchLibraryItems } from '../utils/libraryItems';
import { openPathWithFallback } from '../utils/linkHandler';
import {
  loadAppStateFromLocalStorage,
  loadBinaryFilesFromLocalStorage,
  loadElementsFromLocalStorage,
  saveAppStateToLocalStorage,
  saveBinaryFilesToLocalStorage,
  saveElementsToLocalStorage,
} from '../utils/localStorage';
import { getFilePathFromUrl, isExcalidrawFile } from '../utils/pathUtils';
import { resolvablePromise, type ResolvablePromise } from '../utils/resolvablePromise';
import { getEditingElementIds, mergeSceneElements, type MergeableElement } from '../utils/sceneMerge';
import { buildElementSummary, getSceneVersionKey, pickPersistedAppState } from '../utils/sceneSummary';

export const SAVE_DELAY_MS = 10000;
/** ほかの人の保存を確認する間隔（画面を表示している間） */
export const EXTERNAL_CHECK_INTERVAL_MS = 3000;

type WriteOutcome = 'saved' | 'unchanged' | 'failed' | 'locked';

export type Notify = (message: string, isError?: boolean) => void;

export interface UseFileSyncOptions {
  excalidrawAPI: ExcalidrawImperativeAPI | null;
  notify: Notify;
  /** Embedded Files の fileId → 実ファイルパス（読み込みのたびに更新する。右クリックメニュー用） */
  embeddedFilePathsRef: MutableRefObject<Record<string, string>>;
  /**
   * ファイルへ書く直前（書く内容が決まったとき。書き込みが失敗しても呼ぶ）に、書く内容を知らせる。
   * プラグインの控え（バックアップ）などに使う。待たず、ここで起きたエラーは保存を止めない
   */
  onBeforeWrite?: (filePath: string, data: ExcalidrawFileData) => void;
}

export interface UseFileSyncResult {
  /** 開いている図面のパス（localStorage モードでは null） */
  currentFilePath: string | null;
  /** Excalidraw の initialData に渡す Promise */
  initialDataPromise: ResolvablePromise<ExcalidrawInitialDataState | null>;
  /** Excalidraw の onChange に渡すハンドラー */
  handleChange: (elements: readonly { version: number; versionNonce: number }[]) => void;
  /** 手動保存（バックアップを強制） */
  saveNow: () => Promise<void>;
  /**
   * 10 秒の自動保存を待たずに、今の内容をすぐ保存する（保存待ちもまとめる。バックアップと通知は自動保存と同じ扱い）。
   * 書いたら true（内容が保存済みと同じなら書かずに false）
   */
  flushSave: () => Promise<boolean>;
}

const toSceneAppState = (appState: Partial<AppState> | undefined): Partial<AppState> => ({
  ...initialData.appState,
  ...(appState || {}),
  collaborators: (appState?.collaborators instanceof Map
    ? appState.collaborators
    : new Map(Object.entries((appState?.collaborators as any) || {}))) as AppState['collaborators'],
});

const emptyScene = (): ExcalidrawInitialDataState => ({
  ...initialData,
  elements: [],
  appState: initialData.appState,
  files: {},
});

const setUrlFilePath = (filePath: string, mode: 'push' | 'replace'): void => {
  const url = new URL(window.location.href);
  url.searchParams.set('filepath', filePath);
  if (mode === 'push') {
    window.history.pushState({}, '', url.toString());
  } else {
    window.history.replaceState({}, '', url.toString());
  }
};

/** 埋め込みMarkdownノートの元ファイルを特定し、表示用の files を用意する */
const prepareFiles = async (fileResult: LoadFileResponse) => {
  const embeddedFilePaths = await resolveEmbeddedMarkdownSources(
    fileResult.data,
    fileResult.embeddedFilePaths,
    fileResult.embeddedMarkdownCandidates,
  );
  const files = await hydrateEmbeddedMarkdownFiles(fileResult.data, embeddedFilePaths);
  return { files, embeddedFilePaths };
};

export const useFileSync = ({
  excalidrawAPI,
  notify,
  embeddedFilePathsRef,
  onBeforeWrite,
}: UseFileSyncOptions): UseFileSyncResult => {
  const [currentFilePath, setCurrentFilePathState] = useState<string | null>(null);
  const [filePathInitialized, setFilePathInitialized] = useState(false);

  // 非同期処理から常に最新値を参照するため ref でも保持する
  const apiRef = useRef(excalidrawAPI);
  apiRef.current = excalidrawAPI;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const onBeforeWriteRef = useRef(onBeforeWrite);
  onBeforeWriteRef.current = onBeforeWrite;

  const filePathRef = useRef<string | null>(null);
  const initialDataPromiseRef = useRef<ResolvablePromise<ExcalidrawInitialDataState | null>>();
  if (!initialDataPromiseRef.current) {
    initialDataPromiseRef.current = resolvablePromise<ExcalidrawInitialDataState | null>();
  }

  const loadStartedRef = useRef(false);
  /** 初期データの準備完了前（空のキャンバス）に保存しないためのフラグ */
  const sceneReadyRef = useRef(false);
  /** 読み込みに失敗したファイルを上書きしないよう、保存を止める理由 */
  const saveBlockedReasonRef = useRef<string | null>(null);
  /** ファイルに保存されている内容の要約（読み込み・保存・取り込みのたびに更新） */
  const savedSummaryRef = useRef('');
  /** 最後に読み込み・保存したときのファイル更新日時（外部更新検知の基準） */
  const lastFileModifiedRef = useRef(0);
  /** 最後に読み込み・保存したときのリビジョン（同時編集の外部更新検知の基準） */
  const lastRevisionRef = useRef('');
  const lastVersionKeyRef = useRef<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const performSaveRef = useRef<(forceBackup: boolean) => Promise<boolean>>(async () => false);
  const syncQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const pendingTasksRef = useRef(0);

  const setCurrentFilePath = useCallback((filePath: string | null) => {
    filePathRef.current = filePath;
    setCurrentFilePathState(filePath);
  }, []);

  /** 保存・外部更新確認を直列に実行する */
  const enqueue = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    pendingTasksRef.current += 1;
    const run = syncQueueRef.current.then(task, task);
    syncQueueRef.current = run
      .catch((error) => console.error('[Sync] task failed:', error))
      .finally(() => {
        pendingTasksRef.current -= 1;
      });
    return run;
  }, []);

  /** 保存待ちのタイマーを（なければ）セットする */
  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current === null) {
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void performSaveRef.current(false);
      }, SAVE_DELAY_MS);
    }
  }, []);

  /** ほかの人の保存を読み込み、画面と要素単位でマージする（画面は置き換えない） */
  const pullRemoteChanges = useCallback(async (filePath: string) => {
    const api = apiRef.current;
    if (!api) {
      return;
    }
    let fileResult: LoadFileResponse | null;
    try {
      fileResult = await loadExcalidrawFile(filePath);
    } catch (error) {
      notifyRef.current(
        isLoadFileError(error) ? formatLoadFileError(error) : '最新の内容の読み込みに失敗しました',
        true,
      );
      return;
    }
    if (!fileResult) {
      return;
    }

    const { files, embeddedFilePaths } = await prepareFiles(fileResult);
    embeddedFilePathsRef.current = embeddedFilePaths;
    const knownFiles = api.getFiles() || {};
    const newFiles = Object.values(files).filter(
      (file) => file?.dataURL && !knownFiles[file.id],
    ) as BinaryFileData[];
    if (newFiles.length > 0) {
      api.addFiles(newFiles);
    }

    const remoteElements = (fileResult.data.elements ?? []) as unknown as MergeableElement[];
    const merged = mergeSceneElements(
      api.getSceneElementsIncludingDeleted() as unknown as MergeableElement[],
      remoteElements,
      getEditingElementIds(api.getAppState() as any),
    );
    // ほかの人の変更は、自分の「元に戻す」の履歴に入れない
    api.updateScene({ elements: merged as any, captureUpdate: 'NEVER' });

    savedSummaryRef.current = buildElementSummary(
      remoteElements.filter((element) => !element.isDeleted) as unknown as NonDeletedExcalidrawElement[],
    );
    lastVersionKeyRef.current = getSceneVersionKey(merged);
    lastRevisionRef.current = fileResult.revision ?? '';
    if (fileResult.modified) {
      lastFileModifiedRef.current = fileResult.modified;
    }
  }, [embeddedFilePathsRef]);

  /** 現在のシーンをファイルへ書き込む。内容が保存済みと同じなら force 時以外はスキップ */
  const writeScene = useCallback(async (filePath: string, forceBackup: boolean): Promise<WriteOutcome> => {
    const api = apiRef.current;
    if (!api) {
      return 'failed';
    }
    const summary = buildElementSummary(api.getSceneElements() as NonDeletedExcalidrawElement[]);
    if (!forceBackup && summary === savedSummaryRef.current) {
      return 'unchanged';
    }

    const fileData: ExcalidrawFileData = {
      type: 'excalidraw',
      version: 2,
      source: 'https://excalidraw.com',
      // 同時編集では「送らない」は「知らない」の意味になるため、削除は isDeleted の印として送る
      elements: api.getSceneElementsIncludingDeleted() as ExcalidrawFileData['elements'],
      appState: pickPersistedAppState(api.getAppState()),
      files: api.getFiles() || {},
    };
    try {
      onBeforeWriteRef.current?.(filePath, fileData);
    } catch (error) {
      // 控えの失敗で、本来の保存を止めない
      console.error('[Sync] 保存の前の知らせでエラーが起きました（保存は続けます）', error);
    }
    const result = await saveExcalidrawFile(filePath, fileData, forceBackup);
    if (!result.success) {
      if (result.locked) {
        console.warn('[Sync] ほかの人が保存中のため、少し待って保存し直します');
        return 'locked';
      }
      notifyRef.current(result.message || 'ファイルの保存に失敗しました', true);
      return 'failed';
    }

    savedSummaryRef.current = summary;
    if (result.modified) {
      lastFileModifiedRef.current = result.modified;
    }
    if (result.revision !== undefined) {
      lastRevisionRef.current = result.revision;
    }
    if (result.mergedRemoteChanges) {
      await pullRemoteChanges(filePath);
    }
    return 'saved';
  }, [pullRemoteChanges]);

  /** リビジョンか更新日時が、前回の読み込み・保存から変わっていれば true */
  const detectExternalUpdate = useCallback(async (filePath: string): Promise<boolean> => {
    const fileInfo = await getFileInfo(filePath);
    if (!fileInfo?.exists) {
      return false;
    }
    const remoteModified = fileInfo.modified || 0;
    const revisionChanged = fileInfo.revision !== undefined && fileInfo.revision !== lastRevisionRef.current;
    if (revisionChanged || remoteModified > lastFileModifiedRef.current) {
      // 読み込みに失敗しても、同じ更新で何度も読み込み直さない
      lastFileModifiedRef.current = Math.max(lastFileModifiedRef.current, remoteModified);
      lastRevisionRef.current = fileInfo.revision ?? lastRevisionRef.current;
      return true;
    }
    return false;
  }, []);

  /** 保存（ほかの人の更新があれば先に取り込む）。保存した場合 true */
  const performSave = useCallback((forceBackup: boolean): Promise<boolean> => enqueue(async () => {
    const api = apiRef.current;
    if (!sceneReadyRef.current || !api) {
      return false;
    }
    if (saveBlockedReasonRef.current) {
      notifyRef.current(`読み込みに失敗したファイルのため保存していません。\n\n${saveBlockedReasonRef.current}`, true);
      return false;
    }

    const filePath = filePathRef.current;
    if (!filePath) {
      saveElementsToLocalStorage(api.getSceneElements() as NonDeletedExcalidrawElement[]);
      saveBinaryFilesToLocalStorage(api.getFiles());
      saveAppStateToLocalStorage(pickPersistedAppState(api.getAppState()));
      return true;
    }

    if (await detectExternalUpdate(filePath)) {
      await pullRemoteChanges(filePath);
    }
    const outcome = await writeScene(filePath, forceBackup);
    if (outcome === 'locked') {
      scheduleSave();
    }
    return outcome === 'saved';
  }), [detectExternalUpdate, enqueue, pullRemoteChanges, scheduleSave, writeScene]);
  performSaveRef.current = performSave;

  /** ほかの人の保存の確認（保存処理中はスキップ） */
  const checkExternalUpdate = useCallback(() => {
    const filePath = filePathRef.current;
    if (!filePath || !sceneReadyRef.current || saveBlockedReasonRef.current || pendingTasksRef.current > 0) {
      return;
    }
    void enqueue(async () => {
      if (await detectExternalUpdate(filePath)) {
        await pullRemoteChanges(filePath);
      }
    });
  }, [detectExternalUpdate, enqueue, pullRemoteChanges]);

  const handleChange = useCallback((elements: readonly { version: number; versionNonce: number }[]) => {
    if (!sceneReadyRef.current) {
      return;
    }

    if (filePathRef.current) {
      // スクロール・選択・ポインタ移動など、要素が変わらない onChange は無視する
      const versionKey = getSceneVersionKey(elements);
      if (versionKey === lastVersionKeyRef.current) {
        return;
      }
      lastVersionKeyRef.current = versionKey;
    }

    // 保存待ちのタイマーがあれば、その保存にまとめる
    scheduleSave();
  }, [scheduleSave]);

  const saveNow = useCallback(async () => {
    if (await performSave(true)) {
      notifyRef.current('保存しました');
    }
  }, [performSave]);

  const flushSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    return performSave(false);
  }, [performSave]);

  /** Vault内の .excalidraw を .excalidraw.md に変換し、元ファイルを backup/ へ移動する */
  const migrateToMarkdown = useCallback(async (excalidrawPath: string, fileData: ExcalidrawFileData) => {
    const markdownPath = `${excalidrawPath}.md`;
    console.log(`[Obsidian Compat] converting ${excalidrawPath} to ${markdownPath}`);
    const saveResult = await saveExcalidrawFile(markdownPath, fileData, true);
    if (!saveResult.success) {
      console.error('[Obsidian Compat] Failed to create .excalidraw.md', saveResult.message);
      return;
    }

    setCurrentFilePath(markdownPath);
    setUrlFilePath(markdownPath, 'push');
    if (saveResult.modified) {
      lastFileModifiedRef.current = saveResult.modified;
    }
    lastRevisionRef.current = saveResult.revision ?? lastRevisionRef.current;
    const archiveResult = await archiveFile(excalidrawPath);
    if (archiveResult.success) {
      console.log('[Obsidian Compat] Archived original file:', archiveResult.archivedPath);
    } else {
      console.warn('[Obsidian Compat] Failed to archive original file:', archiveResult.error);
    }
  }, [setCurrentFilePath]);

  /** ファイル（または localStorage）から初期シーンを用意する */
  const loadInitialScene = useCallback(async (filePath: string | null): Promise<ExcalidrawInitialDataState> => {
    if (!filePath) {
      const savedElements = loadElementsFromLocalStorage();
      const savedAppState = loadAppStateFromLocalStorage();
      savedSummaryRef.current = buildElementSummary(savedElements as NonDeletedExcalidrawElement[]);
      return {
        ...initialData,
        elements: savedElements,
        appState: savedAppState ? { ...initialData.appState, ...savedAppState } : initialData.appState,
        files: loadBinaryFilesFromLocalStorage(),
      };
    }

    try {
      const fileResult = await loadExcalidrawFile(filePath);
      if (!fileResult) {
        console.log('新規ファイルとして開始します:', filePath);
        savedSummaryRef.current = buildElementSummary([]);
        return emptyScene();
      }

      const { files, embeddedFilePaths } = await prepareFiles(fileResult);
      embeddedFilePathsRef.current = embeddedFilePaths;
      const elements = fileResult.data.elements ?? [];
      savedSummaryRef.current = buildElementSummary(elements);
      lastVersionKeyRef.current = getSceneVersionKey(elements);
      lastFileModifiedRef.current = fileResult.modified || 0;
      lastRevisionRef.current = fileResult.revision ?? '';

      let activePath = filePath;
      if (fileResult.resolvedPath && fileResult.resolvedPath !== filePath) {
        activePath = fileResult.resolvedPath;
        setCurrentFilePath(activePath);
        setUrlFilePath(activePath, 'replace');
      }

      if (fileResult.shouldMigrateToMarkdown) {
        await migrateToMarkdown(activePath, {
          ...fileResult.data,
          elements,
          files,
        });
      }

      return {
        ...initialData,
        elements,
        appState: toSceneAppState(fileResult.data.appState),
        files,
      };
    } catch (error) {
      const message = isLoadFileError(error) ? formatLoadFileError(error) : String(error);
      console.error('ファイルの読み込みに失敗しました:', error);
      saveBlockedReasonRef.current = message;
      notifyRef.current(
        `ファイルを読み込めませんでした。上書きを防ぐため、このタブでは保存しません。\n\n${message}`,
        true,
      );
      return emptyScene();
    }
  }, [embeddedFilePathsRef, migrateToMarkdown, setCurrentFilePath]);

  // URL の filepath を確認する。Excalidraw 以外のファイルは OS の既定アプリで開く。
  useEffect(() => {
    let disposed = false;
    const initializeFilePath = async () => {
      const filePath = getFilePathFromUrl();
      if (filePath && !isExcalidrawFile(filePath)) {
        // 通常の .md は、Front Matter の parsed マーカーをバックエンドで確認する
        const fileInfo = filePath.toLowerCase().endsWith('.md')
          ? await getFileInfo(filePath, { silent: true })
          : null;
        if (!fileInfo?.isExcalidraw) {
          if (!disposed) {
            setFilePathInitialized(true);
          }
          openPathWithFallback(filePath, window).catch((error) => {
            console.error('Failed to open non-Excalidraw file:', error);
            alert('ファイルを開けませんでした。ファイルが存在し、OSに対応アプリが設定されているか確認してください。');
          });
          return;
        }
      }
      if (!disposed) {
        setCurrentFilePath(filePath);
        setFilePathInitialized(true);
      }
    };
    void initializeFilePath();
    return () => {
      disposed = true;
    };
  }, [setCurrentFilePath]);

  // 初期シーンの読み込み（Excalidraw の initialData は1回しか受け付けないため1回だけ）
  useEffect(() => {
    if (!excalidrawAPI || !filePathInitialized || loadStartedRef.current) {
      return;
    }
    loadStartedRef.current = true;

    void (async () => {
      const scene = await loadInitialScene(filePathRef.current);
      const libraryItems = await fetchLibraryItems();
      if (libraryItems) {
        scene.libraryItems = libraryItems;
      }
      sceneReadyRef.current = true;
      initialDataPromiseRef.current!.resolve(scene);
    })();
  }, [excalidrawAPI, filePathInitialized, loadInitialScene]);

  // タブが非表示になったら、保存待ちの変更をすぐ保存する（タブを閉じる前の取りこぼし防止）。
  // 表示に戻ったら、すぐにほかの人の保存を確認する
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
          void performSave(false);
        }
      } else {
        checkExternalUpdate();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [checkExternalUpdate, performSave]);

  // 画面を表示している間は、編集していなくても定期的にほかの人の保存を取り込む
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        checkExternalUpdate();
      }
    }, EXTERNAL_CHECK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [checkExternalUpdate]);

  useEffect(() => () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  return {
    currentFilePath,
    initialDataPromise: initialDataPromiseRef.current,
    handleChange,
    saveNow,
    flushSave,
  };
};
