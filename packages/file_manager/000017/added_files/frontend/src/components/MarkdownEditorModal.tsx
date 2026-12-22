/**
 * Markdownエディタモーダル
 * Obsidian風の編集体験を意識した自前実装のMarkdownエディタを提供する
 * - プレビューは markdown-it で描画する（utils/markdownPreview.ts）
 * - Split 表示では左右のスクロールを同期する（見出し・段落・表など元の行ごとに位置を合わせる。utils/markdownScrollSync.ts）。
 *   ヘッダーの「同期」ボタンで切り替え、設定は localStorage（markdownEditor.scrollSync）に残す
 * - ```mermaid はプレビューで図にする（utils/mermaidRenderer.ts。図があるときだけ mermaid を読み込む）
 * - Esc・Cmd/Ctrl+F などのキーは、このモーダルの中（または何もフォーカスがないとき）だけ受け取る。
 *   リンクから開いた画像プレビューなどが上に重なっているときは、そちらに任せる
 * - 書式の操作（Enter でのリスト継続・Tab・Cmd+B など）とプレビューのチェックは、元に戻せる入力として入れる
 *   （utils/textReplacement.ts。Cmd/Ctrl+Z で戻せる）
 * - 保存: Cmd/Ctrl+S は保存してそのまま編集を続ける。「保存して閉じる」ボタンは保存して閉じる。
 *   「未保存」は最後に保存した内容（開いた直後は開いたときの内容）と違うかで判定する
 * - 編集欄は行番号と Markdown の色分け付き（markdownEditor/MarkdownSourceEditor.tsx）。検索の該当箇所も色で出す
 * - 目次（markdownEditor/MarkdownOutline.tsx）: 見出しが2つ以上あれば左に出す。押すとその見出しへ移動し、
 *   今読んでいる所の見出しを示す。ヘッダーの「目次」ボタンで切り替え、設定は localStorage（markdownEditor.outline）
 * - プレビューのリンク: http(s) は新しいタブ、# はプレビュー内の見出しへ移動、
 *   ローカルファイルは onOpenLink で開く。Markdown はこのエディタで開き直し（未保存なら確認）、
 *   「前のファイルに戻る」で元のファイルに戻れる
 */
import { useCallback, useDeferredValue, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
    ArrowLeft,
    ChevronDown,
    ChevronUp,
    Link2,
    ListTree,
    Search,
    X,
} from "lucide-react";
import { Modal } from "./Modal";
import { isEditableEventTarget, matchesCmdOrCtrlShortcut } from "../utils/globalShortcuts";
import {
    adjustHeadingLevel,
    insertMarkdownNewline,
    indentSelection,
    outdentSelection,
    setTaskListItemChecked,
    wrapSelection,
    type TextSelectionTransformResult,
} from "../utils/markdownEditorFormatting";
import { toggleBulletListSelection } from "../utils/markdownBulletShortcuts";
import { toggleChecklistSelection } from "../utils/markdownEditorShortcuts";
import { renderMarkdownToHtml } from "../utils/markdownPreview";
import { findTextMatches, getNextMatchIndex, highlightHtmlText, type TextMatch } from "../utils/markdownSearch";
import {
    buildScrollAnchors,
    collectPreviewBlocks,
    mapScrollPosition,
    measureTextareaLineTops,
    readOverlayLineTops,
    type ScrollAnchor,
} from "../utils/markdownScrollSync";
import { renderMermaidDiagrams } from "../utils/mermaidRenderer";
import { applyUndoableReplacement } from "../utils/textReplacement";
import { isKeyEventInOtherOverlay } from "../utils/overlayKeyTarget";
import { extractMarkdownHeadings, type MarkdownHeading } from "../utils/markdownSourceHighlight";
import { MarkdownSourceEditor } from "./markdownEditor/MarkdownSourceEditor";
import { MarkdownOutline } from "./markdownEditor/MarkdownOutline";
import { getParentDirectory, isAbsolutePath } from "../utils/pathUtils";
import { errorMessage } from "../utils/errorMessage";
import { logError } from "../utils/errorLog";
import "./MarkdownEditorModal.css";

interface MarkdownEditorModalProps {
    /** モーダルの表示/非表示 */
    isOpen: boolean;
    /** 閉じるコールバック */
    onClose: () => void;
    /** 保存コールバック（contentを渡す） */
    /**
     * 保存する。keepOpen が true なら保存後もエディタを開いたままにする（Cmd/Ctrl+S）。
     * 保存できたら true、失敗したら false を返す（false のときは「未保存」のまま）
     */
    onSave: (content: string, options: { keepOpen: boolean }) => Promise<boolean> | boolean | void;
    /** 初期内容 */
    initialContent?: string;
    /** ファイル名（タイトル表示用） */
    fileName: string;
    /** ファイルのフルパス（相対パス解決・画像プレビュー用） */
    filePath?: string | null;
    /** 現在のディレクトリパス（新規ファイル作成時等の相対パス解決用） */
    currentDirectory?: string | null;
    /** 保存中フラグ */
    isSaving?: boolean;
    /** プレビューのローカルファイルへのリンクを開く（省略時はローカルリンクを開かない） */
    onOpenLink?: (path: string) => void;
}

type EditorMode = "split" | "edit" | "preview";

const SCROLL_SYNC_STORAGE_KEY = "markdownEditor.scrollSync";
const OUTLINE_STORAGE_KEY = "markdownEditor.outline";
const DISCARD_CONFIRM = "変更を破棄しますか？";
const NO_MATCHES: TextMatch[] = [];
const HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6";

/** localStorage のオン・オフの設定（既定はオン） */
function loadOnOffSetting(key: string): boolean {
    try {
        return localStorage.getItem(key) !== "false";
    } catch {
        return true;
    }
}

function saveOnOffSetting(key: string, value: boolean) {
    try {
        localStorage.setItem(key, String(value));
    } catch {
        // 保存できなくても切り替え自体は効かせる
    }
}

/** line 行目（0 始まり）の先頭の文字位置 */
function lineStartOffset(text: string, line: number): number {
    let offset = 0;
    for (let i = 0; i < line; i += 1) {
        const next = text.indexOf("\n", offset);
        if (next < 0) return text.length;
        offset = next + 1;
    }
    return offset;
}

/** 移動先の見出しを少しの間目立たせる */
function flashElement(element: Element) {
    element.classList.add("md-outline-target");
    window.setTimeout(() => element.classList.remove("md-outline-target"), 1200);
}

/** キー操作がこのモーダルに向けたものか（上に重なった別の画面に向けたものではないか） */
function isEventForModal(event: KeyboardEvent, shell: HTMLElement | null): boolean {
    return !isKeyEventInOtherOverlay(event.target, shell?.closest(".modal-overlay") ?? null);
}

function isMarkdownPath(path: string): boolean {
    return /\.(md|markdown)$/i.test(path) && !/\.excalidraw\.md$/i.test(path);
}

export function MarkdownEditorModal({
    isOpen,
    onClose,
    onSave,
    initialContent = "",
    fileName,
    filePath,
    currentDirectory,
    isSaving = false,
    onOpenLink,
}: MarkdownEditorModalProps) {
    const [content, setContent] = useState(initialContent);
    /** 最後に保存した内容（開いた直後は開いたときの内容）。これと違えば「未保存」 */
    const [savedContent, setSavedContent] = useState(initialContent);
    const hasChanges = content !== savedContent;
    const [mode, setMode] = useState<EditorMode>("split");
    const [searchQuery, setSearchQuery] = useState("");
    const [isRegex, setIsRegex] = useState(false);
    const [searchIndex, setSearchIndex] = useState(0);
    const [scrollSync, setScrollSync] = useState(() => loadOnOffSetting(SCROLL_SYNC_STORAGE_KEY));
    const [showOutline, setShowOutline] = useState(() => loadOnOffSetting(OUTLINE_STORAGE_KEY));
    /** 今読んでいる所の見出しの行（目次で示す） */
    const [activeHeadingLine, setActiveHeadingLine] = useState<number | null>(null);
    /** リンクでたどる前に開いていた Markdown（「前のファイルに戻る」用） */
    const [linkHistory, setLinkHistory] = useState<string[]>([]);
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const overlayRef = useRef<HTMLDivElement | null>(null);

    const effectiveBaseDir = useMemo(() => {
        if (filePath) {
            return getParentDirectory(filePath);
        }
        return currentDirectory || "";
    }, [filePath, currentDirectory]);

    const previewRef = useRef<HTMLDivElement | null>(null);
    const searchInputRef = useRef<HTMLInputElement | null>(null);
    const pendingSelectionRef = useRef<{ start: number; end: number; scrollTop: number } | null>(null);
    const shellRef = useRef<HTMLDivElement | null>(null);
    const deferredContent = useDeferredValue(content);

    const updateContent = useCallback((nextContent: string) => {
        setContent(nextContent);
    }, []);

    useEffect(() => {
        if (!isOpen) {
            return;
        }

        // eslint-disable-next-line react-hooks/set-state-in-effect -- 開いた時点の内容で入力欄を初期化する（開いている間の親の再描画では入力を消さない）
        setContent(initialContent);
        setSavedContent(initialContent);
        setSearchQuery("");
        setSearchIndex(0);
        pendingSelectionRef.current = null;

        // 開いたファイルは先頭から表示する（内容を差し替えるとカーソルが末尾に移り、そこへスクロールしてしまうため）。
        // 待っているあいだに自分で入力欄や検索欄を選んでいたら、打った文字が乱れないようフォーカスもカーソルも動かさない
        const focusedAtOpen = document.activeElement;
        const timerId = window.setTimeout(() => {
            const active = document.activeElement;
            const modal = shellRef.current?.closest(".modal-overlay");
            if (active !== focusedAtOpen && modal?.contains(active) && isEditableEventTarget(active)) return;
            const textarea = textareaRef.current;
            if (textarea) {
                textarea.focus({ preventScroll: true });
                textarea.setSelectionRange(0, 0);
                textarea.scrollTop = 0;
            }
            if (previewRef.current) previewRef.current.scrollTop = 0;
        }, 60);

        return () => window.clearTimeout(timerId);
    }, [initialContent, isOpen]);

    // 書式の操作（Enter でのリスト継続など）で内容を差し替えたら、描画の直後（画面に出る前）にカーソルを戻す。
    // 次のフレームまで待つと、その間に打った文字が末尾に入り、末尾へスクロールしてしまう
    useLayoutEffect(() => {
        const selection = pendingSelectionRef.current;
        const textarea = textareaRef.current;
        if (!isOpen || !selection || !textarea) {
            return;
        }

        pendingSelectionRef.current = null;
        textarea.focus({ preventScroll: true });
        textarea.setSelectionRange(selection.start, selection.end);
        textarea.scrollTop = selection.scrollTop;
    }, [content, isOpen]);

    useEffect(() => {
        if (!isOpen) {
            return;
        }

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key !== "Escape" || !isEventForModal(e, shellRef.current)) {
                return;
            }

            // 検索入力欄にフォーカスがある場合は検索文字をクリアしてエディタに復帰し、モーダルは閉じない
            if (document.activeElement === searchInputRef.current) {
                e.preventDefault();
                e.stopPropagation();
                setSearchQuery("");
                textareaRef.current?.focus();
                return;
            }

            e.preventDefault();
            e.stopPropagation();

            if (hasChanges) {
                if (window.confirm(DISCARD_CONFIRM)) {
                    onClose();
                }
                return;
            }

            onClose();
        };

        document.addEventListener("keydown", handleKeyDown, true);
        return () => document.removeEventListener("keydown", handleKeyDown, true);
    }, [hasChanges, isOpen, onClose]);

    /**
     * 内容を nextText にする。元に戻せる入力として入れ、使えないときだけ直接書き換える。
     * selection を渡すと、その範囲を選んだ状態にする。keepScroll なら編集欄のスクロール位置を保つ
     */
    const replaceContent = useCallback((
        nextText: string,
        selection: { start: number; end: number } | null,
        options?: { keepScroll?: boolean }
    ) => {
        const textarea = textareaRef.current;
        if (!textarea) {
            updateContent(nextText);
            return;
        }

        const scrollTop = textarea.scrollTop;
        if (applyUndoableReplacement(textarea, nextText)) {
            if (selection) textarea.setSelectionRange(selection.start, selection.end);
            if (options?.keepScroll) textarea.scrollTop = scrollTop;
            return;
        }

        pendingSelectionRef.current = {
            start: selection?.start ?? textarea.selectionStart,
            end: selection?.end ?? textarea.selectionEnd,
            scrollTop,
        };
        updateContent(nextText);
    }, [updateContent]);

    const applySelectionTransform = useCallback((
        transform: (text: string, selectionStart: number, selectionEnd: number) => TextSelectionTransformResult
    ) => {
        const textarea = textareaRef.current;
        if (!textarea) {
            return;
        }

        const result = transform(content, textarea.selectionStart, textarea.selectionEnd);
        replaceContent(result.text, { start: result.selectionStart, end: result.selectionEnd });
    }, [content, replaceContent]);

    const stopNativeShortcut = useCallback((event: KeyboardEvent) => {
        event.preventDefault();
        event.stopPropagation();
        if (typeof event.stopImmediatePropagation === "function") {
            event.stopImmediatePropagation();
        }
    }, []);

    // Cmd/Ctrl + Shift + [ ] による見出しレベルの変更判定
    const isHeadingShortcut = useCallback((event: KeyboardEvent | React.KeyboardEvent<HTMLTextAreaElement>, direction: "up" | "down") => {
        const nativeEvent = "nativeEvent" in event ? event.nativeEvent : event;
        if ((!nativeEvent.metaKey && !nativeEvent.ctrlKey) || !nativeEvent.shiftKey || nativeEvent.altKey) {
            return false;
        }

        const key = nativeEvent.key.toLowerCase();
        
        // event.codeはUS配列の物理キー位置を返すため、JIS配列だと BracketRight が '[' キーになる等
        // 判定が混線する原因となります。そのため、入力された文字(event.key)のみで判定します。
        if (direction === "up") { // 見出しを下げる（#を増やす） / 右ブラケット系
            return key === "]" || key === "}" || key === "」" || key === "』";
        }
        
        // 見出しを上げる（#を減らす） / 左ブラケット系
        return key === "[" || key === "{" || key === "「" || key === "『";
    }, []);

    const isBulletShortcut = useCallback((event: KeyboardEvent | React.KeyboardEvent<HTMLTextAreaElement>) => {
        const nativeEvent = "nativeEvent" in event ? event.nativeEvent : event;
        if ((!nativeEvent.metaKey && !nativeEvent.ctrlKey) || nativeEvent.altKey) {
            return false;
        }

        return nativeEvent.key === ":" || (nativeEvent.shiftKey && (nativeEvent.key === ";" || nativeEvent.code === "Semicolon"));
    }, []);

    // 保存中に打った文字を「保存済」と扱わないよう、保存を始めた時点の内容を保存済みの内容にする
    const savingRef = useRef(false);
    const handleSave = useCallback(async (keepOpen: boolean) => {
        if (savingRef.current || isSaving) return;
        savingRef.current = true;
        const snapshot = content;
        let saved = false;
        try {
            saved = (await onSave(snapshot, { keepOpen })) !== false;
        } catch (err) {
            // 保存の失敗は呼び出し側が利用者に知らせる。ここでは未処理の失敗にしない
            logError("Markdown の保存に失敗", err);
        }
        savingRef.current = false;
        if (keepOpen && saved) setSavedContent(snapshot);
    }, [content, isSaving, onSave]);

    const handlePreviewCheckboxToggle = useCallback((target: HTMLInputElement) => {
        const lineNumber = Number(target.dataset.taskLine);
        if (Number.isNaN(lineNumber)) {
            return;
        }

        const result = setTaskListItemChecked(content, lineNumber, target.checked);
        if (result.text === content) return;
        // チェックしたことも Cmd/Ctrl+Z で戻せるようにする（編集欄がないプレビューだけの表示では直接書き換える）
        replaceContent(result.text, null, { keepScroll: true });
    }, [content, replaceContent]);

    const handleClose = useCallback(() => {
        if (!hasChanges) {
            onClose();
            return;
        }

        if (window.confirm(DISCARD_CONFIRM)) {
            onClose();
        }
    }, [hasChanges, onClose]);

    // ---- リンクでたどった Markdown の履歴 ----
    const pendingNavigationRef = useRef<"forward" | "back" | null>(null);
    const previousFilePathRef = useRef(filePath);
    useEffect(() => {
        const previous = previousFilePathRef.current;
        previousFilePathRef.current = filePath;
        if (previous === filePath) return;
        const navigation = pendingNavigationRef.current;
        pendingNavigationRef.current = null;
        if (navigation === "forward" && previous) setLinkHistory((history) => [...history, previous]);
        if (navigation === "back") setLinkHistory((history) => history.slice(0, -1));
    }, [filePath]);

    const openMarkdownLink = useCallback((path: string, navigation: "forward" | "back") => {
        if (!onOpenLink) return;
        if (hasChanges && !window.confirm(DISCARD_CONFIRM)) return;
        pendingNavigationRef.current = navigation;
        onOpenLink(path);
    }, [hasChanges, onOpenLink]);

    const handleBack = useCallback(() => {
        const previous = linkHistory[linkHistory.length - 1];
        if (previous) openMarkdownLink(previous, "back");
    }, [linkHistory, openMarkdownLink]);

    const handlePreviewClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const anchor = target.closest("a");
        if (!anchor) return;
        const href = anchor.getAttribute("href") ?? "";

        if (href.startsWith("#")) {
            event.preventDefault();
            const id = href.slice(1);
            const heading = id ? previewRef.current?.querySelector(`#${CSS.escape(id)}`) : null;
            heading?.scrollIntoView({ block: "start" });
            return;
        }

        const localPath = anchor.getAttribute("data-local-path");
        if (localPath === null) return;
        event.preventDefault();
        if (!onOpenLink || !isAbsolutePath(localPath)) return;
        if (isMarkdownPath(localPath)) {
            if (localPath !== filePath) openMarkdownLink(localPath, "forward");
            return;
        }
        // Markdown 以外（画像・テキスト・PDF など）は、ファイル一覧から開くときと同じ方法で開く
        onOpenLink(localPath);
    }, [filePath, onOpenLink, openMarkdownLink]);

    const toggleScrollSync = useCallback(() => {
        setScrollSync((current) => {
            saveOnOffSetting(SCROLL_SYNC_STORAGE_KEY, !current);
            return !current;
        });
    }, []);

    const toggleOutline = useCallback(() => {
        setShowOutline((current) => {
            saveOnOffSetting(OUTLINE_STORAGE_KEY, !current);
            return !current;
        });
    }, []);

    useEffect(() => {
        if (!isOpen) {
            return;
        }

        // windowのキャプチャフェーズのみで処理する（textareaへの重複登録はしない）
        const handleDocumentKeyDown = (event: KeyboardEvent) => {
            if (!isEventForModal(event, shellRef.current)) {
                return;
            }

            // Cmd/Ctrl + F はモーダル内のフォーカス位置を問わず検索ボックスにフォーカス
            if (matchesCmdOrCtrlShortcut(event, "f")) {
                stopNativeShortcut(event);
                searchInputRef.current?.focus();
                searchInputRef.current?.select();
                return;
            }

            const textarea = textareaRef.current;
            if (!textarea) {
                return;
            }

            const activeElement = document.activeElement;
            if (activeElement !== textarea) {
                return;
            }

            if (matchesCmdOrCtrlShortcut(event, "l")) {
                stopNativeShortcut(event);
                applySelectionTransform(toggleChecklistSelection);
                return;
            }

            if (matchesCmdOrCtrlShortcut(event, "b")) {
                stopNativeShortcut(event);
                applySelectionTransform((text, start, end) => wrapSelection(text, start, end, "**", "**"));
                return;
            }

            if (matchesCmdOrCtrlShortcut(event, "i")) {
                stopNativeShortcut(event);
                applySelectionTransform((text, start, end) => wrapSelection(text, start, end, "*", "*"));
                return;
            }

            if (matchesCmdOrCtrlShortcut(event, "k")) {
                stopNativeShortcut(event);
                applySelectionTransform((text, start, end) => wrapSelection(text, start, end, "[", "](url)", "text"));
                return;
            }

            if (matchesCmdOrCtrlShortcut(event, "s")) {
                stopNativeShortcut(event);
                void handleSave(true);
                return;
            }

            if (isBulletShortcut(event)) {
                stopNativeShortcut(event);
                applySelectionTransform(toggleBulletListSelection);
                return;
            }

            if (isHeadingShortcut(event, "up")) {
                if (event.repeat) return;
                stopNativeShortcut(event);
                applySelectionTransform((text, start, end) => adjustHeadingLevel(text, start, end, 1));
                return;
            }

            if (isHeadingShortcut(event, "down")) {
                if (event.repeat) return;
                stopNativeShortcut(event);
                applySelectionTransform((text, start, end) => adjustHeadingLevel(text, start, end, -1));
                return;
            }

            // Tabキーはtextareaにフォーカスがある時のみ処理
            if (event.key === "Tab" && activeElement === textarea) {
                stopNativeShortcut(event);
                applySelectionTransform((text, start, end) => (
                    event.shiftKey ? outdentSelection(text, start, end) : indentSelection(text, start, end)
                ));
                return;
            }

            if (event.key === "Enter" && !event.isComposing && activeElement === textarea) {
                stopNativeShortcut(event);
                applySelectionTransform(insertMarkdownNewline);
            }
        };

        window.addEventListener("keydown", handleDocumentKeyDown, true);

        return () => {
            window.removeEventListener("keydown", handleDocumentKeyDown, true);
        };
    }, [applySelectionTransform, handleSave, isBulletShortcut, isHeadingShortcut, isOpen, stopNativeShortcut]);

    useEffect(() => {
        if (!isOpen) {
            return;
        }

        const preview = previewRef.current;
        if (!preview) {
            return;
        }

        const handlePreviewChange = (event: Event) => {
            const target = event.target;
            if (!(target instanceof HTMLInputElement) || target.type !== "checkbox") {
                return;
            }

            handlePreviewCheckboxToggle(target);
        };

        preview.addEventListener("change", handlePreviewChange, true);
        return () => preview.removeEventListener("change", handlePreviewChange, true);
    }, [handlePreviewCheckboxToggle, isOpen]);

    const editorMatches = useMemo(() => {
        return findTextMatches(content, searchQuery, isRegex);
    }, [content, searchQuery, isRegex]);

    const { highlightedHtml, totalMatches: previewMatchCount, previewError } = useMemo(() => {
        // 描画で例外が出てもモーダルを固まらせず、原因をコンソールと画面に出す
        try {
            const baseHtml = renderMarkdownToHtml(deferredContent, { baseDir: effectiveBaseDir });
            if (!searchQuery.trim()) {
                return { highlightedHtml: baseHtml, totalMatches: 0, previewError: null };
            }
            // Split では今の該当は編集欄で示す（編集欄とプレビューでは該当の数が違うため、番号では対応しない）
            const previewActiveIndex = mode === "preview" ? searchIndex : -1;
            return { ...highlightHtmlText(baseHtml, searchQuery, previewActiveIndex, isRegex), previewError: null };
        } catch (err) {
            logError("Markdownプレビューの描画に失敗", err);
            return { highlightedHtml: "", totalMatches: 0, previewError: errorMessage(err) };
        }
    }, [deferredContent, searchQuery, searchIndex, isRegex, effectiveBaseDir, mode]);


    // 同じ HTML なら同じオブジェクトを渡す。毎回新しいオブジェクトだと、React は再描画のたびに innerHTML を入れ直し、
    // 描いた Mermaid の図や目次で付けた目印が消える
    const previewInnerHtml = useMemo(() => ({ __html: highlightedHtml }), [highlightedHtml]);

    const effectiveTotalMatches = mode === "preview" ? previewMatchCount : editorMatches.length;

    // ---- Mermaid の図（プレビューの HTML が変わったら、少し待ってから描く） ----
    const anchorsInvalidateRef = useRef<() => void>(() => {});
    useEffect(() => {
        const preview = previewRef.current;
        if (!preview || mode === "edit" || !preview.querySelector(".markdown-mermaid")) return;
        let cancelled = false;
        const timer = window.setTimeout(() => {
            renderMermaidDiagrams(preview, () => cancelled)
                .then((count) => {
                    if (count > 0 && !cancelled) anchorsInvalidateRef.current();
                })
                .catch((err: unknown) => logError("Mermaid の図の描画に失敗", err));
        }, 150);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [highlightedHtml, mode]);

    // ---- 左右のスクロール同期（Split 表示のときだけ） ----
    const anchorsRef = useRef<ScrollAnchor[] | null>(null);
    /** こちらが動かした側。その側から届くスクロールは、利用者の操作ではないので無視する */
    const syncLockRef = useRef<{ side: "editor" | "preview"; timer: number } | null>(null);
    const syncFrameRef = useRef(0);
    const isSyncActive = scrollSync && mode === "split";

    /** 編集欄の各行の高さ（重ねた色分けの行から読む。大きな文書で色分けしていなければ写しで測る） */
    const getEditorLineTops = useCallback((): number[] => {
        const textarea = textareaRef.current;
        return readOverlayLineTops(overlayRef.current) ?? (textarea ? measureTextareaLineTops(textarea, textarea.value) : []);
    }, []);

    const getAnchors = useCallback((): ScrollAnchor[] | null => {
        const textarea = textareaRef.current;
        const preview = previewRef.current;
        if (!textarea || !preview) return null;
        if (!anchorsRef.current) {
            anchorsRef.current = buildScrollAnchors({
                lineTops: getEditorLineTops(),
                blocks: collectPreviewBlocks(preview),
                editorMax: textarea.scrollHeight - textarea.clientHeight,
                previewMax: preview.scrollHeight - preview.clientHeight,
            });
        }
        return anchorsRef.current;
    }, [getEditorLineTops]);

    const syncScroll = useCallback((from: "editor" | "preview") => {
        const textarea = textareaRef.current;
        const preview = previewRef.current;
        const anchors = getAnchors();
        if (!textarea || !preview || !anchors) return;
        const source = from === "editor" ? textarea : preview;
        const target = from === "editor" ? preview : textarea;
        const nextTop = mapScrollPosition(anchors, from, source.scrollTop);
        if (Math.abs(target.scrollTop - nextTop) < 1) return;

        const targetSide = from === "editor" ? "preview" : "editor";
        if (syncLockRef.current) window.clearTimeout(syncLockRef.current.timer);
        syncLockRef.current = {
            side: targetSide,
            timer: window.setTimeout(() => { syncLockRef.current = null; }, 80),
        };
        target.scrollTop = nextTop;
    }, [getAnchors]);

    // ---- 目次 ----
    const headings = useMemo(() => extractMarkdownHeadings(content), [content]);
    const isOutlineVisible = showOutline && headings.length >= 2;
    const headingFrameRef = useRef(0);
    /** 目次で移動した直後は、その見出しを「今の見出し」のままにする（文書の末尾近くでは先頭まで動かせないため） */
    const outlineLockUntilRef = useRef(0);

    const updateActiveHeading = useCallback(() => {
        if (!isOutlineVisible || performance.now() < outlineLockUntilRef.current) return;
        let active: number | null = null;
        if (mode === "preview") {
            const preview = previewRef.current;
            if (!preview) return;
            // 目次で移動すると見出しは上端から 8px の所に来る。端数でずれても、その見出しを今の見出しにする
            const top = preview.getBoundingClientRect().top + 16;
            for (const el of preview.querySelectorAll<HTMLElement>(HEADING_SELECTOR)) {
                const line = Number(el.dataset.sourceLine);
                if (!Number.isFinite(line)) continue;
                if (el.getBoundingClientRect().top > top) break;
                active = line;
            }
        } else {
            const textarea = textareaRef.current;
            if (!textarea) return;
            const tops = getEditorLineTops();
            const y = textarea.scrollTop + 16;
            for (const heading of headings) {
                if ((tops[heading.line] ?? Infinity) > y) break;
                active = heading.line;
            }
        }
        setActiveHeadingLine(active);
    }, [isOutlineVisible, mode, headings, getEditorLineTops]);

    useEffect(() => {
        const frame = requestAnimationFrame(updateActiveHeading);
        return () => cancelAnimationFrame(frame);
    }, [updateActiveHeading]);

    const handleOutlineSelect = useCallback((heading: MarkdownHeading) => {
        outlineLockUntilRef.current = performance.now() + 400;
        setActiveHeadingLine(heading.line);
        const preview = previewRef.current;
        const previewHeading = preview?.querySelector(
            HEADING_SELECTOR.split(", ").map((tag) => `${tag}[data-source-line="${heading.line}"]`).join(", "),
        );

        const textarea = textareaRef.current;
        if (mode !== "preview" && textarea) {
            const offset = lineStartOffset(content, heading.line);
            textarea.focus({ preventScroll: true });
            textarea.setSelectionRange(offset, offset);
            // スクロールすると、同期がオンならプレビューも追従する
            textarea.scrollTop = Math.max(0, (getEditorLineTops()[heading.line] ?? 0) - 8);
        } else if (preview && previewHeading) {
            preview.scrollTop += previewHeading.getBoundingClientRect().top - preview.getBoundingClientRect().top - 8;
        }
        if (previewHeading) flashElement(previewHeading);
    }, [mode, content, getEditorLineTops]);

    const handlePaneScroll = useCallback((from: "editor" | "preview") => {
        if (from === (mode === "preview" ? "preview" : "editor")) {
            cancelAnimationFrame(headingFrameRef.current);
            headingFrameRef.current = requestAnimationFrame(updateActiveHeading);
        }
        if (!isSyncActive) return;
        if (syncLockRef.current?.side === from) return;
        cancelAnimationFrame(syncFrameRef.current);
        syncFrameRef.current = requestAnimationFrame(() => syncScroll(from));
    }, [isSyncActive, syncScroll, mode, updateActiveHeading]);

    // 内容・表示・大きさが変わったら対応点を測り直し、エディタの位置にプレビューを合わせる
    useEffect(() => {
        anchorsRef.current = null;
        if (!isSyncActive) return;
        const frame = requestAnimationFrame(() => syncScroll("editor"));
        return () => cancelAnimationFrame(frame);
    }, [highlightedHtml, isSyncActive, syncScroll]);

    useEffect(() => {
        if (!isSyncActive) return;
        const textarea = textareaRef.current;
        const preview = previewRef.current;
        if (!textarea || !preview) return;
        const invalidate = () => { anchorsRef.current = null; };
        const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(invalidate);
        observer?.observe(textarea);
        observer?.observe(preview);
        // 画像が読み込まれるとプレビューの高さが変わる
        preview.addEventListener("load", invalidate, true);
        return () => {
            observer?.disconnect();
            preview.removeEventListener("load", invalidate, true);
        };
    }, [isSyncActive]);

    // 図を描いて高さが変わったら、対応点を測り直してエディタの位置に合わせる
    useEffect(() => {
        anchorsInvalidateRef.current = () => {
            anchorsRef.current = null;
            if (isSyncActive) syncScroll("editor");
        };
    }, [isSyncActive, syncScroll]);

    useEffect(() => () => {
        cancelAnimationFrame(syncFrameRef.current);
        cancelAnimationFrame(headingFrameRef.current);
        if (syncLockRef.current) window.clearTimeout(syncLockRef.current.timer);
    }, []);

    const scrollToMatch = useCallback((targetIndex: number, matches: TextMatch[]) => {
        const preview = previewRef.current;

        // Preview: プレビューの該当へ（番号はプレビューの該当の番号）。プレビューの中だけをスクロールする
        if (mode === "preview") {
            requestAnimationFrame(() => {
                const activeEl = preview?.querySelector(`.md-search-highlight[data-match-index="${targetIndex}"]`);
                if (!preview || !activeEl) return;
                const offset = activeEl.getBoundingClientRect().top - preview.getBoundingClientRect().top;
                preview.scrollTo({ top: Math.max(0, preview.scrollTop + offset - preview.clientHeight / 2), behavior: "smooth" });
            });
            return;
        }

        const match = matches[targetIndex];
        const textarea = textareaRef.current;
        if (!match || !textarea) return;

        // 編集欄: 該当を選択し、その行が中央に来るようにスクロール（折り返しを含めた行の高さで測る）
        textarea.setSelectionRange(match.start, match.end);
        const lineIndex = content.slice(0, match.start).split("\n").length - 1;
        const lineTop = getEditorLineTops()[lineIndex] ?? 0;
        textarea.scrollTo({ top: Math.max(0, lineTop - textarea.clientHeight / 2), behavior: "smooth" });

        // Split で同期がオフなら、プレビューもその行から作ったブロックへ移す（オンなら編集欄に追従する）
        if (mode === "split" && !isSyncActive && preview) {
            const block = collectPreviewBlocks(preview).filter((b) => b.line <= lineIndex).at(-1);
            if (block) preview.scrollTo({ top: Math.max(0, block.top - preview.clientHeight / 3), behavior: "smooth" });
        }
    }, [content, mode, getEditorLineTops, isSyncActive]);

    const handleNavigateMatch = useCallback((direction: "next" | "prev") => {
        if (effectiveTotalMatches <= 0) return;
        const nextIdx = getNextMatchIndex(searchIndex, effectiveTotalMatches, direction);
        setSearchIndex(nextIdx);
        scrollToMatch(nextIdx, editorMatches);
    }, [effectiveTotalMatches, searchIndex, editorMatches, scrollToMatch]);

    // 検索クエリや正規表現モードが変更された時に先頭へ移動（最新のマッチ一覧を参照する）
    const jumpToFirstMatch = useEffectEvent((query: string) => {
        setSearchIndex(0);
        if (query.trim() && editorMatches.length > 0) {
            scrollToMatch(0, editorMatches);
        }
    });

    useEffect(() => {
        jumpToFirstMatch(searchQuery);
    }, [searchQuery, isRegex]);

    const handleSearchInputKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setSearchQuery("");
            textareaRef.current?.focus();
        } else if (e.key === "Enter") {
            e.preventDefault();
            handleNavigateMatch(e.shiftKey ? "prev" : "next");
        } else if (e.key === "ArrowDown") {
            e.preventDefault();
            handleNavigateMatch("next");
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            handleNavigateMatch("prev");
        }
    }, [handleNavigateMatch]);

    const lineCount = useMemo(() => {
        return content === "" ? 1 : content.split("\n").length;
    }, [content]);

    const headerTitle = (
        <div className="md-modal-header-row">
            {linkHistory.length > 0 && (
                <button
                    type="button"
                    className="md-header-back-btn"
                    onClick={handleBack}
                    aria-label="前のファイルに戻る"
                    title={`前のファイルに戻る: ${linkHistory[linkHistory.length - 1]}`}
                >
                    <ArrowLeft size={14} />
                </button>
            )}
            <span className="md-modal-title-text" title={`Markdown編集: ${fileName}`}>
                Markdown編集: {fileName}
            </span>

            {/* 検索バー */}
            <div className="md-header-search">
                <Search size={13} className="search-icon" />
                <input
                    ref={searchInputRef}
                    type="text"
                    placeholder={isRegex ? "正規表現... (Cmd/Ctrl+F)" : "検索... (Cmd/Ctrl+F)"}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={handleSearchInputKeyDown}
                />
                {searchQuery && (
                    <button
                        type="button"
                        className="search-clear-btn"
                        onClick={() => {
                            setSearchQuery("");
                            searchInputRef.current?.focus();
                        }}
                        title="検索をクリア (Esc)"
                    >
                        <X size={12} />
                    </button>
                )}
                {searchQuery.trim() && (
                    <span
                        className="search-count-badge"
                        title="現在ヒット位置 / 総ヒット件数 (Enter: 次へ / Shift+Enter: 前へ)"
                    >
                        {effectiveTotalMatches > 0 ? `${searchIndex + 1}/${effectiveTotalMatches}` : "0/0"}
                    </span>
                )}
                <button
                    type="button"
                    className="search-nav-btn"
                    onClick={() => handleNavigateMatch("prev")}
                    disabled={effectiveTotalMatches <= 0}
                    title="前のヒット (Shift+Enter / ↑)"
                >
                    <ChevronUp size={13} />
                </button>
                <button
                    type="button"
                    className="search-nav-btn"
                    onClick={() => handleNavigateMatch("next")}
                    disabled={effectiveTotalMatches <= 0}
                    title="次のヒット (Enter / ↓)"
                >
                    <ChevronDown size={13} />
                </button>
                <button
                    type="button"
                    className={`regex-toggle ${isRegex ? "active" : ""}`}
                    onClick={() => setIsRegex(!isRegex)}
                    title="正規表現 (Regex)"
                >
                    .*
                </button>
            </div>

            {/* モード切替 */}
            <div className="md-header-modes" role="tablist" aria-label="editor mode">
                <button className={mode === "edit" ? "active" : ""} onClick={() => setMode("edit")} type="button">
                    Edit
                </button>
                <button className={mode === "split" ? "active" : ""} onClick={() => setMode("split")} type="button">
                    Split
                </button>
                <button className={mode === "preview" ? "active" : ""} onClick={() => setMode("preview")} type="button">
                    Preview
                </button>
            </div>

            <button
                type="button"
                className={`md-header-sync-btn ${scrollSync ? "active" : ""}`}
                onClick={toggleScrollSync}
                aria-pressed={scrollSync}
                aria-label="スクロール同期"
                title={scrollSync ? "左右のスクロール同期: オン（クリックでオフ）" : "左右のスクロール同期: オフ（クリックでオン）"}
                disabled={mode !== "split"}
            >
                <Link2 size={13} />
                同期
            </button>

            <button
                type="button"
                className={`md-header-sync-btn ${showOutline ? "active" : ""}`}
                onClick={toggleOutline}
                aria-pressed={showOutline}
                aria-label="目次"
                title={headings.length >= 2
                    ? (showOutline ? "目次: 表示中（クリックで隠す）" : "目次: 非表示（クリックで表示）")
                    : "見出しが2つ以上あると目次を表示できます"}
                disabled={headings.length < 2}
            >
                <ListTree size={13} />
                目次
            </button>

            {/* ステータス情報 */}
            <div className="md-header-status">
                <span className="md-header-lines">{lineCount}行</span>
                <span className={`md-header-save-state ${hasChanges ? "unsaved" : "saved"}`}>
                    {hasChanges ? "未保存" : "保存済"}
                </span>
            </div>

            {/* 保存・キャンセル */}
            <div className="md-header-actions">
                <button
                    type="button"
                    className="btn-header-secondary"
                    onClick={handleClose}
                    disabled={isSaving}
                >
                    キャンセル
                </button>
                <button
                    type="button"
                    className="btn-header-primary"
                    onClick={() => void handleSave(false)}
                    disabled={isSaving}
                    title="保存して閉じる（Cmd/Ctrl+S は保存して編集を続ける）"
                >
                    {isSaving ? "保存中..." : "保存して閉じる"}
                </button>
            </div>
        </div>
    );

    return (
        <Modal
            isOpen={isOpen}
            onClose={handleClose}
            title={headerTitle}
            width="95vw"
            height="92vh"
        >
            <div className="markdown-editor-shell" ref={shellRef}>
                <div className="markdown-editor-body">
                {isOutlineVisible && (
                    <MarkdownOutline headings={headings} activeLine={activeHeadingLine} onSelect={handleOutlineSelect} />
                )}
                <div className={`markdown-editor-workspace mode-${mode}`}>
                    {mode !== "preview" && (
                        <section className="markdown-editor-pane markdown-editor-input-pane">
                            <MarkdownSourceEditor
                                textareaRef={textareaRef}
                                overlayRef={overlayRef}
                                value={content}
                                onChange={updateContent}
                                onScroll={() => handlePaneScroll("editor")}
                                matches={searchQuery.trim() ? editorMatches : NO_MATCHES}
                                activeMatchIndex={searchIndex}
                            />
                        </section>
                    )}

                    {mode !== "edit" && (
                        <section className="markdown-editor-pane markdown-editor-preview-pane">
                            {previewError && (
                                <div className="markdown-preview-error" role="alert" style={{ color: "#d33", padding: "8px" }}>
                                    プレビューを表示できませんでした: {previewError}（詳細はコンソールを確認してください）
                                </div>
                            )}
                            <div
                                ref={previewRef}
                                className="markdown-editor-preview markdown-preview-content"
                                onScroll={() => handlePaneScroll("preview")}
                                onClick={handlePreviewClick}
                                dangerouslySetInnerHTML={previewInnerHtml}
                            />
                        </section>
                    )}
                </div>
                </div>
            </div>
        </Modal>
    );
}
