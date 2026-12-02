/**
 * HTML出力プレビュー画面（カード順・サイズ、画像の位置・倍率・出力領域の調整、テキスト差分行の1行復元）。
 * テキストのカードには、ファイルのメモ（差分画面のメモ欄と同じもの）を出し、ここでも書き直せる。
 * 以前はプレビューに出ず、出力したHTMLを開くまでメモが入るか分からなかった。
 * 冒頭には出力と同じ「レビューの概要」（確認済みの数・未解決のコメント・未確認のファイル）を出し、押すとそのカードへ移る。
 */
import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, GripVertical, HelpCircle, RotateCcw } from "lucide-react";
import { ShortcutHelp, useShortcutHelp } from "../components/ShortcutHelp.jsx";
import { toDataUri } from "../lib/files.js";
import { openStoredMemoTab } from "../lib/memoStore.js";
import { clamp } from "../lib/util.js";
import { lineCommentLabel, normalizeLineComments, placeLineComments } from "../lib/reviewComments.js";
import { groupOpenComments, reviewSummary } from "./standaloneReport.js";
import { renderImageWithNotesDataUri } from "../memo/memoCanvas.js";
import { memoChangeTypeLabel, normalizeMemoNotes, normalizeStickyNotes } from "../memo/memoModel.js";
import {
  defaultMemoReportView,
  effectiveMemoStageSize,
  normalizeReportCrop,
  normalizeReportOptions,
  normalizeReportView,
  reportCropScreenStyle,
  reportViewportGeometry,
  reportVisibleCrop,
} from "./reportGeometry.js";

export function ReportPreviewPage({ entries, busy, onClose, onChange, onRevertLine, onTextMemoChange, onExport, error }) {
  const [helpOpen, setHelpOpen] = useShortcutHelp();
  const [dragIndex, setDragIndex] = useState(null);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  function moveEntry(from, to) {
    if (to < 0 || to >= entries.length || from === to) return;
    const next = [...entries];
    const [entry] = next.splice(from, 1);
    next.splice(to, 0, entry);
    onChange(next);
  }

  function updateImageEntry(index, fields) {
    // 複数のカードが同じ描画の直後に枠の大きさを保存しても、互いの更新を上書きしないよう最新の一覧を使う
    const next = entriesRef.current.map((entry, entryIndex) => entryIndex === index ? { ...entry, ...fields } : entry);
    entriesRef.current = next;
    onChange(next);
  }

  return (
    <main className="report-preview-page" aria-labelledby="report-preview-title">
      <header className="report-preview-header">
        <div><h1 id="report-preview-title">HTML出力プレビュー</h1><p>カードサイズ、画像の位置・倍率・出力領域、カード順を調整してから出力します。</p></div>
        <div><button type="button" onClick={() => setHelpOpen(true)}><HelpCircle size={17} />ヘルプ</button><button type="button" disabled={busy} onClick={onClose}>閉じる</button><button type="button" className="primary" disabled={busy} onClick={onExport}>{busy ? "処理中…" : "HTMLを出力"}</button></div>
      </header>
      {error && <div className="notice error report-preview-notice"><AlertTriangle size={18} />{error}</div>}
      <section className="report-preview-content">
        <ReviewSummaryCard entries={entries} />
        {entries.map((entry, index) => {
          const previewImage = entry.data.image_b_aligned ?? entry.data.image_current ?? entry.data.image_a ?? entry.data.image_head;
          const changedRows = (entry.data.rows ?? []).filter((row) => ["replace", "insert", "delete"].includes(row.kind) && (row.old_number != null || row.new_number != null));
          return (
            <article
              id={`preview-entry-${index}`}
              className="report-preview-card"
              key={`${entry.file.path}-${index}`}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => { if (dragIndex != null) moveEntry(dragIndex, index); setDragIndex(null); }}
            >
              <header draggable={!busy} onDragStart={() => setDragIndex(index)}>
                <GripVertical size={19} />
                <div><strong>{index + 1}. {entry.file.display_path ?? entry.file.path}</strong><small>{entry.file.kind === "text" ? "テキスト差分" : entry.file.kind === "3d" ? "3D差分" : "画像差分"}</small></div>
                <button type="button" disabled={busy || index === 0} onClick={() => moveEntry(index, index - 1)}>↑</button>
                <button type="button" disabled={busy || index === entries.length - 1} onClick={() => moveEntry(index, index + 1)}>↓</button>
              </header>
              {entry.file.kind === "text" ? (
                <div className="report-preview-text">
                  <label className="report-preview-text-memo">
                    <span>ファイル全体へのコメント（HTMLへ出力）</span>
                    <textarea
                      value={entry.memo ?? ""}
                      placeholder="ファイル全体へのコメント（行へのコメントは差分画面の各行の＋から）"
                      disabled={busy}
                      onChange={(event) => onTextMemoChange?.(index, event.target.value)}
                    />
                  </label>
                  {normalizeLineComments(entry.lineComments).length > 0 && (
                    // 行コメントは差分画面で付け・直す。ここでは出力される内容を確かめるだけ
                    <ul className="report-preview-line-comments" aria-label="行コメント">
                      {normalizeLineComments(entry.lineComments).map((comment) => (
                        <li key={comment.id} className={comment.status === "resolved" ? "resolved" : ""}>
                          <b>{lineCommentLabel(comment)}</b>
                          {comment.status === "resolved" && <span className="badge resolved-badge">解決済み</span>}
                          {placeLineComments(entry.data.rows ?? [], [comment]).outdated.length > 0 && (
                            <span className="badge outdated-badge" title="コメントした行の内容が変わったため、差分の中に置けません">行の内容が変わりました</span>
                          )}
                          <code>{comment.lineText}</code>
                          <p>{comment.text}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="report-preview-labels"><b>変更前</b><b>変更後</b><span /></div>
                  {changedRows.length ? changedRows.map((row, rowIndex) => (
                    <div className={`report-preview-row ${row.kind}`} key={`${row.old_number}-${row.new_number}-${rowIndex}`}>
                      <code><i>{row.old_number ?? ""}</i>{row.old ?? ""}</code>
                      <code><i>{row.new_number ?? ""}</i>{row.new ?? ""}</code>
                      <button type="button" disabled={busy} title="この行を変更前へ戻す" aria-label="この行を変更前へ戻す" onClick={() => onRevertLine(index, row)}><RotateCcw size={16} /></button>
                    </div>
                  )) : <p className="report-preview-clean">差分行はありません。</p>}
                </div>
              ) : (
                <ReportImageEditor
                  is3d={entry.file.kind === "3d"}
                  threeComments={entry.threeComments ?? []}
                  image={previewImage}
                  imageMemo={entry.imageMemo}
                  reportOptions={entry.reportOptions}
                  filePath={entry.file.display_path ?? entry.file.path}
                  memoId={entry.memoId}
                  onChange={(fields) => updateImageEntry(index, fields)}
                />
              )}
            </article>
          );
        })}
      </section>
      <footer><span>{entries.length}カード</span><button type="button" className="primary" disabled={busy} onClick={onExport}>{busy ? "処理中…" : "HTMLを出力"}</button></footer>
      {helpOpen && <ShortcutHelp page="report" onClose={() => setHelpOpen(false)} />}
    </main>
  );
}

/** 出力の冒頭に入る「レビューの概要」と同じ内容。ファイル名を押すとそのカードへ移る */
function ReviewSummaryCard({ entries }) {
  const summary = reviewSummary(entries);
  const groups = groupOpenComments(summary.open);
  const jump = (index) => document.getElementById(`preview-entry-${index}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  return (
    <article className="report-preview-card report-preview-summary" aria-label="レビューの概要">
      <header><div><strong>レビューの概要</strong><small>出力するHTMLの冒頭に入ります</small></div></header>
      <div className="report-preview-summary-body">
        <dl>
          <div><dt>確認済み</dt><dd>{summary.reviewed} / {summary.files} ファイル</dd></div>
          <div><dt>未解決のコメント</dt><dd>{summary.open.length}件</dd></div>
          <div><dt>解決済み</dt><dd>{summary.resolved}件</dd></div>
        </dl>
        {groups.length ? (
          <ol>
            {groups.map((group) => (
              <li key={group.entryIndex}>
                <button type="button" className="link-button" onClick={() => jump(group.entryIndex)}>{group.path}</button>
                <span>{group.items.length}件</span>
                <ul>
                  {group.items.map((item, itemIndex) => <li key={itemIndex}><span>{item.place}</span>{item.text}</li>)}
                </ul>
              </li>
            ))}
          </ol>
        ) : <p>未解決のコメントはありません。</p>}
        {summary.unreviewed.length > 0 && (
          <p className="report-preview-unreviewed">
            <strong>未確認のファイル</strong>
            {summary.unreviewed.map((item) => (
              <button type="button" className="link-button" key={item.path} onClick={() => jump(item.entryIndex)}>{item.path}</button>
            ))}
          </p>
        )}
      </div>
    </article>
  );
}

function ReportImageEditor({ image, imageMemo, reportOptions, filePath, memoId, is3d, threeComments = [], onChange }) {
  const notes = normalizeMemoNotes(imageMemo?.notes);
  const stickies = normalizeStickyNotes(imageMemo?.stickies);
  const renderStageSize = effectiveMemoStageSize(imageMemo);
  const [selectedNoteId, setSelectedNoteId] = useState(notes[0]?.id ?? null);
  const [annotatedImage, setAnnotatedImage] = useState(image ? toDataUri(image) : null);
  const selectedNote = notes.find((note) => note.id === selectedNoteId) ?? notes[0] ?? null;
  const selectedView = selectedNote
    ? normalizeReportView(reportOptions?.views?.[selectedNote.id], selectedNote, renderStageSize)
    : null;
  const selectedCrop = selectedNote ? normalizeReportCrop(reportOptions?.crops?.[selectedNote.id]) : null;

  useEffect(() => {
    if (!image) {
      setAnnotatedImage(null);
      return undefined;
    }
    let cancelled = false;
    renderImageWithNotesDataUri(toDataUri(image), notes, renderStageSize, stickies)
      .then((source) => { if (!cancelled) setAnnotatedImage(source); })
      .catch(() => { if (!cancelled) setAnnotatedImage(toDataUri(image)); });
    return () => { cancelled = true; };
  }, [image, imageMemo]);

  useEffect(() => {
    if (selectedNote && selectedNote.id !== selectedNoteId) setSelectedNoteId(selectedNote.id);
  }, [selectedNote?.id, selectedNoteId]);

  function setCrop(nextCrop) {
    if (!selectedNote) return;
    onChange({
      reportOptions: {
        ...reportOptions,
        crops: { ...(reportOptions?.crops ?? {}), [selectedNote.id]: normalizeReportCrop(nextCrop) },
      },
    });
  }

  function clearCrop() {
    if (!selectedNote) return;
    const crops = { ...(reportOptions?.crops ?? {}) };
    delete crops[selectedNote.id];
    onChange({ reportOptions: { ...normalizeReportOptions(reportOptions), crops } });
  }

  function setView(nextView) {
    if (!selectedNote) return;
    onChange({
      reportOptions: {
        ...normalizeReportOptions(reportOptions),
        views: { ...(reportOptions?.views ?? {}), [selectedNote.id]: normalizeReportView(nextView, selectedNote, renderStageSize) },
      },
    });
  }

  function updateMemoText(text) {
    if (!selectedNote) return;
    onChange({
      imageMemo: {
        ...(imageMemo ?? {}),
        notes: notes.map((note) => note.id === selectedNote.id ? { ...note, text } : note),
        stickies,
      },
    });
  }

  return (
    <div className="report-preview-image-editor">
      {notes.length > 1 && (
        <div className="report-preview-note-tabs" aria-label="編集する画像メモ">
          {notes.map((note, index) => <button type="button" className={selectedNote?.id === note.id ? "active" : ""} key={note.id} onClick={() => setSelectedNoteId(note.id)}>メモ {index + 1}</button>)}
        </div>
      )}
      <div className="report-crop-layout">
        <div>
          {annotatedImage ? (
            <ReportImageViewport
              src={annotatedImage}
              view={selectedView}
              crop={selectedCrop}
              alt={`${filePath} のメモ付き変更後画像`}
              onViewChange={setView}
              onCropChange={setCrop}
              onClearCrop={clearCrop}
            />
          ) : <p className="report-preview-clean">{is3d ? "3D差分の画像はHTMLに出力されません。HTMLにはファイル名だけが載ります。" : "表示できる変更後画像がありません。"}</p>}
        </div>
        <div className="report-preview-memo-editor">
          <strong>{is3d ? "3Dのコメント" : "メモ内容"}</strong>
          {selectedNote ? <>
            <span className="memo-list-type">{memoChangeTypeLabel(selectedNote.changeType)}</span>
            <textarea value={selectedNote.text} onChange={(event) => updateMemoText(event.target.value)} aria-label="HTMLへ出力する画像メモ本文" />
            <button type="button" onClick={() => setView(defaultMemoReportView(selectedNote, renderStageSize))}>表示をメモ位置へ戻す</button>
            {memoId && <button type="button" onClick={() => openStoredMemoTab(memoId)}>メモ編集</button>}
          </> : is3d ? (
            threeComments.length ? (
              <ul className="report-preview-line-comments" aria-label="3Dのコメント">
                {threeComments.map((comment) => (
                  <li key={comment.id} className={comment.status === "resolved" ? "resolved" : ""}>
                    {comment.status === "resolved" && <span className="badge resolved-badge">解決済み</span>}
                    <p>{comment.text?.trim() || "（本文なし）"}</p>
                  </li>
                ))}
              </ul>
            ) : <p>3Dのコメントはありません。3D差分の「コメント」でモデルの上に付けられます。</p>
          ) : <p>画像メモはありません。差分の上の「コメント」か、画像メモ画面で追加してください。</p>}
        </div>
      </div>
    </div>
  );
}

function ReportImageViewport({ src, view, crop, alt, onViewChange, onCropChange, onClearCrop }) {
  const stageRef = useRef(null);
  const dragRef = useRef(null);
  const resizeRef = useRef(null);
  const [imageSize, setImageSize] = useState(null);
  const [stageSize, setStageSize] = useState(null);
  const [selecting, setSelecting] = useState(false);
  const [draftCrop, setDraftCrop] = useState(null);
  const safeView = normalizeReportView(view);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const update = () => setStageSize({ width: stage.clientWidth, height: stage.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [safeView.cardWidth, safeView.cardHeight]);

  // 実測した枠の大きさを表示範囲と一緒に保存し、HTML出力でも同じ範囲を切り出す（reportViewportSize）
  useEffect(() => {
    if (!stageSize?.width || !stageSize?.height) return;
    if (stageSize.width === safeView.stageWidth && stageSize.height === safeView.stageHeight) return;
    onViewChange({ ...safeView, stageWidth: stageSize.width, stageHeight: stageSize.height });
  }, [stageSize?.width, stageSize?.height, safeView.stageWidth, safeView.stageHeight]);

  const geometry = reportViewportGeometry(imageSize, stageSize, safeView);
  const visibleCrop = geometry ? reportVisibleCrop(imageSize, stageSize, safeView) : null;
  const shownCrop = draftCrop ?? crop;
  const cropStyle = shownCrop && geometry ? reportCropScreenStyle(shownCrop, geometry) : null;

  function sourcePoint(event) {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || !geometry || !imageSize) return null;
    return {
      x: clamp(((event.clientX - rect.left - geometry.left) / geometry.width) * 100, 0, 100),
      y: clamp(((event.clientY - rect.top - geometry.top) / geometry.height) * 100, 0, 100),
    };
  }

  function startPointer(event) {
    if (!geometry) return;
    event.preventDefault();
    if (selecting) {
      const point = sourcePoint(event);
      if (!point) return;
      dragRef.current = { mode: "crop", start: point };
      setDraftCrop({ x: point.x, y: point.y, width: 2, height: 2 });
    } else {
      dragRef.current = { mode: "pan", x: event.clientX, y: event.clientY, centerX: geometry.centerX, centerY: geometry.centerY };
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function movePointer(event) {
    const drag = dragRef.current;
    if (!drag || !geometry) return;
    if (drag.mode === "crop") {
      const point = sourcePoint(event);
      if (!point) return;
      setDraftCrop(normalizeReportCrop({
        x: Math.min(drag.start.x, point.x),
        y: Math.min(drag.start.y, point.y),
        width: Math.abs(point.x - drag.start.x),
        height: Math.abs(point.y - drag.start.y),
      }));
      return;
    }
    const centerX = drag.centerX - ((event.clientX - drag.x) / geometry.width) * 100;
    const centerY = drag.centerY - ((event.clientY - drag.y) / geometry.height) * 100;
    onViewChange({ ...safeView, centerX: clamp(centerX, 0, 100), centerY: clamp(centerY, 0, 100) });
  }

  function stopPointer() {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.mode === "crop" && draftCrop) {
      onCropChange(draftCrop);
      setDraftCrop(null);
      setSelecting(false);
    }
  }

  function moveImageWithWheel(event) {
    if (!geometry) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.ctrlKey || event.metaKey || event.altKey) {
      const direction = event.deltaY < 0 ? 1 : -1;
      const nextZoom = clamp(safeView.zoom + direction * 5, 100, 500);
      const nextImageScale = Number.isFinite(safeView.imageScale)
        ? safeView.imageScale * (nextZoom / safeView.zoom)
        : null;
      onViewChange({ ...safeView, zoom: nextZoom, imageScale: nextImageScale });
      return;
    }
    onViewChange({
      ...safeView,
      centerX: clamp(geometry.centerX + (event.deltaX / geometry.width) * 100, 0, 100),
      centerY: clamp(geometry.centerY + (event.deltaY / geometry.height) * 100, 0, 100),
    });
  }

  function startResize(event) {
    event.preventDefault();
    event.stopPropagation();
    resizeRef.current = {
      x: event.clientX,
      y: event.clientY,
      width: safeView.cardWidth,
      height: safeView.cardHeight,
      imageScale: geometry && imageSize ? geometry.width / imageSize.width : null,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function resizeCard(event) {
    const resize = resizeRef.current;
    if (!resize) return;
    onViewChange({
      ...safeView,
      cardWidth: clamp(Math.round(resize.width + event.clientX - resize.x), 420, 1180),
      cardHeight: clamp(Math.round(resize.height + event.clientY - resize.y), 220, 720),
      imageScale: resize.imageScale ?? safeView.imageScale,
    });
  }

  function stopResize() {
    resizeRef.current = null;
  }

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    stage.addEventListener("wheel", moveImageWithWheel, { passive: false });
    return () => stage.removeEventListener("wheel", moveImageWithWheel);
  }, [geometry, safeView]);

  useEffect(() => {
    const move = (event) => resizeCard(event);
    const stop = () => stopResize();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  }, [safeView]);

  return (
    <div className="report-view-editor" style={{ width: `min(${safeView.cardWidth}px, 100%)` }}>
      <div className="report-view-toolbar">
        <div className="report-view-actions">
          <button type="button" className={selecting ? "active" : ""} onClick={() => { setSelecting((current) => !current); setDraftCrop(null); }}>領域指定</button>
          {crop && <button type="button" onClick={onClearCrop}>領域指定を解除</button>}
          <span>画像倍率 {safeView.zoom}%</span>
          <span>カード {safeView.cardWidth} × {safeView.cardHeight}px</span>
        </div>
      </div>
      <p className="report-crop-hint">ドラッグまたは2本指スワイプで画像を移動、ピンチで拡大縮小します。右下ハンドルでカードを広げると、画像倍率を保ったまま表示範囲だけ広がります。</p>
      <div
        ref={stageRef}
        className={`report-crop-stage report-pan-stage ${selecting ? "selecting" : ""}`}
        style={{ height: `${safeView.cardHeight}px` }}
        onPointerDown={startPointer}
        onPointerMove={movePointer}
        onPointerUp={stopPointer}
        onPointerCancel={stopPointer}
      >
        <img
          src={src}
          alt={alt}
          draggable="false"
          onLoad={(event) => setImageSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
          style={geometry ? { width: `${geometry.width}px`, height: `${geometry.height}px`, left: `${geometry.left}px`, top: `${geometry.top}px` } : undefined}
        />
        {cropStyle && <div className="report-crop-selection" style={cropStyle}><i /><i /><i /><i /></div>}
        {!crop && visibleCrop && <span className="report-visible-area-badge">表示中の範囲を出力</span>}
      </div>
      <button
        type="button"
        className="report-card-resize-handle"
        aria-label="カードをドラッグしてサイズ変更"
        title="ドラッグしてカードサイズを変更"
        onPointerDown={startResize}
      />
    </div>
  );
}
