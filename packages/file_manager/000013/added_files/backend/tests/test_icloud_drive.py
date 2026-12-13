"""
iCloud Drive 連携のテスト
- ツールバーのネットワークドライブボタンは、サーバーが Mac のとき iCloud Drive を開く
  （/api/config の platform と GET /api/icloud-drive の状態確認）
- iCloud Drive が無い・読めないときは理由の分かるメッセージを返す
- 未ダウンロードのファイル（旧方式の .名前.icloud と、新方式の中身が無い dataless ファイル）を
  一覧で本来の名前・cloud_status 付きで返し、POST /api/icloud-drive/download でダウンロードを依頼できる
"""
import os
from pathlib import Path

import pytest

from app import config
from app.services import cloud_drive


@pytest.fixture
def icloud_root(tmp_path, monkeypatch):
    """iCloud Drive の代わりの一時フォルダ（サーバーは Mac として扱う）"""
    root = tmp_path / "com~apple~CloudDocs"
    root.mkdir()
    monkeypatch.setattr(config.settings, "server_platform", "mac")
    monkeypatch.setattr(config.settings, "icloud_drive_dir", str(root))
    return root


class TestPlatformInConfig:
    def test_config_returns_server_platform(self, client, monkeypatch):
        monkeypatch.setattr(config.settings, "server_platform", "mac")
        assert client.get("/api/config").json()["platform"] == "mac"
        monkeypatch.setattr(config.settings, "server_platform", "windows")
        assert client.get("/api/config").json()["platform"] == "windows"

    def test_detect_platform(self):
        assert cloud_drive.detect_platform("Windows", "win32") == "windows"
        assert cloud_drive.detect_platform("Darwin", "darwin") == "mac"
        assert cloud_drive.detect_platform("Linux", "linux") == "linux"


class TestICloudDrivePath:
    def test_default_path_is_under_home_library(self, monkeypatch):
        monkeypatch.setattr(config.settings, "icloud_drive_dir", "")
        expected = Path.home() / "Library" / "Mobile Documents" / "com~apple~CloudDocs"
        assert cloud_drive.icloud_drive_path() == expected

    def test_default_path_follows_home_of_the_server_user(self, monkeypatch, tmp_path):
        """Mac mini など別の Mac でも、そのサーバーを動かす利用者のホーム配下を見る"""
        monkeypatch.setattr(config.settings, "icloud_drive_dir", "")
        monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path / "otheruser"))
        assert cloud_drive.icloud_drive_path() == tmp_path / "otheruser/Library/Mobile Documents/com~apple~CloudDocs"


class TestICloudDriveStatusApi:
    def test_ok_when_folder_exists(self, client, icloud_root):
        data = client.get("/api/icloud-drive").json()
        assert data == {"status": "ok", "path": icloud_root.as_posix(), "message": ""}

    def test_not_found_message(self, client, icloud_root):
        icloud_root.rmdir()
        data = client.get("/api/icloud-drive").json()
        assert data["status"] == "not_found"
        assert data["path"] == icloud_root.as_posix()
        assert "iCloud Drive が見つかりません" in data["message"]
        assert "iCloud Drive" in data["message"] and "オン" in data["message"]

    def test_no_permission_message(self, client, icloud_root, monkeypatch):
        def deny(path):
            raise PermissionError("Operation not permitted")

        monkeypatch.setattr(cloud_drive.os, "listdir", deny)
        data = client.get("/api/icloud-drive").json()
        assert data["status"] == "no_permission"
        assert "フルディスクアクセス" in data["message"] or "アクセスを許可" in data["message"]

    def test_unsupported_on_windows(self, client, icloud_root, monkeypatch):
        monkeypatch.setattr(config.settings, "server_platform", "windows")
        data = client.get("/api/icloud-drive").json()
        assert data["status"] == "unsupported"
        assert data["message"]


class TestPlaceholderListing:
    def test_placeholder_name(self):
        assert cloud_drive.placeholder_real_name(".report.pdf.icloud") == "report.pdf"
        assert cloud_drive.placeholder_real_name(".memo.icloud") == "memo"
        assert cloud_drive.placeholder_real_name("report.pdf") is None
        assert cloud_drive.placeholder_real_name(".icloud") is None
        assert cloud_drive.placeholder_real_name("..icloud") is None
        assert cloud_drive.placeholder_real_name("normal.icloud") is None

    def test_listing_shows_placeholder_with_real_name(self, client, icloud_root):
        (icloud_root / "downloaded.txt").write_text("hello")
        (icloud_root / ".remote.pdf.icloud").write_bytes(b"plist")
        items = {i["name"]: i for i in client.get("/api/files", params={"path": str(icloud_root)}).json()["items"]}

        assert set(items) == {"downloaded.txt", "remote.pdf"}
        assert items["downloaded.txt"]["cloud_status"] is None
        assert items["remote.pdf"]["cloud_status"] == "not_downloaded"
        # 操作（削除・ダウンロード依頼）の対象は実在するプレースホルダのパス
        assert items["remote.pdf"]["path"] == (icloud_root / ".remote.pdf.icloud").as_posix()
        # プレースホルダ自体の大きさ（数百バイト）は本来の大きさではないので出さない
        assert items["remote.pdf"]["size"] is None

    def test_placeholder_is_left_alone_when_real_file_exists(self, client, icloud_root):
        """ダウンロード済みの本体と古いプレースホルダが並んだときは本体だけを出す"""
        (icloud_root / "both.txt").write_text("x")
        (icloud_root / ".both.txt.icloud").write_bytes(b"plist")
        names = [i["name"] for i in client.get("/api/files", params={"path": str(icloud_root)}).json()["items"]]
        assert names == ["both.txt"]

    def test_dataless_file_is_marked_not_downloaded(self, client, icloud_root, monkeypatch):
        (icloud_root / "cloud_only.xlsx").write_text("x")
        real_is_dataless = cloud_drive.is_dataless

        def fake_is_dataless(stat_result: os.stat_result) -> bool:
            return stat_result.st_size == 1 or real_is_dataless(stat_result)

        monkeypatch.setattr(cloud_drive, "is_dataless", fake_is_dataless)
        items = client.get("/api/files", params={"path": str(icloud_root)}).json()["items"]
        assert items[0]["name"] == "cloud_only.xlsx"
        assert items[0]["cloud_status"] == "not_downloaded"
        assert items[0]["size"] == 1

    def test_is_dataless_reads_sf_dataless_flag(self):
        class FakeStat:
            st_flags = cloud_drive.SF_DATALESS

        class PlainStat:
            st_flags = 0

        assert cloud_drive.is_dataless(FakeStat()) is True  # type: ignore[arg-type]
        assert cloud_drive.is_dataless(PlainStat()) is False  # type: ignore[arg-type]


class TestDownloadApi:
    def test_requests_download_with_brctl(self, client, icloud_root, monkeypatch):
        placeholder = icloud_root / "sub" / ".remote.pdf.icloud"
        placeholder.parent.mkdir()
        placeholder.write_bytes(b"plist")
        calls: list[list[str]] = []

        def fake_run(args, **kwargs):
            calls.append(args)

            class Done:
                returncode = 0
                stderr = ""

            return Done()

        monkeypatch.setattr(cloud_drive.subprocess, "run", fake_run)
        response = client.post("/api/icloud-drive/download", json={"path": str(placeholder)})

        assert response.status_code == 200
        assert "ダウンロード" in response.json()["message"]
        assert calls == [["brctl", "download", str(placeholder)]]

    def test_rejects_path_outside_icloud_drive(self, client, icloud_root, tmp_path, monkeypatch):
        outside = tmp_path / "outside.txt"
        outside.write_text("x")
        monkeypatch.setattr(cloud_drive.subprocess, "run", lambda *a, **k: pytest.fail("must not run"))
        response = client.post("/api/icloud-drive/download", json={"path": str(outside)})
        assert response.status_code == 400

    def test_rejects_on_windows(self, client, icloud_root, monkeypatch):
        monkeypatch.setattr(config.settings, "server_platform", "windows")
        monkeypatch.setattr(cloud_drive.subprocess, "run", lambda *a, **k: pytest.fail("must not run"))
        response = client.post("/api/icloud-drive/download", json={"path": str(icloud_root / "a")})
        assert response.status_code == 400

    def test_reports_brctl_failure(self, client, icloud_root, monkeypatch):
        target = icloud_root / ".x.icloud"
        target.write_bytes(b"plist")

        class Failed:
            returncode = 1
            stderr = "boom"

        monkeypatch.setattr(cloud_drive.subprocess, "run", lambda *a, **k: Failed())
        response = client.post("/api/icloud-drive/download", json={"path": str(target)})
        assert response.status_code == 500
        assert "boom" in response.json()["detail"]
