/**
 * @vitest-environment jsdom
 * 保存した絞り込み（★）のテスト。確認・入力はブラウザー標準のダイアログ（DialogHost がないとき）で答える。
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TASK_FILTER } from '../../constants/gantt';
import type { TaskFilter } from '../../types/gantt';
import { sameFilter } from '../../utils/filterPresets';
import { FilterPresetMenu } from './FilterPresetMenu';

const STORAGE_KEY = 'gantt_filterPresets';
const stored = () => JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null');

beforeEach(() => {
  window.localStorage.removeItem(STORAGE_KEY);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const renderMenu = (filter: TaskFilter = { ...DEFAULT_TASK_FILTER }) => {
  const onApply = vi.fn();
  render(<FilterPresetMenu filter={filter} onApply={onApply} />);
  return onApply;
};
const openMenu = () => fireEvent.click(screen.getByRole('button', { name: /★/ }));

describe('FilterPresetMenu', () => {
  it('初めはおすすめの4つを出し、押すとその絞り込みにして閉じること', () => {
    const onApply = renderMenu();
    openMenu();

    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      '今日の自分', '遅れ', '人待ち', '全部', '＋ 今の絞り込みを保存…',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: '遅れ' }));

    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ attention: 'overdue', periodMode: 'all' }));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('今の絞り込みと同じものがあれば、ボタンにその名前を出すこと', () => {
    renderMenu({ ...DEFAULT_TASK_FILTER, periodMode: 'all', attention: 'waiting' });

    expect(screen.getByRole('button', { name: /★/ }).textContent).toBe('★ 人待ち');
  });

  it('今の絞り込みに名前を付けて保存し、同じ名前なら確認して上書きすること', async () => {
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue('設計の未完了');
    const filter = { ...DEFAULT_TASK_FILTER, searchProject: '設計' };
    renderMenu(filter);

    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: '＋ 今の絞り込みを保存…' }));
    await waitFor(() => expect(stored()).toHaveLength(5));
    expect(stored()[4]).toEqual({ name: '設計の未完了', filter });

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    prompt.mockReturnValue('遅れ');
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: '＋ 今の絞り込みを保存…' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledWith('「遅れ」を今の絞り込みで上書きしますか？'));
    await waitFor(() => expect(stored()[1]).toEqual({ name: '遅れ', filter }));
  });

  it('✕ で、確認してから消すこと', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderMenu();

    openMenu();
    fireEvent.click(screen.getByRole('button', { name: '全部 を消す' }));

    await waitFor(() => expect(stored().map((preset: { name: string }) => preset.name)).toEqual(['今日の自分', '遅れ', '人待ち']));
  });

  it('Esc と外のクリックで閉じること', () => {
    renderMenu();
    openMenu();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();

    openMenu();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('sameFilter', () => {
  it('省略された項目は既定の値とみなすこと', () => {
    expect(sameFilter({ ...DEFAULT_TASK_FILTER }, { showCompleted: false, showType: 'all', periodMode: 'before_today' })).toBe(true);
    expect(sameFilter({ ...DEFAULT_TASK_FILTER }, { ...DEFAULT_TASK_FILTER, owner: '待' })).toBe(false);
  });
});
