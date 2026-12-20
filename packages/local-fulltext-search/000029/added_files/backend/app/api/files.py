"""
ファイル操作 API エンドポイント。
仕様:
- DELETE /api/files/{file_id}: 検索結果のファイルを OS 上から物理削除し、全文インデックスからも除外する。
  トークン（X-Session-Token。GET /api/session）が要る（app/security.py）。
  expected_path が指定された場合は、file_id の指すファイルのパスと一致するときだけ削除する（取り違え防止）。
- POST /api/files/open-location: 指定パスの位置を Finder（macOS）/ Explorer（Windows）で開く。
"""

import os
import platform
from pathlib import PureWindowsPath
import subprocess
from sqlite3 import Connection

from fastapi import APIRouter, Depends, HTTPException, Path, Query, status

from app.api.deps import get_db_connection
from app.security import require_session_token
from app.models.files import OpenFileLocationRequest
from app.models.search import SQLITE_INTEGER_MAX
from app.services.hybrid_search_service import normalize_path_key

router = APIRouter(prefix="/api/files", tags=["files"])


@router.delete("/{file_id}", dependencies=[Depends(require_session_token)])
def delete_file(
    file_id: int = Path(le=SQLITE_INTEGER_MAX),
    expected_path: str = Query(min_length=1),
    connection: Connection = Depends(get_db_connection),
) -> dict[str, object]:
    """
    指定された file_id のファイルをOS上から物理削除し、
    インデックス（DB）からも除外する。
    expected_path は必須で、file_id が指すファイルのパスと一致するときだけ削除する
    （画面に表示したファイルと別のファイルを取り違えて削除しないための安全確認）。
    """
    cursor = connection.execute("SELECT full_path FROM files WHERE id = ?", (file_id,))
    row = cursor.fetchone()

    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="File not found in index."
        )

    full_path = str(row[0])
    if normalize_path_key(expected_path) != normalize_path_key(full_path):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="File path does not match the indexed file. Nothing was deleted.",
        )

    try:
        os.remove(full_path)
    except FileNotFoundError:
        # 既に存在しない場合はスキップしてDBからの削除のみ行う
        pass
    except OSError as e:
        # 権限エラー等で削除できない場合は500を返す
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to delete physical file: {e}",
        ) from e

    _delete_file_from_db(file_id, connection)

    return {"status": "success", "file_id": file_id}


def _delete_file_from_db(file_id: int, connection: Connection) -> None:
    # FTS5 のトリガーが設定されていれば、file_segments の DELETE 時に FTS のインデックスも削除される
    connection.execute("DELETE FROM file_segments WHERE file_id = ?", (file_id,))
    connection.execute("DELETE FROM files WHERE id = ?", (file_id,))
    connection.commit()


@router.post("/open-location")
def open_file_location(payload: OpenFileLocationRequest) -> dict[str, str]:
    """
    指定パスの位置を macOS では Finder、Windows では Explorer で開く。
    """
    system_name = platform.system()
    if system_name == "Darwin":
        _open_folder_macos(payload.path)
        return {"status": "success"}
    if system_name == "Windows":
        _open_folder_windows(payload.path)
        return {"status": "success"}
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="Open location is supported only on macOS and Windows.",
    )


def _open_folder_macos(path: str) -> None:
    """
    Finder で対象ファイルまたはフォルダの位置を表示する。
    """
    result = subprocess.run(
        ["/usr/bin/open", "-R", path],
        check=False,
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Finder failed to open the file location.",
        )


def _open_folder_windows(path: str) -> None:
    """
    Explorer でフォルダを直接開き、ファイルは選択表示する。
    Windows では `/` 区切りのまま渡すと誤解釈されることがあるため、`\\` 区切りへ正規化する。
    explorer.exe はウィンドウを開けても終了コード 1 を返すので、終了コードでは失敗と判定しない。
    存在しないパスを渡すと既定の場所が開くので、先に確かめる。
    """
    if not os.path.exists(path):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="The file location was not found.")
    normalized_path = str(PureWindowsPath(path))
    command = ["explorer.exe", normalized_path] if os.path.isdir(path) else ["explorer.exe", "/select,", normalized_path]
    try:
        subprocess.run(command, check=False, capture_output=True, text=True)
    except OSError as error:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Explorer failed to open the file location.",
        ) from error
