"""
macOS ランチャー（Python 版）の追加の検索対象（Outlook・OneNote・Everything）を検証する。

【仕様】(docs/search_sources_spec.md)
- 一覧とチェック（最後の選択）は検索アプリの GET /api/search-sources が持つ（Web 画面・WPF と共通）。既定は全部チェック。
- 検索するのは、使えてチェックした対象だけ。保存は使える対象の入れた・外しただけを送る（使えない対象は前のまま残す）。
- 対象の結果は、通常の結果のあとに並べる。Everything（opens=path）はファイルの結果と同じ扱い、
  Outlook・OneNote（opens=text）は本文の画面で開く（ファイルとして開かない）。
- チェックボックスは gantt・フォルダ名も対象の右に並べ、入りきらない対象は出さない。
"""

import json
from urllib.request import Request

import pytest

from launcher_app.api.client import LauncherApiClient, LauncherApiError
from launcher_app.models import SearchResultItem
from launcher_app.search_sources import (
    MAIN_SECTION,
    SearchSourceInfo,
    checked_ids,
    combine,
    display_title,
    open_link_label,
    parse_hits,
    parse_list,
    status_suffix,
    to_items,
    toggle,
    unchecked_ids,
)
from launcher_app.ui.mac_layout import Rect, search_source_checkbox_rects

LIST_PAYLOAD = {
    "web_visible": True,
    "sources": [
        {"id": "everything", "label": "Everything", "result_title": "ファイル名で見つかったもの", "opens": "path", "available": True, "reason": "", "checked": True},
        {"id": "outlook", "label": "Outlook", "result_title": "Outlook のメール", "opens": "text", "available": True, "reason": "", "checked": False},
        {"id": "onenote", "label": "OneNote", "result_title": "OneNote のページ", "opens": "text", "available": False, "reason": "onenote-cache.sqlite3 がありません", "checked": False},
    ],
}


class StubResponse:
    def __init__(self, payload: object) -> None:
        self.payload = payload

    def __enter__(self) -> "StubResponse":
        return self

    def __exit__(self, *args: object) -> None:
        return None

    def read(self) -> bytes:
        return json.dumps(self.payload).encode("utf-8")


def test_一覧を読み_チェックと保存する値を作る() -> None:
    sources = parse_list(LIST_PAYLOAD)
    assert [s.id for s in sources] == ["everything", "outlook", "onenote"]
    assert sources[2].reason.startswith("onenote-cache") and sources[0].opens == "path"
    assert checked_ids(sources) == ["everything"]
    assert unchecked_ids(sources) == ["outlook"]  # 使えない onenote は送らない
    assert checked_ids(toggle(sources, "outlook", True)) == ["everything", "outlook"]
    assert checked_ids(toggle(sources, "onenote", True)) == ["everything"]  # 使えない対象はチェックできない
    assert parse_list({"sources": "壊れた"}) == [] and parse_list(None) == []


def test_ファイルの対象はファイルの結果と同じにする() -> None:
    source = parse_list(LIST_PAYLOAD)[0]
    hits = parse_hits({"items": [
        {"ref": "/Users/me/設計/配管仕様書.xlsx", "title": "配管仕様書.xlsx", "place": "/Users/me/設計", "updated_at": "2025-12-01 10:00", "snippet": "", "badge": ""},
        {"ref": "/Users/me/配管", "title": "配管", "place": "/Users/me", "updated_at": "", "snippet": "", "badge": "フォルダ"},
    ], "has_more": True})
    items = to_items(source, hits)
    assert items[0].full_path == "/Users/me/設計/配管仕様書.xlsx" and items[0].file_ext == ".xlsx"
    assert items[0].source_type == "local" and items[0].result_kind == "file" and items[0].file_id == 0
    assert items[1].result_kind == "folder"
    assert items[0].section == "ファイル名で見つかったもの（続きあり）"
    assert not items[0].is_extra_text


def test_本文の対象は本文の画面で開く結果にする() -> None:
    source = parse_list(LIST_PAYLOAD)[1]
    hits = parse_hits({"items": [{"ref": "E1", "title": "見積のご連絡", "place": "受信 受信トレイ", "updated_at": "2026-11-06 09:00", "snippet": "配管の金額", "badge": "画像だけ"}], "has_more": False})
    item = to_items(source, hits)[0]
    assert item.is_extra_text and item.extra_source_id == "outlook" and item.extra_ref == "E1" and item.extra_source_label == "Outlook"
    assert item.full_path == "受信 受信トレイ ・ 2026-11-06 09:00" and item.snippet == "配管の金額"
    assert display_title(item) == "[Outlook] 見積のご連絡  [画像だけ]"
    assert item.file_ext == ".msg"  # メールのアイコン


def test_通常の結果を先に_対象の結果を後に並べ_状態欄に件数を添える() -> None:
    main = SearchResultItem(1, "file", "local", "/d", "a.md", "/d/a.md", ".md", "", "", 0, "")
    sources = parse_list(LIST_PAYLOAD)
    mail = to_items(sources[1], parse_hits({"items": [{"ref": "E1", "title": "見積", "place": "", "updated_at": "", "snippet": "", "badge": ""}], "has_more": False}))
    combined = combine([main], [mail])
    assert [item.section for item in combined] == [MAIN_SECTION, "Outlook のメール"]
    assert display_title(combined[0]) == "a.md"
    assert status_suffix([("Outlook", 3, ""), ("Everything", 0, "届きません")]) == "　Outlook 3 件　Everything: 届きません"
    assert open_link_label("onenote:https://example/a.one", "OneNote") == "OneNote で開く"
    assert open_link_label("https://example/a", "メモ") == "メモ で開く"


def test_APIクライアントは一覧_選択_検索_開くを呼ぶ() -> None:
    sent: list[Request] = []

    def urlopen(request: Request, *, timeout: float) -> StubResponse:
        sent.append(request)
        if request.full_url.endswith("/api/search-sources"):
            return StubResponse(LIST_PAYLOAD)
        if "/search?" in request.full_url:
            return StubResponse({"items": [{"ref": "E1", "title": "見積", "place": "受信", "updated_at": "", "snippet": "", "badge": ""}], "has_more": False})
        if "/open?" in request.full_url:
            return StubResponse({"kind": "text", "title": "見積", "detail": "差出人: 山田", "body": "本文", "url": "", "path": ""})
        return StubResponse({"last_checked": ["outlook"]})

    client = LauncherApiClient("http://127.0.0.1:8079", urlopen=urlopen)
    assert [s.id for s in client.get_search_sources()] == ["everything", "outlook", "onenote"]
    client.save_search_source_selection(["outlook"], ["everything"])
    assert sent[-1].get_method() == "PUT" and json.loads(sent[-1].data) == {"checked": ["outlook"], "unchecked": ["everything"]}
    hits = client.search_in_source("outlook", "配管 見積", limit=5)
    assert sent[-1].full_url == "http://127.0.0.1:8079/api/search-sources/outlook/search?q=%E9%85%8D%E7%AE%A1%20%E8%A6%8B%E7%A9%8D&limit=5"
    assert hits.items[0].ref == "E1"
    document = client.open_in_source("onenote", "{P1}")
    assert sent[-1].full_url == "http://127.0.0.1:8079/api/search-sources/onenote/open?ref=%7BP1%7D"
    assert document["body"] == "本文"


def test_一覧が読めなければ_対象なしとして扱う() -> None:
    def urlopen(request: Request, *, timeout: float) -> StubResponse:
        raise OSError("connection refused")

    client = LauncherApiClient("http://127.0.0.1:8079", urlopen=urlopen)
    assert client.get_search_sources() == []
    with pytest.raises(LauncherApiError):
        client.search_in_source("outlook", "見積", limit=5)


def test_チェックボックスは右に並べ_入りきらない対象は出さない() -> None:
    anchor = Rect(100, 50, 160, 22)  # 「フォルダ名も対象」
    rects = search_source_checkbox_rects(anchor, ["Everything", "Outlook", "OneNote"], right_edge=480)
    assert rects[0].x == anchor.x + anchor.width + 8 and rects[0].y == anchor.y
    assert all(rect.x + rect.width <= 480 for rect in rects)
    assert all(later.x > earlier.x for earlier, later in zip(rects, rects[1:]))
    assert len(search_source_checkbox_rects(anchor, ["Everything", "Outlook", "OneNote"], right_edge=300)) < 3


def test_SearchSourceInfoは名前つきで作れる() -> None:
    info = SearchSourceInfo(id="memo", label="メモ", result_title="メモ", opens="text", available=True, reason="", checked=True)
    assert checked_ids([info]) == ["memo"]
