/**
 * 追加の検索対象の結果を、対象ごとの段で出す（通常の検索結果の上。通常の結果とは混ぜない）。
 * - opens=path（Everything）: 題名は既存の「開く」の仕組み（open hub）のリンク。フォルダはフォルダとして開く。
 * - opens=text（Outlook・OneNote）: 題名を押すと本文を画面に出す。
 * - 問い合わせ中・失敗（理由）・0 件・続きあり を段ごとに出す。
 */
import type { SourceResultState, UseSearchSourcesResult } from "../hooks/useSearchSources";
import { buildOpenHubFileUrl, buildOpenHubFolderUrl, OPEN_HUB_LINK_REL } from "../openHub";
import type { SearchSourceHit } from "../types";

type SourceResultSectionsProps = {
  searchSources: UseSearchSourcesResult;
};

const FOLDER_BADGE = "フォルダ";

export function SourceResultSections({ searchSources }: SourceResultSectionsProps) {
  const { results } = searchSources;
  if (results.length === 0) {
    return null;
  }
  return (
    <div className="source-results-list">
      {results.map((result) => (
        <SourceResultSection key={result.source.id} result={result} searchSources={searchSources} />
      ))}
    </div>
  );
}

function SourceResultSection({ result, searchSources }: { result: SourceResultState; searchSources: UseSearchSourcesResult }) {
  const { source } = result;
  return (
    <section className="source-results">
      <details open>
        <summary className="source-results-header">
          <span className="source-results-title">{source.result_title}</span>
          <span className="source-results-count">
            {result.status === "loading" ? "探しています..." : result.status === "error" ? "失敗" : `${result.items.length}件${result.hasMore ? "（続きがあります。語を足して絞ってください）" : ""}`}
          </span>
        </summary>
        {result.status === "error" ? <p className="source-results-error">{result.error}</p> : null}
        {result.status === "done" && result.items.length === 0 ? <p className="source-results-empty">見つかりませんでした。</p> : null}
        <ul className="source-hit-list">
          {result.items.map((hit) => (
            <li className="source-hit" key={hit.ref}>
              {source.opens === "path" ? (
                <a
                  className="source-hit-title"
                  href={hit.badge === FOLDER_BADGE ? buildOpenHubFolderUrl(hit.ref) : buildOpenHubFileUrl(hit.ref)}
                  target="_blank"
                  rel={OPEN_HUB_LINK_REL}
                >
                  {hit.title}
                </a>
              ) : (
                <button className="source-hit-title" type="button" onClick={() => void searchSources.openSourceHit(source, hit)}>
                  {hit.title}
                </button>
              )}
              <SourceHitMeta hit={hit} />
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

function SourceHitMeta({ hit }: { hit: SearchSourceHit }) {
  return (
    <>
      {hit.badge ? <span className="source-hit-badge">{hit.badge}</span> : null}
      <span className="source-hit-meta">
        {hit.place}
        {hit.updated_at ? ` ・ ${hit.updated_at}` : ""}
      </span>
      {hit.snippet ? <div className="source-hit-snippet">{hit.snippet}</div> : null}
    </>
  );
}
