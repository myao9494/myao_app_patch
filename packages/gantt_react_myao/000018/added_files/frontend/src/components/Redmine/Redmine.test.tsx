/**
 * @vitest-environment jsdom
 * Redmine の設定画面・同期画面・自動の確認のテスト。API はモックする。
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../services/api';
import type { RedmineDiffItem, RedmineMyIssue, RedmineSettings } from '../../types/gantt';
import { useRedmineAutoCheck } from '../../hooks/useRedmineAutoCheck';
import {
  getRedmineIssues,
  getRedmineSettings,
  parseRedmineIssueInput,
  resetRedmineStore,
  setRedmineIssues,
  setRedmineSettings,
} from '../../utils/redmineStore';
import { choicesFor, defaultChoice } from '../../utils/redmineSync';
import { RedmineSettingsModal } from './RedmineSettingsModal';
import { RedmineSyncModal } from './RedmineSyncModal';
import { RedmineImportModal } from './RedmineImportModal';
import { DialogHost } from '../DialogHost/DialogHost';

vi.mock('../../services/api');

const settings: RedmineSettings = {
  url: 'https://redmine.example.com',
  has_api_key: true,
  projects: [{ id: 2, identifier: 'beta', name: 'ベータ' }],
  tracker_id: null,
  auto_check_minutes: 10,
  closed_status_id: null,
};

function item(overrides: Partial<RedmineDiffItem>): RedmineDiffItem {
  return {
    task_id: 7, issue_id: 123, task_text: 'ボルト', issue_url: 'https://redmine.example.com/issues/123',
    field: 'subject', label: 'タスク名', state: 'redmine', app_display: 'ボルト', redmine_display: 'ボルト（改）',
    can_pull: true, can_push: true, ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  setRedmineSettings(settings);
  vi.spyOn(window, 'alert').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetRedmineStore();
  vi.restoreAllMocks();
});

describe('同期の既定の操作', () => {
  it('Redmine だけ → 取り込む、アプリだけ → 送る、両方・見つからない → 何もしない', () => {
    expect(defaultChoice(item({ state: 'redmine' }))).toBe('pull');
    expect(defaultChoice(item({ state: 'app' }))).toBe('push');
    expect(defaultChoice(item({ state: 'conflict' }))).toBe('skip');
    expect(defaultChoice(item({ state: 'redmine', can_pull: false }))).toBe('skip');
    expect(choicesFor(item({ state: 'missing' }))).toEqual(['skip', 'unlink']);
    // 親チケット: 取り込めない（送る・このままにする・何もしない）。アプリで移したら送るが既定、Redmine で変えたら何もしない
    const parent = { field: 'parent', label: '親チケット', can_pull: false };
    expect(choicesFor(item({ ...parent, state: 'app' }))).toEqual(['push', 'accept', 'skip']);
    expect(defaultChoice(item({ ...parent, state: 'app' }))).toBe('push');
    expect(defaultChoice(item({ ...parent, state: 'redmine' }))).toBe('skip');
    expect(choicesFor(item({ can_pull: false }))).toEqual(['push', 'accept', 'skip']);
  });

  it('開始日・期日・進捗は、どちらで変わっても「このままにする」が既定', () => {
    // 進捗はチェックリストで自動で決まるタスクもあるため、選んだときだけ動かす
    for (const date of [
      { field: 'start_date', label: '開始日' },
      { field: 'due_date', label: '期日' },
      { field: 'progress', label: '進捗' },
    ]) {
      expect(defaultChoice(item({ ...date, state: 'redmine' }))).toBe('accept');
      expect(defaultChoice(item({ ...date, state: 'app' }))).toBe('accept');
      expect(defaultChoice(item({ ...date, state: 'conflict' }))).toBe('accept');
      // 親チケットの日付（取り込めない）も同じ
      expect(defaultChoice(item({ ...date, state: 'app', can_pull: false }))).toBe('accept');
      // 見つからないチケットは「このままにする」を選べないので、何もしない
      expect(defaultChoice(item({ ...date, state: 'missing' }))).toBe('skip');
    }
    // ほかの項目は今までどおり
    expect(defaultChoice(item({ field: 'subject', label: 'タスク名', state: 'redmine' }))).toBe('pull');
    expect(defaultChoice(item({ field: 'memo', label: 'memo（説明）', state: 'app' }))).toBe('push');
  });
});

describe('RedmineSettingsModal', () => {
  it('同期の対象にするトラッカーを、Redmine の一覧からチェックで選んで保存すること（既定はタスクとユニット）', async () => {
    vi.mocked(api.connectRedmine).mockResolvedValue({
      success: true,
      data: {
        user_name: '山田 太郎',
        projects: [{ id: 1, identifier: 'alpha', name: 'アルファ' }],
        trackers: [{ id: 1, name: 'バグ' }, { id: 3, name: 'タスク' }, { id: 4, name: 'ユニット' }],
        statuses: [],
      },
    });
    vi.mocked(api.updateRedmineSettings).mockImplementation(async (body) => ({
      success: true,
      data: { ...settings, ...body, has_api_key: true } as RedmineSettings,
    }));
    await act(async () => {
      render(<RedmineSettingsModal onClose={vi.fn()} />);
    });

    const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement;
    expect([box('バグ').checked, box('タスク').checked, box('ユニット').checked]).toEqual([false, true, true]);
    expect(screen.getByText(/プロジェクトは「ユニット」で登録します/)).toBeTruthy();
    fireEvent.click(box('ユニット'));
    fireEvent.click(box('バグ'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存' }));
    });
    // Redmine の並びで送る
    expect(vi.mocked(api.updateRedmineSettings).mock.lastCall?.[0].sync_trackers).toEqual(['バグ', 'タスク']);
  });

  it('接続してプロジェクトを選び、API キーは入れたときだけ送って保存すること', async () => {
    vi.mocked(api.connectRedmine).mockResolvedValue({
      success: true,
      data: {
        user_name: '山田 太郎',
        projects: [{ id: 1, identifier: 'alpha', name: 'アルファ' }, { id: 2, identifier: 'beta', name: 'ベータ（新）' }],
        trackers: [{ id: 3, name: 'タスク' }],
        statuses: [{ id: 1, name: '新規', is_closed: false }, { id: 5, name: '終了', is_closed: true }],
      },
    });
    vi.mocked(api.updateRedmineSettings).mockImplementation(async (body) => ({
      success: true,
      data: { ...settings, ...body, has_api_key: true } as RedmineSettings,
    }));
    const onClose = vi.fn();
    await act(async () => {
      render(<RedmineSettingsModal onClose={onClose} />);
    });

    expect(screen.getByPlaceholderText('保存済み（変えるときだけ入れる）')).toBeTruthy();
    // 保存してある設定で開いたら、すぐ接続して一覧を出す
    expect(api.connectRedmine).toHaveBeenCalledTimes(1);
    expect(api.connectRedmine).toHaveBeenCalledWith({ url: 'https://redmine.example.com', api_key: undefined, verify_ssl: true });
    expect(screen.getByText('山田 太郎 として接続しました')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /アルファ/ }));
    fireEvent.change(screen.getByLabelText('登録するときのトラッカー'), { target: { value: '3' } });
    // 完了にしたときのステータスは、終了のステータスだけから選ぶ
    const closedSelect = screen.getByLabelText(/チケットのステータスを/) as HTMLSelectElement;
    expect([...closedSelect.options].map((option) => option.text)).toEqual(['変えない（進捗率だけ 100% にする）', '終了 にする']);
    // 選んでいなければすすめる。ボタンで選べる
    fireEvent.click(screen.getByRole('button', { name: '「終了」にする' }));
    expect(closedSelect.value).toBe('5');
    expect(screen.queryByRole('button', { name: '「終了」にする' })).toBeNull();
    fireEvent.change(screen.getByLabelText(/説明の工程の行の印/), { target: { value: 'comment' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存' }));
    });

    expect(api.updateRedmineSettings).toHaveBeenCalledWith({
      url: 'https://redmine.example.com',
      projects: [{ id: 1, identifier: 'alpha', name: 'アルファ' }, { id: 2, identifier: 'beta', name: 'ベータ（新）' }],
      tracker_id: 3,
      closed_status_id: 5,
      auto_check_minutes: 10,
      step_marker: 'comment',
      verify_ssl: true,
      // 既定はタスクとユニット（Redmine に無いユニットも選んだまま送る）
      sync_trackers: ['タスク', 'ユニット'],
    });
    expect(getRedmineSettings()?.tracker_id).toBe(3);
    expect(onClose).toHaveBeenCalled();
  });

  it('サーバー証明書の確認を外すと、接続の確認と保存に verify_ssl: false を送ること', async () => {
    vi.mocked(api.connectRedmine).mockResolvedValue({ success: false, error: '証明書を確かめられません' });
    vi.mocked(api.updateRedmineSettings).mockImplementation(async (body) => ({
      success: true,
      data: { ...settings, ...body, has_api_key: true } as RedmineSettings,
    }));
    await act(async () => {
      render(<RedmineSettingsModal onClose={vi.fn()} />);
    });

    const verify = screen.getByRole('checkbox', { name: /サーバー証明書を確かめる/ }) as HTMLInputElement;
    expect(verify.checked).toBe(true);
    fireEvent.click(verify);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '接続して一覧を取る' }));
    });
    expect(api.connectRedmine).toHaveBeenLastCalledWith({ url: 'https://redmine.example.com', api_key: undefined, verify_ssl: false });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存' }));
    });
    expect(vi.mocked(api.updateRedmineSettings).mock.lastCall?.[0]).toMatchObject({ verify_ssl: false });
  });

  it('プロジェクトを名前・識別子の部分一致（大文字小文字を区別しない）で絞り込み、選んだものは絞り込んでも残ること', async () => {
    vi.mocked(api.connectRedmine).mockResolvedValue({
      success: true,
      data: {
        user_name: '山田 太郎',
        projects: [
          { id: 1, identifier: 'alpha', name: 'アルファ開発' },
          { id: 2, identifier: 'beta', name: 'ベータ' },
          { id: 3, identifier: 'Gamma-Ops', name: '運用' },
        ],
        trackers: [],
        statuses: [],
      },
    });
    vi.mocked(api.updateRedmineSettings).mockImplementation(async (body) => ({
      success: true,
      data: { ...settings, ...body, has_api_key: true } as RedmineSettings,
    }));
    await act(async () => {
      render(<RedmineSettingsModal onClose={vi.fn()} />);
    });
    const search = screen.getByRole('searchbox', { name: 'プロジェクトを検索' });
    // プロジェクトの一覧のチェックだけ（サーバー証明書・同期の対象にするトラッカーは除く）
    const names = () =>
      screen.queryAllByRole('checkbox')
        .filter((box) => box.closest('.redmine-project-list'))
        .map((box) => box.closest('label')?.textContent ?? '');
    fireEvent.change(search, { target: { value: 'GAMMA' } });
    expect(names()).toEqual(['運用Gamma-Ops']);
    fireEvent.change(search, { target: { value: '開発' } });
    expect(names()).toEqual(['アルファ開発alpha']);
    fireEvent.click(screen.getByRole('checkbox', { name: /アルファ開発/ }));
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(names()).toEqual([]);
    expect(screen.getByText('一致するプロジェクトはありません')).toBeTruthy();
    fireEvent.change(search, { target: { value: '' } });
    expect(names()).toHaveLength(3);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存' }));
    });
    expect(vi.mocked(api.updateRedmineSettings).mock.lastCall?.[0].projects?.map((project) => project.id)).toEqual([1, 2]);
  });

  it('環境変数から読んでいる URL・API キー・証明書の確認は、画面で変えられず、保存にも送らないこと', async () => {
    setRedmineSettings({ ...settings, verify_ssl: false, from_env: { url: true, api_key: true, verify_ssl: true } });
    vi.mocked(api.connectRedmine).mockResolvedValue({ success: false, error: 'x' });
    vi.mocked(api.updateRedmineSettings).mockImplementation(async (body) => ({
      success: true,
      data: { ...settings, ...body, has_api_key: true } as RedmineSettings,
    }));
    await act(async () => {
      render(<RedmineSettingsModal onClose={vi.fn()} />);
    });
    expect((screen.getByDisplayValue('https://redmine.example.com') as HTMLInputElement).readOnly).toBe(true);
    expect(screen.getByText(/環境変数 REDMINE_URL/)).toBeTruthy();
    expect(screen.getByText(/環境変数 REDMINE_API_KEY/)).toBeTruthy();
    expect(screen.getByText(/環境変数 REDMINE_VERIFY_SSL/)).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: /サーバー証明書を確かめる/ }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'API キーを消す' })).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存' }));
    });
    const body = vi.mocked(api.updateRedmineSettings).mock.lastCall?.[0] ?? {};
    expect('url' in body || 'api_key' in body || 'verify_ssl' in body).toBe(false);
  });

  it('URL を変えたら、保存済みの API キーは使わないと伝え、キーを入れてもらうこと（環境変数のキーでも）', async () => {
    setRedmineSettings({ ...settings, from_env: { url: false, api_key: true, verify_ssl: false } });
    vi.mocked(api.connectRedmine).mockResolvedValue({ success: false, error: 'x' });
    vi.mocked(api.updateRedmineSettings).mockImplementation(async (body) => ({
      success: true,
      data: { ...settings, ...body, has_api_key: true } as RedmineSettings,
    }));
    await act(async () => {
      render(<RedmineSettingsModal onClose={vi.fn()} />);
    });
    expect(screen.queryByLabelText(/API キー/)).toBeNull();
    // 同じ Redmine の画面の URL を貼っただけなら変えたことにしない
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'https://redmine.example.com/projects/alpha' } });
    expect(screen.queryByText(/前の API キーは使いません/)).toBeNull();

    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'https://other.example.com' } });
    expect(screen.getByText(/前の API キーは使いません/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/API キー/), { target: { value: 'newkey' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存' }));
    });
    const body = vi.mocked(api.updateRedmineSettings).mock.lastCall?.[0] ?? {};
    expect(body).toMatchObject({ url: 'https://other.example.com', api_key: 'newkey' });
  });

  it('Windows 認証を送れるときは、そのことを出すこと', async () => {
    setRedmineSettings({ ...settings, windows_auth: true });
    vi.mocked(api.connectRedmine).mockResolvedValue({ success: false, error: 'x' });
    await act(async () => {
      render(<RedmineSettingsModal onClose={vi.fn()} />);
    });
    expect(screen.getByText(/Windows のアカウントで認証します/)).toBeTruthy();
  });

  it('接続に失敗したら理由を出すこと', async () => {
    vi.mocked(api.connectRedmine).mockResolvedValue({ success: false, error: 'Redmine の API キーが違います' });
    await act(async () => {
      render(<RedmineSettingsModal onClose={vi.fn()} />);
    });

    fireEvent.change(screen.getByLabelText(/API キー/), { target: { value: 'wrong' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '接続して一覧を取る' }));
    });

    expect(api.connectRedmine).toHaveBeenCalledWith({ url: 'https://redmine.example.com', api_key: 'wrong', verify_ssl: true });
    expect(screen.getByText('Redmine の API キーが違います')).toBeTruthy();
  });

  it('画面の URL を貼っても、接続したらトップの URL にそろえ、プロジェクトを選ばずに保存するときは確かめること', async () => {
    resetRedmineStore();
    vi.mocked(api.connectRedmine).mockResolvedValue({
      success: true,
      data: {
        url: 'https://redmine.example.com',
        user_name: '山田 太郎',
        projects: [{ id: 1, identifier: 'alpha', name: 'アルファ' }],
        trackers: [],
        statuses: [],
      },
    });
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<RedmineSettingsModal onClose={vi.fn()} />);
    expect(api.connectRedmine).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'https://redmine.example.com/projects/alpha' } });
    fireEvent.change(screen.getByLabelText(/API キー/), { target: { value: 'key' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '接続して一覧を取る' }));
    });
    expect((screen.getByLabelText('URL') as HTMLInputElement).value).toBe('https://redmine.example.com');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存' }));
    });
    expect(confirmSpy).toHaveBeenCalled();
    expect(api.updateRedmineSettings).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });
});

describe('parseRedmineIssueInput', () => {
  it('番号・#番号・設定の Redmine のチケットの URL を読み、ほかは読まないこと', () => {
    expect(parseRedmineIssueInput(' 12 ')).toBe(12);
    expect(parseRedmineIssueInput('#12')).toBe(12);
    expect(parseRedmineIssueInput('https://redmine.example.com/issues/12')).toBe(12);
    expect(parseRedmineIssueInput('http://redmine.example.com/issues/12#note-3')).toBe(12);
    expect(parseRedmineIssueInput('')).toBe('empty');
    expect(parseRedmineIssueInput('https://other.example.com/issues/12')).toBeNull();
    expect(parseRedmineIssueInput('十二')).toBeNull();
  });
});

describe('RedmineSyncModal', () => {
  it('違いを出し、選んだ操作だけを送って、適用したら知らせて比べ直すこと', async () => {
    vi.mocked(api.getRedmineDiff).mockResolvedValue({
      success: true,
      data: {
        items: [
          item({ field: 'subject', label: 'タスク名', state: 'redmine' }),
          item({ field: 'memo', label: 'memo（説明）', state: 'app', app_display: 'メモ', redmine_display: '（なし）' }),
          item({ field: 'due_date', label: '期日', state: 'conflict' }),
          item({ task_id: 1, task_text: 'P', field: 'start_date', label: '開始日', state: 'app', note: '親チケット: 説明' }),
        ],
        checked_at: '2026-12-05 09:30:00',
        linked_count: 1,
        comments: [
          { task_id: 7, issue_id: 123, author: '花子', created_on: '2026-12-05 09:10:00', notes: '期日を延ばしました' },
        ],
      },
    });
    vi.mocked(api.applyRedmineSync).mockResolvedValue({
      success: true,
      data: { pulled: 1, pushed: 1, accepted: 0, unlinked: 0, errors: [] },
    });
    const onApplied = vi.fn();
    render(<RedmineSyncModal onClose={vi.fn()} onApplied={onApplied} />);

    expect(await screen.findByText('[7] ボルト')).toBeTruthy();
    expect(screen.getByText('両方で変更')).toBeTruthy();
    expect(screen.getByText('親チケット: 説明')).toBeTruthy();
    // Redmine の新しいコメントは、そのチケットの見出しの下に出す（新しいコメントの読み込みを頼む）
    expect(api.getRedmineDiff).toHaveBeenCalledWith(true);
    expect(screen.getByLabelText('Redmine の新しいコメント').textContent).toContain('期日を延ばしました');
    expect(screen.getByLabelText('Redmine の新しいコメント').textContent).toContain('花子・12/05 09:10');
    expect(screen.getAllByLabelText('Redmine の新しいコメント')).toHaveLength(1);
    // 開始日・期日は「このままにする」が既定（両方で変わっても、アプリだけで変わっても）
    expect((screen.getByLabelText('[7] 期日 をどうする') as HTMLSelectElement).value).toBe('accept');
    expect((screen.getByLabelText('[1] 開始日 をどうする') as HTMLSelectElement).value).toBe('accept');
    // 選び直せば送る
    fireEvent.change(screen.getByLabelText('[1] 開始日 をどうする'), { target: { value: 'push' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '4件を適用' }));
    });

    expect(api.applyRedmineSync).toHaveBeenCalledWith([
      { task_id: 7, field: 'subject', action: 'pull' },
      { task_id: 7, field: 'memo', action: 'push' },
      { task_id: 7, field: 'due_date', action: 'accept' },
      { task_id: 1, field: 'start_date', action: 'push' },
    ]);
    expect(onApplied).toHaveBeenCalled();
    expect(api.getRedmineDiff).toHaveBeenCalledTimes(2);
  });

  it('違いが無ければそう出すこと', async () => {
    vi.mocked(api.getRedmineDiff).mockResolvedValue({
      success: true,
      data: { items: [], checked_at: '2026-12-05 09:30:00', linked_count: 3 },
    });
    render(<RedmineSyncModal onClose={vi.fn()} onApplied={vi.fn()} />);

    expect(await screen.findByText('違いはありません。')).toBeTruthy();
    expect((screen.getByRole('button', { name: '適用' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('useRedmineAutoCheck', () => {
  it('設定の間隔ごとに比べ、Redmine 側の変更の件数を数えること（アプリだけの変更は数えない）', async () => {
    vi.useFakeTimers();
    setRedmineIssues([{ task_id: 7, issue_id: 123, project_id: 2 }]);
    vi.mocked(api.getRedmineDiff).mockResolvedValue({
      success: true,
      data: {
        items: [item({ state: 'redmine' }), item({ field: 'memo', state: 'app' }), item({ field: 'missing', state: 'missing' })],
        checked_at: '',
        linked_count: 1,
      },
    });
    const onOpenSync = vi.fn();
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    const { result } = renderHook(() => useRedmineAutoCheck({ onOpenSync }));

    expect(api.getRedmineDiff).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(result.current.pendingCount).toBe(2);
    expect(alertSpy).toHaveBeenCalledWith('Redmine で 2 件の変更があります。');
    alertSpy.mockRestore();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    });
    expect(api.getRedmineDiff).toHaveBeenCalledTimes(2);
  });

  it('お知らせの「Redmine 同期を開く」で、同期の画面を開くこと', async () => {
    vi.useFakeTimers();
    setRedmineIssues([{ task_id: 7, issue_id: 123, project_id: 2 }]);
    vi.mocked(api.getRedmineDiff).mockResolvedValue({
      success: true,
      data: { items: [item({ state: 'redmine' })], checked_at: '', linked_count: 1 },
    });
    render(<DialogHost />);
    const onOpenSync = vi.fn();
    renderHook(() => useRedmineAutoCheck({ onOpenSync }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Redmine 同期を開く' }));
    expect(onOpenSync).toHaveBeenCalledTimes(1);
  });

  it('間隔が 0、またはつながりが無ければ確かめないこと', async () => {
    vi.useFakeTimers();
    setRedmineSettings({ ...settings, auto_check_minutes: 0 });
    setRedmineIssues([{ task_id: 7, issue_id: 123, project_id: 2 }]);
    renderHook(() => useRedmineAutoCheck());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    });
    expect(api.getRedmineDiff).not.toHaveBeenCalled();

    await act(async () => {
      setRedmineSettings(settings);
      setRedmineIssues([]);
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    });
    expect(api.getRedmineDiff).not.toHaveBeenCalled();
  });
});

function myIssue(overrides: Partial<RedmineMyIssue>): RedmineMyIssue {
  return {
    issue_id: 10, subject: '設計レビュー', project_id: 1, project_name: 'アルファ', status_name: '進行中',
    is_closed: false, start_date: '2026-12-01', due_date: '2026-12-05', done_ratio: 40,
    url: 'https://redmine.example.com/issues/10', task_id: null, ...overrides,
  };
}

describe('RedmineImportModal', () => {
  it('担当のチケットを出し、取り込み済みは選べず、選んだものだけを取り込んでつながりを入れること', async () => {
    vi.mocked(api.getRedmineMyIssues).mockResolvedValue({
      success: true,
      data: {
        user_name: '山田 太郎',
        issues: [
          myIssue({}),
          myIssue({ issue_id: 11, subject: '日付なし', start_date: null, due_date: null, done_ratio: 0 }),
          myIssue({ issue_id: 12, subject: '取り込み済み', task_id: 55 }),
        ],
      },
    });
    vi.mocked(api.importRedmineMyIssues).mockResolvedValue({
      success: true,
      data: { imported: [{ task_id: 60, issue_id: 10, project_id: 1, status_name: '進行中' }], skipped: 0, parent_task_id: 50 },
    });
    const onImported = vi.fn();
    const onClose = vi.fn();
    render(<RedmineImportModal onClose={onClose} onImported={onImported} />);

    expect(await screen.findByText(/山田 太郎 さんが担当のチケット 3件/)).toBeTruthy();
    expect(api.getRedmineMyIssues).toHaveBeenCalledWith(false);
    expect(screen.getByText('（日付なし）')).toBeTruthy();
    const done = screen.getByLabelText('#12 取り込み済み を取り込む') as HTMLInputElement;
    expect(done.disabled).toBe(true);
    // まだのものは最初から選んである。1件外す
    fireEvent.click(screen.getByLabelText('#11 日付なし を取り込む'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '1件を取り込む' }));
    });

    expect(api.importRedmineMyIssues).toHaveBeenCalledWith([10]);
    expect(getRedmineIssues().get(60)?.issue_id).toBe(10);
    expect(onImported).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('「終了したものも出す」で読み直し、読めなければ理由を出すこと', async () => {
    vi.mocked(api.getRedmineMyIssues)
      .mockResolvedValueOnce({ success: true, data: { user_name: '山田 太郎', issues: [] } })
      .mockResolvedValueOnce({ success: false, error: 'API キーが違います' });
    render(<RedmineImportModal onClose={vi.fn()} onImported={vi.fn()} />);

    expect(await screen.findByText('担当のチケットはありません。')).toBeTruthy();
    expect((screen.getByRole('button', { name: '取り込む' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByLabelText('終了したものも出す'));
    });
    expect(api.getRedmineMyIssues).toHaveBeenLastCalledWith(true);
    expect(await screen.findByText('API キーが違います')).toBeTruthy();
  });
});
