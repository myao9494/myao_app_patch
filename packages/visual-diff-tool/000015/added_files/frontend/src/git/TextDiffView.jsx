/**
 * テキスト差分の左右表示。変更後の行はその場で編集でき、行ごとにHEAD側の内容へ戻せる。
 * 行番号は共通行・置換行が左右同じ通し番号、追加行は「A」、削除行は「D」（Backend の text_diff.py が生成）。
 * 長い差分（WINDOWING_MIN_ROWS 行以上）は BLOCK_ROWS 行ごとのブロックに分け、画面の近くのブロックだけ描画する。
 * 行ごとに編集欄があるため、3万行を全部描画すると開くのに数秒、1文字の入力ごとに約1秒かかる。
 * 短いファイルは全行を描画する（描画していない行はブラウザーのページ内検索で見つからないため）。
 * Markdown では「書式の違いを無視」（既定ON）を切り替えられる。書式だけの違いの行（kind "format"）は
 * 変更として扱わず薄い色で示し、HEADへ戻すボタンも出さない。
 * readOnly（ファイルの履歴で過去のコミットを表示中）は、編集・保存・1行復元・メモを出さず、左右の見出しに版を付ける。
 * コメントは2種類: 上部の「ファイル全体へのコメント」（ファイル単位のメモ）と、行コメント（LineComments.jsx）。
 * 行コメントは行にポインターを置くと出る「＋」で付け、行の下にスレッドとして並べる。付ける側は
 * 変更後の行（削除行だけ変更前の行）で、行番号の列は左右共通の通し番号なのでファイル上の行と内容で場所を持つ。
 * 長いファイルで数か所だけ変わったときに変更を探さずに済むよう、変更のない行は前後3行を残して畳み（既定ON。
 * 「n 行の変更なし」をクリックで開く）、「前の変更／次の変更」（[ / ] キー）で変更箇所へ移動する（textDiffFolding.js）。
 * 上部の「文書」「コード」は、行の中の強調をどちら向けに作ったか（Backend が拡張子・中身から自動判別。item.diff_style）。
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronDown, ChevronUp, FileText, MessageSquarePlus, Save, UnfoldVertical } from "lucide-react";
import { changeHunkStarts, foldUnchangedRows, nextHunkIndex } from "./textDiffFolding.js";
import { lineCommentAnchor, placeLineComments } from "../lib/reviewComments.js";
import { LineCommentThread, OutdatedLineComments } from "./LineComments.jsx";
import { chunkItems, hasOnlyFormatChanges, isMarkdownPath, isTypingTarget, normalizeLineEndings } from "../lib/util.js";
import { oldRevisionLabel, revisionLabel } from "./gitHistory.js";

const WINDOWING_MIN_ROWS = 3000;
const BLOCK_ROWS = 200;
const ESTIMATED_ROW_HEIGHT = 25; // 未描画ブロックの仮の高さ（1行 + 罫線）。描画後は実測値を使う
const RENDER_MARGIN = "1200px 0px"; // スクロールしても空白が見えないよう、画面外もこの範囲は描画しておく

export function TextDiffView({
  file, item, memo, busy, previewBusy, dirty, onEditText, onSave, onRevertLine, ignoreFormat, onIgnoreFormatChange, onMemoChange, readOnly = false,
  lineComments = [], onAddLineComment, onUpdateLineComment, onDeleteLineComment,
}) {
  const canRevertFile = Boolean(file.has_head && file.has_current) && !readOnly;
  const editableLines = useMemo(() => normalizeLineEndings(item?.text_current ?? "").split("\n"), [item?.text_current]);
  const rows = item?.rows ?? [];
  const scrollRef = useRef(null);
  const markdown = isMarkdownPath(file.path);
  const formatOnly = markdown && ignoreFormat && hasOnlyFormatChanges(rows);
  const placedComments = useMemo(() => placeLineComments(rows, lineComments), [rows, lineComments]);
  const canComment = !readOnly && Boolean(onAddLineComment);
  // 入力欄を開いている行（rows の添字）。ファイルが変わったら閉じる
  const [composingRow, setComposingRow] = useState(null);
  // 変更のない行を畳むか（既定ON）と、開いた畳み（畳みの先頭の行の添字）
  const [foldEnabled, setFoldEnabled] = useState(true);
  const [expandedFolds, setExpandedFolds] = useState(() => new Set());
  // 「前の変更／次の変更」で移動した変更箇所（hunks の添字）と、目立たせる行
  const [currentHunk, setCurrentHunk] = useState(null);
  const [flashRow, setFlashRow] = useState(null);
  useEffect(() => {
    setComposingRow(null);
    setExpandedFolds(new Set());
    setCurrentHunk(null);
    setFlashRow(null);
    scrollRef.current?.scrollTo({ top: 0 });
  }, [file.path, file.new_rev]);
  const keepRows = useMemo(
    () => new Set([...placedComments.byRow.keys(), ...(composingRow === null ? [] : [composingRow])]),
    [placedComments, composingRow],
  );
  const displayItems = useMemo(
    () => foldUnchangedRows(rows, { keep: keepRows, expanded: expandedFolds, foldEnabled }),
    [rows, keepRows, expandedFolds, foldEnabled],
  );
  const blocks = useMemo(() => chunkItems(displayItems, BLOCK_ROWS), [displayItems]);
  const windowed = displayItems.length >= WINDOWING_MIN_ROWS;
  const hunks = useMemo(() => changeHunkStarts(rows), [rows]);

  // 画面の上端にある行（rows の添字）。移動の起点にする
  function topVisibleRow() {
    const container = scrollRef.current;
    if (!container) return -1;
    const top = container.getBoundingClientRect().top + 40; // 見出しの行の下
    const cells = container.querySelectorAll("[data-row-index]");
    for (const cell of cells) {
      if (cell.getBoundingClientRect().bottom > top) return Number(cell.dataset.rowIndex) - 1;
    }
    return -1;
  }

  function goToHunk(step) {
    const target = nextHunkIndex(hunks, currentHunk === null ? topVisibleRow() : hunks[currentHunk], step);
    if (target === null) return;
    setCurrentHunk(hunks.indexOf(target));
    setFlashRow(target);
    window.requestAnimationFrame(() => {
      const cell = scrollRef.current?.querySelector(`[data-row-index="${target}"]`);
      cell?.scrollIntoView({ block: "center" });
    });
  }

  // [ / ] で前／次の変更へ（入力中は除く）
  const goToHunkRef = useRef(goToHunk);
  goToHunkRef.current = goToHunk;
  useEffect(() => {
    function handleKeys(event) {
      if (isTypingTarget(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "]" || event.key === "[") {
        event.preventDefault();
        goToHunkRef.current(event.key === "]" ? 1 : -1);
      }
    }
    window.addEventListener("keydown", handleKeys);
    return () => window.removeEventListener("keydown", handleKeys);
  }, []);
  function renderRow(globalIndex) {
    const row = rows[globalIndex];
    const commentSide = lineCommentAnchor(row)?.side ?? null; // コメントが付く側（印を出す側）
    const anchorSide = canComment ? commentSide : null; // ＋を出す側
    const rowComments = placedComments.byRow.get(globalIndex) ?? [];
    const startComment = () => setComposingRow(globalIndex);
    const flash = flashRow === globalIndex;
    return (
      <React.Fragment key={`row-${globalIndex}`}>
        <DiffCodeCell side="old" row={row} rowIndex={globalIndex} flash={flash} onComment={anchorSide === "old" ? startComment : null} commentCount={commentSide === "old" ? rowComments.length : 0} />
        <DiffActionCell row={row} busy={busy || previewBusy} onRevertLine={canRevertFile ? onRevertLine : null} />
        <DiffCodeCell
          side="new"
          row={row}
          rowIndex={globalIndex}
          flash={flash}
          editable={!readOnly}
          editableText={Number.isInteger(row.new_index) ? editableLines[row.new_index] ?? row.new ?? "" : row.new ?? ""}
          onEdit={onEditText}
          disabled={busy}
          onComment={anchorSide === "new" ? startComment : null}
          commentCount={commentSide === "new" ? rowComments.length : 0}
        />
        {(rowComments.length > 0 || composingRow === globalIndex) && (
          <LineCommentThread
            comments={rowComments}
            composing={composingRow === globalIndex}
            readOnly={readOnly}
            onCancel={() => setComposingRow(null)}
            onSubmit={(text) => {
              onAddLineComment(row, text);
              setComposingRow(null);
            }}
            onUpdate={onUpdateLineComment}
            onDelete={onDeleteLineComment}
          />
        )}
      </React.Fragment>
    );
  }

  return (
    <section className="text-diff-section">
      <div className="text-diff-heading">
        <div>
          {readOnly ? (
            <span className="text-edit-hint">過去のコミットの差分です（読み取り専用）</span>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-primary text-save-button"
                disabled={!dirty || busy || previewBusy}
                onClick={onSave}
                title="変更後の内容を元のテキストファイルへ保存（Ctrl/Cmd+S）"
              >
                <Save size={15} />
                保存
              </button>
              {dirty ? <span className="unsaved-badge">未保存の編集があります</span> : <span className="text-edit-hint" title="右側（変更後）の行はその場で編集できます">右側は編集できます</span>}
            </>
          )}
          {hunks.length > 0 && (
            <span className="text-diff-nav" role="group" aria-label="変更箇所へ移動">
              <span className="text-diff-nav-count">
                {currentHunk === null ? `変更 ${hunks.length}か所` : `変更 ${currentHunk + 1} / ${hunks.length}`}
              </span>
              <button type="button" className="btn btn-ghost btn-icon" title="前の変更（[）" aria-label="前の変更" onClick={() => goToHunk(-1)}>
                <ChevronUp size={16} />
              </button>
              <button type="button" className="btn btn-ghost btn-icon" title="次の変更（]）" aria-label="次の変更" onClick={() => goToHunk(1)}>
                <ChevronDown size={16} />
              </button>
            </span>
          )}
          {item?.diff_style && (
            // 文書（Markdown・テキスト）かコードかはファイルの種類から自動で選ぶ。行の中の強調の出し方が違う
            <span
              className="text-diff-style"
              title={item.diff_style === "document"
                ? "文書として比べています（拡張子・中身から自動判別）。書き換えた文は「の」「を」などの偶然の一致で細切れにせず、語の中で文字を足した・削っただけのときはその文字だけを強調します"
                : "コードとして比べています（拡張子・中身から自動判別）。識別子・記号の単位で強調します"}
            >
              {item.diff_style === "document" ? "文書" : "コード"}
            </span>
          )}
          <span className="text-format-toggle" title="変更の前後3行だけを残し、変更のない行を畳みます（畳んだ行はクリックで開けます）">
            <input type="checkbox" id="text-fold-unchanged" checked={foldEnabled} onChange={(event) => setFoldEnabled(event.target.checked)} />
            <label htmlFor="text-fold-unchanged">変更のない行を畳む</label>
          </span>
          {markdown && (
            <span className="text-format-toggle" title="空白・空行・箇条書き記号・番号・強調記号・区切り線の書き方だけの違いを、変更ではなく薄い色で示します（行末の空白・見出しのレベル・チェックボックスは比べます）">
              <input
                type="checkbox"
                id="text-ignore-format"
                checked={Boolean(ignoreFormat)}
                disabled={busy}
                onChange={(event) => onIgnoreFormatChange?.(event.target.checked)}
              />
              <label htmlFor="text-ignore-format">書式の違いを無視</label>
            </span>
          )}
          {formatOnly && <span className="badge format-only">書式だけの違いです</span>}
        </div>
        {!readOnly && (
          <label>
            <FileText size={15} />
            <textarea
              aria-label="ファイル全体へのコメント（HTMLへ出力）"
              title="ファイル全体へのコメント（HTMLへ出力）。行へのコメントは、行にポインターを置くと出る＋から付けます"
              value={memo}
              placeholder="ファイル全体へのコメント（行へは各行の＋から）"
              onChange={(event) => onMemoChange(event.target.value)}
            />
          </label>
        )}
      </div>
      <OutdatedLineComments
        comments={placedComments.outdated}
        readOnly={readOnly}
        onUpdate={onUpdateLineComment}
        onDelete={onDeleteLineComment}
      />
      <div className="text-diff-columns" aria-label="テキスト差分" ref={scrollRef}>
        <div className="text-column-title">
          <span className="pane-dot left" aria-hidden="true" />
          変更前{readOnly ? `（${oldRevisionLabel(file)}）` : ""}
          <span className="text-column-path" title={file.head_path}>{file.head_path}</span>
        </div>
        <div className="text-column-title text-diff-action-title" aria-hidden="true" />
        <div className="text-column-title">
          <span className="pane-dot right" aria-hidden="true" />
          変更後{readOnly ? `（${revisionLabel(file.new_rev)}）` : ""}
          <span className="text-column-path" title={file.path}>{file.path}</span>
        </div>
        {blocks.map((blockRows, blockIndex) => (
          <DiffRowBlock
            // ファイルが変わったら描画状態と実測の高さを持ち越さない
            key={`${file.path}@${file.new_rev ?? ""}-${blockIndex}`}
            rows={blockRows}
            windowed={windowed}
            initiallyVisible={blockIndex < 2}
            scrollRef={scrollRef}
          >
            {() => blockRows.map((entry) => (entry.type === "fold" ? (
              <button
                type="button"
                key={`fold-${entry.start}`}
                className="text-diff-fold"
                title="クリックで畳んだ行を表示"
                onClick={() => setExpandedFolds((current) => new Set(current).add(entry.start))}
              >
                <UnfoldVertical size={14} />
                {entry.count}行の変更なし
                {entry.formatCount > 0 && <span>（書式だけの違い {entry.formatCount}行を含む）</span>}
              </button>
            ) : renderRow(entry.index)))}
          </DiffRowBlock>
        ))}
        {!item && <div className="text-diff-empty">差分を読み込んでいます。</div>}
      </div>
    </section>
  );
}

/** 行のブロック。windowed のときは画面から離れている間、中身を描画せず同じ高さの空きだけを残す。 */
function DiffRowBlock({ rows, windowed, initiallyVisible, scrollRef, children }) {
  const blockRef = useRef(null);
  const heightRef = useRef(null);
  const [visible, setVisible] = useState(initiallyVisible);

  useEffect(() => {
    if (!windowed) return undefined;
    const block = blockRef.current;
    const observer = new IntersectionObserver(([entry]) => {
      // 編集中の行が消えるとフォーカスが失われるので、入力欄を含むブロックは残す
      if (!entry.isIntersecting && block.contains(document.activeElement)) return;
      if (!entry.isIntersecting) heightRef.current = entry.boundingClientRect.height;
      setVisible(entry.isIntersecting);
    }, { root: scrollRef.current, rootMargin: RENDER_MARGIN });
    observer.observe(block);
    return () => observer.disconnect();
  }, [windowed, scrollRef]);

  const rendered = !windowed || visible;
  const placeholderHeight = heightRef.current ?? rows.length * ESTIMATED_ROW_HEIGHT;
  return (
    <div className="text-diff-block" ref={blockRef} style={rendered ? undefined : { height: placeholderHeight }}>
      {rendered && children()}
    </div>
  );
}

function DiffActionCell({ row, busy, onRevertLine }) {
  const canRevert = Boolean(
    onRevertLine
      && ["replace", "insert", "delete"].includes(row.kind)
      && Number.isInteger(row.old_index)
      && Number.isInteger(row.new_index),
  );
  return (
    <div className={`diff-action-cell ${canRevert ? "has-action" : ""}`}>
      {canRevert && (
        <button
          type="button"
          disabled={busy}
          title="HEAD側の内容を変更後ファイルへ反映して元に戻す"
          aria-label="HEAD側の内容を変更後ファイルへ反映して元に戻す"
          onClick={() => onRevertLine(row)}
        >
          <ArrowRight size={17} />
        </button>
      )}
    </div>
  );
}

function DiffLineEditor({ number, row, value, segments, onEdit, disabled }) {
  const segmentText = segments?.map((segment) => segment.text).join("") ?? "";
  const showHighlight = Boolean(segments?.length && segmentText === value);

  return (
    <span className="diff-line-editor-wrap">
      <span className="diff-line-sizer" aria-hidden="true">
        {showHighlight ? segments.map((segment, index) => (
          <mark key={index} className={segment.changed ? "changed" : ""}>{segment.text}</mark>
        )) : (value || " ")}
        {"\n"}
      </span>
      <textarea
        className="diff-line-editor"
        aria-label={`変更後 ${number ?? ""}行目`}
        rows={1}
        wrap="soft"
        value={value}
        disabled={disabled}
        spellCheck="false"
        onChange={(event) => onEdit(row, event.target.value)}
      />
    </span>
  );
}

function DiffCodeCell({ side, row, rowIndex, flash = false, editable = false, editableText = "", onEdit, disabled = false, onComment = null, commentCount = 0 }) {
  const number = side === "old" ? row.old_number : row.new_number;
  const text = side === "old" ? row.old : row.new;
  const segments = side === "old" ? row.old_segments : row.new_segments;
  const className = row.kind === "format"
    ? text === null || text === undefined ? "format-gap" : "format"
    : side === "old"
      ? row.kind === "delete" || row.kind === "replace" ? "removed" : row.kind === "insert" ? "added-gap" : ""
      : row.kind === "insert" || row.kind === "replace" ? "added" : row.kind === "delete" ? "removed-gap" : "";
  return (
    <div
      className={`diff-code-cell ${className} ${onComment ? "commentable" : ""} ${commentCount ? "has-comments" : ""} ${flash ? "flash" : ""}`}
      data-row-index={side === "new" ? rowIndex : undefined}
    >
      <span className="line-number">
        {onComment && (
          <button type="button" className="line-comment-add" title="この行にコメント" aria-label="この行にコメント" onClick={onComment}>
            <MessageSquarePlus size={13} />
          </button>
        )}
        {number ?? ""}
      </span>
      <code>{editable && side === "new" && row.new !== null && Number.isInteger(row.new_index) ? (
        <DiffLineEditor
          number={number}
          row={row}
          value={editableText}
          segments={segments}
          onEdit={onEdit}
          disabled={disabled}
        />
      ) : segments ? segments.map((segment, index) => (
        <mark key={index} className={segment.changed ? "changed" : ""}>{segment.text}</mark>
      )) : row.kind === "insert" || row.kind === "delete" ? <mark className="changed">{text ?? ""}</mark> : text ?? ""}</code>
    </div>
  );
}
