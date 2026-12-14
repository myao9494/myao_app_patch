"""
別のマシンで書かれたパスを、このマシンで開けるパスに読み替える。

Obsidian のノートには、図を作ったマシンの絶対パスのリンク
（`http://localhost:3001/?filepath=/Users/<名前>/000_work/…` や `C:\\Users\\<名前>\\…`）が残る。
Mac と Windows で同じ Vault を使うと、そのままでは相手のマシンで開けない。

読み替えの決まり（resolve_portable_path）:
1. 前後の空白と引用符を除き、`~` と環境変数を展開する（`~/…` はマシンに依存しないリンクの書き方）。
2. そのパスが存在すれば、そのまま使う。
3. ほかのマシンのホームの下（`/Users/<名前>/…`、`/home/<名前>/…`、`<ドライブ>:\\Users\\<名前>\\…`）を指していて、
   このマシンのホームの下の同じ場所にファイル（新しく作るときはフォルダ）があれば、そちらを使う。
4. どれにも当たらなければ、元のパスのまま（呼び出し側が 404 などを返す）。
"""
from __future__ import annotations

import os
import re
from pathlib import Path

# ほかのマシンのホーム: /Users/<名前>/、/home/<名前>/、C:\Users\<名前>\（区切りは / と \ のどちらも）
_FOREIGN_HOME = re.compile(r"^(?:[A-Za-z]:)?[\\/](?:Users|home)[\\/][^\\/]+[\\/](?P<rest>.+)$", re.IGNORECASE)


def current_home() -> Path:
    """このマシンのホーム（テストで差し替える）。"""
    return Path.home()


def _expand(raw: str, home: Path) -> str:
    text = raw.strip()
    if len(text) >= 2 and text[0] == text[-1] == '"':
        text = text[1:-1]
    if text == "~" or text.startswith(("~/", "~\\")):
        text = str(home) + text[1:]
    return os.path.expandvars(text)


def resolve_portable_path(raw: str | None, home: Path | None = None) -> Path:
    """raw をこのマシンで開けるパスにする（上の決まり）。"""
    home = home or current_home()
    expanded = _expand(raw or "", home)
    original = Path(expanded)
    if not expanded or original.exists():
        return original
    match = _FOREIGN_HOME.match(expanded)
    if not match:
        return original
    parts = [part for part in re.split(r"[\\/]+", match.group("rest")) if part]
    candidate = home.joinpath(*parts)
    if candidate.exists():
        return candidate
    # 新しく作るファイル: 元のフォルダがこのマシンに無く、読み替え先のフォルダがあれば、そちらに作る
    if not original.parent.exists() and candidate.parent.is_dir():
        return candidate
    return original
