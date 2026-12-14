/**
 * ヘッダーツールバー
 * 画面切替、ハンバーガーメニュー、検索・フィルター（表示期間、完了、固定、種別、オーナー）、タイムスケール切替を提供する。
 * ツールバー内は左右の矢印キーでフォーカスを移動できる。
 */
import { useRef, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTheme } from '../../contexts/useTheme';
import { DEFAULT_TASK_FILTER } from '../../constants/gantt';
import { useSyncedState } from '../../hooks/useSyncedState';
import { HamburgerMenu } from './HamburgerMenu';
import { DayRangeInput, type DayRangeSide } from './DayRangeInput';
import { FilterPresetMenu } from './FilterPresetMenu';
import { OptionButtonGroup } from './OptionButtonGroup';
import { OptionSelect } from './OptionSelect';
import { handleButtonArrowKeys, handleInputArrowKeys, handleSelectArrowKeys } from './toolbarNavigation';
import type { BusinessTripSettings, HolidaySettings, TaskFilter } from '../../types/gantt';
import type { OwnerSettings } from '../../hooks/useAppSettings';
import { useOwners } from '../../utils/ownerStore';
import { isRedmineConfigured, useRedmineSettings } from '../../utils/redmineStore';
import './Header.css';
import '../Redmine/Redmine.css';

const PERIOD_MODE_OPTIONS = [
  { value: 'all', label: '全期間' },
  { value: 'before_today', label: '今日以前' },
  { value: 'limited', label: '期間限定' },
] as const;

const COMPLETED_OPTIONS = [
  { value: false, label: '未完了' },
  { value: true, label: '完了も含む' },
] as const;

const ATTENTION_OPTIONS = [
  { value: 'all', label: '全件' },
  { value: 'overdue', label: '遅れ' },
  { value: 'waiting', label: '人待ち' },
] as const;

const PINNED_OPTIONS = [
  { value: 'all', label: '固定:全' },
  { value: 'pinned', label: '固定だけ' },
  { value: 'unpinned', label: '非固定' },
] as const;

const TYPE_OPTIONS = [
  { value: 'all', label: '全種別' },
  { value: 'task', label: 'task' },
  { value: 'project', label: 'pro' },
] as const;

const TIME_SCALE_OPTIONS = [
  { value: 'day', label: '日' },
  { value: 'month', label: '月' },
  { value: 'quarter', label: '四' },
  { value: 'year', label: '年' },
] as const;

interface HeaderProps {
  filter: TaskFilter;
  onFilterChange: (filter: TaskFilter) => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onExportCSV: () => void;
  onImportCSV: (file: File) => void;
  onAutoMoveTasks: () => void;
  onDiffCompare: () => void; // 差分比較
  timeScale: 'day' | 'month' | 'quarter' | 'year';
  onTimeScaleChange: (scale: 'day' | 'month' | 'quarter' | 'year') => void;
  displaySize: number;
  onDisplaySizeChange: (size: number) => void;
  isPrintMode: boolean;
  onPrintModeToggle: () => void;
  gridWidth: number;
  onGridWidthChange: (width: number) => void;
  /** 左側のタスクリストの文字の大きさ(px。表示サイズ 100% のとき) */
  listFontSize: number;
  onListFontSizeChange: (size: number) => void;
  obsidianHome: string;
  onObsidianHomeChange: (path: string) => void;
  onShowCsvSyncSummary: () => void;
  holidaySettings: HolidaySettings | null;
  onHolidaySettingsChange: (settings: HolidaySettings) => void;
  businessTripSettings: BusinessTripSettings | null;
  onBusinessTripSettingsChange: (settings: BusinessTripSettings) => void;
  /** オーナーの追加・変更（メニューの「オーナーの設定」） */
  ownerSettings: OwnerSettings;
  /** 工程行の ▸ で工程を行として開く機能（メニューの設定） */
  stepRowsExpandable: boolean;
  onStepRowsExpandableChange: (enabled: boolean) => void;
  /** 土日を休みにするか（false なら土日も稼働日） */
  weekendsOff: boolean;
  onWeekendsOffChange: (weekendsOff: boolean) => void;
  /** ゴミ箱から戻す（全データの取り直しまで） */
  onRestoreTrash: (trashId: number) => Promise<boolean>;
  /** Redmine 同期の画面を開く（Redmine を設定したときだけボタンを出す） */
  onOpenRedmineSync?: () => void;
  /** 自分のチケットの取り込みの画面を開く（Redmine を設定したときだけボタンを出す） */
  onOpenRedmineImport?: () => void;
  /** 自動の確認で見つけた、Redmine 側の変更の件数 */
  redminePendingCount?: number;
}

export function Header({
  filter,
  onFilterChange,
  onExpandAll,
  onCollapseAll,
  onExportCSV,
  onImportCSV,
  onAutoMoveTasks,
  onDiffCompare,
  timeScale,
  onTimeScaleChange,
  displaySize,
  onDisplaySizeChange,
  isPrintMode,
  onPrintModeToggle,
  gridWidth,
  onGridWidthChange,
  listFontSize,
  onListFontSizeChange,
  obsidianHome,
  onObsidianHomeChange,
  onShowCsvSyncSummary,
  holidaySettings,
  onHolidaySettingsChange,
  businessTripSettings,
  onBusinessTripSettingsChange,
  ownerSettings,
  onRestoreTrash,
  stepRowsExpandable,
  onStepRowsExpandableChange,
  weekendsOff,
  onWeekendsOffChange,
  onOpenRedmineSync,
  onOpenRedmineImport,
  redminePendingCount = 0,
}: HeaderProps) {
  const { darkMode, toggleDarkMode } = useTheme();
  const redmineConfigured = isRedmineConfigured(useRedmineSettings());
  // 完了した工程も絞り込みに数えるか（省略はオフ）
  const showDoneSteps = !!filter.showDoneSteps;
  const owners = useOwners();
  const { pathname } = useLocation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dateStartInputRef = useRef<HTMLInputElement>(null);
  const dateEndInputRef = useRef<HTMLInputElement>(null);

  // 入力中の値を保持（"-"や空文字も許容）。フィルターが外部から変更された場合はその値に合わせる
  const [searchTextInput, setSearchTextInput] = useSyncedState(filter.searchText || '');
  const [searchProjectInput, setSearchProjectInput] = useSyncedState(filter.searchProject || '');
  const [dateStartInput, setDateStartInput] = useSyncedState(String(filter.dateRangeStart ?? 0));
  const [dateEndInput, setDateEndInput] = useSyncedState(String(filter.dateRangeEnd ?? 0));

  // 検索欄の入力を少し待ってからフィルターに反映する。
  // 検索語がある間は、完了済み・全期間も対象にする
  useEffect(() => {
    const nextSearchText = searchTextInput;
    const nextSearchProject = searchProjectInput;
    if (
      nextSearchText === (filter.searchText || '') &&
      nextSearchProject === (filter.searchProject || '')
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      const hasSearch = nextSearchText.trim() !== '' || nextSearchProject.trim() !== '';
      onFilterChange({
        ...filter,
        searchText: nextSearchText,
        searchProject: nextSearchProject,
        ...(hasSearch
          ? {
              showCompleted: true,
              periodMode: 'all' as const,
            }
          : {}),
      });
    }, 180);

    return () => window.clearTimeout(timer);
  }, [searchTextInput, searchProjectInput, filter, onFilterChange]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onImportCSV(file);
      e.target.value = '';
    }
  };

  const handleReloadData = () => {
    fileInputRef.current?.click();
  };

  /** 絞り込みをまるごと替える（初期化・保存した絞り込み）。入力欄も合わせる */
  const applyFilter = (next: TaskFilter) => {
    setSearchTextInput(next.searchText || '');
    setSearchProjectInput(next.searchProject || '');
    onFilterChange(next);
    setDateStartInput(String(next.dateRangeStart ?? 0));
    setDateEndInput(String(next.dateRangeEnd ?? 0));
  };

  const handleResetFilter = () => applyFilter({ ...DEFAULT_TASK_FILTER });

  /** 期間限定モードへ切り替えて、指定した日数入力欄を編集状態にする */
  const activateLimitedPeriodMode = (side: DayRangeSide) => {
    const input = side === 'start' ? dateStartInputRef.current : dateEndInputRef.current;
    if (filter.periodMode !== 'limited') {
      onFilterChange({ ...filter, periodMode: 'limited' });
      window.requestAnimationFrame(() => {
        input?.focus();
        input?.select();
      });
      return;
    }

    input?.select();
  };

  return (
    <header className="header">
      <div className="toolbar">
        {/* Logo */}
        <div className="logo">G</div>

        {/* View Mode Switcher */}
        <div className="btn-group">
          <Link
            to="/"
            className={`btn view-mode-btn ${pathname === '/' ? 'active' : ''}`}
            title="ガントチャート"
          >
            📊
          </Link>
          <Link
            to="/grid"
            className={`btn view-mode-btn ${pathname === '/grid' ? 'active' : ''}`}
            title="グリッド編集"
          >
            📋
          </Link>
        </div>

        {/* Hamburger Menu - Replaces setting menu and extra buttons */}
        <HamburgerMenu
          darkMode={darkMode}
          toggleDarkMode={toggleDarkMode}
          displaySize={displaySize}
          onDisplaySizeChange={onDisplaySizeChange}
          onAutoMoveTasks={onAutoMoveTasks}
          onReloadData={handleReloadData}
          onExportCSV={onExportCSV}
          onDiffCompare={onDiffCompare}
          isPrintMode={isPrintMode}
          onPrintModeToggle={onPrintModeToggle}
          gridWidth={gridWidth}
          onGridWidthChange={onGridWidthChange}
          listFontSize={listFontSize}
          onListFontSizeChange={onListFontSizeChange}
          obsidianHome={obsidianHome}
          onObsidianHomeChange={onObsidianHomeChange}
          onShowCsvSyncSummary={onShowCsvSyncSummary}
          holidaySettings={holidaySettings}
          onHolidaySettingsChange={onHolidaySettingsChange}
          businessTripSettings={businessTripSettings}
          onBusinessTripSettingsChange={onBusinessTripSettingsChange}
          ownerSettings={ownerSettings}
          onRestoreTrash={onRestoreTrash}
          stepRowsExpandable={stepRowsExpandable}
          onStepRowsExpandableChange={onStepRowsExpandableChange}
          weekendsOff={weekendsOff}
          onWeekendsOffChange={onWeekendsOffChange}
        />

        <div className="toolbar-divider"></div>

        {/* Filter Reset */}
        <button
          className="btn"
          onClick={handleResetFilter}
          title="フィルターを初期化"
          onKeyDown={handleButtonArrowKeys}
        >
          ↺
        </button>
        <FilterPresetMenu filter={filter} onApply={applyFilter} />

        {/* Search */}
        <input
          type="text"
          aria-label="タスク検索"
          placeholder="タスク検索..."
          className="search-input"
          value={searchTextInput}
          onChange={(e) => setSearchTextInput(e.target.value)}
          onKeyDown={handleInputArrowKeys}
        />
        <input
          type="text"
          aria-label="プロジェクト検索"
          placeholder="プロジェクト検索..."
          className="search-input"
          value={searchProjectInput}
          onChange={(e) => setSearchProjectInput(e.target.value)}
          onKeyDown={handleInputArrowKeys}
        />

        <div className="toolbar-divider"></div>

        {/* Expand/Collapse */}
        <button className="btn" onClick={onExpandAll} onKeyDown={handleButtonArrowKeys}>
          open
        </button>
        <button className="btn" onClick={onCollapseAll} onKeyDown={handleButtonArrowKeys}>
          close
        </button>

        <div className="toolbar-divider"></div>

        {/* 絞り込み（1行に収まるよう、選ぶ形にする。既定から変えているものは強調する） */}
        <OptionSelect
          options={PERIOD_MODE_OPTIONS}
          value={filter.periodMode}
          defaultValue={DEFAULT_TASK_FILTER.periodMode}
          onSelect={(periodMode) => onFilterChange({ ...filter, periodMode })}
          title="表示期間"
        />
        <DayRangeInput
          ref={dateStartInputRef}
          side="start"
          value={dateStartInput}
          onValueChange={setDateStartInput}
          onCommit={(dateRangeStart) => onFilterChange({ ...filter, dateRangeStart })}
          editable={filter.periodMode === 'limited'}
          onActivate={activateLimitedPeriodMode}
        />
        <span tabIndex={-1}>~</span>
        <DayRangeInput
          ref={dateEndInputRef}
          side="end"
          value={dateEndInput}
          onValueChange={setDateEndInput}
          onCommit={(dateRangeEnd) => onFilterChange({ ...filter, dateRangeEnd })}
          editable={filter.periodMode === 'limited'}
          onActivate={activateLimitedPeriodMode}
        />
        <OptionSelect
          options={COMPLETED_OPTIONS}
          value={filter.showCompleted}
          defaultValue={DEFAULT_TASK_FILTER.showCompleted}
          onSelect={(showCompleted) => onFilterChange({ ...filter, showCompleted })}
          title="完了したもの"
        />
        <OptionSelect
          options={ATTENTION_OPTIONS}
          value={filter.attention ?? 'all'}
          defaultValue="all"
          onSelect={(attention) => onFilterChange({ ...filter, attention })}
          title="遅れ: 予定の終わりを過ぎて完了していないもの / 人待ち: 今の担当が自分以外のもの（どちらも日数の長い順）"
        />
        <OptionSelect
          options={PINNED_OPTIONS}
          value={filter.pinnedMode || 'all'}
          defaultValue="all"
          onSelect={(pinnedMode) => onFilterChange({ ...filter, pinnedMode })}
          title="固定（ピン留め）"
        />
        <OptionSelect
          options={TYPE_OPTIONS}
          value={filter.showType}
          defaultValue="all"
          onSelect={(showType) => onFilterChange({ ...filter, showType })}
          title="種別"
        />
        <select
          className={`select-input${filter.owner ? ' changed' : ''}`}
          value={filter.owner || ''}
          onChange={(e) =>
            onFilterChange({ ...filter, owner: e.target.value })
          }
          onKeyDown={handleSelectArrowKeys}
          title="オーナー"
          aria-label="オーナー"
        >
          <option value="">全員</option>
          {owners.map((owner) => (
            <option key={owner.id} value={owner.label}>{owner.label}</option>
          ))}
        </select>

        <div className="toolbar-divider"></div>

        {/* Time Scale */}
        <OptionButtonGroup options={TIME_SCALE_OPTIONS} value={timeScale} onSelect={onTimeScaleChange} />

        {/* 完了した工程も絞り込みに数えるか（オフなら、工程行の期間を未完了の工程だけで見る） */}
        <button
          className={`btn ${showDoneSteps ? 'active' : ''}`}
          onClick={() => onFilterChange({ ...filter, showDoneSteps: !showDoneSteps })}
          onKeyDown={handleButtonArrowKeys}
          aria-pressed={showDoneSteps}
          title="オン: 完了した工程も、表示期間の絞り込みに数える / オフ: 工程行の期間を未完了の工程だけで見る（完了した工程しか今日以前にない工程行は出さない）"
        >
          完了工程表示
        </button>

        {/* Redmine 同期（つながっているチケットとの違いを見て、取り込む・送るを選ぶ） */}
        {redmineConfigured && onOpenRedmineSync && (
          <button
            className="btn"
            onClick={onOpenRedmineSync}
            onKeyDown={handleButtonArrowKeys}
            title={redminePendingCount > 0 ? `Redmine で ${redminePendingCount} 件の変更があります` : 'Redmine と同期'}
          >
            Redmine 同期
            {redminePendingCount > 0 && <span className="redmine-badge">{redminePendingCount}</span>}
          </button>
        )}
        {/* 自分のチケット（担当のチケットを選んで、タスクとして取り込む） */}
        {redmineConfigured && onOpenRedmineImport && (
          <button
            className="btn"
            onClick={onOpenRedmineImport}
            onKeyDown={handleButtonArrowKeys}
            title="Redmine で自分が担当のチケットを、ガントに取り込む"
          >
            自分のチケット
          </button>
        )}


        {/* Hidden File Input for Import */}
        <input
          type="file"
          ref={fileInputRef}
          accept=".csv,.zip"
          onChange={handleFileChange}
          style={{ display: 'none' }}
        />

        {/* Previous buttons (auto move, import, export) are moved to HamburgerMenu */}
      </div>
    </header>
  );
}
