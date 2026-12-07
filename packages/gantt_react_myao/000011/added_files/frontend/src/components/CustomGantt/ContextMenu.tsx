/**
 * ガントチャート用のコンテキストメニュー（右クリックメニュー）コンポーネント
 * 表示する項目は contextMenuItems.ts の生成関数で組み立てる。
 *
 * - 画面からはみ出さないよう位置をずらす。背が低い画面では、メニューの中でスクロールする。
 * - サブメニューは画面に対して固定の位置に出し（右に収まらなければ左へ、下に収まらなければ上へずらす）、
 *   メニューのスクロールで切れない。
 * - マウスを載せた項目にフォーカスを移し、キーボード（↑↓・Home/End・→/←・Enter/Space・Esc）でも同じように操作できる。
 */
import { useEffect, useRef } from 'react';
import type { ContextMenuItem } from './contextMenuItems';

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

const SCREEN_MARGIN = 10;
const SUBMENU_ITEMS = '.gantt-context-menu-submenu-items';

/** 項目の横に出すサブメニューの位置を決める（右に収まらなければ左、下に収まらなければ上へずらす） */
function placeSubmenu(item: HTMLElement) {
  const submenu = item.querySelector<HTMLElement>(`:scope > ${SUBMENU_ITEMS}`);
  if (!submenu) return;
  // 閉じているときは大きさが測れないので、見えないまま一瞬だけ出して測る
  submenu.style.visibility = 'hidden';
  submenu.style.display = 'block';
  const width = submenu.offsetWidth;
  const height = submenu.offsetHeight;
  submenu.style.display = '';
  submenu.style.visibility = '';

  const rect = item.getBoundingClientRect();
  let left = rect.right - 2;
  if (left + width > window.innerWidth - SCREEN_MARGIN) left = Math.max(SCREEN_MARGIN, rect.left - width + 2);
  let top = rect.top - 4;
  if (top + height > window.innerHeight - SCREEN_MARGIN) top = Math.max(SCREEN_MARGIN, window.innerHeight - SCREEN_MARGIN - height);
  submenu.style.left = `${left}px`;
  submenu.style.top = `${top}px`;
}

function menuItemsIn(container: ParentNode, selector: string): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(selector));
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  // Adjust position to keep menu in viewport
  useEffect(() => {
    if (menuRef.current) {
      const menu = menuRef.current;
      const rect = menu.getBoundingClientRect();

      let adjustedX = x;
      let adjustedY = y;

      if (x + rect.width > window.innerWidth) {
        adjustedX = window.innerWidth - rect.width - SCREEN_MARGIN;
      }
      if (y + rect.height > window.innerHeight) {
        adjustedY = window.innerHeight - rect.height - SCREEN_MARGIN;
      }

      menu.style.left = `${Math.max(8, adjustedX)}px`;
      menu.style.top = `${Math.max(8, adjustedY)}px`;
    }
  }, [x, y]);

  // 開いたらメニューにフォーカスを移し（キーボードで操作できるように）、閉じたら元の所へ戻す
  useEffect(() => {
    const menu = menuRef.current;
    const previous = document.activeElement as HTMLElement | null;
    menu?.focus({ preventScroll: true });
    return () => {
      // 操作で開いた画面などが取ったフォーカスは奪わない
      const current = document.activeElement;
      if (previous?.isConnected && (current === document.body || menu?.contains(current))) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  // メニューの外を押したとき・Esc で閉じる。
  // どちらも捕捉フェーズ（window）で受ける: バーやタイムラインはドラッグを始めるときに pointerdown で既定の動きを
  // 止めるので mousedown が来ず、ツールバーのボタンなどはキーを止めるため、ふつうに受けると届かないことがある
  useEffect(() => {
    const handlePointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }

      // 矢印・Enter などは、メニューの中にフォーカスがあるときだけ受ける
      const menu = menuRef.current;
      const active = document.activeElement as HTMLElement | null;
      if (!menu || !active || !menu.contains(active)) return;
      const inSubmenu = !!active.parentElement?.matches(SUBMENU_ITEMS);
      const siblings = inSubmenu
        ? menuItemsIn(active.parentElement as HTMLElement, ':scope > [role="menuitem"]')
        : menuItemsIn(menu, ':scope > [role="menuitem"]');
      const index = siblings.indexOf(active);
      const hasSubmenu = active.getAttribute('aria-haspopup') === 'menu';
      const move = (target: HTMLElement | undefined) => target?.focus({ preventScroll: false });

      switch (e.key) {
        case 'ArrowDown':
          move(siblings[index < 0 ? 0 : (index + 1) % siblings.length]);
          break;
        case 'ArrowUp':
          move(siblings[index < 0 ? siblings.length - 1 : (index - 1 + siblings.length) % siblings.length]);
          break;
        case 'Home':
          move(siblings[0]);
          break;
        case 'End':
          move(siblings[siblings.length - 1]);
          break;
        case 'ArrowRight':
          if (!hasSubmenu) return;
          placeSubmenu(active);
          move(menuItemsIn(active, `:scope > ${SUBMENU_ITEMS} > [role="menuitem"]`)[0]);
          break;
        case 'ArrowLeft':
          if (!inSubmenu) return;
          move(active.parentElement?.parentElement ?? undefined);
          break;
        case 'Enter':
        case ' ':
          if (!(active.getAttribute('role') === 'menuitem')) return;
          if (hasSubmenu) {
            placeSubmenu(active);
            move(menuItemsIn(active, `:scope > ${SUBMENU_ITEMS} > [role="menuitem"]`)[0]);
          } else {
            active.click();
          }
          break;
        default:
          return;
      }
      e.preventDefault();
      e.stopPropagation();
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onClose]);

  const handleItemClick = (e: React.MouseEvent, item: ContextMenuItem) => {
    e.stopPropagation();
    e.preventDefault();
    if (item.action && !item.submenu) {
      item.action();
      onClose();
    }
  };

  const focusOnHover = (e: React.MouseEvent<HTMLElement>) => e.currentTarget.focus({ preventScroll: true });

  const renderLeading = (item: ContextMenuItem) => {
    if (item.swatch !== undefined) {
      return (
        <span className="icon">
          <span
            className={`gantt-context-menu-swatch ${item.swatch === '' ? 'is-default' : ''}`}
            style={item.swatch ? { background: item.swatch } : undefined}
          />
        </span>
      );
    }
    return item.icon ? <span className="icon">{item.icon}</span> : null;
  };

  return (
    <div
      ref={menuRef}
      className="gantt-context-menu"
      role="menu"
      tabIndex={-1}
      style={{ left: x, top: y }}
      // マウスがメニューの外へ出たら、項目のフォーカス（＝開いているサブメニュー）を外す
      onMouseLeave={() => menuRef.current?.focus({ preventScroll: true })}
    >
      {items.map((item, index) => {
        if (item.divider) {
          return <div key={index} role="separator" className="gantt-context-menu-divider" />;
        }

        return (
          <div
            key={index}
            role="menuitem"
            tabIndex={-1}
            aria-haspopup={item.submenu ? 'menu' : undefined}
            className={`gantt-context-menu-item ${item.danger ? 'danger' : ''} ${item.submenu ? 'gantt-context-menu-submenu' : ''}`}
            onClick={(e) => handleItemClick(e, item)}
            onMouseEnter={(e) => {
              if (item.submenu) placeSubmenu(e.currentTarget);
              focusOnHover(e);
            }}
            // キーボードで項目に移ったときも、サブメニューを正しい位置に出す（中の項目へのフォーカスでは動かさない）
            onFocus={(e) => {
              if (item.submenu && e.target === e.currentTarget) placeSubmenu(e.currentTarget);
            }}
          >
            {renderLeading(item)}
            <span>{item.label}</span>
            {item.checked && <span className="gantt-context-menu-check">✓</span>}
            {item.submenu && (
              <div className="gantt-context-menu-submenu-items" role="menu">
                {item.submenu.map((subItem, subIndex) => (
                  <div
                    key={subIndex}
                    role="menuitem"
                    tabIndex={-1}
                    className={`gantt-context-menu-item ${subItem.danger ? 'danger' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (subItem.action) {
                        subItem.action();
                        onClose();
                      }
                    }}
                    onMouseEnter={focusOnHover}
                  >
                    {renderLeading(subItem)}
                    <span>{subItem.label}</span>
                    {subItem.checked && <span className="gantt-context-menu-check">✓</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
