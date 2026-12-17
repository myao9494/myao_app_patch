"""
macOS ネイティブランチャーの追加の検索対象（Outlook・OneNote・Everything）を検証する（macOS だけで動く）。

- チェックした使える対象だけに問い合わせ、失敗はその対象だけの失敗にする。
- 通常の結果のあとに対象の結果を足し、状態欄に対象ごとの件数を添える。
"""

from typing import Any

import pytest

pytest.importorskip("AppKit")

from launcher_app.config import LauncherConfig
from launcher_app.search_sources import SourceHit, SourceHits, parse_list
from launcher_app.ui.native_mac import LauncherDelegate


class SpySourcesClient:
    def __init__(self) -> None:
        self.asked: list[str] = []

    def get_app_settings(self) -> dict[str, Any]:
        return {}

    def search_in_source(self, source_id: str, query: str, *, limit: int = 5) -> SourceHits:
        self.asked.append(source_id)
        if source_id == "everything":
            raise RuntimeError("届きません")
        return SourceHits(items=[SourceHit(ref="E1", title="見積", place="受信")])


def test_チェックした使える対象だけに問い合わせる() -> None:
    client = SpySourcesClient()
    delegate = LauncherDelegate.alloc().initWithClient_config_(client, LauncherConfig())
    delegate.search_sources = parse_list({"sources": [
        {"id": "everything", "label": "Everything", "result_title": "ファイル名", "opens": "path", "available": True, "checked": True},
        {"id": "outlook", "label": "Outlook", "result_title": "Outlook のメール", "opens": "text", "available": True, "checked": True},
        {"id": "onenote", "label": "OneNote", "result_title": "OneNote", "opens": "text", "available": False, "checked": False},
    ]})
    sections, summary = delegate._search_sources_for("見積")
    assert client.asked == ["everything", "outlook"]
    assert [item.extra_ref for item in sections[0]] == ["E1"]
    assert summary == [("Everything", 0, "届きません"), ("Outlook", 1, "")]
