/**
 * メイン画面（ファイル差分・git差分・3D差分のタブ）。
 * ファイル差分: 画像A/Bを選択して /api/diff で比較し、しきい値の変更は /api/rediff で再計算する。
 * git差分: 変更ファイルを順に表示し、画像は /api/git/diff、テキストは /api/git/item で左右差分を取得する。
 *   各ファイルの履歴ボタンで、そのファイルのコミットごとの差分（/api/git/history）を同じビューアで順に見られる。
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleCheck,
  FolderGit2,
  Loader2,
  ScanSearch,
  X,
} from "lucide-react";
import { AppHeader } from "../components/AppHeader.jsx";
import { DiffInspector } from "../components/DiffInspector.jsx";
import { ImagePane } from "../components/ImagePane.jsx";
import { useAppSettings } from "../components/SettingsMenu.jsx";
import { ShortcutHelp, useShortcutHelp } from "../components/ShortcutHelp.jsx";
import { SourceCard } from "../components/SourceCard.jsx";
import { OnionControl, VIEWS, ViewerToolbar, isStackedView } from "../components/ViewerToolbar.jsx";
import { changeTypeLabel } from "../git/gitLabels.js";
import { GitSidebar } from "../git/GitSidebar.jsx";
import { TextDiffView } from "../git/TextDiffView.jsx";
import { useGitTextEditor } from "../git/useGitTextEditor.js";
import {
  gitFileTargets,
  gitHistorySteps,
  gitHistoryTargets,
  gitRevisionPath,
  initialHistoryIndex,
  isHistoricalStep,
  newSideTitle,
  oldSideTitle,
  revisionLabel,
} from "../git/gitHistory.js";
import { ErrorBoundary } from "../components/ErrorBoundary.jsx";
import { getJson, postForm, postJson } from "../lib/api.js";
import { downloadTextFile, imageFileFromClipboard, toDataUri } from "../lib/files.js";
import { externalFileData, externalResultIdFromLocation, gitPathFromLocation } from "../lib/location.js";
import {
  buildMemoPayload,
  gitImageMemoId,
  gitMemoKey,
  onMemoPayloadChanged,
  openDiffMemoTab,
  readMemoPayload,
  storeMemoPayload,
} from "../lib/memoStore.js";
import {
  GIT_FOLDER_HISTORY_STORAGE_KEY,
  GIT_TEXT_MEMO_STORAGE_KEY,
  loadGitFolderHistory,
  loadGitTextMemos,
  loadLastGitTarget,
  saveLastGitTarget,
  loadLastGitFolder,
  loadMarkdownIgnoreFormat,
  MARKDOWN_IGNORE_FORMAT_STORAGE_KEY,
  GIT_INCLUDE_LINKS_STORAGE_KEY,
  loadGitIncludeLinks,
  persistLocalStorage,
} from "../lib/storage.js";
import { hasOnlyFormatChanges, isTypingTarget, normalizeLineEndings } from "../lib/util.js";
import { effectiveMemoStageSize, normalizeReportOptions } from "../report/reportGeometry.js";
import { loadReviewedMap, saveReviewedMap, isFileReviewed, setFileReviewed } from "../lib/reviewProgress.js";
import { createLineComment, gitFileCommentCounts, loadLineCommentMap, saveLineCommentMap, threeAnnotationKey } from "../lib/reviewComments.js";
import { createPointNote, memoPins, normalizeMemoNotes, normalizeStickyNotes } from "../memo/memoModel.js";
import { ReportPreviewPage } from "../report/ReportPreviewPage.jsx";
import { collectReportEntries } from "../report/reportEntries.js";
import { anchorPayload, gitAnchorKey } from "../lib/anchorRegion.js";
import { loadCadViewComparison } from "../cad-view/cadViewDiff.js";
import { cadViewKey, cadViewTitleFromKey } from "../cad-view/cadViewModel.js";
import { buildStandaloneGitReport, gitReportFilename } from "../report/standaloneReport.js";

const ThreeDiffViewer = React.lazy(() =>
  import("../three-diff/ThreeDiffViewer.jsx").then((m) => ({ default: m.ThreeDiffViewer }))
);

const EXPORT_FETCH_CONCURRENCY = Math.max(2, Math.min(4, Math.floor((navigator.hardwareConcurrency || 4) / 2)));

const TAB_TOGGLE_VIEWS = ["aligned", "overlay"];

const INSPECTOR_OPEN_STORAGE_KEY = "visual-diff-inspector-open";
const ACTIVE_TAB_STORAGE_KEY = "visual-diff-active-tab";

// 前回開いていたモード（ファイル差分 / Git差分 / 3D差分）で開く。URLで指定された場合はそちらを優先する。
function loadActiveTab() {
  try {
    const stored = JSON.parse(localStorage.getItem(ACTIVE_TAB_STORAGE_KEY) || "null");
    return ["files", "git", "3d"].includes(stored) ? stored : "files";
  } catch {
    return "files";
  }
}

// 保存された設定がなければ、狭い画面（右パネルが画像に重なる幅）では閉じた状態で始める
function loadInspectorOpen() {
  try {
    const stored = localStorage.getItem(INSPECTOR_OPEN_STORAGE_KEY);
    if (stored !== null) return stored !== "false";
  } catch {
    // localStorage が使えない場合は画面幅で決める
  }
  return window.innerWidth > 900;
}

function sameRect(a, b) {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/**
 * Git画像の画像メモのパス部分。Markdown内のExcalidraw図・3D表示は本文テキストのメモと別物なので「<path>#<表示>」にし、
 * 履歴の過去の段は「パス@コミット」にして、作業ツリーのメモ（HTML出力に入る）と混ぜない。
 */
function gitImageMemoPath(file, view) {
  const memoPath = gitRevisionPath(file);
  return view === "excalidraw" || cadViewKey(view) !== null ? `${memoPath}#${view}` : memoPath;
}

export function App() {
  const [helpOpen, setHelpOpen] = useShortcutHelp();
  const settings = useAppSettings();
  const { textExtensions, displayScale, obsidianReportFolder } = settings;
  const [activeTab, setActiveTab] = useState(loadActiveTab);
  const [left, setLeft] = useState(null);
  const [right, setRight] = useState(null);
  // ファイル差分の画像メモのID。同じ比較なら同じメモを開き直す（以前は開くたびに新しいメモになっていた）
  const [fileMemoId, setFileMemoId] = useState(null);
  // 表示中の画像の画像メモ（差分メモ画面で付けたメモ・付箋）。差分の上のピンと右パネルの一覧に使う
  const [currentImageMemo, setCurrentImageMemo] = useState(null);
  const [activePinId, setActivePinId] = useState(null);
  // 差分の上をクリックしてコメントを付けるモード（C キー）と、入力中のコメントの位置 { x, y, side }
  const [commentMode, setCommentMode] = useState(false);
  const [pinDraft, setPinDraft] = useState(null);
  // 変更一覧の各ファイルのコメント件数（バッジ）
  const [gitCommentCounts, setGitCommentCounts] = useState({});
  // 別タブ（差分メモ）から戻ったとき・3D注記を変えたときに、メモと件数を読み直すための合図
  const [memoRefreshTick, setMemoRefreshTick] = useState(0);
  // 変更箇所・コメントへ移動するときのスクロール先（倍率を変えた描画のあとで動かす）
  const [scrollTarget, setScrollTarget] = useState(null);
  const [pageA, setPageA] = useState(0);
  const [pageB, setPageB] = useState(0);
  const [category, setCategory] = useState("汎用");
  const [diffThreshold, setDiffThreshold] = useState(0.1);
  const [view, setView] = useState("overlay");
  // 重ねる表示（スライダー・重ね合わせ）の境界線の位置と、上に重ねる補正B の濃さ（0〜1）
  const [sliderPosition, setSliderPosition] = useState(0.5);
  const [onionOpacity, setOnionOpacity] = useState(0.5);
  const [zoom, setZoom] = useState(1);
  const [anchorRegion, setAnchorRegion] = useState(null);
  const [anchorRegionB, setAnchorRegionB] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [activeSide, setActiveSide] = useState("left");
  const [gitFolder, setGitFolder] = useState(loadLastGitFolder);
  const gitAutoLoadedRef = useRef(false);
  const [gitFolderHistory, setGitFolderHistory] = useState(loadGitFolderHistory);
  const [gitInfo, setGitInfo] = useState(null);
  const [gitIndex, setGitIndex] = useState(0);
  const [gitResult, setGitResult] = useState(null);
  const [gitItem, setGitItem] = useState(null);
  // ファイルの履歴（{ file, steps, limit }）。開いている間は、一覧の代わりにその段（コミット）を順に見る
  const [gitHistory, setGitHistory] = useState(null);
  const [gitAnchors, setGitAnchors] = useState({}); // ファイルごとの位置合わせの範囲。一覧を読み直すと座標が保証できないので捨てる
  const [gitTextMemos, setGitTextMemos] = useState(loadGitTextMemos);
  // テキストの行コメント { gitMemoKey: [コメント] }（lib/reviewComments.js）
  const [gitLineComments, setGitLineComments] = useState(loadLineCommentMap);
  // ファイルごとの「確認済み」（lib/reviewProgress.js）
  const [gitReviewedMap, setGitReviewedMap] = useState(loadReviewedMap);
  const [ignoreMarkdownFormat, setIgnoreMarkdownFormat] = useState(loadMarkdownIgnoreFormat);
  // Markdown を指定したとき、リンク先のファイルも一覧に含めるか（チェックボックス。localStorage に保存）
  const [gitIncludeLinks, setGitIncludeLinks] = useState(loadGitIncludeLinks);
  // 書式だけの違いしかないと分かったファイル（開いたファイルだけ判定する。一覧の取得では全ファイルの差分を作らない）
  const [formatOnlyPaths, setFormatOnlyPaths] = useState([]);
  const [gitExportExcluded, setGitExportExcluded] = useState([]);
  const [exportBusy, setExportBusy] = useState(false);
  // コミット対象は、一覧を読み込むたびに全件を選んだ状態にする（HTML出力と同じ。外したいファイルだけチェックを外す）。
  const [gitCommitSelected, setGitCommitSelected] = useState([]);
  const [gitCommitMessage, setGitCommitMessage] = useState("");
  const [gitPushAfterCommit, setGitPushAfterCommit] = useState(false);
  const [commitBusy, setCommitBusy] = useState(false);
  const [exportNotice, setExportNotice] = useState("");
  const [focusedRect, setFocusedRect] = useState(null);
  const [pickingAnchor, setPickingAnchor] = useState(null); // null / "a" / "b"（どちらの画像で範囲を囲むか）
  const [inspectorOpen, setInspectorOpen] = useState(loadInspectorOpen);
  const [reportPreview, setReportPreview] = useState(null);
  const [gitBusy, setGitBusy] = useState(false);
  const [gitError, setGitError] = useState("");
  const requestIdRef = useRef(0);
  const gitRequestIdRef = useRef(0);
  const previewRequestIdRef = useRef({ left: 0, right: 0 });
  const canvasRefs = useRef({ left: null, right: null });
  // 画像を開いたときに、全体が収まる倍率で始めるか（自分で拡大・縮小したら、その倍率をファイルを変えても保つ）
  const autoFitRef = useRef(true);
  const pendingAutoFitRef = useRef(false);
  const syncingCanvasScrollRef = useRef(false);
  const reportPreviewRestoreRef = useRef(false);

  useEffect(() => {
    if (!reportPreview) return undefined;
    const timer = window.setTimeout(() => {
      reportPreview.forEach((entry) => {
        if (!entry.memoId || !entry.imageMemo) return;
        storeMemoPayload(entry.memoId, {
          ...entry.imageMemo,
          reportOptions: normalizeReportOptions(entry.reportOptions),
        }).catch(() => setGitError("HTMLプレビュー設定を保存できませんでした"));
      });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [reportPreview]);

  useEffect(() => {
    if (!reportPreview) return undefined;
    const leavePreviewWhenRouteChanges = () => {
      if (!window.location.hash.startsWith("#report-preview")) setReportPreview(null);
    };
    window.addEventListener("hashchange", leavePreviewWhenRouteChanges);
    window.addEventListener("popstate", leavePreviewWhenRouteChanges);
    return () => {
      window.removeEventListener("hashchange", leavePreviewWhenRouteChanges);
      window.removeEventListener("popstate", leavePreviewWhenRouteChanges);
    };
  }, [reportPreview]);

  useEffect(() => {
    if (!reportPreview) return undefined;
    async function refreshMemoEdits() {
      if (document.visibilityState !== "visible") return;
      const refreshed = await Promise.all(reportPreview.map(async (entry) => {
        if (!entry.memoId) return entry;
        const stored = await readMemoPayload(entry.memoId);
        return stored ? { ...entry, imageMemo: stored, reportOptions: normalizeReportOptions(stored.reportOptions ?? entry.reportOptions) } : entry;
      }));
      setReportPreview(refreshed);
    }
    window.addEventListener("focus", refreshMemoEdits);
    document.addEventListener("visibilitychange", refreshMemoEdits);
    return () => {
      window.removeEventListener("focus", refreshMemoEdits);
      document.removeEventListener("visibilitychange", refreshMemoEdits);
    };
  }, [reportPreview]);

  const canCompare = Boolean(left?.file instanceof File && right?.file instanceof File);
  const comparableGitFiles = useMemo(() => (gitInfo?.files ?? []).filter((file) => file.comparable), [gitInfo]);
  const fileGitTargets = useMemo(() => comparableGitFiles.flatMap(gitFileTargets), [comparableGitFiles]);
  const historyGitTargets = useMemo(() => (gitHistory ? gitHistoryTargets(gitHistory.steps) : null), [gitHistory]);
  const gitTargets = historyGitTargets ?? fileGitTargets;
  const exportableGitFiles = useMemo(
    () => comparableGitFiles.filter((file) => !gitExportExcluded.includes(file.path)),
    [comparableGitFiles, gitExportExcluded],
  );
  const currentGitTarget = gitTargets[gitIndex] ?? null;
  const currentGitFile = currentGitTarget?.file ?? null;
  const currentGitView = currentGitTarget?.mode ?? null;
  const gitTextMode = activeTab === "git" && currentGitFile?.kind === "text" && currentGitView === "text";
  const currentCadView = cadViewKey(currentGitView);
  const gitImageMode = activeTab === "git" && (currentGitFile?.kind === "image" || currentGitView === "excalidraw" || currentCadView !== null);
  const git3dMode = activeTab === "git" && (currentGitFile?.kind === "3d" || currentGitView === "3d");
  // 履歴で過去のコミットを表示中は読み取り専用（編集・1行復元・メモ・範囲の保存先が作業ツリーと別になるため）
  const gitHistorical = activeTab === "git" && isHistoricalStep(currentGitFile);
  // 表示中のファイルの、変更一覧（作業ツリー）での項目。確認済みの対象
  const currentListFile = activeTab === "git" && currentGitFile ? comparableGitFiles.find((file) => file.path === currentGitFile.path) ?? null : null;
  const currentTextMemoKey = currentGitFile && gitInfo ? gitMemoKey(gitInfo.repo_root, currentGitFile.path) : "";
  const currentTextMemo = currentTextMemoKey ? gitTextMemos[currentTextMemoKey] ?? "" : "";
  // Git差分は「リポジトリ＋パス（＋表示）」で決まるID、ファイル差分は比較ごとのID
  const currentImageMemoId = activeTab === "git"
    ? (gitImageMode && currentGitFile && gitInfo ? gitImageMemoId(gitInfo.repo_root, gitImageMemoPath(currentGitFile, currentGitView)) : null)
    : fileMemoId;
  const textEditor = useGitTextEditor({
    enabled: gitTextMode && !gitHistorical,
    file: currentGitFile,
    info: gitInfo,
    folder: gitFolder,
    textExtensions,
    ignoreFormat: ignoreMarkdownFormat,
    item: gitItem,
    setItem: setGitItem,
    onError: setGitError,
    onNotice: setExportNotice,
  });
  // キー操作のハンドラーは古い描画の値を持つことがあるため、未保存の判定は参照から読む
  const textDirtyRef = useRef(false);
  textDirtyRef.current = textEditor.dirty;
  const activeResult = activeTab === "git" ? gitResult : result;
  const currentAnchorKey = currentGitFile ? gitAnchorKey(gitRevisionPath(currentGitFile), currentGitView) : null;
  const activeAnchor = activeTab === "git"
    ? gitAnchors[currentAnchorKey] ?? null
    : anchorRegion ? { region: anchorRegion, regionB: anchorRegionB } : null;
  const showingRawImages = !activeResult || view === "original"; // 範囲は元画像の座標なので、元画像の表示中だけ扱う
  const leftPreviewImage = left?.preview ? toDataUri(left.preview) : null;
  const rightPreviewImage = right?.preview ? toDataUri(right.preview) : null;
  const rightImage = useMemo(() => {
    if (!activeResult) return null;
    if (view === "original") return toDataUri(activeResult.image_b_original ?? activeResult.image_b_aligned);
    if (view === "aligned") return toDataUri(activeResult.image_b_aligned);
    if (view === "mask") return toDataUri(activeResult.mask);
    return toDataUri(activeResult.overlay);
  }, [activeResult, view]);
  const leftImage = useMemo(() => {
    if (!activeResult) return activeTab === "git" ? (gitItem?.image_head ? toDataUri(gitItem.image_head) : null) : leftPreviewImage;
    if (view === "original") return toDataUri(activeResult.image_a_original ?? activeResult.image_a);
    return toDataUri(activeResult.image_a);
  }, [activeResult, activeTab, gitItem, leftPreviewImage, view]);
  // 重ねる表示は比較結果があるときだけ。A と補正B は位置合わせ後の同じ大きさの画像なので、そのまま重なる
  const stackedView = Boolean(activeResult) && isStackedView(view);
  const stackImage = useMemo(
    () => (stackedView ? toDataUri(activeResult.image_b_aligned) : null),
    [stackedView, activeResult],
  );
  // 画像メモのピン（画像に対する %）。メモの画像は補正後の A と同じ大きさなので、比較結果の大きさで換算する
  const imagePins = useMemo(() => {
    if (!activeResult || !currentImageMemo) return [];
    return memoPins(
      normalizeMemoNotes(currentImageMemo.notes),
      normalizeStickyNotes(currentImageMemo.stickies),
      { width: activeResult.width, height: activeResult.height },
      effectiveMemoStageSize(currentImageMemo),
    );
  }, [activeResult, currentImageMemo]);
  // 元画像は位置合わせ前の座標なので、ピンは出さない（変更箇所の強調枠と同じ）
  const visiblePins = view === "original" ? [] : imagePins;
  const rightPaneTitle = activeResult
    ? view === "original"
      ? "B 元画像"
      : view === "overlay"
      ? "差分オーバーレイ"
      : view === "mask"
        ? "差分マスク"
        : "B 補正済み"
    : activeTab === "git" ? newSideTitle(currentGitFile) : "B 比較対象";

  function invalidateComparison() {
    requestIdRef.current += 1;
    setResult(null);
    setBusy(false);
  }

  useEffect(() => {
    setPickingAnchor(null);
  }, [activeTab, currentAnchorKey]);

  useEffect(() => {
    if (!showingRawImages) setPickingAnchor(null);
  }, [showingRawImages]);

  async function loadFile(side, file, attachment = null) {
    if (!file.size) {
      setError(`${file.name} は空のファイルか、フォルダーです。画像やPDFのファイルを指定してください。`);
      return;
    }
    setError("");
    invalidateComparison();
    if (side === "left") {
      setAnchorRegion(null);
      setAnchorRegionB(null);
      setPickingAnchor(null);
    } else {
      setAnchorRegionB(null);
    }
    const form = new FormData();
    form.append("file", file);
    try {
      const metadata = await postForm("/analyze", form);
      const payload = { file, metadata, attachment };
      if (side === "left") {
        setLeft(payload);
        setPageA(0);
        setActiveSide("right");
      } else {
        setRight(payload);
        setPageB(0);
        setActiveSide("left");
      }
      await loadPreview(side, file, 0);
    } catch (err) {
      setError(err.message);
    }
  }

  async function loadPreview(side, file, page) {
    const nextId = previewRequestIdRef.current[side] + 1;
    previewRequestIdRef.current = { ...previewRequestIdRef.current, [side]: nextId };
    const form = new FormData();
    form.append("file", file);
    form.append("page", String(page));
    try {
      const converted = await postForm("/convert", form);
      if (previewRequestIdRef.current[side] !== nextId) return;
      const applyPreview = (current) =>
        current?.file === file ? { ...current, preview: converted.image, regions: converted.regions ?? [] } : current;
      if (side === "left") {
        setLeft(applyPreview);
      } else {
        setRight(applyPreview);
      }
    } catch (err) {
      if (previewRequestIdRef.current[side] === nextId) {
        setError(err.message);
      }
    }
  }

  function selectPage(side, nextPage) {
    invalidateComparison();
    if (side === "left") {
      setAnchorRegion(null);
      setAnchorRegionB(null);
      setPickingAnchor(null);
      setPageA(nextPage);
      if (left?.file) loadPreview("left", left.file, nextPage);
    } else {
      setAnchorRegionB(null);
      setPageB(nextPage);
      if (right?.file) loadPreview("right", right.file, nextPage);
    }
  }

  async function pasteImage(side, event) {
    setActiveSide(side);
    const file = imageFileFromClipboard(event.clipboardData);
    if (!file) return;
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      const attachment = await postForm("/attachments", form);
      await loadFile(side, file, attachment);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  // ドロップ領域の外にファイルを落としても、ブラウザがそのファイルを開いて画面を離れないようにする
  useEffect(() => {
    const preventFileNavigation = (event) => {
      if (event.dataTransfer?.types?.includes("Files")) event.preventDefault();
    };
    window.addEventListener("dragover", preventFileNavigation);
    window.addEventListener("drop", preventFileNavigation);
    return () => {
      window.removeEventListener("dragover", preventFileNavigation);
      window.removeEventListener("drop", preventFileNavigation);
    };
  }, []);

  // ファイル差分では、どこで Ctrl/Cmd+V しても選択中の側（A / B）へ画像を貼り付ける
  useEffect(() => {
    if (activeTab !== "files") return undefined;
    const pasteAnywhere = (event) => {
      if (event.defaultPrevented || isTypingTarget(event.target)) return;
      pasteImage(activeSide, event);
    };
    window.addEventListener("paste", pasteAnywhere);
    return () => window.removeEventListener("paste", pasteAnywhere);
  }, [activeTab, activeSide]);

  useEffect(() => {
    const resultId = externalResultIdFromLocation();
    if (!resultId) return;
    setActiveTab("files");
    setBusy(true);
    setError("");
    getJson(`/diff/${encodeURIComponent(resultId)}?diff_threshold=${encodeURIComponent(diffThreshold)}`)
      .then((cachedResult) => {
        setResult(cachedResult);
        setLeft(externalFileData("A", cachedResult));
        setRight(externalFileData("B", cachedResult));
        setPageA(cachedResult.page_a ?? 0);
        setPageB(cachedResult.page_b ?? 0);
        setCategory(cachedResult.category ?? "汎用");
        setView("overlay");
      })
      .catch((err) => {
        setError(err.status === 404 ? "比較結果の保存期間が過ぎました。画像を選んでもう一度比較してください。" : err.message);
      })
      .finally(() => {
        setBusy(false);
      });
  }, []);

  useEffect(() => {
    if (activeTab === "files" && (!result || (!canCompare && result.alignment?.method !== "cached") || result.diff_threshold === diffThreshold)) return undefined;
    if (activeTab === "git" && (!gitResult || gitResult.diff_threshold === diffThreshold)) return undefined;
    const timer = window.setTimeout(() => {
      rethreshold(diffThreshold, activeTab);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [diffThreshold, result, gitResult, canCompare, activeTab]);

  useEffect(() => {
    function handleGitKeys(event) {
      if (activeTab !== "git" || isTypingTarget(event.target)) return;
      // 履歴はサイドバーに縦（上が古い）に並ぶので、↑ / ↓ でコミットを移動する（← / → も同じ動きのまま使える）
      const previous = event.key === "ArrowLeft" || (gitHistory && event.key === "ArrowUp");
      const next = event.key === "ArrowRight" || (gitHistory && event.key === "ArrowDown");
      if (previous) {
        event.preventDefault();
        selectGitIndex(gitIndex - 1);
      }
      if (next) {
        event.preventDefault();
        selectGitIndex(gitIndex + 1);
      }
      // V: 表示中のファイルの確認済みを切り替える。Shift+V: 確認済みにして次の未確認へ（変更一覧のときだけ。履歴の段は対象外）
      if (event.key.toLowerCase() === "v" && !event.ctrlKey && !event.metaKey && !event.altKey && !gitHistory && currentGitFile) {
        const file = comparableGitFiles.find((item) => item.path === currentGitFile.path);
        if (file) {
          event.preventDefault();
          if (event.shiftKey) markReviewedAndNext();
          else toggleReviewed(file);
        }
      }
    }
    window.addEventListener("keydown", handleGitKeys);
    return () => window.removeEventListener("keydown", handleGitKeys);
  }, [activeTab, gitIndex, gitTargets, gitHistory, currentGitFile, comparableGitFiles, gitInfo, gitReviewedMap]);

  // 結果が変わったら（再比較・しきい値変更・ファイル切り替え）、強調中の変更箇所は解除する
  useEffect(() => {
    setFocusedRect(null);
    setActivePinId(null);
    setPinDraft(null);
    if (!activeResult) setCommentMode(false);
  }, [activeResult]);

  // 元画像は位置合わせ前の座標なのでコメントを付けない（ピンも出さない）
  useEffect(() => {
    if (view === "original") {
      setCommentMode(false);
      setPinDraft(null);
    }
  }, [view]);

  useEffect(() => {
    if (!scrollTarget || !activeResult) return;
    const { rect, zoom: targetZoom } = scrollTarget;
    const imageWidth = activeResult.width || 1;
    const imageHeight = activeResult.height || 1;
    ["left", "right"].forEach((side) => {
      const canvas = canvasRefs.current[side];
      if (!canvas) return;
      const scale = (canvas.clientWidth * targetZoom) / imageWidth;
      canvas.scrollTo({
        left: (rect.x + rect.width / 2) * scale - canvas.clientWidth / 2,
        top: Math.min(imageHeight, rect.y + rect.height / 2) * scale - canvas.clientHeight / 2,
        // 滑らかなスクロールは左右の同期（syncCanvasScroll）が途中の位置で打ち消し合うので、一度に動かす
        behavior: "auto",
      });
    });
  }, [scrollTarget]);

  // 比べる画像を変えたら、ファイル差分の画像メモは別の比較のものになる
  useEffect(() => {
    setFileMemoId(null);
  }, [left?.file, right?.file]);

  // 差分メモは別タブで編集するので、このタブへ戻ったとき（フォーカス・表示）にメモと件数を読み直す
  useEffect(() => {
    function refresh() {
      if (document.visibilityState === "visible") setMemoRefreshTick((tick) => tick + 1);
    }
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    // 差分メモ画面（別タブ）で保存されたら、ピン・右パネル・一覧の件数をその場で更新する。
    // メモをドラッグしている間は保存が続くので、知らせが止んでから 250ms 後にまとめて読み直す
    let timer = null;
    const stopListening = onMemoPayloadChanged(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setMemoRefreshTick((tick) => tick + 1), 250);
    });
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.clearTimeout(timer);
      stopListening();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!currentImageMemoId) {
      setCurrentImageMemo(null);
      return undefined;
    }
    readMemoPayload(currentImageMemoId)
      .then((payload) => { if (!cancelled) setCurrentImageMemo(payload); })
      .catch(() => { if (!cancelled) setCurrentImageMemo(null); });
    return () => { cancelled = true; };
  }, [currentImageMemoId, memoRefreshTick]);

  // 変更一覧のバッジ。履歴の表示中は一覧がコミットの段になるので数えない
  useEffect(() => {
    let cancelled = false;
    if (!gitInfo || gitHistory) {
      setGitCommentCounts({});
      return undefined;
    }
    gitFileCommentCounts({ repoRoot: gitInfo.repo_root, files: comparableGitFiles, textMemos: gitTextMemos, lineComments: gitLineComments, readMemo: readMemoPayload })
      .then((counts) => { if (!cancelled) setGitCommentCounts(counts); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [gitInfo, gitHistory, comparableGitFiles, gitTextMemos, gitLineComments, memoRefreshTick]);

  useEffect(() => {
    function handleViewerKeys(event) {
      if (activeTab === "3d" || gitTextMode || isTypingTarget(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
      const viewByKey = VIEWS.find((item) => item.key === event.key);
      const rects = activeResult?.diff_rects ?? [];
      if (viewByKey && activeResult) {
        event.preventDefault();
        setView(viewByKey.id);
      } else if ((event.key === "]" || event.key === "[") && rects.length) {
        // 変更箇所を順に移動する（] = 次、[ = 前）
        event.preventDefault();
        const current = focusedRect ? rects.findIndex((rect) => sameRect(rect, focusedRect)) : -1;
        const next = event.key === "]" ? (current + 1) % rects.length : (current <= 0 ? rects.length - 1 : current - 1);
        focusDiffRect(rects[next]);
      } else if (event.key === "Escape" && pinDraft) {
        setPinDraft(null);
      } else if (event.key === "Escape" && commentMode) {
        setCommentMode(false);
      } else if (event.key.toLowerCase() === "c" && activeResult) {
        event.preventDefault();
        toggleCommentMode();
      } else if (event.key === "Escape" && pickingAnchor) {
        setPickingAnchor(null);
      } else if (event.key === "Escape" && (focusedRect || activePinId)) {
        setFocusedRect(null);
        setActivePinId(null);
      } else if (event.key.toLowerCase() === "i") {
        event.preventDefault();
        setInspectorOpen((open) => !open);
      } else if (event.key.toLowerCase() === "f") {
        event.preventDefault();
        fitWholeImage();
      } else if (event.key.toLowerCase() === "w") {
        event.preventDefault();
        autoFitRef.current = true;
        setZoom(1);
      }
    }
    window.addEventListener("keydown", handleViewerKeys);
    return () => window.removeEventListener("keydown", handleViewerKeys);
  }, [activeTab, gitTextMode, activeResult, focusedRect, activePinId, pickingAnchor, zoom, view, pinDraft, commentMode]);

  useEffect(() => {
    function handleResultViewKeys(event) {
      if (!activeResult || isTypingTarget(event.target) || event.key !== "Tab") return;
      event.preventDefault();
      setView((currentView) => {
        const currentIndex = TAB_TOGGLE_VIEWS.indexOf(currentView);
        if (event.shiftKey) {
          return currentIndex === 0 ? TAB_TOGGLE_VIEWS[1] : TAB_TOGGLE_VIEWS[0];
        }
        return currentIndex === 1 ? TAB_TOGGLE_VIEWS[0] : TAB_TOGGLE_VIEWS[1];
      });
    }
    window.addEventListener("keydown", handleResultViewKeys);
    return () => window.removeEventListener("keydown", handleResultViewKeys);
  }, [activeResult]);

  useEffect(() => {
    // ?git_path=（フォルダー・ファイル・Markdown）か ?markdown_path= で開かれたら、Git差分でそのパスを読み込む
    const gitPath = gitPathFromLocation();
    if (!gitPath) return;
    setActiveTab("git");
    setGitFolder(gitPath);
    gitAutoLoadedRef.current = true;
    loadGitImages(gitPath);
  }, []);

  // 前回のフォルダーが残っていれば、Git差分を開いたときに1回だけ自動で読み込む（空の画面で押し直させない）
  useEffect(() => {
    if (activeTab !== "git" || gitAutoLoadedRef.current || gitInfo || !gitFolder.trim()) return;
    gitAutoLoadedRef.current = true;
    loadGitImages();
  }, [activeTab]);

  // 未保存の編集があるときは、タブを閉じる・再読み込みする前にブラウザーの確認を出す
  useEffect(() => {
    if (!textEditor.dirty) return undefined;
    const warnBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [textEditor.dirty]);

  // 対象拡張子を変えたら、表示中のGit一覧を新しい拡張子で読み直す（空の一覧のまま押し直させない）
  const gitExtensionsRef = useRef(textExtensions.join());
  useEffect(() => {
    const extensionsKey = textExtensions.join();
    if (extensionsKey === gitExtensionsRef.current) return;
    gitExtensionsRef.current = extensionsKey;
    if (gitInfo) loadGitImages();
  }, [textExtensions]);

  useEffect(() => {
    if (
      !window.location.hash.startsWith("#report-preview")
      || reportPreview
      || reportPreviewRestoreRef.current
      || !gitInfo
      || gitBusy
      || exportBusy
    ) return;
    reportPreviewRestoreRef.current = true;
    exportGitHtml();
  }, [gitInfo, gitBusy, exportBusy, reportPreview]);

  useEffect(() => {
    persistLocalStorage(GIT_FOLDER_HISTORY_STORAGE_KEY, gitFolderHistory);
  }, [gitFolderHistory]);

  useEffect(() => {
    persistLocalStorage(GIT_TEXT_MEMO_STORAGE_KEY, gitTextMemos);
  }, [gitTextMemos]);

  useEffect(() => {
    saveLineCommentMap(gitLineComments);
  }, [gitLineComments]);

  useEffect(() => {
    saveReviewedMap(gitReviewedMap);
  }, [gitReviewedMap]);

  // 見ているファイルを覚えておき、ページを開き直したときにそこから続ける（履歴の段は覚えない）
  useEffect(() => {
    if (activeTab !== "git" || gitHistory || !currentGitFile || !gitInfo) return;
    saveLastGitTarget(gitFolder, { path: currentGitFile.path, mode: currentGitView });
  }, [activeTab, gitHistory, currentGitFile, currentGitView, gitInfo]);

  useEffect(() => {
    persistLocalStorage(MARKDOWN_IGNORE_FORMAT_STORAGE_KEY, ignoreMarkdownFormat);
  }, [ignoreMarkdownFormat]);

  useEffect(() => {
    persistLocalStorage(GIT_INCLUDE_LINKS_STORAGE_KEY, gitIncludeLinks);
  }, [gitIncludeLinks]);

  // リンク先を含めるかを切り替えたら、Markdown から読み込んだ一覧をその範囲で読み直す
  const gitIncludeLinksRef = useRef(gitIncludeLinks);
  useEffect(() => {
    if (gitIncludeLinksRef.current === gitIncludeLinks) return;
    gitIncludeLinksRef.current = gitIncludeLinks;
    if (gitInfo?.source_markdown) loadGitImages();
  }, [gitIncludeLinks]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
  }, [ignoreMarkdownFormat]);

  // 開いたテキストの差分行から「書式のみ」を判定し、一覧に印を付ける（編集・保存・設定の切り替えでも更新）
  const formatOnlyPath = gitTextMode && !gitHistorical && gitItem?.path === currentGitFile?.path ? currentGitFile.path : null;
  const currentFormatOnly = formatOnlyPath ? hasOnlyFormatChanges(gitItem?.rows) : false;
  useEffect(() => {
    if (!formatOnlyPath) return;
    setFormatOnlyPaths((paths) => {
      const has = paths.includes(formatOnlyPath);
      if (has === currentFormatOnly) return paths;
      return currentFormatOnly ? [...paths, formatOnlyPath] : paths.filter((path) => path !== formatOnlyPath);
    });
  }, [formatOnlyPath, currentFormatOnly]);

  // 設定を切り替えたら、表示中のテキストの差分行を取り直す（本文や未保存の編集はそのまま）
  const ignoreFormatAppliedRef = useRef(ignoreMarkdownFormat);
  useEffect(() => {
    if (ignoreFormatAppliedRef.current === ignoreMarkdownFormat) return;
    ignoreFormatAppliedRef.current = ignoreMarkdownFormat;
    setFormatOnlyPaths([]); // 判定は規則によるので、ほかのファイルの印も捨てて開き直したときに付け直す
    // 履歴の過去の段は作業ツリーの本文と比べ直せないので、その版の差分を取り直す
    if (gitTextMode) {
      if (gitHistorical) reloadCurrentGitFile();
      else textEditor.refreshRows();
    }
  }, [ignoreMarkdownFormat]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    persistLocalStorage(INSPECTOR_OPEN_STORAGE_KEY, inspectorOpen);
  }, [inspectorOpen]);

  useEffect(() => {
    persistLocalStorage(ACTIVE_TAB_STORAGE_KEY, activeTab);
  }, [activeTab]);

  // 完了の通知は数秒で自動的に消す（エラーは操作し直すまで残す）
  useEffect(() => {
    if (!exportNotice) return undefined;
    const timer = window.setTimeout(() => setExportNotice(""), 5000);
    return () => window.clearTimeout(timer);
  }, [exportNotice]);

  // 別の画像（ファイル・比較）を開いたら、画像の読み込み後に全体が収まる倍率へ合わせる
  // （幅に合わせると縦に収まらない画像で、下が切れたまま始まらないように。自分で拡大した倍率は保つ）
  const imageIdentity = activeTab === "git"
    ? `${currentGitFile?.path ?? ""}|${currentGitView ?? ""}|${currentGitFile?.new_rev ?? ""}`
    : `${left?.file?.name ?? ""}|${right?.file?.name ?? ""}`;
  useEffect(() => {
    pendingAutoFitRef.current = true;
  }, [imageIdentity]);

  function handlePaneImageLoad() {
    if (!pendingAutoFitRef.current || !autoFitRef.current) return;
    pendingAutoFitRef.current = false;
    window.requestAnimationFrame(fitWholeImage);
  }

  function registerCanvas(side, element) {
    canvasRefs.current[side] = element;
  }

  // 重ねる表示から並べる表示へ戻ると右のペインが作り直されるので、画像が読み込めたら反対側と同じ位置へ合わせる
  // （作った直後 は画像の大きさが決まっておらずスクロールできない）
  function alignCanvasScroll(side) {
    const canvas = canvasRefs.current[side];
    const other = canvasRefs.current[side === "left" ? "right" : "left"];
    if (!canvas || !other) return;
    canvas.scrollLeft = other.scrollLeft;
    canvas.scrollTop = other.scrollTop;
  }

  function syncCanvasScroll(side, event) {
    if (syncingCanvasScrollRef.current) return;
    const source = event.currentTarget;
    const other = canvasRefs.current[side === "left" ? "right" : "left"];
    if (!other) return;
    syncingCanvasScrollRef.current = true;
    other.scrollLeft = source.scrollLeft;
    other.scrollTop = source.scrollTop;
    window.requestAnimationFrame(() => {
      syncingCanvasScrollRef.current = false;
    });
  }

  // 画像全体がペインに収まる倍率（倍率1 = ペインの幅に合わせる）
  function fitWholeImage() {
    autoFitRef.current = true;
    const canvas = canvasRefs.current.left ?? canvasRefs.current.right;
    const image = canvas?.querySelector("img");
    if (!canvas || !image?.naturalWidth) {
      setZoom(1);
      return;
    }
    const heightRatio = canvas.clientHeight / canvas.clientWidth;
    const imageRatio = image.naturalHeight / image.naturalWidth;
    setZoom(Math.max(0.25, Math.min(1, heightRatio / imageRatio)));
  }

  // 変更箇所を強調し、左右の画像をその位置へスクロールする（小さな箇所は見やすい倍率まで拡大）
  // 差分の上をクリックしてコメントを付けるモード。元画像の表示中なら差分の表示へ切り替える
  function toggleCommentMode() {
    setPinDraft(null);
    if (!commentMode) {
      if (view === "original") setView("overlay");
      setPickingAnchor(null);
    }
    setCommentMode(!commentMode);
  }

  function focusDiffRect(rect) {
    if (!activeResult || !rect) return;
    setFocusedRect(rect);
    setActivePinId(null);
    scrollToImageRect(rect);
  }

  // コメントのピンを強調し、その位置へスクロールする（ピンの周りの範囲が見える倍率まで拡大）
  function focusPin(pin) {
    if (!activeResult || !pin) return;
    setFocusedRect(null);
    setActivePinId(pin.id);
    const width = activeResult.width || 1;
    const height = activeResult.height || 1;
    const size = Math.max(width, height) * 0.18;
    scrollToImageRect({
      x: (pin.x / 100) * width - size / 2,
      y: (pin.y / 100) * height - size / 2,
      width: size,
      height: size,
    });
  }

  function scrollToImageRect(rect) {
    if (view === "original") setView("overlay");
    const imageWidth = activeResult.width || 1;
    const nextZoom = Math.max(zoom, Math.min(3, (imageWidth * 0.25) / Math.max(1, rect.width)));
    autoFitRef.current = false;
    setZoom(nextZoom);
    // 新しい倍率で画像が広がってからでないと、スクロールできる幅が足りず端で止まる。描画の確定後（effect）に動かす
    setScrollTarget({ rect, zoom: nextZoom });
  }

  function handleImageWheel(event) {
    if (!event.ctrlKey && !event.metaKey && !event.altKey) return;
    event.preventDefault();
    const direction = event.deltaY < 0 ? 1 : -1;
    autoFitRef.current = false;
    setZoom((value) => Math.max(0.25, Math.min(3, value + direction * 0.05)));
  }

  async function saveObsidianFolderSetting() {
    try {
      await settings.saveObsidianSettings();
      setGitError("");
    } catch (err) {
      setGitError(`Obsidianフォルダー設定を保存できませんでした: ${err.message}`);
    }
  }

  // フォルダー入力の変更・履歴からの選択時は、表示中の結果と進行中の読み込みをすべて破棄する。
  function changeGitFolder(value) {
    if (!confirmDiscardTextEdits()) return;
    gitRequestIdRef.current += 1;
    setGitFolder(value);
    setGitInfo(null);
    setGitIndex(0);
    setGitResult(null);
    setGitItem(null);
    setGitHistory(null);
    setGitAnchors({});
    setGitExportExcluded([]);
    setGitError("");
    setExportNotice("");
    setGitBusy(false);
  }

  function selectCategory(nextCategory) {
    setCategory(nextCategory);
    compareAgainOrInvalidate({ category: nextCategory });
    if (gitImageMode && currentGitFile?.diffable) {
      compareCurrentGitFileAgain(nextCategory);
    } else {
      setGitResult(null);
    }
  }

  function compareCurrentGitFileAgain(nextCategory, anchor) {
    const requestId = gitRequestIdRef.current + 1;
    gitRequestIdRef.current = requestId;
    setGitResult(null);
    setGitItem(null);
    setGitBusy(true);
    setGitError("");
    compareGitFile(currentGitFile, requestId, nextCategory, gitInfo?.folder || gitFolder, currentGitView, anchor)
      .catch((err) => {
        if (requestId === gitRequestIdRef.current) setGitError(err.message);
      })
      .finally(() => {
        if (requestId === gitRequestIdRef.current) setGitBusy(false);
      });
  }

  /** 比較条件が変わったとき、結果を表示中ならその条件で比較し直す（結果を消して押し直させない）。 */
  function compareAgainOrInvalidate(overrides) {
    if (activeTab === "files" && result && canCompare) compare(diffThreshold, overrides);
    else invalidateComparison();
  }

  /** 位置合わせの範囲を変え、その補正で比較し直す。 */
  function applyAnchor(nextAnchor) {
    setPickingAnchor(null);
    if (activeTab === "git") {
      setGitAnchors((current) => {
        const { [currentAnchorKey]: _previous, ...others } = current;
        return nextAnchor ? { ...others, [currentAnchorKey]: nextAnchor } : others;
      });
      compareCurrentGitFileAgain(gitViewCategory(currentGitView), nextAnchor);
      return;
    }
    setAnchorRegion(nextAnchor?.region ?? null);
    setAnchorRegionB(nextAnchor?.regionB ?? null);
    compareAgainOrInvalidate({ anchorRegion: nextAnchor?.region ?? null, anchorRegionB: nextAnchor?.regionB ?? null });
  }

  // Aの範囲を選び直すと、Bの位置の指定は別の部分を指すことになるので解除する
  function selectAnchorRegion(region) {
    applyAnchor({ region, regionB: null });
  }

  function selectAnchorRegionB(regionB) {
    applyAnchor({ region: activeAnchor.region, regionB });
  }

  // 範囲は元画像の座標で扱うため、元画像の表示へ切り替える。候補枠もこのときだけ A の画像上に表示する
  function startPickingAnchor(side) {
    if (activeResult) setView("original");
    setPickingAnchor(side);
  }

  async function compare(
    threshold = diffThreshold,
    { category: nextCategory = category, anchorRegion: nextAnchor = anchorRegion, anchorRegionB: nextAnchorB = anchorRegionB } = {},
  ) {
    if (!canCompare) return;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    // 初めて比べたときは差分の表示で始める（前に選んだ「元画像」のままだと、どこが変わったか見えない）
    const firstComparison = !result;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file_a", left.file);
      form.append("file_b", right.file);
      form.append("page_a", String(pageA));
      form.append("page_b", String(pageB));
      form.append("category", nextCategory);
      form.append("diff_threshold", String(threshold));
      if (nextAnchor) {
        form.append("anchor_region", JSON.stringify(nextAnchor));
        if (nextAnchorB) form.append("anchor_region_b", JSON.stringify(nextAnchorB));
      }
      const nextResult = await postForm("/diff", form);
      if (requestId === requestIdRef.current) {
        setResult(nextResult);
        if (firstComparison) setView((current) => (current === "original" ? "overlay" : current));
      }
    } catch (err) {
      if (requestId === requestIdRef.current) {
        setError(err.message);
      }
    } finally {
      if (requestId === requestIdRef.current) {
        setBusy(false);
      }
    }
  }

  async function rethreshold(threshold, target = "files") {
    const sourceResult = target === "git" ? gitResult : result;
    if (!sourceResult) return;
    const requestId = target === "git" ? gitRequestIdRef.current + 1 : requestIdRef.current + 1;
    if (target === "git") {
      gitRequestIdRef.current = requestId;
      setGitBusy(true);
      setGitError("");
    } else {
      requestIdRef.current = requestId;
      setBusy(true);
      setError("");
    }
    try {
      const payload = sourceResult.result_id
        ? { result_id: sourceResult.result_id, diff_threshold: threshold }
        : {
            image_a: sourceResult.image_a,
            image_b_aligned: sourceResult.image_b_aligned,
            diff_threshold: threshold,
          };
      let nextDiff;
      try {
        nextDiff = await postJson("/rediff", payload);
      } catch (err) {
        if (err.status !== 404 || !sourceResult.image_a || !sourceResult.image_b_aligned) throw err;
        nextDiff = await postJson("/rediff", {
          image_a: sourceResult.image_a,
          image_b_aligned: sourceResult.image_b_aligned,
          diff_threshold: threshold,
        });
      }
      if (target === "git" && requestId === gitRequestIdRef.current) {
        setGitResult((current) => (current ? { ...current, ...nextDiff } : current));
      }
      if (target === "files" && requestId === requestIdRef.current) {
        setResult((current) => (current ? { ...current, ...nextDiff } : current));
      }
    } catch (err) {
      if (target === "git" && requestId === gitRequestIdRef.current) {
        setGitError(err.message);
      }
      if (target === "files" && requestId === requestIdRef.current) {
        setError(err.message);
      }
    } finally {
      if (target === "git" && requestId === gitRequestIdRef.current) {
        setGitBusy(false);
      }
      if (target === "files" && requestId === requestIdRef.current) {
        setBusy(false);
      }
    }
  }

  if (reportPreview) {
    return (
      <ErrorBoundary fullPage title="HTML出力プレビューの表示中に問題が発生しました">
        <ReportPreviewPage
          entries={reportPreview}
          busy={exportBusy}
          onClose={closeReportPreviewPage}
          onChange={setReportPreview}
          onRevertLine={revertPreviewLine}
          onTextMemoChange={changePreviewTextMemo}
          onExport={() => finalizeGitHtml(reportPreview)}
          error={gitError}
        />
      </ErrorBoundary>
    );
  }

  const showFilesViewer = activeTab === "files";
  const showGitImageViewer = activeTab === "git" && !gitTextMode && !git3dMode;
  const filesReady = Boolean(left || right);
  const inspectorAvailable = (showFilesViewer && filesReady) || (gitImageMode && Boolean(activeResult));
  const showInspector = inspectorAvailable && inspectorOpen;
  const currentError = activeTab === "git" ? gitError : error;
  const leftPaneImage = leftImage;
  const rightPaneImage = activeResult ? rightImage : activeTab === "git" ? (gitItem?.image_current ? toDataUri(gitItem.image_current) : null) : rightPreviewImage;
  const viewerHasImage = Boolean(leftPaneImage || rightPaneImage);
  const gitPosition = currentGitTarget ? `${gitIndex + 1} / ${gitTargets.length}` : "";

  return (
    <main className={`app-shell ${gitTextMode ? "text-diff-mode" : ""}`} style={{ zoom: displayScale, height: `${100 / displayScale}vh`, "--display-scale": displayScale }}>
      <AppHeader
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        settings={settings}
        onSaveObsidianSettings={saveObsidianFolderSetting}
        onOpenHelp={() => setHelpOpen(true)}
      />

      {activeTab === "3d" ? (
        <ErrorBoundary title="3D差分の表示中に問題が発生しました">
          <React.Suspense fallback={<div className="loading-panel"><Loader2 className="spin" size={20} />3D差分ビューアーを読み込み中…</div>}>
            <ThreeDiffViewer />
          </React.Suspense>
        </ErrorBoundary>
      ) : (
        <div className={`workspace ${activeTab === "git" ? "has-sidebar" : ""} ${showInspector ? "has-inspector" : ""}`}>
          {activeTab === "git" && (
            <GitSidebar
              folder={gitFolder}
              folderHistory={gitFolderHistory}
              onFolderChange={changeGitFolder}
              onLoad={loadGitImages}
              info={gitInfo}
              files={comparableGitFiles}
              targets={gitTargets}
              currentFile={currentGitFile}
              currentView={currentGitView}
              busy={gitBusy}
              onSelectTarget={(index) => index >= 0 && selectGitIndex(index)}
              excludedPaths={gitExportExcluded}
              onToggleExport={(path, included) => setGitExportExcluded((paths) => included
                ? paths.filter((item) => item !== path)
                : [...new Set([...paths, path])])}
              onIncludeAll={() => setGitExportExcluded([])}
              onExcludeAll={() => setGitExportExcluded(comparableGitFiles.map((file) => file.path))}
              onExport={exportGitHtml}
              exportBusy={exportBusy}
              commitSelected={gitCommitSelected}
              onToggleCommit={(path, included) => setGitCommitSelected((paths) => included
                ? [...new Set([...paths, path])]
                : paths.filter((item) => item !== path))}
              onCommitAll={() => setGitCommitSelected(comparableGitFiles.map((file) => file.path))}
              onCommitNone={() => setGitCommitSelected([])}
              commitMessage={gitCommitMessage}
              onCommitMessageChange={setGitCommitMessage}
              pushAfterCommit={gitPushAfterCommit}
              onPushAfterCommitChange={setGitPushAfterCommit}
              onCommit={commitGitFiles}
              includeLinks={gitIncludeLinks}
              onIncludeLinksChange={setGitIncludeLinks}
              history={gitHistory}
              onOpenHistory={openGitHistory}
              onCloseHistory={closeGitHistory}
              commitBusy={commitBusy}
              formatOnlyPaths={formatOnlyPaths}
              commentCounts={gitCommentCounts}
              reviewedMap={gitReviewedMap}
              onToggleReviewed={toggleReviewed}
              onOpenFile={openGitFileExternally}
              onDiscardFile={discardGitFile}
            />
          )}

          <section className="main-column">
            {activeTab === "files" && (
              <div className="source-bar">
                <SourceCard
                  label="A"
                  role="基準（変更前）"
                  side="left"
                  active={activeSide === "left"}
                  data={left}
                  page={pageA}
                  setPage={(page) => selectPage("left", page)}
                  onActivate={setActiveSide}
                  onPasteImage={pasteImage}
                  onFile={(file) => loadFile("left", file)}
                />
                <ArrowRight className="source-arrow" size={18} aria-hidden="true" />
                <SourceCard
                  label="B"
                  role="比較対象（変更後）"
                  side="right"
                  active={activeSide === "right"}
                  data={right}
                  page={pageB}
                  setPage={(page) => selectPage("right", page)}
                  onActivate={setActiveSide}
                  onPasteImage={pasteImage}
                  onFile={(file) => loadFile("right", file)}
                />
                <button type="button" className="btn btn-primary btn-lg compare-button" disabled={!canCompare || busy} onClick={() => compare()}>
                  {busy ? <Loader2 className="spin" size={18} /> : <ScanSearch size={18} />}
                  {result ? "再比較" : "比較"}
                </button>
              </div>
            )}

            {activeTab === "git" && currentGitFile && (
              <div className="git-file-header">
                <div className="git-file-title">
                  <strong title={currentGitFile.path}>{currentGitFile.path}</strong>
                  {currentGitView === "excalidraw" && <span className="badge">Excalidraw図</span>}
                  {currentCadView !== null && <span className="badge">{cadViewTitleFromKey(currentCadView)}</span>}
                  <span className={`badge ${currentGitFile.change_type}`}>{changeTypeLabel(currentGitFile.change_type)}</span>
                  {currentGitFile.head_path !== currentGitFile.path && currentGitFile.has_head && <span className="git-file-from">← {currentGitFile.head_path}</span>}
                  {gitHistory && (
                    <span className="git-file-commit" title={currentGitFile.commit ? `${currentGitFile.commit.sha}\n${currentGitFile.commit.subject}` : undefined}>
                      {currentGitFile.commit
                        ? <><code>{currentGitFile.commit.short}</code>{currentGitFile.commit.subject}</>
                        : "作業ツリーの変更（未コミット）"}
                    </span>
                  )}
                </div>
                <div className="git-file-nav">
                  {!gitHistory && currentListFile && (
                    isFileReviewed(gitReviewedMap, gitInfo.repo_root, currentListFile) ? (
                      <button type="button" className="btn review-done-button" title="確認済みを外す（V）" onClick={() => toggleReviewed(currentListFile)}>
                        <CircleCheck size={16} />
                        確認済み
                      </button>
                    ) : (
                      <button type="button" className="btn btn-primary" title="このファイルを確認済みにして、次の未確認のファイルを開く（Shift+V。V は確認済みの切り替えだけ）" disabled={gitBusy} onClick={markReviewedAndNext}>
                        <CircleCheck size={16} />
                        確認済みにして次へ
                      </button>
                    )
                  )}
                  <span>{gitPosition}</span>
                  <button type="button" className="btn btn-ghost btn-icon" title={gitHistory ? "古いコミットへ（↑）" : "前のファイル（←）"} aria-label={gitHistory ? "古いコミットへ" : "前のファイル"} disabled={gitBusy} onClick={() => selectGitIndex(gitIndex - 1)}>
                    {gitHistory ? <ChevronUp size={18} /> : <ChevronLeft size={18} />}
                  </button>
                  <button type="button" className="btn btn-ghost btn-icon" title={gitHistory ? "新しいコミットへ（↓）" : "次のファイル（→）"} aria-label={gitHistory ? "新しいコミットへ" : "次のファイル"} disabled={gitBusy} onClick={() => selectGitIndex(gitIndex + 1)}>
                    {gitHistory ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                  </button>
                </div>
              </div>
            )}

            {exportNotice && <div className="banner success" role="status">{exportNotice}<button type="button" aria-label="閉じる" onClick={() => setExportNotice("")}><X size={14} /></button></div>}
            {currentError && <div className="banner error" role="alert"><AlertTriangle size={16} />{currentError}</div>}

            {/* 差分表示だけを受け止める。サイドバーと読み込んだ一覧は残り、別のファイルを選べば復旧する */}
            <ErrorBoundary title="差分の表示中に問題が発生しました" hint="別のファイルを選ぶか、もう一度試してください。" resetKey={`${activeTab}:${currentGitFile?.path}:${currentGitFile?.new_rev ?? ""}:${currentGitView}`}>
            {gitTextMode ? (
              <TextDiffView
                file={currentGitFile}
                item={gitItem}
                memo={currentTextMemo}
                busy={gitBusy}
                previewBusy={textEditor.busy}
                dirty={textEditor.dirty}
                onEditText={textEditor.editLine}
                onSave={textEditor.save}
                onRevertLine={textEditor.revertLine}
                ignoreFormat={ignoreMarkdownFormat}
                onIgnoreFormatChange={setIgnoreMarkdownFormat}
                readOnly={gitHistorical}
                onMemoChange={(value) => setGitTextMemos((current) => ({ ...current, [currentTextMemoKey]: value }))}
                lineComments={gitHistorical ? [] : gitLineComments[currentTextMemoKey] ?? []}
                onAddLineComment={addLineComment}
                onUpdateLineComment={(id, fields) => changeCurrentLineComments((comments) => comments.map((comment) => (comment.id === id ? { ...comment, ...fields } : comment)))}
                onDeleteLineComment={(id) => changeCurrentLineComments((comments) => comments.filter((comment) => comment.id !== id))}
              />
            ) : git3dMode ? (
              <React.Suspense fallback={<div className="loading-panel"><Loader2 className="spin" size={20} />3D差分ビューアーを読み込み中…</div>}>
                <ThreeDiffViewer
                  gitMode={true}
                  gitFile={currentGitFile}
                  gitFolder={gitInfo?.folder || gitFolder}
                  annotationKey={gitInfo && currentGitFile ? threeAnnotationKey(gitInfo.repo_root, currentGitFile.path, currentGitFile.new_rev) : null}
                  onAnnotationsChange={() => setMemoRefreshTick((tick) => tick + 1)}
                />
              </React.Suspense>
            ) : (showFilesViewer || showGitImageViewer) && (activeTab === "files" || currentGitFile) ? (
              <section className="viewer-area" aria-busy={activeTab === "git" ? gitBusy : busy}>
                {(activeTab === "git" ? gitBusy : busy) && <div className="progress-bar" role="progressbar" aria-label="処理中" />}
                {viewerHasImage && <ViewerToolbar
                  view={view}
                  onViewChange={setView}
                  viewsEnabled={Boolean(activeResult)}
                  zoom={zoom}
                  onZoom={(delta) => {
                    autoFitRef.current = false;
                    setZoom((value) => Math.max(0.25, Math.min(3, value + delta)));
                  }}
                  onFitWidth={() => {
                    autoFitRef.current = true;
                    setZoom(1);
                  }}
                  onFitAll={fitWholeImage}
                  memoLabel={activeTab === "git" ? "画像メモ" : "差分メモ"}
                  onOpenMemo={viewerHasImage ? openImageMemo : null}
                  commentMode={commentMode}
                  onToggleCommentMode={activeResult ? toggleCommentMode : null}
                  canOpenMemo={activeTab === "git" ? Boolean(gitResult || gitItem?.image_head || gitItem?.image_current) : Boolean(result)}
                  status={(activeTab === "git" ? gitBusy : busy) ? "処理中…" : ""}
                  inspectorOpen={showInspector}
                  onToggleInspector={inspectorAvailable ? () => setInspectorOpen((open) => !open) : null}
                />}
                <div className={`viewer ${stackedView ? "stacked" : ""}`}>
                  <ImagePane
                    title={stackedView
                      ? view === "slider" ? "スライダー（左: A ／ 右: 補正B）" : "重ね合わせ（A の上に補正B）"
                      : activeTab === "git" ? oldSideTitle(currentGitFile) : "A 基準"}
                    side="left"
                    active={activeTab === "files" && activeSide === "left"}
                    subtitle={stackedView
                      ? view === "slider" ? "境界線をドラッグして動かす" : "B の濃さを変えて見比べる"
                      : activeTab === "git" ? currentGitFile?.head_path : left?.file?.name}
                    titleAccessory={stackedView && view === "onion" ? <OnionControl value={onionOpacity} onChange={setOnionOpacity} /> : null}
                    stack={stackedView ? {
                      image: stackImage,
                      alt: "補正B",
                      mode: view,
                      value: view === "slider" ? sliderPosition : onionOpacity,
                      onChange: view === "slider" ? setSliderPosition : setOnionOpacity,
                    } : null}
                    image={leftPaneImage}
                    zoom={zoom}
                    regions={activeTab === "files" && showingRawImages && pickingAnchor === "a" ? left?.regions ?? [] : []}
                    selectedRegion={anchorRegion}
                    onSelectRegion={selectAnchorRegion}
                    onDragRegion={showingRawImages && pickingAnchor === "a" ? selectAnchorRegion : undefined}
                    markedRegion={showingRawImages ? activeAnchor?.region : null}
                    onActivate={setActiveSide}
                    onPasteImage={pasteImage}
                    onDropFile={activeTab === "files" ? (file) => loadFile("left", file) : undefined}
                    onPickFile={activeTab === "files" ? (file) => loadFile("left", file) : undefined}
                    emptyTitle={activeTab === "git" ? "変更前の画像はありません" : "A：基準になる画像"}
                    emptyHint={activeTab === "git" ? gitItem?.head_error ?? "このファイルは新しく追加されました" : "ファイルをドロップ、またはこの枠をクリックして Ctrl+V で貼り付け"}
                    loading={activeTab === "git" ? gitBusy : busy && !left?.preview}
                    focusRect={activeResult && view !== "original" ? focusedRect : null}
                    onCanvasRef={(element) => registerCanvas("left", element)}
                    onImageLoad={handlePaneImageLoad}
                    pins={visiblePins}
                    activePinId={activePinId}
                    onPinClick={focusPin}
                    pinPopover={(stackedView ? "left" : "right") === "left" ? { onChange: changePin, onOpenMemo: openImageMemo } : null}
                    onPlaceComment={commentMode && view !== "original" ? (point) => { setActivePinId(null); setPinDraft({ ...point, side: "left" }); } : undefined}
                    pinDraft={pinDraft?.side === "left" ? pinDraft : null}
                    onSubmitDraft={(text) => addPointComment(pinDraft, text)}
                    onCancelDraft={() => setPinDraft(null)}
                    onBackgroundClick={() => setActivePinId(null)}
                    onCanvasScroll={(event) => syncCanvasScroll("left", event)}
                    onCanvasWheel={handleImageWheel}
                  />
                  {!stackedView && <ImagePane
                    title={rightPaneTitle}
                    side="right"
                    active={activeTab === "files" && activeSide === "right"}
                    subtitle={activeTab === "git" ? currentGitFile?.path : right?.file?.name}
                    image={rightPaneImage}
                    zoom={zoom}
                    regions={[]}
                    selectedRegion={null}
                    onDragRegion={showingRawImages && pickingAnchor === "b" ? selectAnchorRegionB : undefined}
                    markedRegion={showingRawImages ? activeAnchor?.regionB : null}
                    onActivate={setActiveSide}
                    onPasteImage={pasteImage}
                    onDropFile={activeTab === "files" ? (file) => loadFile("right", file) : undefined}
                    onPickFile={activeTab === "files" ? (file) => loadFile("right", file) : undefined}
                    emptyTitle={activeTab === "git" ? "変更後の画像はありません" : "B：比較する画像"}
                    emptyHint={activeTab === "git" ? gitItem?.current_error ?? "このファイルは削除されました" : "ファイルをドロップ、またはこの枠をクリックして Ctrl+V で貼り付け"}
                    loading={activeTab === "git" ? gitBusy : false}
                    focusRect={activeResult && view !== "original" ? focusedRect : null}
                    onCanvasRef={(element) => registerCanvas("right", element)}
                    pins={visiblePins}
                    activePinId={activePinId}
                    onPinClick={focusPin}
                    pinPopover={(stackedView ? "left" : "right") === "right" ? { onChange: changePin, onOpenMemo: openImageMemo } : null}
                    onPlaceComment={commentMode && view !== "original" ? (point) => { setActivePinId(null); setPinDraft({ ...point, side: "right" }); } : undefined}
                    pinDraft={pinDraft?.side === "right" ? pinDraft : null}
                    onSubmitDraft={(text) => addPointComment(pinDraft, text)}
                    onCancelDraft={() => setPinDraft(null)}
                    onBackgroundClick={() => setActivePinId(null)}
                    onImageLoad={() => {
                      alignCanvasScroll("right");
                      handlePaneImageLoad();
                    }}
                    onCanvasScroll={(event) => syncCanvasScroll("right", event)}
                    onCanvasWheel={handleImageWheel}
                  />}
                </div>
              </section>
            ) : (
              activeTab === "git" && !gitBusy && (
                <div className="placeholder-panel">
                  <FolderGit2 size={36} strokeWidth={1.4} />
                  <strong>{gitInfo ? "変更されたファイルはありません" : "左のパネルでフォルダーを指定してください"}</strong>
                  <span>{gitInfo ? "HEAD との差分が見つかりませんでした。" : "Gitリポジトリのフォルダー、またはObsidianのMarkdownファイルを指定して読み込みます。"}</span>
                </div>
              )
            )}
            </ErrorBoundary>
          </section>

          {showInspector && (
            <ErrorBoundary title="右パネルの表示中に問題が発生しました" hint="もう一度試すか、別のファイルを選んでください。" resetKey={`${activeTab}:${currentGitFile?.path}:${result?.result_id}`}>
            <DiffInspector
              result={activeResult}
              threshold={diffThreshold}
              onThresholdChange={setDiffThreshold}
              category={category}
              onCategoryChange={selectCategory}
              anchor={(activeTab === "files" && left?.file instanceof File) || (gitImageMode && gitResult) ? {
                selected: activeAnchor?.region ?? null,
                selectedB: activeAnchor?.regionB ?? null,
                count: activeTab === "files" ? left?.regions?.length ?? 0 : 0,
                canPickB: Boolean(rightPaneImage),
                picking: pickingAnchor,
                onStartPicking: startPickingAnchor,
                onCancelPicking: () => setPickingAnchor(null),
                onClear: () => applyAnchor(null),
              } : null}
              focusedRect={focusedRect}
              onFocusRect={focusDiffRect}
              comments={{
                pins: imagePins,
                activeId: activePinId,
                onFocus: focusPin,
                onOpenMemo: openImageMemo,
                onChange: changePin,
                memoLabel: activeTab === "git" ? "画像メモ" : "差分メモ",
                readOnlyHint: gitHistorical ? "過去のコミットのメモは、作業ツリーのメモ（HTML出力に入る）とは別に保存されます。" : "",
              }}
              busy={activeTab === "git" ? gitBusy : busy}
              onClose={() => setInspectorOpen(false)}
            />
            </ErrorBoundary>
          )}
        </div>
      )}
      {helpOpen && <ShortcutHelp page={activeTab === "git" ? "git" : "files"} onClose={() => setHelpOpen(false)} />}
    </main>
  );

  /** Markdown内の図（Excalidraw・3D表示）は線画なので「図面」の前処理で比べる。ファイル単位の画像は選んだ種類で。 */
  function gitViewCategory(view) {
    return view === "excalidraw" || cadViewKey(view) !== null ? "図面" : category;
  }

  /** 未保存のテキスト編集を捨ててよいか確認する（別のファイルへ移ると編集内容は残らない）。 */
  function confirmDiscardTextEdits() {
    return !textDirtyRef.current || window.confirm("保存していない編集があります。保存せずに移動すると編集内容は失われます。移動しますか？");
  }

  async function loadGitImages(folderOverride = gitFolder, { confirmed = false } = {}) {
    if (!confirmed && !confirmDiscardTextEdits()) return;
    const requestId = gitRequestIdRef.current + 1;
    gitRequestIdRef.current = requestId;
    setGitBusy(true);
    setGitError("");
    setGitResult(null);
    setGitItem(null);
    setGitHistory(null);
    setGitAnchors({});
    try {
      const folder = String(folderOverride || "").trim();
      const info = await postJson("/git/files", { folder, text_extensions: textExtensions, include_links: gitIncludeLinks });
      if (requestId !== gitRequestIdRef.current) return;
      setGitInfo(info);
      const normalizedFolder = folder;
      if (normalizedFolder) {
        setGitFolderHistory((history) => [normalizedFolder, ...history.filter((item) => item !== normalizedFolder)].slice(0, 12));
      }
      setGitExportExcluded([]);
      setFormatOnlyPaths([]);
      const nextFiles = (info.files ?? []).filter((file) => file.comparable);
      setGitCommitSelected(nextFiles.map((file) => file.path));
      // 読み直しても見ていたファイル（と表示）のまま続ける。ページを開き直したときは、そのフォルダーで前回見ていたファイルから
      const nextTargets = nextFiles.flatMap(gitFileTargets);
      const keep = currentGitFile && gitInfo
        ? { path: currentGitFile.path, mode: currentGitView }
        : loadLastGitTarget(folder);
      let nextIndex = keep ? nextTargets.findIndex((target) => target.file.path === keep.path && target.mode === keep.mode) : -1;
      if (nextIndex < 0 && keep) nextIndex = nextTargets.findIndex((target) => target.file.path === keep.path);
      if (nextIndex < 0) nextIndex = 0;
      setGitIndex(nextIndex);
      const target = nextTargets[nextIndex];
      if (target) await loadGitFile(target.file, requestId, info.folder || folder, target.mode);
    } catch (err) {
      if (requestId === gitRequestIdRef.current) setGitError(err.message);
    } finally {
      if (requestId === gitRequestIdRef.current) setGitBusy(false);
    }
  }

  async function selectGitIndex(nextIndex, targets = gitTargets, { confirmed = false } = {}) {
    if (!targets.length) return;
    const wrappedIndex = (nextIndex + targets.length) % targets.length;
    const target = targets[wrappedIndex];
    // 履歴では同じパスでも版が違えば別物なので、版もそろっているときだけ取得済みのデータを使う
    const sameFile = target.file.path === currentGitFile?.path
      && target.file.old_rev === currentGitFile?.old_rev
      && target.file.new_rev === currentGitFile?.new_rev;
    if (sameFile && target.mode === currentGitView) {
      setGitIndex(wrappedIndex);
      return;
    }
    if (!confirmed && !confirmDiscardTextEdits()) return;
    setGitIndex(wrappedIndex);
    if (sameFile) {
      // 取得済みのテキスト差分だけを使い回す（3D表示の片側だけの画像なども gitItem に入るため）
      if (target.mode === "text" && gitItem?.text_current !== undefined) {
        setGitResult(null);
        return;
      }
    }
    const requestId = gitRequestIdRef.current + 1;
    gitRequestIdRef.current = requestId;
    setGitBusy(true);
    setGitError("");
    setGitResult(null);
    setGitItem(null);
    try {
      await loadGitFile(target.file, requestId, undefined, target.mode);
    } catch (err) {
      if (requestId === gitRequestIdRef.current) setGitError(err.message);
    } finally {
      if (requestId === gitRequestIdRef.current) setGitBusy(false);
    }
  }

  /** 表示中のファイル（履歴の段を含む）の差分を、今の設定で取り直す。 */
  async function reloadCurrentGitFile() {
    if (!currentGitFile) return;
    const requestId = gitRequestIdRef.current + 1;
    gitRequestIdRef.current = requestId;
    setGitBusy(true);
    setGitError("");
    try {
      await loadGitFile(currentGitFile, requestId, undefined, currentGitView);
    } catch (err) {
      if (requestId === gitRequestIdRef.current) setGitError(err.message);
    } finally {
      if (requestId === gitRequestIdRef.current) setGitBusy(false);
    }
  }

  /** 変更一覧のファイルの履歴を開く。そのファイルを変えたコミットを古い順に並べ、いちばん新しいコミットを表示する。 */
  async function openGitHistory(file) {
    if (!gitInfo || !confirmDiscardTextEdits()) return;
    const requestId = gitRequestIdRef.current + 1;
    gitRequestIdRef.current = requestId;
    const folder = gitInfo.folder || gitFolder;
    setGitBusy(true);
    setGitError("");
    try {
      const response = await postJson("/git/history", {
        folder,
        text_extensions: textExtensions,
        path: file.path,
        head_path: file.head_path,
        has_head: file.has_head,
      });
      if (requestId !== gitRequestIdRef.current) return;
      const steps = gitHistorySteps(file, response.commits ?? []);
      const targets = gitHistoryTargets(steps);
      const index = initialHistoryIndex(targets);
      setGitHistory({ file, steps, limit: response.limit });
      setGitIndex(index);
      setGitResult(null);
      setGitItem(null);
      await loadGitFile(targets[index].file, requestId, folder, targets[index].mode);
    } catch (err) {
      if (requestId === gitRequestIdRef.current) setGitError(`履歴を読み込めませんでした: ${err.message}`);
    } finally {
      if (requestId === gitRequestIdRef.current) setGitBusy(false);
    }
  }

  /** 履歴を閉じて変更一覧へ戻り、履歴を見ていたファイルを表示する。 */
  function closeGitHistory() {
    if (!gitHistory || !confirmDiscardTextEdits()) return;
    const path = gitHistory.file.path;
    const index = Math.max(0, fileGitTargets.findIndex((target) => target.file.path === path));
    setGitHistory(null);
    selectGitIndex(index, fileGitTargets, { confirmed: true });
  }

  async function compareGitFile(
    file,
    requestId = gitRequestIdRef.current,
    selectedCategory = category,
    folderOverride = gitInfo?.folder || gitFolder,
    targetMode = "image",
    anchor = gitAnchors[gitAnchorKey(gitRevisionPath(file), targetMode)],
  ) {
    const viewKey = cadViewKey(targetMode);
    if (viewKey !== null) {
      const comparison = await loadCadViewComparison({
        folder: folderOverride,
        file,
        viewKey,
        category: selectedCategory,
        diffThreshold,
        anchor,
      });
      if (requestId === gitRequestIdRef.current) {
        setGitResult(comparison.result);
        setGitItem(comparison.item);
      }
      return;
    }
    const nextResult = await postJson("/git/diff", {
      folder: folderOverride,
      path: file.path,
      head_path: file.head_path,
      // 履歴の段は版を指定する（作業ツリーの段は未指定 = HEAD と作業ツリー）
      old_rev: file.old_rev,
      new_rev: file.new_rev,
      category: selectedCategory,
      diff_threshold: diffThreshold,
      ...(targetMode === "excalidraw" ? { subresource: "excalidraw" } : {}),
      ...anchorPayload(anchor),
    });
    if (requestId === gitRequestIdRef.current) {
      setGitResult(nextResult);
    }
  }

  async function loadGitFile(file, requestId = gitRequestIdRef.current, folderOverride = gitInfo?.folder || gitFolder, targetMode = file.kind === "text" ? "text" : file.kind === "3d" ? "3d" : "image") {
    if (file.kind === "3d" || targetMode === "3d") {
      setGitItem(null);
      setGitResult(null);
      return;
    }
    // 3D表示は片側しか無くても（ノートの新規など）描けた側を表示するため、diffable によらず画像として比べる
    if (((file.kind === "image" || targetMode === "excalidraw") && file.diffable) || cadViewKey(targetMode) !== null) {
      await compareGitFile(file, requestId, gitViewCategory(targetMode), folderOverride, targetMode);
      return;
    }
    const nextItem = await postJson("/git/item", {
      folder: folderOverride,
      text_extensions: textExtensions,
      ignore_format: ignoreMarkdownFormat,
      include_text: file.kind === "text",
      ...file,
    });
    if (requestId === gitRequestIdRef.current) {
      if (file.kind === "text") {
        const textCurrent = normalizeLineEndings(nextItem.text_current ?? "");
        const textHead = normalizeLineEndings(nextItem.text_head ?? "");
        setGitItem({ ...nextItem, text_head: textHead, text_current: textCurrent, text_saved: textCurrent });
        textEditor.resetHistory(file.path);
      } else {
        setGitItem(nextItem);
        textEditor.resetHistory();
      }
    }
  }

  /**
   * 表示中の画像の画像メモの保存先と、差分メモ画面に渡す比較画像・前後移動の情報。
   * Git差分は「リポジトリ＋パス（＋表示）」のID、ファイル差分は比較ごとのID（無ければここで作る）。
   */
  function currentMemoContext() {
    if (activeTab === "git") {
      if (!currentGitFile || !gitInfo) return null;
      const fallbackImage = gitItem?.image_head ?? gitItem?.image_current;
      const memoResult = gitResult ?? (fallbackImage ? {
        image_a: gitItem?.image_head ?? fallbackImage,
        image_b_aligned: gitItem?.image_current ?? fallbackImage,
      } : null);
      if (!memoResult) return null;
      const memoFiles = comparableGitFiles.filter((file) => file.kind === "image");
      // 差分メモ画面の前後移動は変更一覧のファイルを順に開くので、履歴の表示中は使わない
      const memoIndex = gitHistory ? -1 : memoFiles.findIndex((file) => file.path === currentGitFile.path);
      return {
        // Markdown内のExcalidraw図・3D表示は本文テキストのメモと別物なので、メモIDを分けて保存する。
        // 履歴の過去の段は「パス@コミット」のIDにして、作業ツリーのメモ（HTML出力に入る）と混ぜない。
        id: gitImageMemoId(gitInfo.repo_root, gitImageMemoPath(currentGitFile, currentGitView)),
        result: memoResult,
        left: { file: { name: gitHistorical ? `${revisionLabel(currentGitFile.old_rev)}:${currentGitFile.head_path}` : `変更前:${currentGitFile.head_path}` } },
        right: { file: { name: gitHistorical ? `${revisionLabel(currentGitFile.new_rev)}:${currentGitFile.path}` : currentGitFile.path } },
        onError: setGitError,
        extra: {
          reportPreviewReturn: true,
          memoNavigation: memoIndex >= 0 ? {
            folder: gitInfo.folder || gitFolder,
            repo_root: gitInfo.repo_root,
            files: memoFiles,
            index: memoIndex,
            category,
            diff_threshold: diffThreshold,
            text_extensions: textExtensions,
          } : null,
        },
      };
    }
    if (!result) return null;
    // ファイル差分は比較ごとのID。同じ比較なら同じメモを開き直す
    const id = fileMemoId ?? (crypto.randomUUID?.() ?? String(Date.now()));
    if (!fileMemoId) setFileMemoId(id);
    return { id, result, left, right, onError: setError, extra: {} };
  }

  async function openImageMemo() {
    const context = currentMemoContext();
    if (context) await openDiffMemoTab(context.result, context.left, context.right, context.onError, context.id, context.extra);
  }

  /**
   * メイン画面から画像メモ（メモ・付箋）を書き換える（差分の上で付けたコメント・編集・解決・削除）。
   * 差分メモ画面をまだ開いていなければ、開いたときと同じ保存データを作ってから書く。
   * 差分メモ画面を別タブで開いたまま両方で書き換えると、あとから保存した方が残る。
   */
  async function updateCurrentImageMemo(update) {
    const context = currentMemoContext();
    if (!context) return;
    try {
      const existing = await readMemoPayload(context.id);
      const base = existing ?? buildMemoPayload(context.result, context.left, context.right, null, context.extra);
      const next = update({ notes: normalizeMemoNotes(base.notes), stickies: normalizeStickyNotes(base.stickies) });
      const payload = { ...base, notes: next.notes, stickies: next.stickies };
      await storeMemoPayload(context.id, payload);
      setCurrentImageMemo(payload);
      setMemoRefreshTick((tick) => tick + 1);
    } catch (err) {
      context.onError(`コメントを保存できませんでした: ${err.message}`);
    }
  }

  // 差分の上をクリックした点（画像に対する %）にコメントを付ける
  async function addPointComment(point, text) {
    if (!activeResult) return;
    let createdId = null;
    await updateCurrentImageMemo(({ notes, stickies }) => {
      const note = createPointNote(point, text, notes, { width: activeResult.width, height: activeResult.height }, effectiveMemoStageSize(currentImageMemo));
      createdId = note.id;
      return { notes: [...notes, note], stickies };
    });
    setPinDraft(null);
    // 1件付けたらコメントのモードを終える（続けて画像をクリックしたときに、閉じるつもりが新しい入力欄にならないように）
    setCommentMode(false);
    if (createdId) setActivePinId(createdId);
  }

  // ピン（メモ・付箋）の本文や状態を変える。fields が null なら消す
  async function changePin(pin, fields) {
    await updateCurrentImageMemo(({ notes, stickies }) => {
      const apply = (items) => (fields === null
        ? items.filter((item) => item.id !== pin.id)
        : items.map((item) => (item.id === pin.id ? { ...item, ...fields } : item)));
      return pin.kind === "sticky" ? { notes, stickies: apply(stickies) } : { notes: apply(notes), stickies };
    });
    if (fields === null) setActivePinId(null);
  }

  /** 一覧で選んだファイルだけをコミットし、希望があればpushする（push失敗でもコミットは残る）。 */
  async function commitGitFiles() {
    if (!gitInfo) return;
    const paths = comparableGitFiles.filter((file) => gitCommitSelected.includes(file.path)).map((file) => file.path);
    const message = gitCommitMessage.trim();
    if (!paths.length || !message) return;
    const summary = `${paths.length}件のファイルをコミット${gitPushAfterCommit ? "して push" : ""}します。`;
    const dirtyNote = textDirtyRef.current ? "\n保存していないテキストの編集はコミットに含まれません。" : "";
    if (!window.confirm(`${summary}${dirtyNote}\n\n${message.split("\n")[0]}`)) return;
    setCommitBusy(true);
    setExportNotice("");
    setGitError("");
    try {
      const result = await postJson("/git/commit", {
        // 一覧を読み込んだときと同じ範囲（Markdown起点ならそのMarkdown）で、サーバー側が対象を照合する。
        ...gitScopePayload(),
        paths,
        message,
        push: gitPushAfterCommit,
      });
      setGitCommitMessage("");
      // 一覧の読み込みは通知とエラーを消すので、先に読み直してから結果を表示する。
      await loadGitImages();
      if (gitPushAfterCommit && !result.pushed) {
        setGitError(`コミット ${result.commit} は作成しましたが、pushできませんでした: ${result.push_error}`);
      } else {
        setExportNotice(`コミット ${result.commit} を作成しました${result.pushed ? "（pushしました）" : ""}。`);
      }
    } catch (err) {
      setGitError(`コミットできませんでした: ${err.message}`);
    } finally {
      setCommitBusy(false);
    }
  }

  /** 一覧・コミットと同じ範囲（Markdown起点ならそのMarkdown）で、サーバー側が対象のファイルを照合するための指定。 */
  function gitScopePayload() {
    return {
      folder: gitInfo.source_markdown || gitInfo.folder || gitFolder,
      include_links: gitInfo.include_links ?? true,
      text_extensions: textExtensions,
    };
  }

  /** 一覧のファイルを、既定のアプリで開く（VS Code の「ファイルを開く」）。 */
  async function openGitFileExternally(file) {
    if (!gitInfo) return;
    setGitError("");
    try {
      await postJson("/git/open-file", { ...gitScopePayload(), path: file.path });
    } catch (err) {
      setGitError(`ファイルを開けませんでした: ${err.message}`);
    }
  }

  /**
   * 一覧の1ファイルの変更を破棄して HEAD（最後のコミット）に戻す（VS Code の「変更を破棄」）。
   * まだコミットしていないファイル（新規・未追跡・リネーム先）は、消さずにごみ箱へ移す。破棄したら一覧を読み直す。
   */
  async function discardGitFile(file) {
    if (!gitInfo) return;
    const name = file.path;
    let action;
    if (!file.has_head) {
      action = `「${name}」はまだコミットされていないので、ファイルをごみ箱へ移します。`;
    } else if (file.head_path && file.head_path !== file.path) {
      action = `「${name}」をごみ箱へ移し、「${file.head_path}」を最後のコミットの内容に戻します。`;
    } else if (!file.has_current) {
      action = `削除した「${name}」を、最後のコミットの内容で戻します。`;
    } else {
      action = `「${name}」の変更を破棄して、最後のコミットの内容に戻します。破棄した変更は元に戻せません。`;
    }
    // 一覧を読み直すので、表示中のファイルの保存していない編集も失われる
    const dirtyNote = textDirtyRef.current ? "\n表示中のファイルの保存していない編集も失われます。" : "";
    if (!window.confirm(`${action}${dirtyNote}\n\n変更を破棄しますか？`)) return;
    setGitBusy(true);
    setExportNotice("");
    setGitError("");
    try {
      const result = await postJson("/git/discard", { ...gitScopePayload(), path: file.path });
      // 一覧の読み込みは通知とエラーを消すので、先に読み直してから結果を表示する。
      await loadGitImages(undefined, { confirmed: true });
      setExportNotice(result.trashed?.length
        ? `「${name}」の変更を破棄しました（ファイルはごみ箱へ移しました）。`
        : `「${name}」の変更を破棄しました。`);
    } catch (err) {
      setGitError(`変更を破棄できませんでした: ${err.message}`);
    } finally {
      setGitBusy(false);
    }
  }

  async function exportGitHtml() {
    if (!gitInfo || !exportableGitFiles.length) return;
    setExportBusy(true);
    setExportNotice("");
    setGitError("");
    try {
      const entries = await collectReportEntries({
        anchors: gitAnchors,
        files: exportableGitFiles,
        info: gitInfo,
        folder: gitFolder,
        // 履歴の表示中は、表示中のデータ（過去のコミットの差分）を作業ツリーの差分として使い回さない
        current: gitHistory
          ? { file: null, view: null, result: null, item: null }
          : { file: currentGitFile, view: currentGitView, result: gitResult, item: gitItem },
        category,
        diffThreshold,
        textExtensions,
        ignoreFormat: ignoreMarkdownFormat,
        textMemos: gitTextMemos,
        lineComments: gitLineComments,
        concurrency: EXPORT_FETCH_CONCURRENCY,
      });
      // HTML出力の「レビューの概要」と各ファイルの見出しに出す確認済みの印
      setReportPreview(entries.map((entry) => ({ ...entry, reviewed: isFileReviewed(gitReviewedMap, gitInfo.repo_root, entry.file) })));
      window.history.pushState(null, "", `${window.location.pathname}${window.location.search}#report-preview`);
      setExportNotice("プレビューを作成しました。内容を調整してから出力してください。");
    } catch (err) {
      setGitError(`HTMLプレビューを作成できませんでした: ${err.message}`);
    } finally {
      setExportBusy(false);
    }
  }

  // 表示中のファイルを確認済みにして、一覧の順で次の未確認のファイルを開く（最後まで行ったら先頭から探す）
  function markReviewedAndNext() {
    if (!gitInfo || !currentListFile) return;
    const repoRoot = gitInfo.repo_root;
    const nextMap = setFileReviewed(gitReviewedMap, repoRoot, currentListFile, true);
    setGitReviewedMap(nextMap);
    const start = comparableGitFiles.findIndex((file) => file.path === currentListFile.path);
    const ordered = [...comparableGitFiles.slice(start + 1), ...comparableGitFiles.slice(0, start)];
    const next = ordered.find((file) => !isFileReviewed(nextMap, repoRoot, file));
    if (!next) {
      setExportNotice("すべてのファイルを確認しました。HTML出力やコミットへ進めます。");
      return;
    }
    const index = gitTargets.findIndex((target) => target.file.path === next.path);
    if (index >= 0) selectGitIndex(index);
  }

  // ファイルの確認済みを切り替える（確認したときの版を覚え、あとで変わったら未確認に戻る）
  function toggleReviewed(file) {
    if (!gitInfo) return;
    setGitReviewedMap((map) => setFileReviewed(map, gitInfo.repo_root, file, !isFileReviewed(map, gitInfo.repo_root, file)));
  }

  // 表示中のテキストファイルの行コメントを変える（作業ツリーの差分だけ。履歴の過去の段では付けない）
  function changeCurrentLineComments(update) {
    if (!currentTextMemoKey) return;
    setGitLineComments((current) => ({ ...current, [currentTextMemoKey]: update(current[currentTextMemoKey] ?? []) }));
  }

  function addLineComment(row, text) {
    const comment = createLineComment(row, text);
    if (comment) changeCurrentLineComments((comments) => [...comments, comment]);
  }

  // プレビューで書き直したテキストのメモは、差分画面のメモ欄（ファイル単位）にも同じ値で残す
  function changePreviewTextMemo(entryIndex, value) {
    const entry = reportPreview?.[entryIndex];
    if (!entry || entry.file.kind !== "text" || !gitInfo) return;
    setReportPreview((current) => current?.map((item, index) => (index === entryIndex ? { ...item, memo: value } : item)) ?? null);
    setGitTextMemos((current) => ({ ...current, [gitMemoKey(gitInfo.repo_root, entry.file.path)]: value }));
  }

  async function revertPreviewLine(entryIndex, row) {
    if (!gitInfo) return;
    const entry = reportPreview?.[entryIndex];
    if (!entry || entry.file.kind !== "text") return;
    setExportBusy(true);
    setGitError("");
    try {
      const restored = await postJson("/git/revert-line", {
        folder: gitInfo.folder || gitFolder,
        text_extensions: textExtensions,
        ignore_format: ignoreMarkdownFormat,
        path: entry.file.path,
        head_path: entry.file.head_path,
        row,
      });
      setReportPreview((current) => current?.map((item, index) => (
        index === entryIndex ? { ...item, data: { ...item.data, rows: restored.rows } } : item
      )) ?? null);
      if (entry.file.path === currentGitFile?.path) {
        setGitItem((current) => {
          if (!current) return current;
          // 未保存の編集中テキストは上書きしない（表示行と本文の整合を保つ）。保存時はサーバーが
          // base_text を照合し、ファイルが変わっていれば409で拒否するので、編集内容は失われない。
          const dirty = normalizeLineEndings(current.text_current ?? "") !== normalizeLineEndings(current.text_saved ?? "");
          if (dirty || typeof restored.text_current !== "string") return current;
          return { ...current, rows: restored.rows, text_current: restored.text_current, text_saved: restored.text_current };
        });
      }
      setExportNotice(`${entry.file.path} の1行を変更前へ戻しました。`);
    } catch (err) {
      setGitError(`行を戻せませんでした: ${err.message}`);
    } finally {
      setExportBusy(false);
    }
  }

  async function finalizeGitHtml(entries) {
    if (!gitInfo || !entries.length) {
      setGitError("HTML出力に必要な情報がありません。プレビューを閉じて、もう一度開いてください。");
      return;
    }
    setExportBusy(true);
    setExportNotice("");
    setGitError("");
    try {
      const html = await buildStandaloneGitReport(gitInfo, entries);
      const filename = gitReportFilename(gitInfo);
      if (gitInfo.source_markdown && obsidianReportFolder) {
        const saved = await postJson("/reports/save", {
          html,
          filename,
          source_markdown: gitInfo.source_markdown,
        });
        setExportNotice(`HTMLを保存しました: ${saved.path}`);
      } else {
        downloadTextFile(html, filename, "text/html;charset=utf-8");
        setExportNotice(`HTMLを保存しました（${entries.length}件、外部接続なしで閲覧できます）`);
      }
      closeReportPreviewPage();
    } catch (err) {
      setGitError(`HTML出力に失敗しました: ${err.message}`);
    } finally {
      setExportBusy(false);
    }
  }

  function closeReportPreviewPage() {
    // history.back() は非同期なので、URLが戻る前に「再読み込み時の復元」が動いて開き直さないようにする
    reportPreviewRestoreRef.current = true;
    setReportPreview(null);
    if (window.location.hash.startsWith("#report-preview")) {
      window.history.back();
    }
  }
}
