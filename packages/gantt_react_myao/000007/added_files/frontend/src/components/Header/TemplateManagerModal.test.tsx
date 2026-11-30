/**
 * @vitest-environment jsdom
 * テンプレートの管理モーダルのテスト。APIはモックする。
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../services/api';
import type { TaskTemplate } from '../../types/gantt';
import { TemplateManagerModal } from './TemplateManagerModal';

vi.mock('../../services/api');

const drawing: TaskTemplate = {
  id: 1,
  name: '図面',
  steps: [
    { text: '作成', owner_id: 0, duration: 3, gap: 0 },
    { text: 'サイン取', owner_id: 20, duration: 2, gap: 1 },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getTemplates).mockResolvedValue({ success: true, data: [drawing] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TemplateManagerModal', () => {
  it('テンプレートと工程の並びを表示すること', async () => {
    render(<TemplateManagerModal onClose={vi.fn()} />);

    expect(await screen.findByDisplayValue('図面')).toBeTruthy();
    expect(screen.getByText('作成（自分・3日） → 1日空けて → サイン取（サイン取・2日）')).toBeTruthy();
  });

  it('名前を変えると保存して一覧を取り直すこと', async () => {
    vi.mocked(api.updateTemplate).mockResolvedValue({ success: true, data: { ...drawing, name: '図面（改）' } });
    render(<TemplateManagerModal onClose={vi.fn()} />);

    const input = await screen.findByDisplayValue('図面');
    fireEvent.change(input, { target: { value: '図面（改）' } });
    fireEvent.blur(input);

    await waitFor(() => expect(api.getTemplates).toHaveBeenCalledTimes(2));
    expect(api.updateTemplate).toHaveBeenCalledWith(1, { name: '図面（改）' });
  });

  it('確認してから削除し、失敗したら理由を表示すること', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.mocked(api.deleteTemplate).mockResolvedValue({ success: false, error: '削除できません' });
    render(<TemplateManagerModal onClose={vi.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: '削除' }));

    expect(await screen.findByText('削除できません')).toBeTruthy();
    expect(api.deleteTemplate).toHaveBeenCalledWith(1);
  });
});
