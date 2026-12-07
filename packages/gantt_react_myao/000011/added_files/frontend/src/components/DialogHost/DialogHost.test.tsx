/**
 * @vitest-environment jsdom
 * 画面の中の確認・入力ダイアログとお知らせ（DialogHost と utils/dialogs）のテスト
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { notify, showConfirm, showPrompt } from '../../utils/dialogs';
import { DialogHost } from './DialogHost';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('DialogHost', () => {
  it('確認は画面の中に出し、OK なら true、キャンセル・Esc なら false を返すこと', async () => {
    render(<DialogHost />);

    let answer: Promise<boolean> = Promise.resolve(false);
    act(() => {
      answer = showConfirm('「[7] ボルト」を削除しますか？', { okLabel: '削除', danger: true });
    });
    expect(screen.getByRole('alertdialog').textContent).toContain('「[7] ボルト」を削除しますか？');
    fireEvent.click(screen.getByRole('button', { name: '削除' }));
    await expect(answer).resolves.toBe(true);
    expect(screen.queryByRole('alertdialog')).toBeNull();

    act(() => {
      answer = showConfirm('消しますか？');
    });
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    await expect(answer).resolves.toBe(false);
  });

  it('入力は初期値から始め、Enter で入れた文字を、キャンセルなら null を返すこと', async () => {
    render(<DialogHost />);

    let answer: Promise<string | null> = Promise.resolve(null);
    act(() => {
      answer = showPrompt('テンプレート名', '図面A');
    });
    const input = screen.getByLabelText('テンプレート名') as HTMLInputElement;
    expect(input.value).toBe('図面A');
    fireEvent.change(input, { target: { value: '図面B' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await expect(answer).resolves.toBe('図面B');

    act(() => {
      answer = showPrompt('テンプレート名', '図面A');
    });
    fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }));
    await expect(answer).resolves.toBeNull();
  });

  it('入力で日本語入力の変換を確定する Enter では決めず、ふつうの Enter で決めること', async () => {
    render(<DialogHost />);

    let answer: Promise<string | null> = Promise.resolve(null);
    let settled = false;
    act(() => {
      answer = showPrompt('テンプレート名', '');
      void answer.then(() => {
        settled = true;
      });
    });
    const input = screen.getByLabelText('テンプレート名');
    fireEvent.change(input, { target: { value: '図面' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    await act(async () => {});
    expect(settled).toBe(false);

    fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
    await expect(answer).resolves.toBe('図面');
  });

  it('続けて聞いたときは、1つずつ順に出すこと', async () => {
    render(<DialogHost />);

    let first: Promise<boolean> = Promise.resolve(false);
    let second: Promise<boolean> = Promise.resolve(false);
    act(() => {
      first = showConfirm('1つ目');
      second = showConfirm('2つ目');
    });
    expect(screen.getAllByRole('alertdialog')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    await expect(first).resolves.toBe(true);
    expect(screen.getByRole('alertdialog').textContent).toContain('2つ目');
    fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }));
    await expect(second).resolves.toBe(false);
  });

  it('お知らせは右下に出し、時間がたつと消えること（エラーは長め）', () => {
    vi.useFakeTimers();
    render(<DialogHost />);

    act(() => {
      notify('アップロード完了', 'success');
      notify('保存に失敗しました', 'error');
    });
    expect(screen.getByRole('status').textContent).toContain('アップロード完了');

    act(() => {
      vi.advanceTimersByTime(3500);
    });
    expect(screen.getByRole('status').textContent).not.toContain('アップロード完了');
    expect(screen.getByRole('status').textContent).toContain('保存に失敗しました');

    fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('ボタン付きのお知らせは長めに出し、押すと呼び出して消えること', () => {
    vi.useFakeTimers();
    render(<DialogHost />);
    const onClick = vi.fn();
    act(() => {
      notify('Redmine で 2 件の変更があります。', 'info', { label: '開く', onClick });
    });
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    fireEvent.click(screen.getByRole('button', { name: '開く' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('DialogHost がないときは、ブラウザー標準のダイアログで代わりに聞くこと', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});

    await expect(showConfirm('消しますか？')).resolves.toBe(true);
    notify('完了しました', 'success');

    expect(confirm).toHaveBeenCalledWith('消しますか？');
    expect(alert).toHaveBeenCalledWith('完了しました');
  });
});
