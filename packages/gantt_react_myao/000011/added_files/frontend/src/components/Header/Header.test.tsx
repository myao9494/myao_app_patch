/**
 * @vitest-environment jsdom
 * Headerコンポーネントのテスト
 **/
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { BrowserRouter } from 'react-router-dom';
import { Header } from './Header';
import { ThemeProvider } from '../../contexts/ThemeContext';
import { DEFAULT_TASK_FILTER } from '../../constants/gantt';
import type { TaskFilter } from '../../types/gantt';
import type { OwnerSettings } from '../../hooks/useAppSettings';

// window.matchMedia のモック追加
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation(query => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(), // deprecated
    removeListener: vi.fn(), // deprecated
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

const defaultProps = {
  filter: {
    searchText: 'test search',
    searchProject: 'test project',
    showCompleted: true,
    showType: 'task' as const,
    pinnedMode: 'all' as const,
    periodMode: 'limited' as const,
    dateRangeStart: 10,
    dateRangeEnd: 20,
    owner: '自分'
  } as TaskFilter,
  onFilterChange: vi.fn(),
  onExpandAll: vi.fn(),
  onCollapseAll: vi.fn(),
  onExportCSV: vi.fn(),
  onImportCSV: vi.fn(),
  onAutoMoveTasks: vi.fn(),
  onDiffCompare: vi.fn(),
  timeScale: 'month' as const,
  onTimeScaleChange: vi.fn(),
  displaySize: 100,
  onDisplaySizeChange: vi.fn(),
  isPrintMode: false,
  onPrintModeToggle: vi.fn(),
  gridWidth: 380,
  onGridWidthChange: vi.fn(),
  listFontSize: 12,
  onListFontSizeChange: vi.fn(),
  obsidianHome: '/home',
  onObsidianHomeChange: vi.fn(),
  onShowCsvSyncSummary: vi.fn(),
  holidaySettings: null,
  onHolidaySettingsChange: vi.fn(),
  businessTripSettings: null,
  onBusinessTripSettingsChange: vi.fn(),
  ownerSettings: {
    owners: [],
    addOwner: vi.fn(),
    updateOwner: vi.fn(),
    reorderOwners: vi.fn(),
    deleteOwner: vi.fn(),
  } as OwnerSettings,
  stepRowsExpandable: false,
  onStepRowsExpandableChange: vi.fn(),
  weekendsOff: true,
  onWeekendsOffChange: vi.fn(),
  onRestoreTrash: vi.fn(),
};

describe('Header Components', () => {
  it('ハンバーガーメニューの設定で、工程行を開けるかを切り替えられること', () => {
    const onStepRowsExpandableChange = vi.fn();
    render(
      <BrowserRouter>
        <ThemeProvider>
          <Header {...defaultProps} stepRowsExpandable={false} onStepRowsExpandableChange={onStepRowsExpandableChange} />
        </ThemeProvider>
      </BrowserRouter>
    );

    fireEvent.click(document.querySelector('.hamburger-btn') as HTMLElement);
    const toggle = screen.getByRole('checkbox', { name: '工程行を開けるようにする' }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);

    expect(onStepRowsExpandableChange).toHaveBeenCalledWith(true);
  });

  it('ハンバーガーメニューの設定で、土日も稼働日にするかを切り替えられること', () => {
    const onWeekendsOffChange = vi.fn();
    render(
      <BrowserRouter>
        <ThemeProvider>
          <Header {...defaultProps} weekendsOff onWeekendsOffChange={onWeekendsOffChange} />
        </ThemeProvider>
      </BrowserRouter>
    );

    fireEvent.click(document.querySelector('.hamburger-btn') as HTMLElement);
    const toggle = screen.getByRole('checkbox', { name: '土日も稼働日にする' }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);

    expect(onWeekendsOffChange).toHaveBeenCalledWith(false);
  });

  it('ハンバーガーメニューで、タスクリストの文字の大きさを変えられること', () => {
    const onListFontSizeChange = vi.fn();
    render(
      <BrowserRouter>
        <ThemeProvider>
          <Header {...defaultProps} listFontSize={12} onListFontSizeChange={onListFontSizeChange} />
        </ThemeProvider>
      </BrowserRouter>
    );

    fireEvent.click(document.querySelector('.hamburger-btn') as HTMLElement);
    const slider = screen.getByRole('slider', { name: 'リストの文字サイズ' }) as HTMLInputElement;
    expect(slider.value).toBe('12');
    expect(screen.getByText('12px')).toBeTruthy();
    fireEvent.change(slider, { target: { value: '10' } });

    expect(onListFontSizeChange).toHaveBeenCalledWith(10);
  });

  it('絞り込みは選ぶ形で出し、選ぶとその条件にし、既定から変えているものを強調すること', () => {
    const onFilterChange = vi.fn();
    render(
      <BrowserRouter>
        <ThemeProvider>
          <Header {...defaultProps} onFilterChange={onFilterChange} />
        </ThemeProvider>
      </BrowserRouter>
    );

    const attention = screen.getByRole('combobox', { name: /^遅れ/ }) as HTMLSelectElement;
    expect(attention.options[attention.selectedIndex].text).toBe('全件');
    expect(attention.classList.contains('changed')).toBe(false);
    fireEvent.change(attention, { target: { value: '2' } });
    expect(onFilterChange).toHaveBeenCalledWith({ ...defaultProps.filter, attention: 'waiting' });

    // 期間限定・完了も含む・task・自分は、既定から変えているので強調する
    for (const name of ['表示期間', '完了したもの', '種別', 'オーナー']) {
      expect(screen.getByRole('combobox', { name }).classList.contains('changed')).toBe(true);
    }
    expect(screen.getByRole('combobox', { name: '固定（ピン留め）' }).classList.contains('changed')).toBe(false);

    fireEvent.change(screen.getByRole('combobox', { name: '完了したもの' }), { target: { value: '0' } });
    expect(onFilterChange).toHaveBeenLastCalledWith({ ...defaultProps.filter, showCompleted: false });
  });

  it('期間入力欄で全角マイナスと全角数字を入力できること', () => {
    const onFilterChange = vi.fn();

    render(
      <BrowserRouter>
        <ThemeProvider>
          <Header
            {...defaultProps}
            onFilterChange={onFilterChange}
          />
        </ThemeProvider>
      </BrowserRouter>
    );

    const startInput = screen.getByDisplayValue('10');
    fireEvent.change(startInput, { target: { value: '－１２' } });

    expect((startInput as HTMLInputElement).value).toBe('-12');

    fireEvent.blur(startInput);

    expect(onFilterChange).toHaveBeenCalledWith({
      ...defaultProps.filter,
      dateRangeStart: -12,
    });
  });

  it('期間入力欄をクリックすると期間限定が自動で有効になること', () => {
    const onFilterChange = vi.fn();

    render(
      <BrowserRouter>
        <ThemeProvider>
          <Header
            {...defaultProps}
            filter={{
              ...defaultProps.filter,
              periodMode: 'before_today',
            }}
            onFilterChange={onFilterChange}
          />
        </ThemeProvider>
      </BrowserRouter>
    );

    const startInput = screen.getByDisplayValue('10');
    fireEvent.mouseDown(startInput);

    expect(onFilterChange).toHaveBeenCalledWith({
      ...defaultProps.filter,
      periodMode: 'limited',
    });
  });

  it('フィルターの初期化ボタンを押すと、すべてのフィルターが初期化されること', () => {
    render(
      <BrowserRouter>
        <ThemeProvider>
          <Header {...defaultProps} />
        </ThemeProvider>
      </BrowserRouter>
    );

    const resetButton = screen.getByTitle('フィルターを初期化');
    fireEvent.click(resetButton);

    expect(defaultProps.onFilterChange).toHaveBeenCalledWith({
      searchText: '',
      searchProject: '',
      showCompleted: false,
      showDoneSteps: false,
      showType: 'all',
      pinnedMode: 'all',
      periodMode: 'before_today',
      attention: 'all',
      dateRangeStart: 0,
      dateRangeEnd: 0,
      owner: '',
    });
  });

  it('検索時は表示期間をALLにし、完了タスクも表示すること', () => {
    vi.useFakeTimers();
    const onFilterChange = vi.fn();
    const filter = {
      ...defaultProps.filter,
      searchText: '',
      searchProject: '',
      showCompleted: false,
      periodMode: 'before_today' as const,
    };

    render(
      <BrowserRouter>
        <ThemeProvider>
          <Header
            {...defaultProps}
            filter={filter}
            onFilterChange={onFilterChange}
          />
        </ThemeProvider>
      </BrowserRouter>
    );

    const searchInput = screen.getByPlaceholderText('タスク検索...');
    fireEvent.change(searchInput, { target: { value: '請求書' } });
    vi.advanceTimersByTime(180);

    expect(onFilterChange).toHaveBeenCalledWith({
      ...filter,
      searchText: '請求書',
      searchProject: '',
      showCompleted: true,
      periodMode: 'all',
    });
  });

  it('「完了工程表示」ボタンで、完了した工程も絞り込みに数えるかを切り替えること（既定はオフ）', () => {
    const onFilterChange = vi.fn();
    const { rerender } = render(
      <BrowserRouter>
        <ThemeProvider>
          <Header {...defaultProps} filter={DEFAULT_TASK_FILTER} onFilterChange={onFilterChange} />
        </ThemeProvider>
      </BrowserRouter>
    );

    const button = screen.getByRole('button', { name: '完了工程表示' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button);
    expect(onFilterChange).toHaveBeenLastCalledWith({ ...DEFAULT_TASK_FILTER, showDoneSteps: true });

    rerender(
      <BrowserRouter>
        <ThemeProvider>
          <Header {...defaultProps} filter={{ ...DEFAULT_TASK_FILTER, showDoneSteps: true }} onFilterChange={onFilterChange} />
        </ThemeProvider>
      </BrowserRouter>
    );
    expect(screen.getByRole('button', { name: '完了工程表示' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '完了工程表示' }));
    expect(onFilterChange).toHaveBeenLastCalledWith({ ...DEFAULT_TASK_FILTER, showDoneSteps: false });
  });
});
