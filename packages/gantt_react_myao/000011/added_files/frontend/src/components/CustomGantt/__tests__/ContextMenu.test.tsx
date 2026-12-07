/**
 * @vitest-environment jsdom
 * ガントチャートの右クリックメニュー（ContextMenu）のテスト
 **/
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContextMenu } from '../ContextMenu';
import type { ContextMenuItem } from '../contextMenuItems';

afterEach(cleanup);

function renderMenu(items: ContextMenuItem[]) {
  const onClose = vi.fn();
  const view = render(<ContextMenu x={10} y={20} items={items} onClose={onClose} />);
  return { onClose, ...view };
}

describe('ContextMenu', () => {
  it('項目を押すと、その操作を実行してメニューを閉じること', () => {
    const action = vi.fn();
    const { onClose } = renderMenu([{ label: '編集', icon: '✏️', action }]);

    fireEvent.click(screen.getByText('編集'));

    expect(action).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('区切り線は項目として押せず、危険な操作には danger のクラスが付くこと', () => {
    const { container } = renderMenu([{ divider: true }, { label: '削除', danger: true, action: vi.fn() }]);

    expect(container.querySelectorAll('.gantt-context-menu-divider')).toHaveLength(1);
    expect(screen.getByText('削除').parentElement?.className).toContain('danger');
  });

  it('サブメニューの親を押しても操作は実行せず、サブメニューの項目を押すと実行して閉じること', () => {
    const parentAction = vi.fn();
    const childAction = vi.fn();
    const { onClose } = renderMenu([
      { label: '進捗', action: parentAction, submenu: [{ label: '50%', action: childAction }] },
    ]);

    fireEvent.click(screen.getByText('進捗'));
    expect(parentAction).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('50%'));
    expect(childAction).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('メニューの外を押すか Escape を押すと閉じ、メニュー内を押しても閉じないこと', () => {
    const { onClose } = renderMenu([{ label: '編集', action: vi.fn() }]);

    fireEvent.pointerDown(screen.getByText('編集'));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('押した所が既定の動きを止めたり（バーのドラッグ）、キーを止めたり（ツールバー）しても閉じること', () => {
    const { onClose } = renderMenu([{ label: '編集', action: vi.fn() }]);
    const bar = document.createElement('div');
    bar.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    const button = document.createElement('button');
    button.addEventListener('keydown', (event) => event.stopPropagation());
    document.body.append(bar, button);

    fireEvent.pointerDown(bar);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
    bar.remove();
    button.remove();
  });

  it('今の設定に ✓ を、色の項目に見本の色を、既定の色には枠だけの見本を出すこと', () => {
    const { container } = renderMenu([
      {
        label: 'バー色設定',
        submenu: [
          { label: 'Default', swatch: '', checked: false, action: vi.fn() },
          { label: 'Orange', swatch: '#FFA50070', checked: true, action: vi.fn() },
        ],
      },
    ]);

    const swatches = container.querySelectorAll('.gantt-context-menu-swatch');
    expect(swatches).toHaveLength(2);
    expect(swatches[0].classList.contains('is-default')).toBe(true);
    expect(swatches[1].classList.contains('is-default')).toBe(false);
    const checks = container.querySelectorAll('.gantt-context-menu-check');
    expect(checks).toHaveLength(1);
    expect(checks[0].parentElement?.textContent).toContain('Orange');
  });

  describe('キーボード操作', () => {
    const press = (key: string) => fireEvent.keyDown(document.activeElement as Element, { key });
    const focused = () => document.activeElement?.textContent;

    function renderKeyboardMenu() {
      const actions = { edit: vi.fn(), copy: vi.fn(), fifty: vi.fn() };
      const view = renderMenu([
        { label: '編集', action: actions.edit },
        { divider: true },
        { label: '進捗', submenu: [{ label: '100%', action: vi.fn() }, { label: '50%', action: actions.fifty }] },
        { label: 'コピー', action: actions.copy },
      ]);
      return { ...view, actions };
    }

    it('開くとメニューにフォーカスが移り、↓ / ↑ で区切り線を飛ばして項目を行き来し、端では反対側へ回ること', () => {
      renderKeyboardMenu();
      expect(document.activeElement?.getAttribute('role')).toBe('menu');

      press('ArrowDown');
      expect(focused()).toBe('編集');
      press('ArrowDown');
      expect(focused()).toBe('進捗100%50%');
      press('ArrowDown');
      expect(focused()).toBe('コピー');
      press('ArrowDown');
      expect(focused()).toBe('編集');
      press('ArrowUp');
      expect(focused()).toBe('コピー');
      press('Home');
      expect(focused()).toBe('編集');
      press('End');
      expect(focused()).toBe('コピー');
    });

    it('Enter で項目を実行して閉じること', () => {
      const { actions, onClose } = renderKeyboardMenu();
      press('ArrowDown');
      press('Enter');

      expect(actions.edit).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('→ でサブメニューの先頭へ入り、↓ で動かして Enter で実行、← で親の項目へ戻ること', () => {
      const { actions, onClose } = renderKeyboardMenu();
      press('ArrowDown');
      press('ArrowDown'); // 進捗
      press('ArrowRight');
      expect(focused()).toBe('100%');
      press('ArrowDown');
      expect(focused()).toBe('50%');
      press('ArrowLeft');
      expect(focused()).toBe('進捗100%50%');

      press('ArrowRight');
      press('ArrowDown');
      press('Enter');
      expect(actions.fifty).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('サブメニューのある項目で Enter を押すと、実行せずサブメニューへ入ること', () => {
      const { onClose } = renderKeyboardMenu();
      press('ArrowDown');
      press('ArrowDown');
      press('Enter');

      expect(focused()).toBe('100%');
      expect(onClose).not.toHaveBeenCalled();
    });

    it('メニューの外にフォーカスがあるときは、矢印や Enter を横取りしないこと', () => {
      renderKeyboardMenu();
      const outside = document.createElement('button');
      document.body.append(outside);
      outside.focus();
      const event = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
      outside.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(false);
      outside.remove();
    });

    it('閉じたら、開く前にフォーカスがあった所へ戻すこと', () => {
      const before = document.createElement('button');
      document.body.append(before);
      before.focus();
      const { unmount } = renderKeyboardMenu();
      expect(document.activeElement).not.toBe(before);

      unmount();
      expect(document.activeElement).toBe(before);
      before.remove();
    });
  });

  it('画面からはみ出す位置に出すときは、画面内に収まるよう位置をずらすこと', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 200, height: 100, top: 0, left: 0, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}),
    });
    Object.defineProperty(window, 'innerWidth', { value: 300, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 150, configurable: true });

    const { container } = render(<ContextMenu x={250} y={120} items={[{ label: 'A', action: vi.fn() }]} onClose={vi.fn()} />);

    const menu = container.querySelector('.gantt-context-menu') as HTMLElement;
    expect(menu.style.left).toBe('90px');
    expect(menu.style.top).toBe('40px');
    vi.restoreAllMocks();
  });
});
