/**
 * 画像ビューアの上部バー（表示の切り替え・拡大縮小・メモを開く）。
 * 表示は2つのまとまりに分ける。数字キー 1〜6 と Tab（補正B ⇄ 差分）でも切り替えられる。
 *   並べて比べる: 元画像 / 補正B / 差分（オーバーレイ） / マスク（左に A、右に B 側を置く）
 *   重ねて比べる: スライダー（境界線の左が A、右が補正B） / 重ね合わせ（A の上に補正B を半透明で重ねる）
 * 重ねる表示は GitHub の画像差分（Swipe / Onion skin）や Kaleidoscope と同じ見せ方で、1枚のペインを広く使う。
 * 重ね合わせの濃さはペインの見出しに置く（OnionControl）。バーに置くと表示を切り替えるたびにバーが折り返すため。
 * 「コメント」（C）を押している間は、画像をクリックした場所にコメントを付けられる（ドラッグは移動のまま）。
 */
import React from "react";
import { Maximize, MessageSquarePlus, MoveHorizontal, PanelRight, PanelTopOpen, ZoomIn, ZoomOut } from "lucide-react";

export const VIEWS = [
  { id: "original", label: "元画像", key: "1", group: "side" },
  { id: "aligned", label: "補正B", key: "2", group: "side" },
  { id: "overlay", label: "差分", key: "3", group: "side" },
  { id: "mask", label: "マスク", key: "4", group: "side" },
  { id: "slider", label: "スライダー", key: "5", group: "stack" },
  { id: "onion", label: "重ね合わせ", key: "6", group: "stack" },
];

/** A と補正B を1枚に重ねて見せる表示か（スライダー・重ね合わせ） */
export function isStackedView(view) {
  return VIEWS.some((item) => item.id === view && item.group === "stack");
}

export function ViewerToolbar({ view, onViewChange, viewsEnabled, zoom, onZoom, onFitWidth, onFitAll, memoLabel, onOpenMemo, canOpenMemo, status, inspectorOpen, onToggleInspector, commentMode = false, onToggleCommentMode = null }) {
  return (
    <div className="viewer-toolbar">
      <div className="segmented view-switch" role="group" aria-label="表示の切り替え">
        {VIEWS.map((item, index) => (
          <React.Fragment key={item.id}>
            {index > 0 && VIEWS[index - 1].group !== item.group && <span className="segmented-divider" aria-hidden="true" />}
            <button
              type="button"
              className={view === item.id ? "active" : ""}
              disabled={!viewsEnabled}
              title={`${item.label}（${item.key}）`}
              onClick={() => onViewChange(item.id)}
            >
              {item.label}
            </button>
          </React.Fragment>
        ))}
      </div>
      {status && <span className="viewer-status">{status}</span>}
      <div className="viewer-toolbar-right">
        <div className="zoom-group" role="group" aria-label="拡大縮小">
          <button type="button" className="btn btn-ghost btn-icon" title="縮小" aria-label="縮小" onClick={() => onZoom(-0.1)}>
            <ZoomOut size={16} />
          </button>
          <output title="Ctrl+ホイールでも拡大縮小できます">{Math.round(zoom * 100)}%</output>
          <button type="button" className="btn btn-ghost btn-icon" title="拡大" aria-label="拡大" onClick={() => onZoom(0.1)}>
            <ZoomIn size={16} />
          </button>
          <span className="zoom-divider" aria-hidden="true" />
          <button type="button" className="btn btn-ghost btn-icon" title="幅に合わせる（W）" aria-label="幅に合わせる" onClick={onFitWidth}>
            <MoveHorizontal size={16} />
          </button>
          <button type="button" className="btn btn-ghost btn-icon" title="全体を表示（F）" aria-label="全体を表示" onClick={onFitAll}>
            <Maximize size={16} />
          </button>
        </div>
        {onToggleCommentMode && (
          <button
            type="button"
            className={`btn comment-mode-button ${commentMode ? "active" : ""}`}
            aria-pressed={commentMode}
            title={commentMode ? "コメントの追加を終える（C / Esc）" : "画像をクリックした場所にコメントを付ける（C）"}
            onClick={onToggleCommentMode}
          >
            <MessageSquarePlus size={16} />
            コメント
          </button>
        )}
        {onOpenMemo && (
          // 矢印・雲などを描き込む別タブ。右パネルの「コメント」からも開けるので、バーではアイコンだけにする
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            disabled={!canOpenMemo}
            onClick={onOpenMemo}
            title={`${memoLabel}（別タブで矢印・雲・付箋などを描き込む）`}
            aria-label={memoLabel}
          >
            <PanelTopOpen size={17} />
          </button>
        )}
        {onToggleInspector && (
          <button
            type="button"
            className={`btn btn-ghost btn-icon ${inspectorOpen ? "active" : ""}`}
            title={inspectorOpen ? "右パネルを隠す（I）" : "右パネルを表示（I）"}
            aria-label="右パネルの表示切り替え"
            aria-pressed={inspectorOpen}
            onClick={onToggleInspector}
          >
            <PanelRight size={17} />
          </button>
        )}
      </div>
    </div>
  );
}

/** 重ね合わせ表示で、上に重ねた補正B の濃さを変える（0% で A だけ、100% で B だけ） */
export function OnionControl({ value, onChange }) {
  return (
    <label className="onion-control" title="上に重ねた補正B の濃さ（0% で A だけ、100% で B だけ）">
      <span>A</span>
      <input
        type="range"
        min="0"
        max="1"
        step="0.01"
        value={value}
        aria-label="補正B の濃さ"
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span>B</span>
      <output>{Math.round(value * 100)}%</output>
    </label>
  );
}
