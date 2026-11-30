"""
ノート（Obsidian の .md など）のファイルパスの扱い。

macOS は日本語のファイル名を NFD で返すことがあり、保存したパス（NFC）と文字の並びが違っても同じファイルを指す。
"""
import os
import unicodedata
from pathlib import Path


def resolve_existing_path(path_value: str | None) -> str | None:
    """パスが指す実在のファイルを返す（NFC と NFD の違いは同じとみなす）。無ければ None。"""
    if not path_value:
        return None

    path = Path(path_value).expanduser()
    if path.exists():
        return str(path)

    parent = path.parent
    if not parent.exists():
        return None

    target_name = unicodedata.normalize('NFC', path.name)
    for candidate in parent.iterdir():
        if unicodedata.normalize('NFC', candidate.name) == target_name:
            return str(candidate)

    return None


def path_key(path_value: str) -> str:
    """同じファイルを指すパスが同じ文字列になる形（区切り文字・大文字小文字（Windows）・NFC と NFD の違いをそろえる）。"""
    resolved = str(Path(path_value).expanduser().resolve(strict=False))
    return os.path.normcase(unicodedata.normalize('NFC', resolved))
