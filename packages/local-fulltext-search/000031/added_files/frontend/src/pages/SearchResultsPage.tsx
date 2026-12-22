/**
 * 検索結果画面。
 * 追加の検索対象（Outlook・OneNote・Everything など）の結果は、対象ごとの段で一覧の上に出す。
 * 結果の件数と一覧を表示する。一覧の末尾が見えると次のページを自動で読み込み、ボタンでも読み込める。
 */
import { ResultsList } from "../components/ResultsList";
import { SourceResultSections } from "../components/SourceResultSections";
import type { UseSearchResult } from "../hooks/useSearch";
import type { UseSearchSourcesResult } from "../hooks/useSearchSources";

type SearchResultsPageProps = {
  search: UseSearchResult;
  searchSources?: UseSearchSourcesResult;
};

export function SearchResultsPage({ search, searchSources }: SearchResultsPageProps) {
  const {
    currentSearchParams,
    dateField,
    handleGanttTaskOpen,
    handleResultDelete,
    handleResultIgnore,
    handleResultOpen,
    hasMoreResults,
    isIgnoringResultPath,
    isLoadingMoreResults,
    isSearching,
    loadMoreResults,
    loadMoreTriggerRef,
    searchFilterText,
    searchTotal,
    sortedResults,
    visibleResults,
  } = search;

  return (
    <section>
      {searchSources ? <SourceResultSections searchSources={searchSources} /> : null}
      <div className="section-header">
        <h2>Search Results</h2>
        <span>
          {searchFilterText.trim()
            ? `${visibleResults.length} / ${sortedResults.length}件表示`
            : `${visibleResults.length} / ${searchTotal}件`}
        </span>
      </div>
      <ResultsList
        items={visibleResults}
        searchedQuery={currentSearchParams?.q ?? null}
        isSearching={isSearching}
        dateField={dateField}
        onResultOpen={handleResultOpen}
        onGanttTaskOpen={handleGanttTaskOpen}
        onResultDelete={handleResultDelete}
        onResultIgnore={handleResultIgnore}
        ignoringResultPath={isIgnoringResultPath}
      />
      {hasMoreResults ? (
        <div className="search-results-footer">
          <div ref={loadMoreTriggerRef} className="search-results-trigger" />
          <button
            type="button"
            className="menu-button"
            onClick={() => currentSearchParams ? void loadMoreResults(currentSearchParams) : undefined}
            disabled={isLoadingMoreResults}
          >
            {isLoadingMoreResults ? "続きを読み込み中..." : "次の50件を表示"}
          </button>
        </div>
      ) : null}
    </section>
  );
}
