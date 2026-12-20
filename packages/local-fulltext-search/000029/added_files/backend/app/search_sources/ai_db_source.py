"""
ハーネスのスキルが作る DB（AI_DB）を読む部品。Outlook のメールと OneNote のページ。

仕様:
- 各スキルの DB の窓口（ビュー search_documents）だけを読む。中の表は読まない（スキルが表を変えても壊れないように）。
  列: doc_id, kind, alias, title, place, updated_at, detail, body, link, content_kind, search_text
  （search_text は、検索用にそろえた文字。NFKC と casefold。updated_at は ISO 8601。末尾 Z は UTC、無ければ PC の時刻）
- DB は読み取り専用で開く（mode=ro）。スキルが書き込み中なら待つ（最大 5 秒）。DB のファイルは変えない。
- 語は、search_text にすべて含むもの（全角半角・大文字小文字をそろえる）を、updated_at の新しい順に返す。
- 使えるか: DB のファイルがあり、窓口がある。場所は設定の options.db_path、無ければ settings.ai_db_dir / 既定のファイル名。
"""

from __future__ import annotations

import html
import sqlite3
import unicodedata
from contextlib import closing
from datetime import datetime
from pathlib import Path

from app.config import settings
from app.search_sources.base import (
    SearchSource,
    SourceHit,
    SourceNotFoundError,
    SourceOpenResult,
    SourceSearchResult,
    SourceStatus,
    SourceUnavailableError,
)

VIEW_NAME = "search_documents"
SNIPPET_CHARS = 80
KIND_BADGES = {"image_only": "画像だけ", "other_only": "手書き・添付だけ", "empty": "空"}


def normalize(text: str) -> str:
    """スキルの DB と同じそろえ方（NFKC と casefold）。"""
    return unicodedata.normalize("NFKC", text or "").casefold()


def display_time(value: str) -> str:
    """updated_at を表示用（YYYY-MM-DD HH:MM、PC の時刻）にする。末尾 Z は UTC として PC の時刻へ直す。"""
    text = (value or "").strip()
    if not text:
        return ""
    try:
        stamp = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return text[:16]
    if stamp.tzinfo is not None:
        stamp = stamp.astimezone()
    return stamp.strftime("%Y-%m-%d %H:%M")


def _like(word: str) -> str:
    return "%" + normalize(word).replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def make_snippet(body: str, detail: str, words: list[str]) -> str:
    """本文で最初に当たった語の前後。当たらなければ本文（無ければ detail）の先頭。
    画面は HTML として出す（dangerouslySetInnerHTML）ので、HTML エスケープして返す（メールの本文の HTML を動かさない）。"""
    lowered = (body or "").casefold()
    hits = [lowered.find(w.casefold()) for w in words if w and w.casefold() in lowered]
    source = body or detail or ""
    if hits:
        start = max(0, min(hits) - SNIPPET_CHARS // 4)
        piece = source[start:start + SNIPPET_CHARS]
        text = ("…" if start else "") + " ".join(piece.split()) + ("…" if start + SNIPPET_CHARS < len(source) else "")
    else:
        text = " ".join(source[:SNIPPET_CHARS].split())
    return html.escape(text, quote=False)


class AiDbSource(SearchSource):
    """AI_DB の 1 つの DB を読む部品の共通部分。db_file_name・skill_name を決めて継承する。"""

    db_file_name = ""
    skill_name = ""

    def db_path(self) -> Path:
        configured = str(self.options.get("db_path") or "").strip()
        return Path(configured).expanduser() if configured else Path(settings.ai_db_dir) / self.db_file_name

    def _connect(self) -> sqlite3.Connection:
        path = self.db_path()
        connection = sqlite3.connect(f"{path.as_uri()}?mode=ro", uri=True, timeout=5)
        connection.row_factory = sqlite3.Row
        return connection

    def status(self) -> SourceStatus:
        path = self.db_path()
        if not path.is_file():
            return SourceStatus(False, f"{path} がありません（スキル {self.skill_name} で同期すると作られる）")
        try:
            with closing(self._connect()) as connection:
                found = connection.execute("SELECT 1 FROM sqlite_master WHERE type = 'view' AND name = ?", (VIEW_NAME,)).fetchone()
        except sqlite3.Error as exc:
            return SourceStatus(False, f"{path} を読めません: {exc}")
        if not found:
            return SourceStatus(False, f"{path} に窓口 {VIEW_NAME} がありません（スキル {self.skill_name} を新しくして、一度同期する）")
        return SourceStatus(True)

    def _require(self) -> None:
        state = self.status()
        if not state.available:
            raise SourceUnavailableError(state.reason)

    def search(self, words: list[str], limit: int) -> SourceSearchResult:
        self._require()
        where = " AND ".join("search_text LIKE ? ESCAPE '\\'" for _ in words) or "1 = 1"
        sql = (f"SELECT doc_id, title, place, updated_at, detail, body, content_kind FROM {VIEW_NAME}"
               f" WHERE {where} ORDER BY updated_at DESC LIMIT ?")
        with closing(self._connect()) as connection:
            rows = connection.execute(sql, [*[_like(w) for w in words], limit + 1]).fetchall()
        items = [
            SourceHit(
                ref=str(row["doc_id"]),
                title=str(row["title"] or "(題名なし)"),
                place=str(row["place"] or ""),
                updated_at=display_time(str(row["updated_at"] or "")),
                snippet=make_snippet(str(row["body"] or ""), str(row["detail"] or ""), words),
                badge=KIND_BADGES.get(str(row["content_kind"] or ""), ""),
            )
            for row in rows[:limit]
        ]
        return SourceSearchResult(items=items, has_more=len(rows) > limit)

    def open(self, ref: str) -> SourceOpenResult:
        self._require()
        with closing(self._connect()) as connection:
            row = connection.execute(f"SELECT * FROM {VIEW_NAME} WHERE doc_id = ?", (ref,)).fetchone()
        if row is None:
            raise SourceNotFoundError(f"見つかりません: {ref}")
        detail_lines = [f"場所: {row['place']}", f"更新: {display_time(str(row['updated_at'] or ''))}"]
        if row["alias"]:
            detail_lines.append(f"ID: {row['alias']}（ハーネスのスキル {self.skill_name} で読める）")
        if row["detail"]:
            detail_lines.append(str(row["detail"]))
        return SourceOpenResult(kind="text", title=str(row["title"] or ""), detail="\n".join(detail_lines),
                                body=str(row["body"] or ""), url=str(row["link"] or ""))


class OutlookSource(AiDbSource):
    """Outlook のメール（スキル outlook-mail のキャッシュ）。"""

    id = "outlook"
    label = "Outlook"
    result_title = "Outlook のメール"
    db_file_name = "outlook-mail-cache.sqlite3"
    skill_name = "outlook-mail"


class OneNoteSource(AiDbSource):
    """OneNote のページ（スキル onenote-cache のキャッシュ）。"""

    id = "onenote"
    label = "OneNote"
    result_title = "OneNote のページ"
    db_file_name = "onenote-cache.sqlite3"
    skill_name = "onenote-cache"

