/**
 * @vitest-environment jsdom
 * オーナーの設定モーダルのテスト。オーナーの操作（ownerSettings）はモックする。
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OwnerSettings } from '../../hooks/useAppSettings';
import { DEFAULT_OWNERS } from '../../utils/ownerStore';
import { OwnerSettingsModal } from './OwnerSettingsModal';

function makeSettings(overrides: Partial<OwnerSettings> = {}): OwnerSettings {
  return {
    owners: DEFAULT_OWNERS,
    addOwner: vi.fn().mockResolvedValue(true),
    updateOwner: vi.fn().mockResolvedValue(true),
    reorderOwners: vi.fn().mockResolvedValue(true),
    deleteOwner: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('OwnerSettingsModal', () => {
  it('オーナーを追加すると、入力欄を空にすること', async () => {
    const settings = makeSettings();
    render(<OwnerSettingsModal ownerSettings={settings} onClose={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('オーナーを追加'), { target: { value: ' 設計課 ' } });
    fireEvent.click(screen.getByRole('button', { name: '追加' }));

    await waitFor(() => expect((screen.getByLabelText('オーナーを追加') as HTMLInputElement).value).toBe(''));
    expect(settings.addOwner).toHaveBeenCalledWith('設計課');
  });

  it('名前は入力欄を離れたときに保存し、保存できなければ元に戻すこと', async () => {
    const settings = makeSettings({ updateOwner: vi.fn().mockResolvedValue(false) });
    render(<OwnerSettingsModal ownerSettings={settings} onClose={vi.fn()} />);

    const input = screen.getByLabelText('サイン取 の名前') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '待' } });
    fireEvent.blur(input);

    expect(settings.updateOwner).toHaveBeenCalledWith(20, { label: '待' });
    await waitFor(() => expect(input.value).toBe('サイン取'));
  });

  it('色を選ぶと保存すること', () => {
    const settings = makeSettings();
    render(<OwnerSettingsModal ownerSettings={settings} onClose={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('待 の色'), { target: { value: '#FFA50070' } });

    expect(settings.updateOwner).toHaveBeenCalledWith(10, { color: '#FFA50070' });
  });

  it('↑↓で並べ替え、端では押せないこと', () => {
    const settings = makeSettings();
    render(<OwnerSettingsModal ownerSettings={settings} onClose={vi.fn()} />);

    const downButtons = screen.getAllByTitle('下へ');
    fireEvent.click(downButtons[0]);
    expect(settings.reorderOwners).toHaveBeenCalledWith([10, 0, 20, 30]);

    expect(screen.getAllByTitle('上へ')[0]).toHaveProperty('disabled', true);
    expect(downButtons[3]).toHaveProperty('disabled', true);
  });

  it('削除は確認してから行い、「自分」は削除できないこと', async () => {
    const settings = makeSettings();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<OwnerSettingsModal ownerSettings={settings} onClose={vi.fn()} />);

    const deleteButtons = screen.getAllByRole('button', { name: '削除' });
    expect(deleteButtons[0]).toHaveProperty('disabled', true);
    fireEvent.click(deleteButtons[3]);
    await act(async () => {});

    expect(window.confirm).toHaveBeenCalledWith('オーナー「他」を削除しますか？');
    expect(settings.deleteOwner).toHaveBeenCalledWith(30);
  });
});
