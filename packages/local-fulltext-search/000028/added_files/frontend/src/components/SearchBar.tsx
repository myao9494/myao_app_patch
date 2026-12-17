/**
 * 検索バーコンポーネント。
 * 検索クエリ、対象フォルダ、階層、拡張子、作成日などのフィルタ入力UIを提供する。
 * Web を出さない PC（isWebToggleVisible=false）では、ローカルと Web の切り替えを出さない。
 * 追加の検索対象のチェックボックス（sourceToggles）は gantt の隣に置く。
 **/
import type { ReactNode } from "react";

type IndexUiStatus = "idle" | "running" | "cancelling";

type SearchBarProps = {
  query: string;
  fullPath: string;
  indexDepth: string;
  searchFilterText: string;
  searchSource: "local" | "web";
  searchType: "hybrid" | "vector" | "keyword";
  includeGanttTasks: boolean;
  searchTarget: "all" | "body" | "filename" | "folder" | "filename_and_folder";
  dateField: "created" | "modified";
  sortBy: "default" | "hybrid_score" | "vector_score" | "keyword_score" | "created" | "modified" | "click_count";
  sortOrder: "asc" | "desc";
  createdFrom: string;
  createdTo: string;
  isSearching: boolean;
  isRegexEnabled: boolean;
  isPathInFilenameEnabled: boolean;
  isSearchAllEnabled: boolean;
  indexStatusLabel: string;
  indexStatusTone: IndexUiStatus;
  isCancelDisabled: boolean;
  isCancellingIndex: boolean;
  onQueryChange: (value: string) => void;
  onFullPathChange: (value: string) => void;
  onIndexDepthChange: (value: string) => void;
  onSearchFilterTextChange: (value: string) => void;
  onSearchSourceChange: (value: "local" | "web") => void;
  onSearchTypeChange: (value: "hybrid" | "vector" | "keyword") => void;
  onIncludeGanttTasksChange: (value: boolean) => void;
  onSearchTargetChange: (value: "all" | "body" | "filename" | "folder" | "filename_and_folder") => void;
  onPathInFilenameChange: (value: boolean) => void;
  onDateFieldChange: (value: "created" | "modified") => void;
  onSortByChange: (value: "default" | "hybrid_score" | "vector_score" | "keyword_score" | "created" | "modified" | "click_count") => void;
  onSortOrderChange: (value: "asc" | "desc") => void;
  onCreatedFromChange: (value: string) => void;
  onCreatedToChange: (value: string) => void;
  onApplyDateShortcut: (days: number) => void;
  onClearCreatedDateFilter: () => void;
  onCancelIndexing: () => void;
  onRegexToggle: () => void;
  onSearchAllToggle: () => void;
  onPickFolder: () => void;
  showSearchTargetHint: boolean;
  isAddingSearchTarget: boolean;
  onAddSearchTarget: () => void;
  onSubmit: () => void;
  onToggleMenu: () => void;
  isWebToggleVisible?: boolean;
  sourceToggles?: ReactNode;
};

export function SearchBar({
  query,
  fullPath,
  indexDepth,
  searchFilterText,
  searchSource,
  searchType,
  includeGanttTasks,
  searchTarget,
  dateField,
  sortBy,
  sortOrder,
  createdFrom,
  createdTo,
  isSearching,
  isRegexEnabled,
  isPathInFilenameEnabled,
  isSearchAllEnabled,
  indexStatusLabel,
  indexStatusTone,
  isCancelDisabled,
  isCancellingIndex,
  onQueryChange,
  onFullPathChange,
  onIndexDepthChange,
  onSearchFilterTextChange,
  onSearchSourceChange,
  onSearchTypeChange,
  onIncludeGanttTasksChange,
  onSearchTargetChange,
  onPathInFilenameChange,
  onDateFieldChange,
  onSortByChange,
  onSortOrderChange,
  onCreatedFromChange,
  onCreatedToChange,
  onApplyDateShortcut,
  onClearCreatedDateFilter,
  onCancelIndexing,
  onRegexToggle,
  onSearchAllToggle,
  onPickFolder,
  showSearchTargetHint,
  isAddingSearchTarget,
  onAddSearchTarget,
  onSubmit,
  onToggleMenu,
  isWebToggleVisible = true,
  sourceToggles = null,
}: SearchBarProps) {
  return (
    <div className="search-panel">
      <div className="top-filters">
        <div className="top-filters-main">
          <div className="filter-group path-group">
            <label className="filter-label">{searchSource === "web" ? "Web:" : "フォルダ:"}</label>
            <div className="path-picker-block">
              <div className="path-picker-row top-path-picker">
                {isWebToggleVisible ? (
                <div className="source-toggle" role="group" aria-label="検索対象">
                  <button
                    className={`secondary-button small-btn source-toggle-button ${searchSource === "local" ? "active" : ""}`}
                    onClick={() => onSearchSourceChange("local")}
                    type="button"
                    aria-pressed={searchSource === "local"}
                  >
                    ローカル
                  </button>
                  <button
                    className={`secondary-button small-btn source-toggle-button ${searchSource === "web" ? "active" : ""}`}
                    onClick={() => onSearchSourceChange("web")}
                    type="button"
                    aria-pressed={searchSource === "web"}
                  >
                    Web
                  </button>
                </div>
                ) : null}
                <label className="gantt-include-toggle">
                  <input
                    type="checkbox"
                    checked={includeGanttTasks}
                    onChange={(event) => onIncludeGanttTasksChange(event.target.checked)}
                  />
                  <span>gantt</span>
                </label>
                {sourceToggles}
                <button
                  className={`secondary-button small-btn search-all-button ${isSearchAllEnabled ? "active" : ""}`}
                  onClick={onSearchAllToggle}
                  type="button"
                  aria-pressed={isSearchAllEnabled}
                >
                  全データベース
                </button>
                <input
                  className="small-input path-input"
                  value={fullPath}
                  onChange={(event) => onFullPathChange(event.target.value)}
                  placeholder={searchSource === "web" ? "https://example.com/docs/" : "フルパス"}
                />
                <button className="secondary-button small-btn" onClick={onPickFolder} type="button" disabled={searchSource === "web"}>
                  選択
                </button>
                <div className="depth-field-inline" title="最大走査階層（0=直下のみ、空欄=無制限）">
                  <label className="filter-label" htmlFor="index-depth-input">階層:</label>
                  <input
                    id="index-depth-input"
                    className="small-input depth-input"
                    value={indexDepth}
                    onChange={(event) => onIndexDepthChange(event.target.value)}
                    placeholder="無制限"
                    type="number"
                    min={0}
                    title="0=直下のみ、空欄=無制限"
                  />
                </div>
              </div>
              {showSearchTargetHint ? (
                <div className="search-target-inline-hint">
                  <span>{searchSource === "web" ? "このWebページはまだ検索対象に含まれていません。" : "このフォルダはまだ検索対象フォルダに含まれていません。"}</span>
                  <button className="secondary-button small-btn" onClick={onAddSearchTarget} type="button" disabled={isAddingSearchTarget}>
                    {isAddingSearchTarget ? "追加中..." : "検索対象に追加"}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div className="top-filters-status">
          <div className={`index-status-pill ${indexStatusTone}`} aria-live="polite">
            <span className="index-status-dot" />
            <span>{indexStatusLabel}</span>
          </div>
          <button
            className="secondary-button index-cancel-button"
            disabled={isCancelDisabled}
            onClick={onCancelIndexing}
            type="button"
          >
            {isCancellingIndex ? "中止中..." : "取得を中止"}
          </button>
        </div>
      </div>

      <div className="search-nav">
        <input
          className="search-input"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && !isSearching) {
              onSubmit();
            }
          }}
          placeholder="検索語を入力してください..."
          autoFocus
        />
        <button
          className={`regex-toggle-button ${isRegexEnabled ? "active" : ""}`}
          onClick={onRegexToggle}
          type="button"
          aria-pressed={isRegexEnabled}
          aria-label="正規表現検索"
          title="正規表現検索"
        >
          .*
        </button>
        <input
          className="small-input extension-filter-input"
          value={searchFilterText}
          onChange={(event) => onSearchFilterTextChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && !isSearching) {
              onSubmit();
            }
          }}
          placeholder="md excalidraw"
          title="拡張子フィルタ (例: md, -png, -.jpg)"
          aria-label="検索拡張子フィルタ"
        />
        <button className="primary-button" disabled={isSearching} onClick={onSubmit} type="button">
          {isSearching ? "Searching..." : "Search"}
        </button>
        <button className="menu-button" onClick={onToggleMenu} type="button" aria-label="設定">
          <svg fill="currentColor" viewBox="0 0 24 24" width="24" height="24">
            <path d="M3 18h18v-2H3v2zm0-5h18v-2H3v2zm0-7v2h18V6H3z"></path>
          </svg>
        </button>
      </div>

      <div className="search-subfilters">
        <div className="date-filter-panel">
          <div className="date-filter-group search-type-group">
            <label className="date-filter-label">検索方式</label>
            <div className="search-type-toggle" role="group" aria-label="検索方式">
              <button
                className={`secondary-button small-btn search-type-button ${searchType === "hybrid" ? "active" : ""}`}
                onClick={() => onSearchTypeChange("hybrid")}
                type="button"
                aria-pressed={searchType === "hybrid"}
                title="キーワードとベクトルのハイブリッド検索（推奨）"
              >
                🔀 ハイブリッド
              </button>
              <button
                className={`secondary-button small-btn search-type-button ${searchType === "vector" ? "active" : ""}`}
                onClick={() => onSearchTypeChange("vector")}
                type="button"
                aria-pressed={searchType === "vector"}
                title="意味類似度に基づくベクトル検索"
              >
                🔮 ベクトル
              </button>
              <button
                className={`secondary-button small-btn search-type-button ${searchType === "keyword" ? "active" : ""}`}
                onClick={() => onSearchTypeChange("keyword")}
                type="button"
                aria-pressed={searchType === "keyword"}
                title="従来の全文キーワード一致検索"
              >
                🏷️ 通常
              </button>
            </div>
            <div className="date-filter-hint">ハイブリッド（推奨）・ベクトル（意味類似度）・通常（キーワード一致）を切り替えます。</div>
          </div>
          <div className="date-filter-group">
            <label className="date-filter-label" htmlFor="search-target-select">検索種別</label>
            <select
              id="search-target-select"
              className="small-input date-field-select"
              value={searchTarget}
              onChange={(event) => onSearchTargetChange(event.target.value as "all" | "body" | "filename" | "folder" | "filename_and_folder")}
              aria-label="検索種別"
            >
              <option value="all">すべて</option>
              <option value="body">中身のみ</option>
              <option value="filename">ファイル名</option>
              <option value="folder">フォルダ名</option>
              <option value="filename_and_folder">ファイル名+フォルダ名</option>
            </select>
            <div className="date-filter-hint">本文・ファイル名・親フォルダ名のどこを検索対象にするか切り替えます。</div>
            <label className="gantt-include-toggle">
              <input
                type="checkbox"
                checked={isPathInFilenameEnabled}
                aria-label="ファイル名検索でフォルダ名も対象にする"
                onChange={(event) => onPathInFilenameChange(event.target.checked)}
              />
              <span>ファイル名検索でフォルダ名も対象にする</span>
            </label>
            <div className="date-filter-hint">オンにすると「人事 top」で「人事/top.md」がヒットします（対象フォルダより下のパスが対象）。</div>
          </div>
          <div className="date-filter-group">
            <label className="date-filter-label" htmlFor="date-field-select">日付種別</label>
            <select
              id="date-field-select"
              className="small-input date-field-select"
              value={dateField}
              onChange={(event) => onDateFieldChange(event.target.value as "created" | "modified")}
              aria-label="日付種別"
            >
              <option value="created">ファイル作成日</option>
              <option value="modified">ファイル編集日</option>
            </select>
            <label className="visually-hidden" htmlFor="created-from-input">
              {dateField === "created" ? "作成日以降" : "編集日以降"}
            </label>
            <input
              id="created-from-input"
              className="small-input date-filter-input"
              value={createdFrom}
              onChange={(event) => onCreatedFromChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && !isSearching) {
                  onSubmit();
                }
              }}
              type="date"
              aria-label={dateField === "created" ? "作成日以降" : "編集日以降"}
            />
            <span className="date-filter-separator">-</span>
            <label className="visually-hidden" htmlFor="created-to-input">
              {dateField === "created" ? "作成日以前" : "編集日以前"}
            </label>
            <input
              id="created-to-input"
              className="small-input date-filter-input"
              value={createdTo}
              onChange={(event) => onCreatedToChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && !isSearching) {
                  onSubmit();
                }
              }}
              type="date"
              aria-label={dateField === "created" ? "作成日以前" : "編集日以前"}
            />
            <div className="date-filter-shortcuts">
              <button
                className="secondary-button date-filter-shortcut-button"
                onClick={() => onApplyDateShortcut(3)}
                type="button"
              >
                3日以内
              </button>
              <button
                className="secondary-button date-filter-shortcut-button"
                onClick={() => onApplyDateShortcut(7)}
                type="button"
              >
                1週間以内
              </button>
              <button
                className="secondary-button date-filter-shortcut-button"
                onClick={() => onApplyDateShortcut(30)}
                type="button"
              >
                1ヶ月以内
              </button>
            </div>
            <button className="secondary-button date-filter-cancel-button" onClick={onClearCreatedDateFilter} type="button">
              日付指定をキャンセル
            </button>
            <div className="date-filter-hint">未入力は指定なし。片側だけ指定すると、選択した日付種別の「以降」「以前」として扱います。</div>
          </div>
          <div className="date-filter-group">
            <label className="date-filter-label" htmlFor="sort-by-select">並び替え</label>
            <select
              id="sort-by-select"
              className="small-input date-field-select"
              value={sortBy}
              onChange={(event) => onSortByChange(event.target.value as "default" | "hybrid_score" | "vector_score" | "keyword_score" | "created" | "modified" | "click_count")}
              aria-label="並び替え"
            >
              <option value="default">default</option>
              <option value="hybrid_score">ハイブリッドスコア順</option>
              <option value="vector_score">ベクトル類似度順</option>
              <option value="keyword_score">通常検索スコア順</option>
              <option value="modified">編集日順</option>
              <option value="created">作成日順</option>
              <option value="click_count">アクセス数順</option>
            </select>
            <select
              className="small-input date-field-select"
              value={sortOrder}
              disabled={sortBy === "default"}
              onChange={(event) => onSortOrderChange(event.target.value as "asc" | "desc")}
              aria-label="並び順"
            >
              <option value="desc">新しい順 / 多い順</option>
              <option value="asc">古い順 / 少ない順</option>
            </select>
            <div className="date-filter-hint">一致品質を保ったまま、同順位内を指定条件で並び替えます。</div>
          </div>
        </div>
      </div>
    </div>
  );
}
