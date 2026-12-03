/**
 * 表示のフィルターの覆いと印を、図面の上に重ねて描く（自分の画面だけ。図面のデータは変えない）
 *
 * 覆い・印は図面の座標で置き、図面のスクロールと拡大に合わせた変換を 1 つだけかける（Excalidraw の appState から）。
 * - 隠す: キャンバスの背景色で塗りつぶし、下の付箋をクリックできないようにする
 * - 薄くする: 半透明にして、クリックは下の付箋に通す
 */
import React, { useEffect, useState } from 'react';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';

import type { ViewFilter, ViewResult } from './viewFilter';

interface Camera {
  scrollX: number;
  scrollY: number;
  zoom: number;
  offsetLeft: number;
  offsetTop: number;
  background: string;
}

const cameraOf = (api: ExcalidrawImperativeAPI): Camera => {
  const state = api.getAppState();
  return {
    scrollX: state.scrollX,
    scrollY: state.scrollY,
    zoom: state.zoom.value,
    offsetLeft: state.offsetLeft,
    offsetTop: state.offsetTop,
    background: state.viewBackgroundColor || '#ffffff',
  };
};

export const ViewOverlay: React.FC<{ excalidrawAPI: ExcalidrawImperativeAPI; view: ViewResult; mode: ViewFilter['mode'] }> = ({
  excalidrawAPI,
  view,
  mode,
}) => {
  const [camera, setCamera] = useState<Camera>(() => cameraOf(excalidrawAPI));

  // スクロール・拡大にすぐ追従する（1 フレームにまとめる）
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const next = cameraOf(excalidrawAPI);
      setCamera((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
    };
    const unsubscribe = excalidrawAPI.onChange(() => {
      if (!frame) frame = window.requestAnimationFrame(update);
    });
    update();
    return () => {
      unsubscribe();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [excalidrawAPI]);

  const masks = [...view.laneMasks, ...view.taskMasks];
  if (!masks.length && !view.marks.length) return null;
  const hide = mode === 'hide';
  const { scrollX, scrollY, zoom, offsetLeft, offsetTop, background } = camera;

  return (
    <div className="wip-view" aria-hidden="true">
      <div
        className="wip-view__layer"
        style={{ transform: `translate(${offsetLeft + scrollX * zoom}px, ${offsetTop + scrollY * zoom}px) scale(${zoom})` }}
      >
        {masks.map((mask, i) => (
          <div
            key={`mask-${i}`}
            className={hide ? 'wip-view__mask wip-view__mask--hide' : 'wip-view__mask wip-view__mask--dim'}
            data-testid={'member' in mask ? `wip-lane-mask-${mask.member}` : `wip-task-mask-${mask.rectId}`}
            style={{ left: mask.x, top: mask.y, width: mask.width, height: mask.height, background }}
          />
        ))}
        {view.marks.map((mark) => (
          <div
            key={`mark-${mark.rectId}-${mark.kind}`}
            className={`wip-view__mark wip-view__mark--${mark.kind}`}
            data-testid={`wip-mark-${mark.kind}-${mark.rectId}`}
            style={{ left: mark.x - 6, top: mark.y - 6, width: mark.width + 12, height: mark.height + 12 }}
          >
            <span className="wip-view__mark-label">
              {mark.label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};
