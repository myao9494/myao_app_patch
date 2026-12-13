"""
iCloud Drive 連携（サーバーが macOS のとき）
- ツールバーの「ネットワークドライブ」ボタンは、サーバーが Mac なら iCloud Drive を開く
  （他の Mac〔Mac mini など〕とのデータ受け渡しに使うため）。Windows では従来どおりネットワークドライブ
- detect_platform: サーバーの OS を "windows" / "mac" / "linux" で返す（ブラウザ側ではなくファイルを読む側で判定）
- icloud_drive_path: サーバーを動かしている利用者の ~/Library/Mobile Documents/com~apple~CloudDocs
  （FILE_MANAGER_ICLOUD_DRIVE_DIR で変更可）
- check_icloud_drive: フォルダの有無・読めるかを確かめ、だめなら理由と対処を日本語で返す
- 未ダウンロードのファイル:
  - 旧方式: ".名前.icloud" というプレースホルダ → placeholder_real_name で本来の名前を得る
  - 新方式（macOS Sonoma 以降）: 名前はそのままで中身が無い（SF_DATALESS フラグ）→ is_dataless
  - どちらも一覧で cloud_status="not_downloaded" とし、開く代わりに request_download（brctl download）で
    ダウンロードを依頼する。中身を読もうとして待たされ、タイムアウトするのを避けるため
"""
from __future__ import annotations

import os
import platform
import subprocess
import sys
from pathlib import Path
from typing import Literal, Optional, TypedDict

from fastapi import HTTPException

from app.config import settings
from app.services.paths import is_within

Platform = Literal["windows", "mac", "linux"]
ICloudStatus = Literal["ok", "not_found", "no_permission", "not_directory", "unsupported"]

ICLOUD_DRIVE_RELATIVE = Path("Library") / "Mobile Documents" / "com~apple~CloudDocs"
PLACEHOLDER_SUFFIX = ".icloud"
# macOS の stat フラグ: 中身がまだローカルに無い（iCloud などのファイルプロバイダ管理下）
SF_DATALESS = 0x40000000
NOT_DOWNLOADED = "not_downloaded"
BRCTL_TIMEOUT_SECONDS = 10


class ICloudDriveState(TypedDict):
    status: ICloudStatus
    path: str
    message: str


def detect_platform(system: Optional[str] = None, sys_platform: Optional[str] = None) -> Platform:
    """サーバーの OS を返す（引数はテスト用）"""
    system = platform.system() if system is None else system
    sys_platform = sys.platform if sys_platform is None else sys_platform
    if system == "Windows" or sys_platform.startswith("win"):
        return "windows"
    if system == "Darwin" or sys_platform == "darwin":
        return "mac"
    return "linux"


def icloud_drive_path() -> Path:
    """iCloud Drive のフォルダ（サーバーを動かしている利用者のもの）"""
    if settings.icloud_drive_dir:
        return Path(settings.icloud_drive_dir).expanduser()
    return Path.home() / ICLOUD_DRIVE_RELATIVE


def check_icloud_drive() -> ICloudDriveState:
    """iCloud Drive を開けるか確かめる（ファイルシステムに触れるのでスレッドプールで呼ぶ）"""
    path = icloud_drive_path()
    posix = path.as_posix()
    if settings.server_platform != "mac":
        return {
            "status": "unsupported",
            "path": posix,
            "message": "iCloud Drive はサーバーが Mac のときだけ開けます。",
        }
    if not path.exists():
        return {
            "status": "not_found",
            "path": posix,
            "message": (
                f"iCloud Drive が見つかりません（{posix}）。\n"
                "このサーバーを動かしている Mac で、システム設定 → Apple アカウント → iCloud → "
                "iCloud Drive をオンにしてください。"
            ),
        }
    if not path.is_dir():
        return {
            "status": "not_directory",
            "path": posix,
            "message": f"iCloud Drive の場所がフォルダではありません（{posix}）。",
        }
    try:
        os.listdir(path)
    except PermissionError:
        return {
            "status": "no_permission",
            "path": posix,
            "message": (
                f"iCloud Drive を読む権限がありません（{posix}）。\n"
                "サーバーを起動したアプリ（ターミナルなど）に、システム設定 → プライバシーとセキュリティ → "
                "「フルディスクアクセス」または「ファイルとフォルダ」で iCloud Drive へのアクセスを許可し、"
                "サーバーを起動し直してください。"
            ),
        }
    except OSError as exc:
        return {
            "status": "no_permission",
            "path": posix,
            "message": f"iCloud Drive を読めません（{posix}）: {exc}",
        }
    return {"status": "ok", "path": posix, "message": ""}


def placeholder_real_name(name: str) -> Optional[str]:
    """'.名前.icloud' なら本来の名前を返す。プレースホルダでなければ None"""
    if not (name.startswith(".") and name.endswith(PLACEHOLDER_SUFFIX)):
        return None
    real = name[1 : -len(PLACEHOLDER_SUFFIX)]
    if not real or real.startswith("."):
        return None
    return real


def is_dataless(stat_result: os.stat_result) -> bool:
    """中身がローカルに無い（未ダウンロードの）ファイルか"""
    return bool(getattr(stat_result, "st_flags", 0) & SF_DATALESS)


def request_download(path_str: str) -> str:
    """iCloud Drive 上のファイル・フォルダのダウンロードを依頼する（終わるのは待たない）"""
    if settings.server_platform != "mac":
        raise HTTPException(status_code=400, detail="iCloud のダウンロードはサーバーが Mac のときだけ使えます")
    root = icloud_drive_path()
    target = Path(path_str)
    if not target.is_absolute() or not is_within(target, root) or target == root:
        raise HTTPException(status_code=400, detail="iCloud Drive の中の項目だけダウンロードできます")
    if not target.exists():
        raise HTTPException(status_code=404, detail="パスが見つかりません")

    try:
        result = subprocess.run(
            ["brctl", "download", str(target)],
            capture_output=True,
            text=True,
            timeout=BRCTL_TIMEOUT_SECONDS,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise HTTPException(status_code=500, detail=f"iCloud へのダウンロード依頼に失敗しました: {exc}")
    if result.returncode != 0:
        detail = (result.stderr or "").strip() or f"終了コード {result.returncode}"
        raise HTTPException(status_code=500, detail=f"iCloud へのダウンロード依頼に失敗しました: {detail}")

    real_name = placeholder_real_name(target.name) or target.name
    return f"「{real_name}」を iCloud からダウンロードしています。少し待ってから一覧を更新（r）して開いてください。"
