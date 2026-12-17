"""
追加の検索対象の部品の一覧と、設定ファイルからの組み立て。

仕様:
- SOURCE_TYPES: 設定ファイルの id → 部品のクラス。新しい対象は、部品を書いてここに 1 行足す（docs/search_sources_spec.md）。
  並び順が、設定ファイルが無いときの既定の並び（すべて default_checked=True）。
- 設定ファイル（search_sources.json）の形:
  {"web": {"visible": true}, "sources": [{"id": "outlook", "default_checked": true, "options": {...}}], "last_checked": ["outlook"]}
  知らない id・形の壊れた行は無視する。last_checked が無ければ（null）各対象の default_checked に従う。
- 選択の保存（apply_selection）は、画面に出ている対象の入れた・外したを前の選択へ重ねる。使えない対象は前のまま。
- 一覧（describe_sources）: 設定に並べた対象だけを、その順で返す。使えない対象は checked=False（灰色で選べない）。
"""

from __future__ import annotations

from typing import Any

from app.search_sources.ai_db_source import OneNoteSource, OutlookSource
from app.search_sources.base import SearchSource
from app.search_sources.everything_source import EverythingSource

SOURCE_TYPES: dict[str, type[SearchSource]] = {
    "everything": EverythingSource,
    "outlook": OutlookSource,
    "onenote": OneNoteSource,
}


def default_config() -> dict[str, Any]:
    """設定ファイルが無いときの既定。組み込みの対象を全部並べ、すべてチェックする。Web も出す。"""
    return {
        "web": {"visible": True},
        "sources": [{"id": source_id, "default_checked": True, "options": {}} for source_id in SOURCE_TYPES],
        "last_checked": None,
    }


def normalize_config(raw: Any) -> dict[str, Any]:
    """設定ファイルの中身を決まった形にそろえる。壊れていれば既定。知らない id はここでは残す（部品を後で足せるように）。"""
    if not isinstance(raw, dict):
        return default_config()
    web = raw.get("web") if isinstance(raw.get("web"), dict) else {}
    sources: list[dict[str, Any]] = []
    seen: set[str] = set()
    raw_sources = raw.get("sources")
    for row in raw_sources if isinstance(raw_sources, list) else []:
        if not isinstance(row, dict) or not isinstance(row.get("id"), str) or not row["id"].strip():
            continue
        source_id = row["id"].strip()
        if source_id in seen:
            continue
        seen.add(source_id)
        sources.append({
            "id": source_id,
            "default_checked": bool(row.get("default_checked", True)),
            "options": dict(row["options"]) if isinstance(row.get("options"), dict) else {},
        })
    if not isinstance(raw_sources, list):
        sources = default_config()["sources"]
    last = raw.get("last_checked")
    last_checked = [str(item) for item in last if isinstance(item, str)] if isinstance(last, list) else None
    return {"web": {"visible": bool(web.get("visible", True))}, "sources": sources, "last_checked": last_checked}


def apply_selection(config: dict[str, Any], checked: list[str], unchecked: list[str] | None) -> list[str]:
    """最後の選択（last_checked）を作る。

    unchecked が無い（古い呼び方）なら checked をそのまま使う。
    unchecked があれば、前の選択（無ければ default_checked）から、checked を足し unchecked を除く。
    画面が送らない対象（使えなくて灰色の対象）は、前のまま残る（DB が戻ったとき、外れたままにならない）。
    """
    if unchecked is None:
        return list(dict.fromkeys(checked))
    last = config.get("last_checked")
    wanted = list(last) if isinstance(last, list) else [row["id"] for row in config["sources"] if row["default_checked"]]
    wanted = [source_id for source_id in wanted if source_id not in set(unchecked)]
    return list(dict.fromkeys([*wanted, *checked]))


def build_source(row: dict[str, Any]) -> SearchSource | None:
    source_type = SOURCE_TYPES.get(row["id"])
    return source_type(row.get("options") or {}) if source_type else None


def configured_sources(config: dict[str, Any]) -> list[tuple[dict[str, Any], SearchSource]]:
    """設定に並べた対象のうち、部品のあるものを順に組み立てる。"""
    built = []
    for row in config["sources"]:
        source = build_source(row)
        if source is not None:
            built.append((row, source))
    return built


def find_source(config: dict[str, Any], source_id: str) -> SearchSource | None:
    for row, source in configured_sources(config):
        if row["id"] == source_id:
            return source
    return None


def describe_sources(config: dict[str, Any]) -> list[dict[str, Any]]:
    """画面に出す一覧。使えるか（理由）と、いまのチェック。"""
    last = config.get("last_checked")
    described = []
    for row, source in configured_sources(config):
        state = source.status()
        wanted = (row["id"] in last) if isinstance(last, list) else row["default_checked"]
        described.append({
            "id": row["id"], "label": source.label or row["id"], "result_title": source.result_title or source.label or row["id"],
            "opens": source.opens, "available": state.available, "reason": state.reason, "checked": bool(state.available and wanted),
        })
    return described
