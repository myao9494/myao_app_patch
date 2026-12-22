/**
 * モーダル画面（背景つきのダイアログ）の共通の動き。
 * - 背景の暗い所を押して閉じる。ただし押し始めも背景のときだけ（入力欄の文字を選んでいて、枠の外でマウスを離しても閉じない）
 * - Esc で閉じる（日本語入力の変換中の Esc は、変換の取り消しなので閉じない）
 * - 開いたらダイアログへフォーカスを移し（中の入力欄が先にフォーカスしていればそのまま）、Tab を中で循環させ、
 *   閉じたら開く前の場所へフォーカスを戻す
 * - 押したボタンが行ごと消えた・押せなくなったなどでフォーカスが外れたら、ダイアログへ戻す（Esc と Tab が効かなくなるため）
 * - role="dialog"・aria-modal・名前（aria-label）を付ける
 *
 * 使い方: const modal = useModal(onClose, { label: '休日・出張の追加' });
 *   <div className="…-overlay" {...modal.overlayProps}><div className="…-modal" {...modal.dialogProps}>…
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { isImeComposing } from '../utils/ime';

interface UseModalOptions {
  /** ダイアログの名前（スクリーンリーダーが読む） */
  label?: string;
  /** Escape の前に呼ぶ。preventDefault すると、Escape で閉じない（Enter での保存などに使う） */
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  /** Tab をダイアログの中で循環させるか（独自に Tab の順序を決めている画面では false。既定 true） */
  trapFocus?: boolean;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function useModal(onClose: () => void, options: UseModalOptions = {}) {
  const { label, onKeyDown, trapFocus = true } = options;
  const dialogRef = useRef<HTMLDivElement>(null);
  const pressedOnBackdrop = useRef(false);
  // 開く前にフォーカスがあった所（描画の時点なら、ダイアログの中身がまだフォーカスを取っていない）
  const [previousFocus] = useState<Element | null>(() => (typeof document === 'undefined' ? null : document.activeElement));

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.contains(document.activeElement)) dialog.focus({ preventScroll: true });
    return () => {
      // 操作で開いた別の画面などが取ったフォーカスは奪わない
      const current = document.activeElement;
      const previous = previousFocus as HTMLElement | null;
      if (previous?.isConnected && typeof previous.focus === 'function' && (current === document.body || dialog?.contains(current))) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [previousFocus]);

  // 描き直すたびに、フォーカスが外れていないかを見る。上に別のダイアログが重なっているあいだは、そちらに任せる
  useEffect(() => {
    const dialog = dialogRef.current;
    const topDialog = Array.from(document.querySelectorAll('[aria-modal="true"]')).at(-1);
    if (dialog && dialog === topDialog && document.activeElement === document.body) dialog.focus({ preventScroll: true });
  });

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;

    if (event.key === 'Escape' && !isImeComposing(event)) {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }

    if (event.key === 'Tab' && trapFocus && dialogRef.current) {
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (element) => element.getAttribute('aria-hidden') !== 'true',
      );
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === dialogRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  return {
    overlayProps: {
      onMouseDown: (event: MouseEvent<HTMLElement>) => {
        pressedOnBackdrop.current = event.target === event.currentTarget;
      },
      onClick: (event: MouseEvent<HTMLElement>) => {
        const closing = pressedOnBackdrop.current && event.target === event.currentTarget;
        pressedOnBackdrop.current = false;
        if (closing) onClose();
      },
    },
    dialogProps: {
      ref: dialogRef,
      role: 'dialog' as const,
      'aria-modal': true as const,
      'aria-label': label,
      tabIndex: -1,
      onClick: (event: MouseEvent<HTMLElement>) => event.stopPropagation(),
      onKeyDown: handleKeyDown,
    },
  };
}
