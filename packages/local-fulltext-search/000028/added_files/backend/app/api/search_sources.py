"""
追加の検索対象（Outlook・OneNote・Everything など）の API。

仕様（docs/search_sources_spec.md）:
- GET  /api/search-sources                  一覧。{web_visible, sources:[{id,label,result_title,opens,available,reason,checked}]}
- PUT  /api/search-sources/selection        最後に選んだチェックを覚える。{"checked": [id, ...], "unchecked": [id, ...]}
                                            unchecked を送ると、送らなかった対象（使えない対象）は前のまま残す
- GET  /api/search-sources/{id}/search?q=&limit=  検索。{items:[{ref,title,place,updated_at,snippet,badge}], has_more}
- GET  /api/search-sources/{id}/open?ref=   中身。{kind,title,detail,body,url,path}
- 知らない（設定に無い）対象は 404、使えない対象は 409（理由つき）、空の語・使えない語は 422、無い ref は 404。
- 処理は app.search_sources の部品が持つ。ここは設定を読んで部品へ渡すだけ。
"""

from __future__ import annotations

from dataclasses import asdict

from fastapi import APIRouter, HTTPException, Query
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from app.search_sources import registry
from app.search_sources.base import SearchSource, SourceNotFoundError, SourceQueryError, SourceUnavailableError
from app.services.app_settings_store import AppSettingsStore

router = APIRouter(prefix="/api/search-sources", tags=["search-sources"])
MAX_LIMIT = 200


class SelectionRequest(BaseModel):
    checked: list[str]
    # 外した対象。送られたときは、送られていない対象（使えなくて灰色の対象）を前のチェックのまま残す
    unchecked: list[str] | None = None


def _source_or_404(source_id: str) -> SearchSource:
    source = registry.find_source(AppSettingsStore().read_search_sources_config(), source_id)
    if source is None:
        raise HTTPException(status_code=404, detail=f"検索対象 {source_id} は、この PC の設定にありません")
    return source


@router.get("")
async def list_sources() -> dict:
    config = AppSettingsStore().read_search_sources_config()
    sources = await run_in_threadpool(registry.describe_sources, config)
    return {"web_visible": config["web"]["visible"], "sources": sources}


@router.put("/selection")
def save_selection(request: SelectionRequest) -> dict:
    store = AppSettingsStore()
    config = store.read_search_sources_config()
    config["last_checked"] = registry.apply_selection(config, request.checked, request.unchecked)
    saved = store.write_search_sources_config(config)
    return {"last_checked": saved["last_checked"]}


@router.get("/{source_id}/search")
def search_source(source_id: str, q: str = Query(...), limit: int = Query(50, ge=1, le=MAX_LIMIT)) -> dict:
    words = q.split()
    if not words:
        raise HTTPException(status_code=422, detail="検索語が空です")
    source = _source_or_404(source_id)
    try:
        result = source.search(words, limit)
    except SourceUnavailableError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except SourceQueryError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"items": [asdict(item) for item in result.items], "has_more": result.has_more}


@router.get("/{source_id}/open")
def open_source(source_id: str, ref: str = Query(..., min_length=1)) -> dict:
    source = _source_or_404(source_id)
    try:
        opened = source.open(ref)
    except SourceUnavailableError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except SourceNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return asdict(opened)
