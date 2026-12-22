/**
 * @vitest-environment jsdom
 * モーダル画面の共通の動きのテスト: 中の操作でフォーカスが外れても、Esc で閉じられること
 **/
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useModal } from './useModal';

/** 行を消せる一覧のモーダル */
function ListModal({ label, onClose }: { label: string; onClose: () => void }) {
  const modal = useModal(onClose, { label });
  const [rows, setRows] = useState(['A', 'B']);
  return (
    <div {...modal.dialogProps}>
      {rows.map((row) => (
        <button key={row} onClick={() => setRows(rows.filter((other) => other !== row))}>{`${label}の${row}を消す`}</button>
      ))}
    </div>
  );
}

/** フォーカスのある場所でキーを押す */
const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key });

describe('useModal', () => {
  afterEach(cleanup);

  it('押したボタンが行ごと消えても、フォーカスをダイアログに戻し、Esc で閉じること', () => {
    const onClose = vi.fn();
    render(<ListModal label="一覧" onClose={onClose} />);
    const button = screen.getByText('一覧のAを消す');
    button.focus();

    fireEvent.click(button);

    expect(document.activeElement).toBe(screen.getByRole('dialog'));
    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('上に別のダイアログが重なっているあいだは、下のダイアログがフォーカスを取らないこと', () => {
    const closeLower = vi.fn();
    const closeUpper = vi.fn();
    render(<><ListModal label="下" onClose={closeLower} /><ListModal label="上" onClose={closeUpper} /></>);
    const upperButton = screen.getByText('上のAを消す');
    upperButton.focus();
    // 上のダイアログのボタンが消えるのと同時に、下のダイアログも描き直される
    fireEvent.click(screen.getByText('下のAを消す'));
    fireEvent.click(upperButton);

    press('Escape');

    expect(closeUpper).toHaveBeenCalledTimes(1);
    expect(closeLower).not.toHaveBeenCalled();
  });
});
