"""
Everything（voidtools）のファイル名検索の部品。索引には入れず、検索のたびに Everything の HTTP サーバーへ問い合わせる。

仕様:
- 接続先は options.url（既定 http://127.0.0.1:8080）。Everything の「ツール > オプション > HTTP サーバー」を有効にしておく。
- 認証があれば options.user と、パスワードを入れた環境変数の名前 options.password_env（既定 EVERYTHING_PASSWORD）。
  パスワードそのものは設定ファイルに書かない。
- 問い合わせ: search=<語>&json=1&path_column=1&date_modified_column=1&size_column=1&count=<件数+1>&sort=date_modified&ascending=0
  語は利用者の入力をそのまま渡す（空白は AND。Everything の書き方がそのまま使える）。
  ただし content:（ファイルの中身を読む検索）は重く、会社の共有フォルダで止まるため使わない（SourceQueryError）。
- 結果: ref と open はフルパス（開くのは既存の「開く」の仕組み）。date_modified は FILETIME（1601 年からの 100 ナノ秒）を PC の時刻に直す。
- 使えるか: 接続先に短い時間（options.timeout_seconds、既定 1.5 秒）で届くか。届かなければ理由に URL と設定の場所を書く。
"""

from __future__ import annotations

import base64
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any

from app.search_sources.base import (
    SearchSource,
    SourceHit,
    SourceOpenResult,
    SourceQueryError,
    SourceSearchResult,
    SourceStatus,
    SourceUnavailableError,
)

DEFAULT_URL = "http://127.0.0.1:8080"
DEFAULT_PASSWORD_ENV = "EVERYTHING_PASSWORD"
DEFAULT_TIMEOUT_SECONDS = 1.5
SEARCH_TIMEOUT_SECONDS = 10.0
FILETIME_EPOCH = datetime(1601, 1, 1, tzinfo=timezone.utc)
CONTENT_SEARCH = re.compile(r"(^|[\s|!<(])content:", re.IGNORECASE)


def filetime_to_display(value: Any) -> str:
    """FILETIME（100 ナノ秒単位）を表示用（YYYY-MM-DD HH:MM、PC の時刻）にする。読めなければ空。"""
    try:
        ticks = int(str(value))
    except (TypeError, ValueError):
        return ""
    if ticks <= 0:
        return ""
    stamp = FILETIME_EPOCH + timedelta(microseconds=ticks // 10)
    return stamp.astimezone().strftime("%Y-%m-%d %H:%M")


def join_path(folder: str, name: str) -> str:
    if not folder:
        return name
    return folder + ("" if folder.endswith(("\\", "/")) else "\\") + name


class EverythingSource(SearchSource):
    """Everything の HTTP サーバーへ、ファイル名で問い合わせる。"""

    id = "everything"
    label = "Everything"
    result_title = "ファイル名で見つかったもの（Everything）"
    opens = "path"

    def base_url(self) -> str:
        return str(self.options.get("url") or DEFAULT_URL).rstrip("/")

    def _request(self, params: dict[str, str], timeout: float) -> dict[str, Any]:
        url = f"{self.base_url()}/?{urllib.parse.urlencode(params)}"
        request = urllib.request.Request(url, headers={"Accept": "application/json"})
        user = str(self.options.get("user") or "")
        if user:
            password = os.environ.get(str(self.options.get("password_env") or DEFAULT_PASSWORD_ENV), "")
            token = base64.b64encode(f"{user}:{password}".encode("utf-8")).decode("ascii")
            request.add_header("Authorization", f"Basic {token}")
        # 社内のプロキシを通さない（Everything は自分の PC か社内の PC で動く）
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(request, timeout=timeout) as response:
            return json.loads(response.read().decode("utf-8", errors="replace") or "{}")

    def _timeout(self) -> float:
        try:
            return float(self.options.get("timeout_seconds") or DEFAULT_TIMEOUT_SECONDS)
        except (TypeError, ValueError):
            return DEFAULT_TIMEOUT_SECONDS

    def status(self) -> SourceStatus:
        try:
            self._request({"search": "", "json": "1", "count": "0"}, self._timeout())
        except (OSError, ValueError) as exc:
            return SourceStatus(False, f"Everything の HTTP サーバー {self.base_url()} に届きません（{exc.__class__.__name__}）。"
                                       "Everything のオプションで HTTP サーバーを有効にし、search_sources.json の url を合わせる")
        return SourceStatus(True)

    def search(self, words: list[str], limit: int) -> SourceSearchResult:
        query = " ".join(words)
        if CONTENT_SEARCH.search(query):
            raise SourceQueryError("Everything の content:（ファイルの中身の検索）は重いため使いません。中身は通常の全文検索で探してください")
        params = {
            "search": query, "json": "1", "path_column": "1", "date_modified_column": "1", "size_column": "1",
            "count": str(limit + 1), "sort": "date_modified", "ascending": "0",
        }
        try:
            data = self._request(params, SEARCH_TIMEOUT_SECONDS)
        except (OSError, ValueError) as exc:
            raise SourceUnavailableError(f"Everything の HTTP サーバー {self.base_url()} に届きません（{exc.__class__.__name__}）") from exc
        rows = [row for row in data.get("results") or [] if isinstance(row, dict)]
        items = []
        for row in rows[:limit]:
            name = str(row.get("name") or "")
            folder = str(row.get("path") or "")
            items.append(SourceHit(
                ref=join_path(folder, name), title=name, place=folder,
                updated_at=filetime_to_display(row.get("date_modified")),
                badge="フォルダ" if row.get("type") == "folder" else "",
            ))
        total = data.get("totalResults")
        has_more = len(rows) > limit or (isinstance(total, int) and total > limit)
        return SourceSearchResult(items=items, has_more=has_more)

    def open(self, ref: str) -> SourceOpenResult:
        # 開くのは既存の「開く」の仕組み（open hub）。ここではパスを返すだけ
        return SourceOpenResult(kind="path", title=ref.rsplit("\\", 1)[-1], path=ref)
