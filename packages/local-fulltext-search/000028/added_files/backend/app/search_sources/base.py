"""
追加の検索対象の部品の決まった形。

仕様:
- 部品は SearchSource を継承し、id（設定ファイルで使う名前）・label（チェックの文字）・result_title（結果の段の見出し）を持つ。
- status(): この PC で使えるか。使えなければ reason に、利用者が直せる言葉で理由を書く（OS では決めない。DB やサーバーの有無で決める）。
- search(words, limit): words をすべて含むものを、新しい順に limit 件まで返す。limit を超えるものがあれば has_more=True。
- open(ref): search が返した ref の中身を返す。kind は text（本文を表示。url があれば外のアプリで開くボタン）・path（ファイルとして開く）・url。
- opens: text（open の本文を画面に出す）か path（ref をファイルのパスとして開く）。一覧で画面へ伝える。
- options は設定ファイルの、その対象の "options"（接続先など）。部品は options に無い値を既定で補う。
- 見つからない ref は SourceNotFoundError、使えないのに呼ばれたら SourceUnavailableError、検索語が使えなければ SourceQueryError。
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Literal


class SourceUnavailableError(Exception):
    """この PC では使えない対象を、検索・開こうとした。"""


class SourceNotFoundError(Exception):
    """開こうとした ref が見つからない。"""


class SourceQueryError(Exception):
    """検索語が、この対象では使えない。"""


@dataclass(frozen=True)
class SourceStatus:
    available: bool
    reason: str = ""


@dataclass(frozen=True)
class SourceHit:
    """検索結果の 1 件。ref は open に渡す値（メールの ID・ページの ID・ファイルのパス）。"""

    ref: str
    title: str
    place: str = ""
    updated_at: str = ""  # 表示用（YYYY-MM-DD HH:MM、PC の時刻）
    snippet: str = ""
    badge: str = ""  # 「画像だけ」「フォルダ」など、種類の印（無ければ空）


@dataclass(frozen=True)
class SourceSearchResult:
    items: list[SourceHit]
    has_more: bool = False


@dataclass(frozen=True)
class SourceOpenResult:
    kind: Literal["text", "path", "url"]
    title: str = ""
    detail: str = ""
    body: str = ""
    url: str = ""
    path: str = ""


class SearchSource(ABC):
    """追加の検索対象の部品。継承して id・label・result_title と 3 つの操作を書く。"""

    id: str = ""
    label: str = ""
    result_title: str = ""
    # 開き方: text（画面に本文を出す）か path（ref をファイルのパスとして「開く」の仕組みで開く）。画面は開く前にこれで決める
    opens: Literal["text", "path"] = "text"

    def __init__(self, options: dict[str, Any] | None = None) -> None:
        self.options: dict[str, Any] = dict(options or {})

    @abstractmethod
    def status(self) -> SourceStatus:
        """この PC で使えるか。"""

    @abstractmethod
    def search(self, words: list[str], limit: int) -> SourceSearchResult:
        """words をすべて含むものを、新しい順に返す。"""

    @abstractmethod
    def open(self, ref: str) -> SourceOpenResult:
        """search が返した ref の中身。"""
