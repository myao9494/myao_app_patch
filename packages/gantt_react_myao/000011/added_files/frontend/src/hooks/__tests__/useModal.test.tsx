/**
 * @vitest-environment jsdom
 * モーダル共通の動き（背景クリック・Esc・フォーカス）のテスト
 **/
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useModal } from '../useModal';

afterEach(cleanup);

function Sample({ onClose, onKeyDown, trapFocus }: { onClose: () => void; onKeyDown?: (e: React.KeyboardEvent<HTMLElement>) => void; trapFocus?: boolean }) {
  const modal = useModal(onClose, { label: '見本', onKeyDown, trapFocus });
  return (
    <div data-testid="overlay" {...modal.overlayProps}>
      <div data-testid="dialog" {...modal.dialogProps}>
        <input aria-label="名前" />
        <button>保存</button>
      </div>
    </div>
  );
}

describe('useModal', () => {
  it('背景を押して離すと閉じ、ダイアログの中を押しても閉じないこと', () => {
    const onClose = vi.fn();
    render(<Sample onClose={onClose} />);

    fireEvent.mouseDown(screen.getByLabelText('名前'));
    fireEvent.click(screen.getByLabelText('名前'));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(screen.getByTestId('overlay'));
    fireEvent.click(screen.getByTestId('overlay'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('入力欄から押し始めて背景で離したとき（文字を選んでいて枠の外へはみ出した）は閉じないこと', () => {
    const onClose = vi.fn();
    render(<Sample onClose={onClose} />);

    // ブラウザーは、押した所と離した所の共通の祖先（背景）に click を送る
    fireEvent.mouseDown(screen.getByLabelText('名前'));
    fireEvent.click(screen.getByTestId('overlay'));

    expect(onClose).not.toHaveBeenCalled();
  });

  it('Esc で閉じるが、日本語入力の変換中の Esc では閉じないこと', () => {
    const onClose = vi.fn();
    render(<Sample onClose={onClose} />);

    fireEvent.keyDown(screen.getByLabelText('名前'), { key: 'Escape', isComposing: true });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByLabelText('名前'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('onKeyDown で preventDefault すると、Esc で閉じないこと', () => {
    const onClose = vi.fn();
    render(<Sample onClose={onClose} onKeyDown={(event) => event.preventDefault()} />);

    fireEvent.keyDown(screen.getByLabelText('名前'), { key: 'Escape' });

    expect(onClose).not.toHaveBeenCalled();
  });

  it('role・aria-modal・名前を付け、開いたらダイアログにフォーカスが移ること', () => {
    render(<Sample onClose={vi.fn()} />);

    const dialog = screen.getByRole('dialog', { name: '見本' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(dialog);
  });

  it('Tab は最後の項目から最初へ、Shift+Tab は最初から最後へ循環すること', () => {
    render(<Sample onClose={vi.fn()} />);
    const input = screen.getByLabelText('名前');
    const button = screen.getByRole('button', { name: '保存' });

    button.focus();
    fireEvent.keyDown(button, { key: 'Tab' });
    expect(document.activeElement).toBe(input);

    fireEvent.keyDown(input, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(button);
  });

  it('trapFocus が false なら Tab を横取りしないこと', () => {
    render(<Sample onClose={vi.fn()} trapFocus={false} />);
    const button = screen.getByRole('button', { name: '保存' });
    button.focus();

    const notPrevented = fireEvent.keyDown(button, { key: 'Tab' });

    expect(notPrevented).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it('閉じたら、開く前にフォーカスがあった所へ戻すこと', () => {
    const before = document.createElement('button');
    document.body.append(before);
    before.focus();
    const { unmount } = render(<Sample onClose={vi.fn()} />);
    expect(document.activeElement).not.toBe(before);

    unmount();

    expect(document.activeElement).toBe(before);
    before.remove();
  });
});
