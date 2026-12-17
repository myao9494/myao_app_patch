/**
 * 追加の検索対象のチェックボックス（検索バーの、gantt の隣）。
 * 使えない対象は灰色で選べず、理由を title（マウスを載せると出る）に出す。対象が無ければ何も出さない。
 */
import type { UseSearchSourcesResult } from "../hooks/useSearchSources";

type SearchSourceTogglesProps = {
  searchSources: UseSearchSourcesResult;
};

export function SearchSourceToggles({ searchSources }: SearchSourceTogglesProps) {
  const { sources, toggleSource } = searchSources;
  if (sources.length === 0) {
    return null;
  }
  return (
    <div className="search-source-toggles" role="group" aria-label="追加の検索対象">
      {sources.map((source) => (
        <label
          key={source.id}
          className={`gantt-include-toggle search-source-toggle ${source.available ? "" : "unavailable"}`}
          title={source.available ? `${source.label} も探す` : `使えません: ${source.reason}`}
        >
          <input
            type="checkbox"
            checked={source.available && source.checked}
            disabled={!source.available}
            onChange={() => toggleSource(source.id)}
          />
          <span>{source.label}</span>
        </label>
      ))}
    </div>
  );
}
