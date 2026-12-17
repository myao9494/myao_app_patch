/**
 * 追加の検索対象（Outlook・OneNote・Everything など）の状態と操作。docs/search_sources_spec.md
 *
 * - 起動時に、この PC の対象の一覧（使えるか・チェック・Web を出すか）を読む。読めなければ対象なし・Web は出す。
 * - チェックを変えると、使える対象の入れた・外したを「最後の選択」として保存する（使えない対象は送らず、前のまま残す）。
 * - 通常の検索が始まるたび（submittedQuery の検索番号が変わるたび）に、チェックした使える対象へ同時に問い合わせる。
 *   対象ごとに結果・失敗を持ち、1 つが失敗しても他の段は出す。古い検索の応答は捨てる。
 * - 本文で開く対象は、開いた文書を持ち、画面が閉じるまで出す。
 */
import { useEffect, useRef, useState } from "react";

import { fetchSearchSources, openInSource, saveSearchSourceSelection, searchInSource } from "../api/client";
import type { SearchSourceDocument, SearchSourceHit, SearchSourceInfo } from "../types";

export type SourceResultState = {
  source: SearchSourceInfo;
  status: "loading" | "done" | "error";
  items: SearchSourceHit[];
  hasMore: boolean;
  error: string;
};

export type OpenedSourceDocument = {
  sourceLabel: string;
  status: "loading" | "done" | "error";
  document: SearchSourceDocument | null;
  error: string;
};

type UseSearchSourcesDeps = {
  /** 通常の検索の、いまの検索。検索のたびに新しい値になる（null は未検索） */
  submittedSearch: { q: string } | null;
};

const SOURCE_RESULT_LIMIT = 20;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "問い合わせに失敗しました。";
}

export function useSearchSources({ submittedSearch }: UseSearchSourcesDeps) {
  const [sources, setSources] = useState<SearchSourceInfo[]>([]);
  const [isWebVisible, setIsWebVisible] = useState(true);
  const [results, setResults] = useState<SourceResultState[]>([]);
  const [openedDocument, setOpenedDocument] = useState<OpenedSourceDocument | null>(null);
  const searchNumber = useRef(0);

  useEffect(() => {
    let isActive = true;
    fetchSearchSources()
      .then((response) => {
        if (!isActive) {
          return;
        }
        setSources(response.sources);
        setIsWebVisible(response.web_visible);
      })
      .catch(() => {
        // 追加の検索対象は補助の機能。読めなければ出さない
      });
    return () => {
      isActive = false;
    };
  }, []);

  useEffect(() => {
    if (submittedSearch && submittedSearch.q.trim()) {
      void runSourceSearches(submittedSearch.q.trim());
    }
  }, [submittedSearch]);

  /** チェックを切り替え、使える対象のうちチェックしたものを最後の選択として保存する。 */
  function toggleSource(sourceId: string): void {
    const next = sources.map((source) =>
      source.id === sourceId && source.available ? { ...source, checked: !source.checked } : source,
    );
    setSources(next);
    const available = next.filter((source) => source.available);
    void saveSearchSourceSelection(
      available.filter((source) => source.checked).map((source) => source.id),
      available.filter((source) => !source.checked).map((source) => source.id),
    ).catch(() => undefined);
  }

  async function runSourceSearches(query: string): Promise<void> {
    searchNumber.current += 1;
    const current = searchNumber.current;
    const targets = sources.filter((source) => source.available && source.checked);
    setResults(targets.map((source) => ({ source, status: "loading", items: [], hasMore: false, error: "" })));
    await Promise.all(
      targets.map(async (source) => {
        let update: Partial<SourceResultState>;
        try {
          const response = await searchInSource(source.id, query, SOURCE_RESULT_LIMIT);
          update = { status: "done", items: response.items, hasMore: response.has_more };
        } catch (error) {
          update = { status: "error", error: errorText(error) };
        }
        if (current !== searchNumber.current) {
          return;
        }
        setResults((previous) => previous.map((result) => (result.source.id === source.id ? { ...result, ...update } : result)));
      }),
    );
  }

  /** 本文で開く対象の 1 件を開いて、画面に出す。 */
  async function openSourceHit(source: SearchSourceInfo, hit: SearchSourceHit): Promise<void> {
    setOpenedDocument({ sourceLabel: source.label, status: "loading", document: null, error: "" });
    try {
      const document = await openInSource(source.id, hit.ref);
      setOpenedDocument({ sourceLabel: source.label, status: "done", document, error: "" });
    } catch (error) {
      setOpenedDocument({ sourceLabel: source.label, status: "error", document: null, error: errorText(error) });
    }
  }

  function closeSourceDocument(): void {
    setOpenedDocument(null);
  }

  return {
    sources,
    isWebVisible,
    results,
    openedDocument,
    toggleSource,
    openSourceHit,
    closeSourceDocument,
  };
}

export type UseSearchSourcesResult = ReturnType<typeof useSearchSources>;
