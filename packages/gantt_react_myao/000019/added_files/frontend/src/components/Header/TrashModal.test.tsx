/**
 * @vitest-environment jsdom
 * ゴミ箱のモーダルのテスト。APIはモックする。確認はブラウザー標準の confirm（DialogHost がないとき）で答える。
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../services/api';
import type { TrashEntry } from '../../types/gantt';
import { TrashModal } from './TrashModal';

vi.mock('../../services/api');

const project: TrashEntry = { id: 2, deleted_at: '2026-11-30 10:15:00', root_id: 7, text: '設計', task_count: 3 };
const step: TrashEntry = { id: 1, deleted_at: '2026-11-29 09:00:00', root_id: 12, text: 'サイン取', task_count: 1 };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getTrash).mockResolvedValue({ success: true, data: [project, step] });
  vi.spyOn(window, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TrashModal', () => {
  it('削除したものを新しい順に、名前・一緒に消えた件数・削除日時で出すこと', async () => {
    render(<TrashModal onRestore={vi.fn()} onClose={vi.fn()} />);

    expect(await screen.findByText('[7] 設計 ほか2件')).toBeTruthy();
    expect(screen.getByText('[12] サイン取')).toBeTruthy();
    expect(screen.getByText('2026-11-30 10:15 に削除')).toBeTruthy();
  });

  it('「戻す」で戻し、一覧を取り直すこと', async () => {
    const onRestore = vi.fn().mockResolvedValue(true);
    render(<TrashModal onRestore={onRestore} onClose={vi.fn()} />);

    await screen.findByText('[7] 設計 ほか2件');
    fireEvent.click(screen.getAllByRole('button', { name: '戻す' })[0]);

    await waitFor(() => expect(api.getTrash).toHaveBeenCalledTimes(2));
    expect(onRestore).toHaveBeenCalledWith(2);
  });

  it('戻した行が消えたあとも、Esc で閉じること', async () => {
    const onClose = vi.fn();
    render(<TrashModal onRestore={vi.fn().mockResolvedValue(true)} onClose={onClose} />);
    await screen.findByText('[7] 設計 ほか2件');
    vi.mocked(api.getTrash).mockResolvedValue({ success: true, data: [step] });
    const button = screen.getAllByRole('button', { name: '戻す' })[0];
    button.focus();

    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByText('[7] 設計 ほか2件')).toBeNull());
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('完全に削除・空にするは、確認してから行うこと', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    vi.mocked(api.deleteTrashEntry).mockResolvedValue({ success: true, data: { deleted_id: 1 } });
    vi.mocked(api.emptyTrash).mockResolvedValue({ success: true, data: { deleted_count: 2 } });
    render(<TrashModal onRestore={vi.fn()} onClose={vi.fn()} />);
    await screen.findByText('[12] サイン取');

    fireEvent.click(screen.getAllByRole('button', { name: '完全に削除' })[1]);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(api.deleteTrashEntry).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getAllByRole('button', { name: '完全に削除' })[1]);
    await waitFor(() => expect(api.deleteTrashEntry).toHaveBeenCalledWith(1));

    await waitFor(() => expect(screen.getByRole('button', { name: 'ゴミ箱を空にする' })).toHaveProperty('disabled', false));
    fireEvent.click(screen.getByRole('button', { name: 'ゴミ箱を空にする' }));
    await waitFor(() => expect(api.emptyTrash).toHaveBeenCalled());
  });

  it('空のときは、そう出すこと', async () => {
    vi.mocked(api.getTrash).mockResolvedValue({ success: true, data: [] });
    render(<TrashModal onRestore={vi.fn()} onClose={vi.fn()} />);

    expect(await screen.findByText('ゴミ箱は空です。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'ゴミ箱を空にする' })).toBeNull();
  });
});
