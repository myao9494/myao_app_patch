/**
 * @vitest-environment jsdom
 * タッチの長押しを右クリックの代わりにするフックのテスト
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLongPressContextMenu } from '../useLongPressContextMenu';

function Sample({ onContextMenu, onClick }: { onContextMenu: (e: React.MouseEvent) => void; onClick?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLongPressContextMenu(ref);
  return (
    <div ref={ref} data-testid="root">
      <button data-testid="target" onContextMenu={onContextMenu} onClick={onClick}>項目</button>
      <div className="gantt-context-menu"><span data-testid="in-menu" onContextMenu={onContextMenu}>メニュー</span></div>
    </div>
  );
}

// jsdom の PointerEvent は pointerType などを持たないことがあるので、足りない分を載せる
function touch(type: string, target: Element, init: { x?: number; y?: number; isPrimary?: boolean } = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: init.x ?? 0, clientY: init.y ?? 0 });
  Object.assign(event, { pointerType: 'touch', isPrimary: init.isPrimary ?? true, pointerId: 1 });
  act(() => {
    target.dispatchEvent(event);
  });
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useLongPressContextMenu', () => {
  it('指を置いたまま 500ms 動かさないと、その位置に contextmenu を送ること', () => {
    const onContextMenu = vi.fn((e: React.MouseEvent) => e.preventDefault());
    render(<Sample onContextMenu={onContextMenu} />);

    touch('pointerdown', screen.getByTestId('target'), { x: 30, y: 40 });
    act(() => void vi.advanceTimersByTime(499));
    expect(onContextMenu).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(2));

    expect(onContextMenu).toHaveBeenCalledTimes(1);
    expect(onContextMenu.mock.calls[0][0].clientX).toBe(30);
    expect(onContextMenu.mock.calls[0][0].clientY).toBe(40);
  });

  it('途中で指を離す・大きく動かす・2本目の指を置くと送らないこと', () => {
    const onContextMenu = vi.fn();
    render(<Sample onContextMenu={onContextMenu} />);
    const target = screen.getByTestId('target');

    touch('pointerdown', target);
    act(() => void vi.advanceTimersByTime(300));
    touch('pointerup', target);
    act(() => void vi.advanceTimersByTime(500));

    touch('pointerdown', target, { x: 10, y: 10 });
    touch('pointermove', target, { x: 40, y: 10 });
    act(() => void vi.advanceTimersByTime(600));

    touch('pointerdown', target);
    touch('pointerdown', target, { isPrimary: false });
    act(() => void vi.advanceTimersByTime(600));

    expect(onContextMenu).not.toHaveBeenCalled();
  });

  it('少し（10px 以内）の指のぶれでは取り消さないこと', () => {
    const onContextMenu = vi.fn();
    render(<Sample onContextMenu={onContextMenu} />);
    const target = screen.getByTestId('target');

    touch('pointerdown', target, { x: 10, y: 10 });
    touch('pointermove', target, { x: 14, y: 13 });
    act(() => void vi.advanceTimersByTime(500));

    expect(onContextMenu).toHaveBeenCalledTimes(1);
  });

  it('マウスでは何もせず、メニューの中の長押しも対象外にすること', () => {
    const onContextMenu = vi.fn();
    render(<Sample onContextMenu={onContextMenu} />);

    fireEvent.pointerDown(screen.getByTestId('target')); // pointerType なし（マウス相当）
    act(() => void vi.advanceTimersByTime(600));
    touch('pointerdown', screen.getByTestId('in-menu'));
    act(() => void vi.advanceTimersByTime(600));

    expect(onContextMenu).not.toHaveBeenCalled();
  });

  it('本物の contextmenu が来る環境では、二重に送らないこと', () => {
    const onContextMenu = vi.fn();
    render(<Sample onContextMenu={onContextMenu} />);
    const target = screen.getByTestId('target');

    touch('pointerdown', target);
    act(() => void vi.advanceTimersByTime(400));
    // ブラウザー自身が送る contextmenu（こちらが送っているものではない）
    act(() => void target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    act(() => void vi.advanceTimersByTime(600));

    expect(onContextMenu).toHaveBeenCalledTimes(1); // 本物の1回だけ
  });

  it('長押しのあとに指を離したときの click は捨てること', () => {
    const onClick = vi.fn();
    render(<Sample onContextMenu={vi.fn()} onClick={onClick} />);
    const target = screen.getByTestId('target');

    touch('pointerdown', target);
    act(() => void vi.advanceTimersByTime(500));
    fireEvent.click(target);
    expect(onClick).not.toHaveBeenCalled();

    // 次の（ふつうの）click は通る
    fireEvent.click(target);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
