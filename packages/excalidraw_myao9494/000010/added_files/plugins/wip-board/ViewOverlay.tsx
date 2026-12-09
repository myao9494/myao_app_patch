/**
 * 表示のフィルターの覆いと印を、図面の上に重ねて描く（自分の画面だけ。図面のデータは変えない）
 *
 * 覆い・印は図面の座標で置き、図面のスクロールと拡大に合わせた変換を 1 つだけかける（Excalidraw の appState から）。
 * - 隠す: キャンバスの背景色で塗りつぶし、下の付箋をクリックできないようにする
 * - 薄くする: 半透明にして、クリックは下の付箋に通す
 *
 * 覆いは Excalidraw の入れ物（.excalidraw-container）の中に描く。Excalidraw の外側の入れ物は position: fixed で
 * 重なりの層を 1 つにまとめるので、外に置くと Excalidraw の右クリックメニュー・ツールバー・文字の入力欄より上に出てしまう。
 * 中に置けば、図面（キャンバス）の上で、メニューなどの下になる
 */
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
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

/** 印の札の字の、画面での最小の大きさ（ピクセル） */
const LABEL_SCREEN_PX = 12;
/** 付箋の右下の札の字の、画面での最小の大きさ（ピクセル） */
const CHIP_SCREEN_PX = 11;
/** 札の高さ（字の大きさに対する倍率。行の高さ 1.4 と上下の余白 0.06 ずつ。wipBoard.scss と合わせる） */
const LABEL_HEIGHT_EM = 1.52;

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
  const [container, setContainer] = useState<HTMLElement | null>(null);

  // 描く先の Excalidraw の入れ物（Excalidraw を描いた後にできる）
  useEffect(() => {
    setContainer(document.querySelector<HTMLElement>('.excalidraw.excalidraw-container'));
  }, [excalidrawAPI]);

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

  // 付箋をドラッグしている最中に印が消えると、Chrome がその場所を描き直さず、枠と札が残骸として残ることがあった
  // （定期タスクの印・前にあった「次にやる」の札。実際の Chrome で、マウスで付箋を箱から出したときに起きる）。
  // マウスを離した後に覆い全体を作り直すと、画面全体が描き直されて残骸が消える。離した直後と、その場の整え
  // （重なり・枠の自動拡大。300 ms ごと）で印が変わった後の 2 回
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const timers: number[] = [];
    const onPointerUp = () => {
      timers.splice(0).forEach((timer) => window.clearTimeout(timer));
      for (const delay of [150, 700]) timers.push(window.setTimeout(() => setRefresh((n) => n + 1), delay));
    };
    window.addEventListener('pointerup', onPointerUp, true);
    return () => {
      window.removeEventListener('pointerup', onPointerUp, true);
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, []);

  const masks = [...view.laneMasks, ...view.taskMasks];
  if (!masks.length && !view.marks.length && !view.chips.length) return null;
  const hide = mode === 'hide';
  const { scrollX, scrollY, zoom, offsetLeft, offsetTop, background } = camera;
  // 覆い・印・札の顔ぶれ（位置は含めない）。変わったときも覆い全体を作り直す。スクロール・拡大では作り直さない
  const members = [
    hide,
    ...masks.map((mask) => ('member' in mask ? `lane:${mask.member}` : `task:${mask.rectId}`)),
    ...view.marks.map((mark) => `${mark.kind}:${mark.rectId}:${mark.label}`),
    ...view.chips.map((chip) => `chips:${chip.rectId}:${chip.items.map((item) => item.label).join('/')}`),
  ].join('|');

  const overlay = (
    <div key={`${members}#${refresh}`} className="wip-view" aria-hidden="true">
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
        {view.marks.map((mark) => {
          const fontSize = Math.max(16, LABEL_SCREEN_PX / zoom);
          // 縮小してボード全体を見ているときも、枠の線と札の字が画面で読める大きさのまま（図面と一緒に小さくしない）
          const border = Math.max(mark.kind === 'syncError' ? 7 : 4, (mark.kind === 'syncError' ? 5 : 3) / zoom);
          // 枠の内側（線の内側の縁）。札はこの縁にまたがる位置（期日・止まっている・定期タスクは上、同期の失敗は下）
          const inner = { left: mark.x - 6 + border, top: mark.y - 6 + border, right: mark.x + mark.width + 6 + border, bottom: mark.y + mark.height + 6 + border };
          // 止まっている印は右上、管理対象外は右下（同期の失敗の札と重ならないように）
          const right = mark.kind === 'stale' || mark.kind === 'outOfScope';
          const bottom = mark.kind === 'syncError' || mark.kind === 'outOfScope';
          const labelTop =
            bottom ? `calc(${inner.bottom}px - ${LABEL_HEIGHT_EM - 1}em)` : `calc(${inner.top}px - 0.9em)`;
          // 右寄せの札は、右端から左へ伸ばす
          const labelLeft = right ? `calc(${inner.right}px - 0.5em)` : `calc(${inner.left}px + 0.5em)`;
          return (
            // 枠と札は、どちらも自分の箱の中だけに描く（札を枠の子にして枠の外へはみ出させると、付箋を動かしたときに
            // はみ出した部分を Chrome が描き直さず、上半分だけの札が残骸として残ることがあった）。
            // まとめ役はふつうの箱（大きさ 0、位置を決めない）。枠と札は覆いの層を基準に置く
            <div key={`mark-${mark.rectId}-${mark.kind}`} className={`wip-view__mark wip-view__mark--${mark.kind}`} data-testid={`wip-mark-${mark.kind}-${mark.rectId}`}>
              <div
                className="wip-view__mark-frame"
                style={{
                  left: mark.x - 6,
                  top: mark.y - 6,
                  width: mark.width + 12,
                  height: mark.height + 12,
                  borderWidth: border,
                }}
              />
              <span
                className="wip-view__mark-label"
                style={{ left: labelLeft, top: labelTop, fontSize, transform: right ? 'translateX(-100%)' : undefined }}
              >
                {mark.label}
              </span>
            </div>
          );
        })}
        {view.chips.map((chip) => (
          <div
            key={`chips-${chip.rectId}`}
            className="wip-view__chips"
            data-testid={`wip-chips-${chip.rectId}`}
            // 付箋の下の辺にまたがる位置に、付箋の右端から左へ並べる（幅は札の分だけ。箱の外に描かない）。
            // 字は縮小しても画面で読める大きさのまま
            style={{ left: chip.x + chip.width, top: chip.y + chip.height, fontSize: Math.max(14, CHIP_SCREEN_PX / zoom) }}
          >
            {chip.items.map((item) => (
              <span key={item.kind} className={`wip-view__chip wip-view__chip--${item.kind}`}>
                {item.label}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
  // 入れ物が見つからなければ、その場に描く（Excalidraw の版が変わって入れ物の名前が変わったときなど）
  return container ? createPortal(overlay, container) : overlay;
};
