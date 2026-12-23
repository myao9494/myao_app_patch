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
 *
 * 関連タスクの強調（related.ts）があれば、関係のないタスクを薄くし、このタスク・親・兄弟・子を役割ごとの色の枠で囲む
 * （フィルターの隠し方にかかわらず薄くする。クリックは下の付箋に通す）
 *
 * 列の名前（columnNames.ts）は、枠の見えている部分の真ん中に薄く出す。画面の座標で置くので、変換をかける層の外に描く
 */
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';

import { placeColumnName, type PanelBox } from './columnNames';
import type { RelatedView } from './related';
import type { ViewFilter, ViewResult } from './viewFilter';

interface Camera {
  scrollX: number;
  scrollY: number;
  zoom: number;
  offsetLeft: number;
  offsetTop: number;
  width: number;
  height: number;
  background: string;
  /** 右のパネル（列の名前が下に隠れないように避ける） */
  panel: PanelBox | null;
}

/** 印の札の字の、画面での最小の大きさ（ピクセル） */
const LABEL_SCREEN_PX = 12;
/** 付箋の右下の札の字の、画面での最小の大きさ（ピクセル） */
const CHIP_SCREEN_PX = 11;
/** 札の高さ（字の大きさに対する倍率。行の高さ 1.4 と上下の余白 0.06 ずつ。wipBoard.scss と合わせる） */
const LABEL_HEIGHT_EM = 1.52;

const cameraOf = (api: ExcalidrawImperativeAPI): Camera => {
  const state = api.getAppState();
  const panel = document.querySelector('.wip-panel')?.getBoundingClientRect();
  return {
    scrollX: state.scrollX,
    scrollY: state.scrollY,
    zoom: state.zoom.value,
    offsetLeft: state.offsetLeft,
    offsetTop: state.offsetTop,
    width: state.width,
    height: state.height,
    background: state.viewBackgroundColor || '#ffffff',
    panel: panel ? { left: panel.left - state.offsetLeft, top: panel.top - state.offsetTop, bottom: panel.bottom - state.offsetTop } : null,
  };
};

export const ViewOverlay: React.FC<{
  excalidrawAPI: ExcalidrawImperativeAPI;
  view: ViewResult;
  mode: ViewFilter['mode'];
  related?: RelatedView | null;
}> = ({ excalidrawAPI, view, mode, related = null }) => {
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
  const relatedDims = related?.dims ?? [];
  const relatedFrames = related?.frames ?? [];
  if (!masks.length && !view.marks.length && !view.chips.length && !view.columnNames.length && !relatedDims.length && !relatedFrames.length) return null;
  const hide = mode === 'hide';
  const { scrollX, scrollY, zoom, offsetLeft, offsetTop, background } = camera;
  // 覆い・印・札の顔ぶれ（位置は含めない）。変わったときも覆い全体を作り直す。スクロール・拡大では作り直さない
  const members = [
    hide,
    ...masks.map((mask) => ('member' in mask ? `lane:${mask.member}` : `task:${mask.rectId}`)),
    ...view.marks.map((mark) => `${mark.kind}:${mark.rectId}:${mark.label}`),
    ...view.chips.map((chip) => `chips:${chip.rectId}:${chip.items.map((item) => item.label).join('/')}`),
    ...relatedDims.map((dim) => `relatedDim:${dim.rectId}`),
    ...relatedFrames.map((frame) => `related:${frame.role}:${frame.rectId}`),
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
        {relatedDims.map((dim) => (
          <div
            key={`related-dim-${dim.rectId}`}
            className="wip-view__mask wip-view__mask--dim"
            data-testid={`wip-related-dim-${dim.rectId}`}
            style={{ left: dim.x, top: dim.y, width: dim.width, height: dim.height, background }}
          />
        ))}
        {relatedFrames.map((frame) => {
          const border = Math.max(frame.role === 'self' ? 7 : 5, (frame.role === 'self' ? 5 : 4) / zoom);
          const fontSize = Math.max(16, LABEL_SCREEN_PX / zoom);
          return (
            <div key={`related-${frame.rectId}`} className={`wip-view__related wip-view__related--${frame.role}`} data-testid={`wip-related-${frame.role}-${frame.rectId}`}>
              <div
                className="wip-view__related-frame"
                style={{ left: frame.x - 9, top: frame.y - 9, width: frame.width + 18, height: frame.height + 18, borderWidth: border }}
              />
              <span
                className="wip-view__related-label"
                style={{ left: `calc(${frame.x - 9 + border}px + 0.5em)`, top: `calc(${frame.y - 9 + border}px - 0.9em)`, fontSize }}
              >
                {frame.label}
              </span>
            </div>
          );
        })}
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
      {view.columnNames.map((name) => {
        const place = placeColumnName(name, camera);
        return place && (
          <span
            key={`column-${name.member}-${name.column}`}
            className="wip-view__column-name"
            data-testid={`wip-column-name-${name.member}-${name.column}`}
            style={{ left: offsetLeft + place.x, top: offsetTop + place.y, fontSize: place.fontSize }}
          >
            {name.label}
          </span>
        );
      })}
    </div>
  );
  // 入れ物が見つからなければ、その場に描く（Excalidraw の版が変わって入れ物の名前が変わったときなど）
  return container ? createPortal(overlay, container) : overlay;
};
