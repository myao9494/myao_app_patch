/**
 * @vitest-environment jsdom
 * ガントチャートの Redmine 連携のテスト（Ctrl+クリックでチケットを開く・印・右クリックの登録・編集画面の欄）。
 * API（services/api）はモックし、Redmine の設定とつながりは redmineStore に直接入れる。
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TASK_FILTER } from '../../../constants/gantt';
import * as api from '../../../services/api';
import type { RedmineSettings, Task } from '../../../types/gantt';
import { getRedmineIssues, resetRedmineStore, setRedmineIssues, setRedmineSettings } from '../../../utils/redmineStore';
import { CustomGantt } from '../CustomGantt';
import type { CustomGanttActions } from '../ganttCommands';
import { clearOpenState, commonGanttProps, fixToday } from './customGanttTestProps';

vi.mock('../../../services/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../services/api')>();
  return {
    ...original,
    getRedmineTarget: vi.fn(),
    registerRedmine: vi.fn(),
    linkRedmine: vi.fn(),
    unlinkRedmine: vi.fn(),
  };
});

function makeTask(id: number, overrides: Partial<Task> = {}): Task {
  return {
    id, text: `T${id}`, start_date: '2026-11-24 00:00:00', end_date: '2026-11-26 00:00:00', duration: 2,
    progress: 0, parent: 0, kind_task: 1, owner_id: 0, sortorder: id, ...overrides,
  };
}

const tasks: Task[] = [
  makeTask(1, { text: '設計', kind_task: 2, sortorder: 0 }),
  makeTask(7, { text: 'ボルト', parent: 1, sortorder: 1, hyperlink: 'https://example.com/bolt' }),
  makeTask(8, { text: 'ナット', parent: 1, sortorder: 2 }),
];

const settings: RedmineSettings = {
  url: 'https://redmine.example.com/',
  has_api_key: true,
  projects: [{ id: 1, identifier: 'alpha', name: 'アルファ' }, { id: 2, identifier: 'beta', name: 'ベータ' }],
  tracker_id: null,
  auto_check_minutes: 10,
  closed_status_id: null,
};

let actions: { [K in keyof CustomGanttActions]: ReturnType<typeof vi.fn> };

function renderGantt() {
  return render(
    <CustomGantt
      tasks={tasks}
      occurrences={[]}
      timeScale="month"
      displaySize={100}
      filter={{ ...DEFAULT_TASK_FILTER, periodMode: 'all', showCompleted: true }}
      synonyms={[]}
      holidays={[]}
      businessTrips={[]}
      gridCollapsed={false}
      gridWidth={380}
      isPrintMode={false}
      expandAllTrigger={0}
      collapseAllTrigger={0}
      {...commonGanttProps()}
      actions={actions as unknown as CustomGanttActions}
    />,
  );
}

const gridRow = (key: string) => document.querySelector(`.cg-grid [data-row-key="${key}"]`) as HTMLElement;
const numberLink = (key: string) => gridRow(key).querySelector('.cg-col-number a') as HTMLElement;
const clickMenu = (label: string) => {
  const item = [...document.querySelectorAll('.gantt-context-menu-item')].find(
    (candidate) => candidate.querySelector(':scope > span:not(.icon)')?.textContent === label,
  ) as HTMLElement;
  fireEvent.click(item);
};

beforeEach(() => {
  fixToday(new Date(2026, 10, 28));
  clearOpenState();
  actions = Object.fromEntries(
    ['updateTask', 'createTask', 'deleteTask', 'trashTask', 'restoreTrash', 'cloneTask', 'scheduleProcessStep',
      'shiftProcessRow', 'insertProcessStep', 'deleteProcessStep', 'trashProcessStep', 'addParent', 'updateOccurrence',
      'removeOccurrence', 'movePlaces', 'placeTasks', 'instantiateTemplate', 'createLink', 'updateLink', 'deleteLink']
      .map((name) => [name, vi.fn().mockResolvedValue(true)]),
  ) as typeof actions;
  window.localStorage.removeItem('redmine_lastProjectId'); // 前のテストで選んだプロジェクトを持ち越さない
  setRedmineSettings(settings);
  setRedmineIssues([{ task_id: 7, issue_id: 123, project_id: 1 }]);
  vi.spyOn(window, 'alert').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetRedmineStore();
  vi.restoreAllMocks();
});

describe('ガントチャートのリンク', () => {
  it('ふつうのクリックは hyperlink、Ctrl / ⌘ + クリックは Redmine のチケットを開くこと', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderGantt();

    fireEvent.click(numberLink('1/7'));
    expect(open).toHaveBeenLastCalledWith('https://example.com/bolt', '_blank');

    fireEvent.click(numberLink('1/7'), { ctrlKey: true });
    await vi.waitFor(() => expect(open).toHaveBeenLastCalledWith('https://redmine.example.com/issues/123', '_blank'));
    fireEvent.click(numberLink('1/7'), { metaKey: true });
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(3));
    // リンクのクリックでは行を選ばない
    expect(gridRow('1/7').className).not.toContain('selected');
  });

  it('Mac の Ctrl+クリック（右クリックとして届く）でも Redmine を開き、行のメニューは出さないこと', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderGantt();

    fireEvent.contextMenu(numberLink('1/7'), { ctrlKey: true });

    await vi.waitFor(() => expect(open).toHaveBeenCalledWith('https://redmine.example.com/issues/123', '_blank'));
    expect(document.querySelector('.gantt-context-menu')).toBeNull();
  });

  it('hyperlink が無くても、チケットがあればリンクにし、クリックでチケットを開くこと', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    setRedmineIssues([{ task_id: 8, issue_id: 200, project_id: 1 }]);
    renderGantt();

    fireEvent.click(numberLink('1/8'));

    await vi.waitFor(() => expect(open).toHaveBeenCalledWith('https://redmine.example.com/issues/200', '_blank'));
  });

  it('つながっているタスクの名前の後ろに R の印を出し、クリックでチケットを開くこと', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderGantt();

    expect(gridRow('1/8').querySelector('.cg-redmine-badge')).toBeNull();
    fireEvent.click(gridRow('1/7').querySelector('.cg-redmine-badge') as HTMLElement);

    await vi.waitFor(() => expect(open).toHaveBeenCalledWith('https://redmine.example.com/issues/123', '_blank'));
  });

  it('チケットのステータスが分かっていれば、R の印の後ろに出すこと', () => {
    setRedmineIssues([
      { task_id: 7, issue_id: 123, project_id: 1, status_name: '進行中' },
      { task_id: 8, issue_id: 200, project_id: 1, status_name: null },
    ]);
    renderGantt();

    expect(gridRow('1/7').querySelector('.cg-redmine-status')?.textContent).toBe('進行中');
    expect(gridRow('1/7').querySelector('.cg-redmine-badge')?.getAttribute('title')).toBe('Redmine #123 進行中（クリックで開く）');
    expect(gridRow('1/8').querySelector('.cg-redmine-status')).toBeNull();
  });
});

describe('Ctrl + クリックで Redmine を前面のタブで開く', () => {
  it('Ctrl を押したままでも、チケットは新しいタブで開いてそのタブを前面にすること', async () => {
    const tab = { opener: window as unknown, focus: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    renderGantt();

    fireEvent.click(numberLink('1/7'), { ctrlKey: true });

    // Ctrl を押したままの操作の中では開かない（Chrome / Edge が裏のタブで開くため）
    expect(open).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith('https://redmine.example.com/issues/123', '_blank'));
    expect(tab.focus).toHaveBeenCalled();
    expect(tab.opener).toBeNull();
  });
});

describe('右クリックメニュー', () => {
  it('つながっていれば「Redmine を開く」、なければ「Redmine に登録」を出すこと', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    vi.mocked(api.getRedmineTarget).mockResolvedValue({
      success: true,
      data: { parent_task_id: null, parent_issue_id: null, project_id: null, is_step: false, subtree_count: 1 },
    });
    vi.mocked(api.registerRedmine).mockResolvedValue({
      success: true,
      data: { registered: [{ task_id: 8, issue_id: 301, project_id: 2 }], skipped: 0, error: null },
    });
    renderGantt();

    fireEvent.contextMenu(gridRow('1/7'));
    clickMenu('Redmine を開く (#123)');
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith('https://redmine.example.com/issues/123', '_blank'));

    fireEvent.contextMenu(gridRow('1/8'));
    clickMenu('Redmine に登録');
    const dialog = await screen.findByRole('dialog', { name: 'Redmine に登録' });
    // 親が未登録なので、プロジェクトを選ぶ。右クリックからは子孫もまとめて登録が既定
    fireEvent.change(await screen.findByLabelText('プロジェクト'), { target: { value: '2' } });
    expect((screen.getByRole('checkbox', { name: /子孫もまとめて登録する（1件）/ }) as HTMLInputElement).checked).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '登録' }));
    });

    expect(api.registerRedmine).toHaveBeenCalledWith(8, 2, true);
    expect(getRedmineIssues().get(8)?.issue_id).toBe(301);
    expect(dialog.isConnected).toBe(false);
  });
});

describe('編集画面の Redmine の欄', () => {
  it('チケット番号を出し、「Redmine を開く」で開くこと', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderGantt();

    fireEvent.doubleClick(gridRow('1/7'));
    expect((screen.getByLabelText('Redmine') as HTMLInputElement).value).toBe('123');
    expect(screen.queryByRole('button', { name: 'Redmine に登録' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Redmine を開く' }));

    await vi.waitFor(() => expect(open).toHaveBeenCalledWith('https://redmine.example.com/issues/123', '_blank'));
  });

  it('登録済みの親の下なら、プロジェクトを選ばずに親のチケットの子として登録し、番号を欄に入れること', async () => {
    vi.mocked(api.getRedmineTarget).mockResolvedValue({
      success: true,
      data: { parent_task_id: 1, parent_issue_id: 50, project_id: 2, is_step: false, subtree_count: 1 },
    });
    vi.mocked(api.registerRedmine).mockResolvedValue({
      success: true,
      data: { registered: [{ task_id: 8, issue_id: 302, project_id: 2 }], skipped: 0, error: null },
    });
    renderGantt();

    fireEvent.doubleClick(gridRow('1/8'));
    fireEvent.click(screen.getByRole('button', { name: 'Redmine に登録' }));
    expect(await screen.findByText(/チケット #50 の子として/)).toBeTruthy();
    expect(screen.queryByLabelText('プロジェクト')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '登録' }));
    });

    expect(api.registerRedmine).toHaveBeenCalledWith(8, null, false);
    expect((screen.getByLabelText('Redmine') as HTMLInputElement).value).toBe('302');
  });

  it('プロジェクトは「子孫もまとめて登録」が既定でオンで、登録後は Redmine の欄にフォーカスを戻すこと', async () => {
    vi.mocked(api.getRedmineTarget).mockResolvedValue({
      success: true,
      data: { parent_task_id: null, parent_issue_id: null, project_id: null, is_step: false, subtree_count: 3 },
    });
    vi.mocked(api.registerRedmine).mockResolvedValue({
      success: true,
      data: { registered: [{ task_id: 1, issue_id: 400, project_id: 1 }], skipped: 0, error: null },
    });
    renderGantt();

    fireEvent.doubleClick(gridRow('1'));
    fireEvent.click(screen.getByRole('button', { name: 'Redmine に登録' }));
    const checkbox = await screen.findByRole('checkbox', { name: /子孫もまとめて登録する（3件）/ });
    expect((checkbox as HTMLInputElement).checked).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '登録' }));
    });

    expect(api.registerRedmine).toHaveBeenCalledWith(1, 1, true);
    expect(document.activeElement).toBe(screen.getByLabelText('Redmine'));
  });

  it('番号を入れて保存すると既にあるチケットとつなぎ、空にして保存すると外すこと', async () => {
    vi.mocked(api.linkRedmine).mockResolvedValue({ success: true, data: { task_id: 8, issue_id: 77, project_id: 1 } });
    vi.mocked(api.unlinkRedmine).mockResolvedValue({ success: true, data: { task_id: 7 } });
    renderGantt();

    fireEvent.doubleClick(gridRow('1/8'));
    fireEvent.change(screen.getByLabelText('Redmine'), { target: { value: '#77' } });
    await act(async () => {
      fireEvent.click(screen.getByText('保存'));
    });
    expect(api.linkRedmine).toHaveBeenCalledWith(8, 77);
    expect(getRedmineIssues().get(8)?.issue_id).toBe(77);

    fireEvent.doubleClick(gridRow('1/7'));
    fireEvent.change(screen.getByLabelText('Redmine'), { target: { value: '' } });
    await act(async () => {
      fireEvent.click(screen.getByText('保存'));
    });
    expect(api.unlinkRedmine).toHaveBeenCalledWith(7);
    await waitFor(() => expect(getRedmineIssues().has(7)).toBe(false));
  });

  it('つなげなかったら画面を閉じないこと', async () => {
    vi.mocked(api.linkRedmine).mockResolvedValue({ success: false, error: 'Redmine に見つかりません' });
    renderGantt();

    fireEvent.doubleClick(gridRow('1/8'));
    fireEvent.change(screen.getByLabelText('Redmine'), { target: { value: '999' } });
    await act(async () => {
      fireEvent.click(screen.getByText('保存'));
    });

    expect(screen.getByLabelText('Redmine')).toBeTruthy();
    expect(actions.updateTask).not.toHaveBeenCalled();
  });
});
