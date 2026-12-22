/**
 * 重なった画面（モーダル・画像プレビューなど）のキー操作の振り分け
 * - 重なった画面がどれか開いているあいだ、背後のペインのショートカットは使わない（isOverlayOpen）
 * - キーが押された場所が「自分以外の重なった画面」の中なら、自分は反応しない
 * - それ以外（自分の中・何もフォーカスがない・背後の一覧など）は自分の操作として扱う
 *   （フォーカスをモーダル内へ移さない画面でも、従来どおり Esc で閉じられるようにするため）
 */
const OVERLAY_SELECTOR = ".modal-overlay, .image-preview-overlay, [role='dialog']";

export function isOverlayOpen(): boolean {
  return document.querySelector(OVERLAY_SELECTOR) !== null;
}

export function isKeyEventInOtherOverlay(target: EventTarget | null, ownOverlay: Element | null): boolean {
  if (!(target instanceof Element) || !ownOverlay) return false;
  const overlay = target.closest(OVERLAY_SELECTOR);
  return overlay !== null && overlay !== ownOverlay && !ownOverlay.contains(overlay);
}
