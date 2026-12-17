"""
ランチャー UI と API クライアントで共有する検索結果モデルを定義する。
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class SearchResultItem:
    """
    既存検索 API の結果 1 件をランチャーで扱いやすい形に変換した値。
    """

    file_id: int
    result_kind: str
    source_type: str
    target_path: str
    file_name: str
    full_path: str
    file_ext: str
    created_at: str
    mtime: str
    click_count: int
    snippet: str
    gantt_link: str | None = None
    match_source: str | None = None
    salient_sentence: str | None = None
    hybrid_score: float | None = None
    vector_score: float | None = None
    # 結果の段の見出しと、追加の検索対象（search_sources.py）の結果の情報。通常の検索結果では既定のまま
    section: str = ""
    extra_source_id: str | None = None
    extra_source_label: str | None = None
    extra_ref: str | None = None
    badge: str = ""

    @property
    def is_extra_text(self) -> bool:
        """追加の検索対象のうち、本文の画面で開くもの（Outlook・OneNote）。ファイルとして開かない。"""
        return self.source_type == "extra"


@dataclass(frozen=True)
class SearchResponse:
    """
    ランチャー検索で必要な件数と結果一覧を保持する。
    """

    total: int
    items: list[SearchResultItem]
    has_more: bool = False
