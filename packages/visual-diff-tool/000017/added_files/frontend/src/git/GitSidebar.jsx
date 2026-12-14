/**
 * Git差分の左サイドバー。フォルダー／Markdownの指定、変更ファイルの一覧（種類・変更種別・絞り込み）、
 * HTML出力に含めるファイルのチェック、HTMLプレビューの作成、選んだファイルのコミット／pushをまとめる。
 * 一覧のチェックは下部の切替（HTML出力 / コミット）に合わせて、出力対象またはコミット対象を表す。
 * ファイルは ← / → キーでも順に移動できる。
 * 各ファイルの履歴ボタンで、そのファイルのコミットごとの差分（GitHistoryList）に切り替える。
 * Markdown を指定したときは「リンク先のファイルも含める」で、ノートだけか、リンク先も含めるかを選ぶ。
 * レビューの進み具合: 各ファイルの「確認済み」ボタン（V キー）、上部の「確認済み n / 全体」のバー、
 * 「すべて / 未確認 / コメントあり」の絞り込み（lib/reviewProgress.js）。
 * 一覧のチェックが何の対象か（コミット / HTML出力）を一覧の上に書き、チェックの色も切り替える（下部の切替と同じ）。
 * 各行の「ファイルを開く」（既定のアプリで開く）と「変更を破棄」（HEAD に戻す。未コミットのファイルはごみ箱へ）は
 * VS Code のソース管理と同じ操作で、確認済み・履歴のボタンと同じくポインターを置いた行だけに出す。
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Box, ChevronDown, CircleCheck, Download, FileText, FolderOpen, ExternalLink, GitCommitHorizontal, History, Image, Loader2, MessageSquare, PenTool, RefreshCw, Search, Undo2 } from "lucide-react";
import { filterReviewFiles, isFileReviewed, REVIEW_FILTERS, reviewProgress } from "../lib/reviewProgress.js";
import { changeTypeLabel } from "./gitLabels.js";
import { GitHistoryList } from "./GitHistoryList.jsx";
import { cadViewKey, cadViewLabel, cadViewMode } from "../cad-view/cadViewModel.js";

const KIND_ICONS = { image: Image, text: FileText, "3d": Box };

export function GitSidebar({
  formatOnlyPaths = [],
  commentCounts = {},
  reviewedMap = {},
  onToggleReviewed,
  onOpenFile,
  onDiscardFile,
  folder,
  folderHistory,
  onFolderChange,
  onLoad,
  info,
  files,
  targets,
  currentFile,
  currentView,
  busy,
  onSelectTarget,
  excludedPaths,
  onToggleExport,
  onIncludeAll,
  onExcludeAll,
  onExport,
  exportBusy,
  commitSelected,
  onToggleCommit,
  onCommitAll,
  onCommitNone,
  commitMessage,
  onCommitMessageChange,
  pushAfterCommit,
  onPushAfterCommitChange,
  onCommit,
  commitBusy,
  includeLinks = true,
  onIncludeLinksChange,
  history = null,
  onOpenHistory,
  onCloseHistory,
}) {
  const [historyOpen, setHistoryOpen] = useState(false);
  // コミット欄は既定で開いておき、選択中の「コミット」ボタンを押すと本文（メッセージ・push・実行）を閉じ開きする。
  const [panelMode, setPanelMode] = useState("commit");
  const [commitOpen, setCommitOpen] = useState(true);
  const commitMode = panelMode === "commit";
  const folderInputRef = useRef(null);

  // 長いパスは末尾（フォルダー名・ファイル名）が見えるようにする。入力中は触らない。
  useEffect(() => {
    const input = folderInputRef.current;
    if (input && document.activeElement !== input) input.scrollLeft = input.scrollWidth;
  }, [folder, info]);
  const [filterText, setFilterText] = useState("");
  // 入力欄が Markdown を指している（または Markdown から読み込んだ）ときだけ、リンク先を含めるかを選べる
  const markdownSource = /\.md$/i.test(folder.trim()) || Boolean(info?.source_markdown);
  const [reviewFilter, setReviewFilter] = useState("all");
  const repoRoot = info?.repo_root;
  const progress = reviewProgress(files, reviewedMap, repoRoot);
  const query = filterText.trim().toLowerCase();
  const visibleFiles = useMemo(() => {
    const byReview = filterReviewFiles(files, reviewFilter, { map: reviewedMap, repoRoot, commentCounts });
    return query ? byReview.filter((file) => file.path.toLowerCase().includes(query)) : byReview;
  }, [files, query, reviewFilter, reviewedMap, repoRoot, commentCounts]);
  const exportCount = files.filter((file) => !excludedPaths.includes(file.path)).length;
  const commitCount = files.filter((file) => commitSelected.includes(file.path)).length;
  const canCommit = commitCount > 0 && commitMessage.trim().length > 0 && !busy && !commitBusy;

  function targetIndex(file, mode) {
    return targets.findIndex((target) => target.file.path === file.path && (!mode || target.mode === mode));
  }

  return (
    <aside className="git-sidebar" aria-label="Gitの変更ファイル">
      <div className="git-source">
        <label className="field-label" htmlFor="git-folder-input">リポジトリのフォルダー / Markdown</label>
        <div className="git-source-row">
          <div className="git-folder-box">
            <input
              id="git-folder-input"
              ref={folderInputRef}
              className="input"
              title={folder}
              type="text"
              value={folder}
              placeholder="/path/to/repo または note.md"
              spellCheck={false}
              onChange={(event) => onFolderChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") onLoad();
              }}
              onBlur={(event) => {
                event.currentTarget.scrollLeft = event.currentTarget.scrollWidth;
              }}
            />
            <button
              type="button"
              className="git-history-toggle"
              title="最近使ったフォルダー"
              aria-label="最近使ったフォルダー"
              aria-expanded={historyOpen}
              disabled={!folderHistory.length}
              onClick={() => setHistoryOpen((open) => !open)}
            >
              <ChevronDown size={15} />
            </button>
            {historyOpen && folderHistory.length > 0 && (
              <div className="git-history" role="listbox" aria-label="最近使ったフォルダー">
                {folderHistory.map((item) => (
                  <button
                    type="button"
                    role="option"
                    aria-selected={item === folder}
                    key={item}
                    title={item}
                    onClick={() => {
                      onFolderChange(item);
                      setHistoryOpen(false);
                    }}
                  >
                    {item}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button type="button" className="btn btn-primary btn-icon" title={info ? "再読み込み" : "読み込み"} aria-label="読み込み" disabled={!folder || busy} onClick={() => onLoad()}>
            {busy ? <Loader2 className="spin" size={16} /> : info ? <RefreshCw size={16} /> : <FolderOpen size={16} />}
          </button>
        </div>
        {markdownSource && (
          <label className="git-include-links" title="オンにすると、ノートからリンク・埋め込みしている画像・ノート・3Dモデルの変更も一覧に含めます">
            <input
              type="checkbox"
              checked={includeLinks}
              disabled={busy}
              onChange={(event) => onIncludeLinksChange?.(event.target.checked)}
            />
            リンク先のファイルも含める
          </label>
        )}
        {info && (
          <p className="git-source-meta">
            {files.length}件の変更{info.source_markdown ? (info.include_links === false ? " ・ このノートのみ" : " ・ ノートとリンク先") : ""}
          </p>
        )}
      </div>

      {info && history ? (
        <GitHistoryList
          history={history}
          targets={targets}
          currentFile={currentFile}
          currentView={currentView}
          onSelectTarget={onSelectTarget}
          onClose={onCloseHistory}
        />
      ) : info ? (
        <>
          {files.length > 0 && (
            <div className="review-progress" title="確認済みにしたファイルの数（確認したあとに変わったファイルは未確認に戻ります）">
              <div className="review-progress-head">
                <span>確認済み <strong>{progress.reviewed}</strong> / {progress.total}</span>
                {progress.total > 0 && progress.reviewed === progress.total && <span className="review-progress-done">すべて確認しました</span>}
              </div>
              <div className="review-progress-bar" aria-hidden="true">
                <span style={{ width: `${progress.total ? (progress.reviewed / progress.total) * 100 : 0}%` }} />
              </div>
              <div className="segmented full review-filter" role="group" aria-label="一覧の絞り込み">
                {REVIEW_FILTERS.map((item) => (
                  <button type="button" key={item.id} className={reviewFilter === item.id ? "active" : ""} onClick={() => setReviewFilter(item.id)}>
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {files.length > 3 && (
            <label className="git-filter">
              <Search size={14} />
              <input type="text" value={filterText} placeholder="ファイル名で絞り込み" onChange={(event) => setFilterText(event.target.value)} />
            </label>
          )}
          {files.length > 0 && (
            <p className={`git-list-legend ${commitMode ? "commit" : "export"}`} title="チェックの意味は、下の切替（HTML出力 / コミット）で変わります">
              <span className="git-list-legend-box" aria-hidden="true" />
              チェック ＝ {commitMode ? "コミットする" : "HTMLに出力する"}
            </p>
          )}
          {visibleFiles.length === 0 && files.length > 0 && (
            <p className="git-empty">{reviewFilter === "unreviewed" ? "未確認のファイルはありません。" : reviewFilter === "commented" ? "コメントのあるファイルはありません。" : "一致するファイルはありません。"}</p>
          )}
          <ul className={`git-file-list ${commitMode ? "commit-mode" : "export-mode"}`}>
            {visibleFiles.map((file) => {
              const Icon = KIND_ICONS[file.kind] ?? FileText;
              const included = commitMode ? commitSelected.includes(file.path) : !excludedPaths.includes(file.path);
              const isCurrent = currentFile?.path === file.path;
              const reviewed = isFileReviewed(reviewedMap, repoRoot, file);
              const name = file.path.split("/").pop();
              const dir = file.path.slice(0, file.path.length - name.length);
              const excalidrawIndex = file.kind === "text" && file.embedded_excalidraw ? targetIndex(file, "excalidraw") : -1;
              const cadViews = file.kind === "text" ? file.cad_views ?? [] : [];
              const subViewOpen = currentView === "excalidraw" || cadViewKey(currentView) !== null;
              return (
                <li key={file.path} className={isCurrent ? "current" : ""}>
                  <div className={`git-file ${isCurrent && !subViewOpen ? "active" : ""} ${reviewed ? "reviewed" : ""}`}>
                    <input
                      type="checkbox"
                      checked={included}
                      title={commitMode ? "コミットに含める" : "HTML出力に含める"}
                      aria-label={`${file.path} を${commitMode ? "コミット" : "HTML出力"}に含める`}
                      onChange={(event) => (commitMode ? onToggleCommit : onToggleExport)(file.path, event.target.checked)}
                    />
                    <button type="button" className="git-file-main" onClick={() => onSelectTarget(targetIndex(file))} title={file.path}>
                      <Icon size={16} className={`kind-icon kind-${file.kind}`} />
                      <span className="git-file-text">
                        <span className="git-file-name">{name}</span>
                        {dir && <span className="git-file-dir">{dir}</span>}
                      </span>
                      {formatOnlyPaths.includes(file.path) && (
                        <span className="badge format-only" title="空白・空行・箇条書き記号など、書式だけの違いです（開いたファイルだけ判定）">書式のみ</span>
                      )}
                      {commentCounts[file.path] > 0 && (
                        // コメント（画像メモ・テキストのメモ・3D注記）を付けたファイルが一覧で分かるようにする
                        <span className="comment-count" title={`コメント ${commentCounts[file.path]} 件`} aria-label={`コメント ${commentCounts[file.path]} 件`}>
                          <MessageSquare size={12} />
                          {commentCounts[file.path]}
                        </span>
                      )}
                      <span className={`badge ${file.change_type}`}>{changeTypeLabel(file.change_type)}</span>
                    </button>
                    <button
                      type="button"
                      className={`git-file-review-button ${reviewed ? "on" : ""}`}
                      aria-pressed={reviewed}
                      title={reviewed ? "確認済みを外す（V）" : "確認済みにする（V）"}
                      aria-label={`${file.path} を${reviewed ? "未確認に戻す" : "確認済みにする"}`}
                      onClick={() => onToggleReviewed?.(file)}
                    >
                      <CircleCheck size={15} />
                    </button>
                    <button
                      type="button"
                      className="git-file-action-button"
                      disabled={!file.has_current}
                      title={file.has_current ? "ファイルを開く（既定のアプリ）" : "削除されたファイルは開けません"}
                      aria-label={`${file.path} を開く`}
                      onClick={() => onOpenFile?.(file)}
                    >
                      <ExternalLink size={14} />
                    </button>
                    <button
                      type="button"
                      className="git-file-action-button danger"
                      disabled={busy || commitBusy}
                      title={file.has_head ? "変更を破棄（最後のコミットの内容に戻す）" : "変更を破棄（ファイルをごみ箱へ移す）"}
                      aria-label={`${file.path} の変更を破棄`}
                      onClick={() => onDiscardFile?.(file)}
                    >
                      <Undo2 size={15} />
                    </button>
                    <button
                      type="button"
                      className="git-file-history-button"
                      disabled={!file.has_head || busy}
                      title={file.has_head ? "このファイルの履歴（コミットごとの差分）を見る" : "まだコミットされていないので、履歴はありません"}
                      aria-label={`${file.path} の履歴を見る`}
                      onClick={() => onOpenHistory?.(file)}
                    >
                      <History size={15} />
                    </button>
                  </div>
                  {excalidrawIndex >= 0 && (
                    <button
                      type="button"
                      className={`git-subtarget ${isCurrent && currentView === "excalidraw" ? "active" : ""}`}
                      onClick={() => onSelectTarget(excalidrawIndex)}
                    >
                      <PenTool size={14} />
                      埋め込みExcalidraw図
                    </button>
                  )}
                  {cadViews.map((view) => {
                    const mode = cadViewMode(view.key);
                    const index = targetIndex(file, mode);
                    if (index < 0) return null;
                    return (
                      <button
                        key={mode}
                        type="button"
                        className={`git-subtarget ${isCurrent && currentView === mode ? "active" : ""}`}
                        title="ノートに表示している3D（視点・断面・注記）を画像として比べる"
                        onClick={() => onSelectTarget(index)}
                      >
                        <Box size={14} />
                        {cadViewLabel(view)}
                      </button>
                    );
                  })}
                </li>
              );
            })}
            {!visibleFiles.length && <li className="git-empty">{files.length ? "一致するファイルがありません" : "変更されたファイルはありません"}</li>}
          </ul>
          <div className="git-export">
            <div className="segmented full" role="group" aria-label="一覧のチェックの用途">
              <button type="button" className={commitMode ? "" : "active"} aria-pressed={!commitMode} onClick={() => setPanelMode("export")}>
                <Download size={14} />HTML出力
              </button>
              <button
                type="button"
                className={commitMode ? "active" : ""}
                aria-pressed={commitMode}
                aria-expanded={commitMode ? commitOpen : undefined}
                title={commitMode ? (commitOpen ? "コミット欄を閉じる" : "コミット欄を開く") : undefined}
                onClick={() => {
                  if (commitMode) {
                    setCommitOpen((open) => !open);
                  } else {
                    setPanelMode("commit");
                    setCommitOpen(true);
                  }
                }}
              >
                <GitCommitHorizontal size={14} />コミット
              </button>
            </div>
            {commitMode ? (
              <>
                <div className="git-export-head">
                  <span>コミット <strong>{commitCount}</strong> / {files.length}</span>
                  <span className="git-export-toggles">
                    <button type="button" className="link-button" disabled={!files.length} onClick={onCommitAll}>すべて</button>
                    <button type="button" className="link-button" disabled={!files.length} onClick={onCommitNone}>なし</button>
                  </span>
                </div>
                {commitOpen && (
                  <>
                <textarea
                  className="input git-commit-message"
                  aria-label="コミットメッセージ"
                  placeholder="コミットメッセージ（1行目が要約）"
                  rows={3}
                  value={commitMessage}
                  spellCheck={false}
                  onChange={(event) => onCommitMessageChange(event.target.value)}
                  onKeyDown={(event) => {
                    if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && canCommit) onCommit();
                  }}
                />
                <label className="git-commit-push">
                  <input type="checkbox" checked={pushAfterCommit} onChange={(event) => onPushAfterCommitChange(event.target.checked)} />
                  コミット後にpushする
                </label>
                <button type="button" className="btn btn-primary" disabled={!canCommit} onClick={onCommit}>
                  {commitBusy ? <Loader2 className="spin" size={16} /> : <GitCommitHorizontal size={16} />}
                  {pushAfterCommit ? "コミットしてpush" : "コミット"}
                </button>
                  </>
                )}
              </>
            ) : (
              <>
                <div className="git-export-head">
                  <span>HTML出力 <strong>{exportCount}</strong> / {files.length}</span>
                  <span className="git-export-toggles">
                    <button type="button" className="link-button" disabled={!files.length} onClick={onIncludeAll}>すべて</button>
                    <button type="button" className="link-button" disabled={!files.length} onClick={onExcludeAll}>なし</button>
                  </span>
                </div>
                <button type="button" className="btn btn-primary" disabled={!exportCount || busy || exportBusy} onClick={onExport}>
                  {exportBusy ? <Loader2 className="spin" size={16} /> : <Download size={16} />}
                  HTMLプレビューを作成
                </button>
              </>
            )}
          </div>
        </>
      ) : (
        <div className="git-intro">
          <FolderOpen size={30} strokeWidth={1.5} />
          <p>Git管理しているフォルダー、またはObsidianのMarkdownファイルを指定すると、HEAD（最後のコミット）からの変更を一覧します。</p>
          <ul>
            <li>画像・図面は位置を合わせて差分を表示</li>
            <li>テキストは左右に並べて行ごとに比較・編集</li>
            <li>STEPファイルは3Dで比較</li>
          </ul>
        </div>
      )}
    </aside>
  );
}
