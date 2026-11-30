/**
 * @vitest-environment jsdom
 * テンプレートから工程行を作るモーダルのテスト。APIはモックする。
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../../services/api';
import type { TaskTemplate } from '../../../types/gantt';
import { TemplateInstantiateModal } from '../TemplateInstantiateModal';

vi.mock('../../../services/api');

const templates: TaskTemplate[] = [
  { id: 1, name: '図面', steps: [{ text: '作成', owner_id: 0, duration: 3, gap: 0 }] },
  { id: 2, name: '依頼', steps: [{ text: '回答待ち', owner_id: 10, duration: 5, gap: 0 }] },
];

function renderModal(onSubmit = vi.fn().mockResolvedValue(true), onClose = vi.fn()) {
  render(
    <TemplateInstantiateModal
      isOpen
      initialDate={new Date(2026, 2, 18)}
      parentLabel="製品X"
      onClose={onClose}
      onSubmit={onSubmit}
    />,
  );
  return { onSubmit, onClose };
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('TemplateInstantiateModal', () => {
  it('テンプレート・行の名前・開始日を渡し、作れたら閉じること', async () => {
    vi.mocked(api.getTemplates).mockResolvedValue({ success: true, data: templates });
    const { onSubmit, onClose } = renderModal();

    expect(await screen.findByText('「製品X」の下に作ります。')).toBeTruthy();
    expect((screen.getByLabelText('行の名前') as HTMLInputElement).value).toBe('図面');
    expect(screen.getByText('作成（自分・3日）')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('テンプレート'), { target: { value: '2' } });
    expect((screen.getByLabelText('行の名前') as HTMLInputElement).value).toBe('依頼'); // 名前を変えていなければ追従
    fireEvent.change(screen.getByLabelText('行の名前'), { target: { value: '仕様の問合せ' } });
    fireEvent.click(screen.getByRole('button', { name: '作成' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSubmit).toHaveBeenCalledWith({ templateId: 2, text: '仕様の問合せ', startDate: '2026-03-18' });
  });

  it('作れなかったときは閉じないこと', async () => {
    vi.mocked(api.getTemplates).mockResolvedValue({ success: true, data: templates });
    const { onClose } = renderModal(vi.fn().mockResolvedValue(false));

    fireEvent.click(await screen.findByRole('button', { name: '作成' }));

    await waitFor(() => expect(screen.getByRole('button', { name: '作成' })).toHaveProperty('disabled', false));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('テンプレートがなければ作り方を案内し、作成ボタンを押せないこと', async () => {
    vi.mocked(api.getTemplates).mockResolvedValue({ success: true, data: [] });
    renderModal();

    expect(await screen.findByText(/テンプレートとして保存/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '作成' })).toHaveProperty('disabled', true);
  });
});
