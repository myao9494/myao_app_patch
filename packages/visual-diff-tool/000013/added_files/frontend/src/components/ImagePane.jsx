/**
 * 比較画像の表示ペイン（拡大縮小・左右スクロール同期・基準領域候補の表示）。
 * onDragRegion を渡すと、左ドラッグが移動ではなく「位置合わせに使う範囲の囲み」になる。
 * 画像がないときは、ドロップ／クリックで選択／貼り付けを案内する空の状態を表示する。
 * focusRect（画像ピクセル座標）を渡すと、その変更箇所を強調枠で示す。
 * stack を渡すと、image（A）の上に stack.image（補正B）を重ねる。A と補正B は同じ大きさ・同じ位置にそろっている。
 *   mode "slider": 境界線より右だけ B を見せる。境界線（つまみ）をドラッグして動かす（キーボードでは ← / →）。
 *   mode "onion": B を stack.value の濃さで重ねる（濃さはペインの見出しのスライダーで変える）。
 * pins を渡すと、差分メモ画面で付けたメモ・付箋をピンで示す（画像に対する %。クリックで onPinClick）。
 * ピンの上にポインターを置くか、右パネルから選ぶ（activePinId）と本文を吹き出しで出す。
 * pinPopover を渡したペインでは、選んだピンに本文・編集・解決／再開・削除のカードを出す（並べる表示では右だけ）。
 * onPlaceComment を渡すと（コメントのモード）、画像をクリックした点（%）を知らせる。ドラッグはこれまでどおり移動。
 * pinDraft があれば、その点に入力欄を出す（Ctrl/Cmd+Enter で onSubmitDraft、Esc で onCancelDraft）。
 */
import React, { useEffect, useRef, useState } from "react";
import { Check, ImagePlus, MessageSquare, PanelTopOpen, Pencil, RotateCcw, StickyNote, Trash2 } from "lucide-react";
import { LineCommentComposer } from "../git/LineComments.jsx";
import { regionFromDrag } from "../lib/anchorRegion.js";
import { firstDroppedFile } from "../lib/files.js";

export function ImagePane({
  title,
  side,
  active,
  subtitle,
  image,
  zoom,
  regions = [],
  selectedRegion,
  onSelectRegion,
  onDragRegion,
  markedRegion = null,
  onActivate,
  onPasteImage,
  onDropFile,
  onCanvasRef,
  onCanvasScroll,
  onCanvasWheel,
  onPickFile,
  emptyTitle,
  emptyHint,
  focusRect = null,
  loading = false,
  stack = null,
  onImageLoad,
  titleAccessory = null,
  pins = [],
  activePinId = null,
  onPinClick,
  pinPopover = null,
  onPlaceComment,
  pinDraft = null,
  onSubmitDraft,
  onCancelDraft,
  onBackgroundClick,
}) {
  const inputRef = useRef(null);
  const [imageSize, setImageSize] = useState(null);
  const [panning, setPanning] = useState(false);
  const panRef = useRef(null);
  const regionDragRef = useRef(null);
  const [dragRegion, setDragRegion] = useState(null);
  const imageRef = useRef(null);
  const canvasRef = useRef(null);
  const wheelHandlerRef = useRef(onCanvasWheel);
  wheelHandlerRef.current = onCanvasWheel;
  useEffect(() => {
    // Reactの onWheel は preventDefault できず、Ctrl+ホイールでブラウザー自体も拡大されるため直接登録する
    const canvas = canvasRef.current;
    const handleWheel = (event) => wheelHandlerRef.current?.(event);
    canvas.addEventListener("wheel", handleWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", handleWheel);
  }, []);
  useEffect(() => {
    // 読み込み済みの画像では load イベントがこの effect より先に来ることがあるため、要素から直接読む
    const element = imageRef.current;
    setImageSize(element?.complete && element.naturalWidth
      ? { width: element.naturalWidth, height: element.naturalHeight }
      : null);
  }, [image]);

  const [dragging, setDragging] = useState(false);
  const stageRef = useRef(null);
  const sliderDragRef = useRef(null);

  // スライダーの境界線を、つまみを押した位置から画像上のポインター位置へ追従させる（画像のつかみ移動とは別に扱う）
  function startSliderDrag(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    sliderDragRef.current = event.pointerId;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    moveSliderDrag(event);
  }

  function moveSliderDrag(event) {
    if (sliderDragRef.current !== event.pointerId) return;
    event.stopPropagation();
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect?.width) return;
    stack.onChange(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)));
  }

  function endSliderDrag(event) {
    if (sliderDragRef.current !== event.pointerId) return;
    event.stopPropagation();
    sliderDragRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function imagePoint(event) {
    const element = imageRef.current;
    if (!element?.naturalWidth) return null;
    const rect = element.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * element.naturalWidth,
      y: ((event.clientY - rect.top) / rect.height) * element.naturalHeight,
    };
  }

  function startCanvasPan(event) {
    if (event.button !== 0 && event.button !== 1) return;
    if (onDragRegion && event.button === 0) {
      const start = imagePoint(event);
      // 候補枠が画像全体を覆っていても囲めるよう、枠の上からも始める（動かなければ枠のクリックになる）
      if (start) regionDragRef.current = { pointerId: event.pointerId, start, clientX: event.clientX, clientY: event.clientY, moved: false };
      return;
    }
    // 基準領域ボタンはクリック選択を優先し、ドラッグパンを開始しない。
    if (event.button === 0 && event.target.closest?.("button")) return;
    event.preventDefault();
    const canvas = event.currentTarget;
    panRef.current = {
      pointerId: event.pointerId,
      button: event.button,
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: canvas.scrollLeft,
      scrollTop: canvas.scrollTop,
      moved: false,
    };
    canvas.setPointerCapture?.(event.pointerId);
    setPanning(true);
  }

  function moveCanvasPan(event) {
    const drag = regionDragRef.current;
    if (drag?.pointerId === event.pointerId) {
      if (!drag.moved && Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) < 4) return;
      if (!drag.moved) event.currentTarget.setPointerCapture?.(event.pointerId);
      drag.moved = true;
      event.preventDefault();
      const element = imageRef.current;
      const imageBounds = { width: element.naturalWidth, height: element.naturalHeight };
      setDragRegion(regionFromDrag(drag.start, imagePoint(event), imageBounds));
      return;
    }
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    const canvas = event.currentTarget;
    const deltaX = event.clientX - pan.startX;
    const deltaY = event.clientY - pan.startY;
    if (!pan.moved && Math.hypot(deltaX, deltaY) < 4) return;
    pan.moved = true;
    event.preventDefault();
    canvas.scrollLeft = pan.scrollLeft - deltaX;
    canvas.scrollTop = pan.scrollTop - deltaY;
    setPanning(true);
  }

  function endCanvasPan(event) {
    const drag = regionDragRef.current;
    if (drag?.pointerId === event.pointerId) {
      regionDragRef.current = null;
      setDragRegion(null);
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      if (!drag.moved || event.type === "pointercancel") return;
      const element = imageRef.current;
      const region = regionFromDrag(drag.start, imagePoint(event), { width: element.naturalWidth, height: element.naturalHeight });
      if (region) onDragRegion?.(region);
      return;
    }
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    panRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setPanning(false);
    // 動かさずに離したら（クリック）、選んでいたピンのカードを閉じる
    if (!onPlaceComment && !pan.moved && pan.button === 0 && event.type !== "pointercancel") onBackgroundClick?.();
    // コメントのモードでは、動かさずに離したら（クリック）その点にコメントを付ける
    if (onPlaceComment && !pan.moved && pan.button === 0 && event.type !== "pointercancel") {
      const element = imageRef.current;
      const point = imagePoint(event);
      if (!element || !point) return;
      const x = (point.x / element.naturalWidth) * 100;
      const y = (point.y / element.naturalHeight) * 100;
      if (x >= 0 && x <= 100 && y >= 0 && y <= 100) onPlaceComment({ x, y });
    }
  }

  function handleDrop(event) {
    event.preventDefault();
    setDragging(false);
    onActivate(side);
    const file = firstDroppedFile(event.dataTransfer);
    if (file) onDropFile?.(file);
  }

  return (
    <article
      className={`pane ${active ? "active" : ""} ${dragging ? "dragging" : ""}`}
      tabIndex={0}
      onFocus={() => onActivate(side)}
      onClick={() => onActivate(side)}
      onPaste={(event) => onPasteImage(side, event)}
      onDragEnter={(event) => {
        event.preventDefault();
        setDragging(true);
        onActivate(side);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false);
      }}
      onDrop={handleDrop}
    >
      <div className="pane-title">
        <span className={`pane-dot ${side}`} aria-hidden="true" />
        <strong>{title}</strong>
        {subtitle && <span title={subtitle}>{subtitle}</span>}
        {titleAccessory && (
          // 見出しの操作部品は、ペインのクリック・ドラッグ（貼り付け先の選択や画像のつかみ移動）と切り離す
          <div className="pane-title-accessory" onClick={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
            {titleAccessory}
          </div>
        )}
      </div>
      <div
        className={`canvas ${panning ? "panning" : ""} ${onDragRegion ? "picking" : ""} ${onPlaceComment ? "commenting" : ""}`}
        ref={(element) => {
          canvasRef.current = element;
          onCanvasRef?.(element);
        }}
        onScroll={onCanvasScroll}
        onPointerDown={startCanvasPan}
        onPointerMove={moveCanvasPan}
        onPointerUp={endCanvasPan}
        onPointerCancel={endCanvasPan}
        onAuxClick={(event) => {
          if (event.button === 1) event.preventDefault();
        }}
      >
        {image ? (
          <div className="image-stage" ref={stageRef} style={{ width: `${zoom * 100}%` }}>
            <img
              ref={imageRef}
              src={image}
              alt={title}
              draggable={false}
              onLoad={(event) => {
                setImageSize({
                  width: event.currentTarget.naturalWidth,
                  height: event.currentTarget.naturalHeight,
                });
                onImageLoad?.();
              }}
            />
            {stack?.image && (
              <img
                className="stack-image"
                src={stack.image}
                alt={stack.alt ?? ""}
                draggable={false}
                style={stack.mode === "slider" ? { clipPath: `inset(0 0 0 ${stack.value * 100}%)` } : { opacity: stack.value }}
              />
            )}
            {stack?.image && stack.mode === "slider" && (
              <div
                className="stack-divider"
                style={{ left: `${stack.value * 100}%` }}
                role="slider"
                tabIndex={0}
                aria-label="A と B の境界"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(stack.value * 100)}
                onPointerDown={startSliderDrag}
                onPointerMove={moveSliderDrag}
                onPointerUp={endSliderDrag}
                onPointerCancel={endSliderDrag}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                  // ← / → はファイルの前後移動にも使うので、つまみにフォーカスがあるときはここで止める
                  event.preventDefault();
                  event.stopPropagation();
                  const step = event.shiftKey ? 0.1 : 0.02;
                  stack.onChange(Math.max(0, Math.min(1, stack.value + (event.key === "ArrowLeft" ? -step : step))));
                }}
              >
                <span className="stack-knob" aria-hidden="true" />
                <span className="stack-label left" aria-hidden="true">A</span>
                <span className="stack-label right" aria-hidden="true">B</span>
              </div>
            )}
            {pins.length > 0 && (
              <div className="memo-pin-layer" aria-label="コメント">
                {pins.map((pin) => (
                  <button
                    key={pin.id}
                    type="button"
                    className={`memo-pin ${pin.kind} ${pin.status === "resolved" ? "resolved" : ""} ${activePinId === pin.id ? "active" : ""} ${activePinId === pin.id && pinPopover ? "has-popover" : ""} ${pin.x > 60 ? "label-left" : ""}`}
                    style={{ left: `${pin.x}%`, top: `${pin.y}%`, "--pin-color": pin.color }}
                    aria-label={`コメント: ${pin.text}`}
                    // 画像のつかみ移動・範囲指定を始めない
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation();
                      onPinClick?.(pin);
                    }}
                  >
                    {pin.status === "resolved" ? <Check size={13} /> : pin.kind === "sticky" ? <StickyNote size={13} /> : <MessageSquare size={13} />}
                    <span className="memo-pin-label">{pin.text.trim() || "（本文なし）"}</span>
                  </button>
                ))}
              </div>
            )}
            {pinPopover && pins.find((pin) => pin.id === activePinId) && (
              <PinPopover
                key={activePinId}
                pin={pins.find((pin) => pin.id === activePinId)}
                onChange={pinPopover.onChange}
                onOpenMemo={pinPopover.onOpenMemo}
              />
            )}
            {pinDraft && (
              <div
                className={`pin-card draft ${pinDraft.x > 50 ? "left" : ""}`}
                style={{ left: `${pinDraft.x}%`, top: `${pinDraft.y}%` }}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
              >
                <span className="pin-draft-mark" aria-hidden="true" />
                <LineCommentComposer
                  placeholder="この場所へのコメント（Ctrl/Cmd+Enter で確定、Esc で取り消し）"
                  onSubmit={onSubmitDraft}
                  onCancel={onCancelDraft}
                />
              </div>
            )}
            {imageSize && focusRect && (
              <div className="focus-box" style={regionStyle(focusRect, imageSize)} aria-hidden="true" />
            )}
            {imageSize && markedRegion && !dragRegion && (
              <div className="anchor-mark" style={regionStyle(markedRegion, imageSize)} aria-hidden="true" />
            )}
            {imageSize && dragRegion && (
              <div className="anchor-mark dragging" style={regionStyle(dragRegion, imageSize)} aria-hidden="true" />
            )}
            {imageSize && regions.length > 0 && (
              <div className="region-layer" aria-label="基準領域候補">
                {regions.map((region, index) => (
                  <button
                    key={`${region.x}-${region.y}-${region.width}-${region.height}-${index}`}
                    className={`region-box ${isSameRegion(region, selectedRegion) ? "selected" : ""}`}
                    title={`${region.label} (${region.width}x${region.height})`}
                    style={regionStyle(region, imageSize)}
                    onClick={(event) => {
                      event.stopPropagation();
                      onSelectRegion?.(region);
                    }}
                  >
                    {index + 1}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className={`empty-state ${dragging ? "dragging" : ""}`}>
            {loading ? (
              <span className="empty-loading" aria-label="読み込み中" />
            ) : (
              <>
                <ImagePlus size={34} strokeWidth={1.5} />
                <strong>{emptyTitle ?? "画像がありません"}</strong>
                {emptyHint && <span>{emptyHint}</span>}
                {onPickFile && (
                  <>
                    <button
                      type="button"
                      className="btn"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        inputRef.current?.click();
                      }}
                    >
                      ファイルを選択
                    </button>
                    <input
                      ref={inputRef}
                      type="file"
                      hidden
                      onChange={(event) => {
                        if (event.target.files?.[0]) {
                          onPickFile(event.target.files[0]);
                          event.target.value = "";
                        }
                      }}
                    />
                  </>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

function regionStyle(region, imageSize) {
  return {
    left: `${(region.x / imageSize.width) * 100}%`,
    top: `${(region.y / imageSize.height) * 100}%`,
    width: `${(region.width / imageSize.width) * 100}%`,
    height: `${(region.height / imageSize.height) * 100}%`,
  };
}

function isSameRegion(a, b) {
  return Boolean(
    a &&
      b &&
      a.x === b.x &&
      a.y === b.y &&
      a.width === b.width &&
      a.height === b.height &&
      a.label === b.label,
  );
}

/** 選んだピンのカード（本文・編集・解決／再開・削除・差分メモで詳しく描く）。 */
function PinPopover({ pin, onChange, onOpenMemo }) {
  const [editing, setEditing] = useState(false);
  const resolved = pin.status === "resolved";
  return (
    <div
      className={`pin-card ${pin.x > 50 ? "left" : ""} ${resolved ? "resolved" : ""}`}
      style={{ left: `${pin.x}%`, top: `${pin.y}%`, "--pin-color": pin.color }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      {editing ? (
        <LineCommentComposer
          initialText={pin.text}
          submitLabel="保存"
          onCancel={() => setEditing(false)}
          onSubmit={(text) => {
            onChange(pin, { text });
            setEditing(false);
          }}
        />
      ) : (
        <>
          <header>
            <i className="comment-dot" title={pin.kind === "sticky" ? "付箋" : "メモ"}>{pin.kind === "sticky" ? <StickyNote size={11} /> : <MessageSquare size={11} />}</i>
            {resolved && <span className="badge resolved-badge"><Check size={11} />解決済み</span>}
            <span className="line-comment-tools">
              <button type="button" className="btn btn-ghost btn-icon" title="編集" aria-label="コメントを編集" onClick={() => setEditing(true)}>
                <Pencil size={13} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                title={resolved ? "未解決に戻す" : "解決済みにする"}
                aria-label={resolved ? "コメントを未解決に戻す" : "コメントを解決済みにする"}
                onClick={() => onChange(pin, { status: resolved ? "open" : "resolved" })}
              >
                {resolved ? <RotateCcw size={13} /> : <Check size={13} />}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon danger"
                title="削除"
                aria-label="コメントを削除"
                onClick={() => {
                  if (window.confirm("このコメントを削除しますか？（差分メモ画面で付けた矢印・図形も一緒に消えます）")) onChange(pin, null);
                }}
              >
                <Trash2 size={13} />
              </button>
            </span>
          </header>
          <p>{pin.text.trim() || "（本文なし）"}</p>
          <button type="button" className="pin-card-link" onClick={onOpenMemo} title="差分メモ画面で、矢印・雲・付箋などを描き込む">
            <PanelTopOpen size={13} />
            差分メモで詳しく描く
          </button>
        </>
      )}
    </div>
  );
}
