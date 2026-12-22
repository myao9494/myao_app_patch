/**
 * 検索結果一覧コンポーネント。
 * 通常キーワード検索、ベクトル検索、ハイブリッド検索の結果カードを一覧描画する。
 * 一致理由バッジ（両方一致・意味一致・キーワード一致）や核心文（salient_sentence）、
 * 類似度・融合スコア、アクション（パスコピー、Explorer/Finderで開く、削除、無視）を提供する。
 **/
import { useEffect, useRef, useState } from "react";
import { openFileLocation } from "../api/client";
import { catppuccinIconForResult } from "../fileIcon";
import type { SearchResult } from "../types";
import { getOpenLocationLabel } from "../openLocationLabel";
import { buildOpenHubFileUrl, buildOpenHubFolderUrl, OPEN_HUB_LINK_REL } from "../openHub";

type ResultsListProps = {
  items: SearchResult[];
  /** 表示中の結果を探した検索語。まだ検索していなければ null */
  searchedQuery: string | null;
  isSearching: boolean;
  dateField: "created" | "modified";
  onResultOpen: (fileId: number) => void;
  onGanttTaskOpen: (taskId: number) => void;
  onResultDelete: (fileId: number, fullPath: string) => void;
  onResultIgnore: (fileId: number, fullPath: string) => void;
  ignoringResultPath: string | null;
};

/**
 * 検索方式に応じた一致理由バッジを描画する。
 */
function renderMatchBadge(matchSource?: "keyword" | "vector" | "both" | null) {
  if (matchSource === "both") {
    return <span className="result-match-badge match-both" title="キーワードとベクトルの両方でヒット">🌟 両方一致</span>;
  }
  if (matchSource === "vector") {
    return <span className="result-match-badge match-vector" title="意味・概念の類似度でヒット">🔮 意味一致</span>;
  }
  if (matchSource === "keyword") {
    return <span className="result-match-badge match-keyword" title="キーワード一致でヒット">🏷️ キーワード一致</span>;
  }
  return null;
}

/**
 * 検索結果のフルパスから親フォルダの絶対パスを取り出す。
 */
function getFolderPath(fullPath: string): string {
  const lastSeparatorIndex = Math.max(fullPath.lastIndexOf("/"), fullPath.lastIndexOf("\\"));
  if (lastSeparatorIndex < 0) {
    return fullPath;
  }
  if (lastSeparatorIndex === 0) {
    return fullPath.slice(0, 1);
  }

  const parentPath = fullPath.slice(0, lastSeparatorIndex);
  if (/^[A-Za-z]:$/.test(parentPath)) {
    return `${parentPath}${fullPath[lastSeparatorIndex]}`;
  }

  return parentPath;
}

function fallbackCopyTextToClipboard(text: string): boolean {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.left = "0";
  textarea.style.opacity = "0";

  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();

  let didCopy = false;

  try {
    didCopy = document.execCommand("copy");
  } catch (error) {
    console.error("Fallback copy failed.", error);
  } finally {
    document.body.removeChild(textarea);
  }

  return didCopy;
}

/**
 * Web 結果のスニペットから Text Fragment に使う短い語を取り出す。
 */
function buildWebTextFragmentUrl(item: SearchResult): string {
  const match = item.snippet.match(/<mark>(.*?)<\/mark>/i);
  if (!match?.[1]) {
    return item.full_path;
  }
  const highlightedText = match[1].replace(/<[^>]+>/g, "").trim();
  if (!highlightedText) {
    return item.full_path;
  }
  return `${item.full_path}#:~:text=${encodeURIComponent(highlightedText)}`;
}

type ResultCardProps = {
  item: SearchResult;
  dateField: "created" | "modified";
  openLocationLabel: string;
  copiedFileId: number | null;
  openingLocationFileId: number | null;
  onCopyFullPath: (fileId: number, fullPath: string) => Promise<void>;
  onOpenLocation: (fileId: number, fullPath: string) => Promise<void>;
  onResultOpen: (fileId: number) => void;
  onGanttTaskOpen: (taskId: number) => void;
  onResultDelete: (fileId: number, fullPath: string) => void;
  onResultIgnore: (fileId: number, fullPath: string) => void;
  ignoringResultPath: string | null;
};

/**
 * スニペットが5行を超える場合のみ、展開・折りたたみ操作を表示する。
 */
function ResultCard({
  item,
  dateField,
  openLocationLabel,
  copiedFileId,
  openingLocationFileId,
  onCopyFullPath,
  onOpenLocation,
  onResultOpen,
  onGanttTaskOpen,
  onResultDelete,
  onResultIgnore,
  ignoringResultPath,
}: ResultCardProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isSnippetExpandable, setIsSnippetExpandable] = useState(false);
  const snippetRef = useRef<HTMLParagraphElement | null>(null);
  const folderPath = getFolderPath(item.full_path);
  // ローカルの検索結果は、別アプリが提供するファイルハブ（Open hub）で開く
  const fullPathUrl = buildOpenHubFileUrl(item.full_path);
  const folderUrl = buildOpenHubFolderUrl(item.result_kind === "folder" ? item.full_path : folderPath);
  const isWebResult = item.source_type === "web";
  const isGanttResult = item.source_type === "gantt";
  const ganttTaskId = Math.abs(item.file_id);
  const primaryUrl = isGanttResult ? "#" : isWebResult ? buildWebTextFragmentUrl(item) : item.result_kind === "folder" ? folderUrl : fullPathUrl;

  useEffect(() => {
    const snippetElement = snippetRef.current;
    if (!snippetElement) {
      return undefined;
    }

    const updateSnippetExpandable = () => {
      setIsSnippetExpandable(snippetElement.scrollHeight > snippetElement.clientHeight);
    };

    updateSnippetExpandable();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", updateSnippetExpandable);

      return () => window.removeEventListener("resize", updateSnippetExpandable);
    }

    const resizeObserver = new ResizeObserver(() => {
      updateSnippetExpandable();
    });
    resizeObserver.observe(snippetElement);

    return () => resizeObserver.disconnect();
  }, [item.snippet, isExpanded]);

  return (
    <article className="result-card">
      <div className="result-path">
        <code className="result-path-text" title="ドラッグして部分選択できます">
          {item.full_path}
        </code>
        <div className="result-path-actions">
          {!isGanttResult ? (
            <button
              type="button"
              className="result-copy-button"
              onClick={() => void onCopyFullPath(item.file_id, item.full_path)}
              title="フルパスをコピー"
            >
              パスをコピー
            </button>
          ) : null}
          {!isWebResult && !isGanttResult ? (
            <button
              type="button"
              className="result-open-location-button"
              onClick={() => void onOpenLocation(item.file_id, item.result_kind === "folder" ? item.full_path : folderPath)}
              title={item.result_kind === "folder" ? openLocationLabel : `${openLocationLabel}（親フォルダ）`}
              disabled={openingLocationFileId === item.file_id}
            >
              {openingLocationFileId === item.file_id ? "開いています..." : openLocationLabel}
            </button>
          ) : null}
          {!isWebResult && !isGanttResult ? (
            <a
              className="result-folder-link"
              href={folderUrl}
              target="_blank"
              rel={OPEN_HUB_LINK_REL}
              title={item.result_kind === "folder" ? "フォルダを開く" : "親フォルダを開く"}
            >
              フォルダを開く
            </a>
          ) : null}
          {item.result_kind === "file" && !isWebResult && !isGanttResult ? (
            <button
              type="button"
              className="result-ignore-button"
              onClick={() => onResultIgnore(item.file_id, item.full_path)}
              title="このファイルを無視リストへ追加"
              disabled={ignoringResultPath === item.full_path}
            >
              {ignoringResultPath === item.full_path ? "無視中..." : "無視"}
            </button>
          ) : null}
          {item.result_kind === "file" && !isWebResult && !isGanttResult ? (
            <button
              type="button"
              className="result-delete-button"
              onClick={() => onResultDelete(item.file_id, item.full_path)}
              title="ファイルを完全に削除"
            >
              削除
            </button>
          ) : null}
          {copiedFileId === item.file_id ? (
            <span className="result-path-status">コピーしました</span>
          ) : null}
          {isGanttResult && item.gantt_link ? (
            <a
              className="result-folder-link"
              href={item.gantt_link}
              target="_blank"
              rel="noreferrer"
              title="gantt に設定されたリンクを開く"
            >
              ganttのリンクを開く
            </a>
          ) : null}
        </div>
      </div>
      <div className="result-header">
        <h3>
          <a
            className="result-file-link"
            href={primaryUrl}
            target="_blank"
            rel={isWebResult || isGanttResult ? "noreferrer" : OPEN_HUB_LINK_REL}
            onClick={(event) => {
              if (item.result_kind === "file") {
                if (isGanttResult) {
                  event.preventDefault();
                  onGanttTaskOpen(ganttTaskId);
                } else {
                  onResultOpen(item.file_id);
                }
              }
            }}
          >
            <img
              className="result-file-icon"
              src={`/icons/catppuccin/${catppuccinIconForResult(item)}`}
              alt=""
              aria-hidden="true"
            />
            {item.file_name}
          </a>
          {renderMatchBadge(item.match_source)}
        </h3>
        <div className="result-meta">
          <span>{dateField === "created" ? "作成" : "編集"}: {new Date(dateField === "created" ? item.created_at : item.mtime).toLocaleString()}</span>
          {isGanttResult ? <span>種別: gantt</span> : isWebResult ? <span>種別: Web</span> : item.result_kind === "file" ? <span>アクセス: {item.click_count}</span> : <span>種別: フォルダ</span>}
          {item.hybrid_score != null ? <span>融合スコア: {(item.hybrid_score * 100).toFixed(1)}%</span> : null}
          {item.vector_score != null ? <span>意味類似度: {(item.vector_score * 100).toFixed(1)}%</span> : null}
        </div>
      </div>
      {item.salient_sentence ? (
        <div className="result-salient-sentence" title="意味的に最も関連性の高い核心文">
          <span className="salient-badge">💡 核心文</span>
          <span className="salient-text">{item.salient_sentence}</span>
        </div>
      ) : null}
      <div className="result-snippet-wrapper">
        <p
          ref={snippetRef}
          className={`result-snippet ${isExpanded ? "" : "result-snippet-clamped"}`.trim()}
          dangerouslySetInnerHTML={{ __html: item.snippet }}
        />
        {isSnippetExpandable ? (
          <button
            type="button"
            className="result-snippet-toggle"
            onClick={() => setIsExpanded((current) => !current)}
            aria-expanded={isExpanded}
          >
            {isExpanded ? "折りたたむ" : "もっと見る"}
          </button>
        ) : null}
      </div>
    </article>
  );
}

/** 結果が無いときの文言。1 文字の語は、2 文字ずつ作った本文の索引では見つからないことが多い */
function describeEmptyResults(searchedQuery: string | null, isSearching: boolean): string {
  if (isSearching) {
    return "検索しています…";
  }
  if (searchedQuery === null) {
    return "検索語を入力してください。";
  }
  const hasSingleCharacterTerm = searchedQuery.split(/\s+/).some((term) => [...term].length === 1);
  return hasSingleCharacterTerm
    ? "一致する結果はありません。1 文字の語は、本文ではほとんど見つかりません（ファイル名とフォルダ名は調べます）。2 文字以上で検索してください。"
    : "一致する結果はありません。";
}

export function ResultsList({
  items,
  searchedQuery,
  isSearching,
  dateField,
  onResultOpen,
  onGanttTaskOpen,
  onResultDelete,
  onResultIgnore,
  ignoringResultPath,
}: ResultsListProps) {
  const [copiedFileId, setCopiedFileId] = useState<number | null>(null);
  const [openingLocationFileId, setOpeningLocationFileId] = useState<number | null>(null);

  const openLocationLabel = getOpenLocationLabel();

  useEffect(() => {
    if (copiedFileId === null) {
      return undefined;
    }

    const timeoutId = window.setTimeout(() => {
      setCopiedFileId(null);
    }, 1500);

    return () => window.clearTimeout(timeoutId);
  }, [copiedFileId]);

  const handleCopyFullPath = async (fileId: number, fullPath: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullPath);
      } else if (!fallbackCopyTextToClipboard(fullPath)) {
        throw new Error("Clipboard API is unavailable.");
      }

      setCopiedFileId(fileId);
    } catch (error) {
      if (fallbackCopyTextToClipboard(fullPath)) {
        setCopiedFileId(fileId);
        return;
      }

      console.error("Failed to copy full path.", error);
    }
  };

  const handleOpenLocation = async (fileId: number, fullPath: string) => {
    setOpeningLocationFileId(fileId);
    try {
      await openFileLocation(fullPath);
    } catch (error) {
      console.error("Failed to open file location.", error);
    } finally {
      setOpeningLocationFileId((currentFileId) => (currentFileId === fileId ? null : currentFileId));
    }
  };

  if (items.length === 0) {
    return <div className="empty-panel">{describeEmptyResults(searchedQuery, isSearching)}</div>;
  }

  return (
    <div className="results-list">
      {items.map((item) => (
        <ResultCard
          key={item.file_id}
          item={item}
          dateField={dateField}
          openLocationLabel={openLocationLabel}
          copiedFileId={copiedFileId}
          openingLocationFileId={openingLocationFileId}
          onCopyFullPath={handleCopyFullPath}
          onOpenLocation={handleOpenLocation}
          onResultOpen={onResultOpen}
          onGanttTaskOpen={onGanttTaskOpen}
          onResultDelete={onResultDelete}
          onResultIgnore={onResultIgnore}
          ignoringResultPath={ignoringResultPath}
        />
      ))}
    </div>
  );
}
