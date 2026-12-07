/**
 * タッチ操作（スマホ・タブレット）で、長押しを右クリックの代わりにする。
 *
 * iOS の Safari などは、長押しでは contextmenu イベントが来ないので、右クリックメニューが出せない。
 * そこで、指を置いてから一定時間（既定 500ms）ほとんど動かさなかったら、指の下の要素に contextmenu イベントを送る。
 * 要素側は ふつうの onContextMenu で受けるだけでよい（マウスの右クリックと同じ処理になる）。
 *
 * - 指が動いた（スクロール・ドラッグ）・離れた・2本目の指が置かれたら取り消す。
 * - Android の Chrome など、長押しで本物の contextmenu が来る環境では、こちらは送らない（二重に出さない）。
 * - 長押しで出したあと、指を離したときの click は捨てる（メニューの後ろの項目を選んでしまわないように）。
 */
import { useEffect, type RefObject } from 'react';

const LONG_PRESS_MS = 500;
/** この距離（px）より動いたら、長押しではなくスクロール・ドラッグとみなす */
const MOVE_TOLERANCE = 10;
/** 長押しのあとの click を捨てる時間（ms） */
const SUPPRESS_CLICK_MS = 800;

export function useLongPressContextMenu(ref: RefObject<HTMLElement | null>, delay = LONG_PRESS_MS) {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    let timer: number | null = null;
    let start: { x: number; y: number; target: EventTarget | null } | null = null;
    let suppressClickUntil = 0;
    // 自分で送っている間（自分の contextmenu を、本物と取り違えないため）
    let dispatching = false;

    const cancel = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      start = null;
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return;
      // メニューや画面（モーダル）の中は対象外
      if (event.target instanceof Element && event.target.closest('.gantt-context-menu, .settings-modal-overlay')) return;
      // 2本目の指（ピンチなど）は長押しではない
      if (!event.isPrimary) {
        cancel();
        return;
      }
      cancel();
      start = { x: event.clientX, y: event.clientY, target: event.target };
      timer = window.setTimeout(() => {
        const pressed = start;
        cancel();
        if (!pressed || !(pressed.target instanceof Element) || !pressed.target.isConnected) return;
        suppressClickUntil = Date.now() + SUPPRESS_CLICK_MS;
        dispatching = true;
        try {
          pressed.target.dispatchEvent(
            new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: pressed.x, clientY: pressed.y }),
          );
        } finally {
          dispatching = false;
        }
      }, delay);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!start || event.pointerType !== 'touch') return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > MOVE_TOLERANCE) cancel();
    };

    // 本物の contextmenu が来る環境では、そちらに任せる
    const onNativeContextMenu = () => {
      if (!dispatching) cancel();
    };

    const onClick = (event: MouseEvent) => {
      if (Date.now() < suppressClickUntil) {
        suppressClickUntil = 0;
        event.preventDefault();
        event.stopPropagation();
      }
    };

    element.addEventListener('pointerdown', onPointerDown, true);
    element.addEventListener('pointermove', onPointerMove, true);
    element.addEventListener('pointerup', cancel, true);
    element.addEventListener('pointercancel', cancel, true);
    element.addEventListener('contextmenu', onNativeContextMenu, true);
    element.addEventListener('click', onClick, true);
    return () => {
      cancel();
      element.removeEventListener('pointerdown', onPointerDown, true);
      element.removeEventListener('pointermove', onPointerMove, true);
      element.removeEventListener('pointerup', cancel, true);
      element.removeEventListener('pointercancel', cancel, true);
      element.removeEventListener('contextmenu', onNativeContextMenu, true);
      element.removeEventListener('click', onClick, true);
    };
  }, [ref, delay]);
}
