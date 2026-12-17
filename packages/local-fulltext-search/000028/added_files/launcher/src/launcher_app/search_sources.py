"""
macOS ランチャー（Python 版）の、追加の検索対象（Outlook・OneNote・Everything など）。docs/search_sources_spec.md

【仕様】
- 一覧とチェック（最後の選択）は検索アプリの GET /api/search-sources が持つ（Web 画面・WPF と共通。PC ごとの設定）。
  既定は全部チェック。使えない対象（DB が無い・Everything に届かない）は灰色で選べない。
  Mac には AI_DB も Everything も無いので、検索アプリの設定で "sources": [] にすれば何も出ない。
- 検索するのは、使えてチェックした対象だけ。保存は、使える対象の入れた・外しただけを送る（使えない対象は前のまま残る）。
- 対象の結果は、通常の結果のあとに並べる（combine）。カードの題名に [対象名] を付けて区別する（display_title）。
- 開き方: path（Everything）はファイルの結果と同じ（開く・フルパス・Finder・フォルダ）。
  text（Outlook・OneNote）は本文の画面で開く（is_extra_text）。
- AppKit に依存しない（Windows でもテストできる）。
"""

from __future__ import annotations

from dataclasses import dataclass, replace
import posixpath
from typing import Any, Iterable

from launcher_app.models import SearchResultItem

MAIN_SECTION = "ローカル・Web"
FOLDER_BADGE = "フォルダ"


@dataclass(frozen=True)
class SearchSourceInfo:
    id: str
    label: str
    result_title: str
    opens: str
    available: bool
    reason: str
    checked: bool


@dataclass(frozen=True)
class SourceHit:
    ref: str
    title: str
    place: str = ""
    updated_at: str = ""
    snippet: str = ""
    badge: str = ""


@dataclass(frozen=True)
class SourceHits:
    items: list[SourceHit]
    has_more: bool = False


def parse_list(payload: Any) -> list[SearchSourceInfo]:
    """GET /api/search-sources の応答を読む。形が壊れていれば対象なし。"""
    rows = payload.get("sources") if isinstance(payload, dict) else None
    if not isinstance(rows, list):
        return []
    sources = []
    for row in rows:
        if not isinstance(row, dict) or not str(row.get("id") or "").strip():
            continue
        sources.append(SearchSourceInfo(
            id=str(row["id"]),
            label=str(row.get("label") or row["id"]),
            result_title=str(row.get("result_title") or row.get("label") or row["id"]),
            opens=str(row.get("opens") or "text"),
            available=bool(row.get("available")),
            reason=str(row.get("reason") or ""),
            checked=bool(row.get("checked")),
        ))
    return sources


def parse_hits(payload: Any) -> SourceHits:
    """対象の検索結果の応答を読む。"""
    rows = payload.get("items") if isinstance(payload, dict) else None
    items = [
        SourceHit(
            ref=str(row.get("ref") or ""), title=str(row.get("title") or ""), place=str(row.get("place") or ""),
            updated_at=str(row.get("updated_at") or ""), snippet=str(row.get("snippet") or ""), badge=str(row.get("badge") or ""),
        )
        for row in (rows if isinstance(rows, list) else [])
        if isinstance(row, dict)
    ]
    return SourceHits(items=items, has_more=bool(payload.get("has_more")) if isinstance(payload, dict) else False)


def checked_ids(sources: Iterable[SearchSourceInfo]) -> list[str]:
    """検索する対象（使えて、チェックしたもの）。"""
    return [source.id for source in sources if source.available and source.checked]


def unchecked_ids(sources: Iterable[SearchSourceInfo]) -> list[str]:
    """外したものとして保存する対象（使えて、外したもの）。使えない対象は送らず、前のまま残す。"""
    return [source.id for source in sources if source.available and not source.checked]


def toggle(sources: Iterable[SearchSourceInfo], source_id: str, is_checked: bool) -> list[SearchSourceInfo]:
    """チェックを変えた一覧。使えない対象は変えない。"""
    return [replace(source, checked=is_checked) if source.id == source_id and source.available else source for source in sources]


def _join(*parts: str) -> str:
    return " ・ ".join(part for part in parts if part)


def _extension(name: str) -> str:
    return posixpath.splitext(name.replace("\\", "/"))[1]


def to_items(source: SearchSourceInfo, hits: SourceHits) -> list[SearchResultItem]:
    """対象の検索結果を、結果カードに並べる値へ変える。"""
    section = f"{source.result_title}（続きあり）" if hits.has_more else source.result_title
    items = []
    for hit in hits.items:
        if source.opens == "path":
            is_folder = hit.badge == FOLDER_BADGE
            items.append(SearchResultItem(
                file_id=0, result_kind="folder" if is_folder else "file", source_type="local", target_path=hit.place,
                file_name=hit.title, full_path=hit.ref, file_ext="" if is_folder else _extension(hit.title),
                created_at="", mtime=hit.updated_at, click_count=0, snippet=_join(hit.updated_at, hit.snippet),
                section=section, extra_source_label=source.label,
            ))
        else:
            items.append(SearchResultItem(
                file_id=0, result_kind="file", source_type="extra", target_path="", file_name=hit.title,
                full_path=_join(hit.place, hit.updated_at), file_ext=".msg" if source.id == "outlook" else ".txt",
                created_at="", mtime=hit.updated_at, click_count=0, snippet=hit.snippet,
                section=section, extra_source_id=source.id, extra_source_label=source.label, extra_ref=hit.ref, badge=hit.badge,
            ))
    return items


def combine(main_items: Iterable[SearchResultItem], source_sections: Iterable[Iterable[SearchResultItem]]) -> list[SearchResultItem]:
    """通常の結果を先に、続けて対象ごとの結果を並べる。"""
    combined = [replace(item, section=MAIN_SECTION) for item in main_items]
    for items in source_sections:
        combined.extend(items)
    return combined


def display_title(item: SearchResultItem) -> str:
    """カードの題名。追加の対象の結果には [対象名] を付け、本文なしの印を添える。"""
    title = item.file_name
    if item.extra_source_label:
        title = f"[{item.extra_source_label}] {title}"
    if item.badge:
        title = f"{title}  [{item.badge}]"
    return title


def open_link_label(url: str, source_label: str) -> str:
    return "OneNote で開く" if url.lower().startswith("onenote:") else f"{source_label} で開く"


def status_suffix(results: Iterable[tuple[str, int, str]]) -> str:
    """状態欄に添える、対象ごとの件数（失敗したら理由）。"""
    return "".join(f"　{label}: {error}" if error else f"　{label} {count} 件" for label, count, error in results)
