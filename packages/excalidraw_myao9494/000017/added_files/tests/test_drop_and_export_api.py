"""SVG の保存・ドロップしたメール／フォルダの保存・アップロードしたファイルの配信（main.py の API）のテスト"""
import pytest
from fastapi.testclient import TestClient

from backend import main

client = TestClient(main.app)


class TestSaveSvg:
    def test_saves_svg_and_overwrites(self, tmp_path):
        target = tmp_path / "図面.svg"
        for content in ("<svg>古い</svg>", "<svg>新しい</svg>"):
            response = client.post("/api/save-svg", json={"filepath": str(target), "svg_content": content})
            assert response.status_code == 200
            assert response.json()["success"] is True
            assert target.read_text(encoding="utf-8") == content
        # 一時ファイルを残さない
        assert [path.name for path in tmp_path.iterdir()] == ["図面.svg"]

    def test_reports_error_when_it_cannot_write(self, tmp_path):
        blocker = tmp_path / "file"
        blocker.write_text("x", encoding="utf-8")
        response = client.post("/api/save-svg", json={"filepath": str(blocker / "a.svg"), "svg_content": "<svg/>"})
        assert response.status_code == 500


class TestSaveEmail:
    def test_saves_next_to_drawing_without_overwriting(self, tmp_path, monkeypatch):
        monkeypatch.setattr(main, "_timestamp", lambda: "1700000000")
        body = {"emailData": "本文です", "subject": "Re: 見積/依頼", "currentPath": str(tmp_path / "a.excalidraw")}

        paths = []
        for _ in range(2):
            response = client.post("/api/save-email", json=body)
            assert response.status_code == 200
            paths.append(response.json()["savedPath"])

        # ファイル名に使えない文字は _ にし、同じ時刻の同じ件名でも上書きしない
        assert paths == [
            "uploads/emails/Re_ 見積_依頼_1700000000.eml",
            "uploads/emails/Re_ 見積_依頼_1700000000_1.eml",
        ]
        text = (tmp_path / paths[0]).read_text(encoding="utf-8")
        assert text.startswith("Subject: Re: 見積/依頼\n")
        assert text.endswith("\n\n本文です")

    def test_subject_cannot_escape_the_folder(self, tmp_path):
        body = {"emailData": "x", "subject": "../../evil", "currentPath": str(tmp_path / "a.excalidraw")}
        response = client.post("/api/save-email", json=body)
        assert response.status_code == 200
        saved = (tmp_path / response.json()["savedPath"]).resolve()
        assert saved.parent == (tmp_path / "uploads" / "emails").resolve()


class TestCreateFolderShortcut:
    @pytest.mark.parametrize("folder", ["/Users/someone/資料/", "C:/共有/資料"])
    def test_writes_folder_path(self, tmp_path, monkeypatch, folder):
        monkeypatch.setattr(main, "_timestamp", lambda: "1700000000")
        response = client.post(
            "/api/create-folder-shortcut",
            data={"folder_path": folder, "current_path": str(tmp_path / "a.excalidraw")},
        )
        assert response.status_code == 200
        assert response.json()["folderPath"] == "uploads/folders/資料_1700000000.txt"
        text = (tmp_path / response.json()["folderPath"]).read_text(encoding="utf-8")
        assert f"Path: {folder}\n" in text


class TestServeUploadedFile:
    """uploads/ と upload_local/ の外は見せない"""

    @pytest.fixture(autouse=True)
    def project(self, tmp_path, monkeypatch):
        root = tmp_path / "project"
        for name in ("uploads/files", "upload_local/files", "uploads_secret", "backend"):
            (root / name).mkdir(parents=True)
        (root / "uploads/files/a.txt").write_text("公開", encoding="utf-8")
        (root / "upload_local/files/b.txt").write_text("公開", encoding="utf-8")
        (root / "uploads_secret/s.txt").write_text("秘密", encoding="utf-8")
        (root / "backend/s.txt").write_text("秘密", encoding="utf-8")
        monkeypatch.setattr(main, "PROJECT_ROOT", root)
        return root

    @pytest.mark.parametrize("path", ["uploads/files/a.txt", "upload_local/files/b.txt"])
    def test_serves_uploaded_files_as_download(self, path):
        response = client.get(f"/api/file/{path}")
        assert response.status_code == 200
        assert response.content.decode("utf-8") == "公開"
        # ブラウザの中で HTML などとして開かせない
        assert response.headers["content-type"] == "application/octet-stream"
        assert response.headers["content-disposition"].startswith("attachment")

    def test_missing_file_is_404(self):
        assert client.get("/api/file/uploads/files/none.txt").status_code == 404

    @pytest.mark.parametrize(
        "path",
        [
            "backend/s.txt",
            "uploads",
            "uploads_secret/s.txt",
            "uploads/%2e%2e/backend/s.txt",
            "uploads/%2e%2e/uploads_secret/s.txt",  # 名前の先頭が同じフォルダ
            "uploads/files/%2e%2e/%2e%2e/backend/s.txt",
            "%2e%2e/project/backend/s.txt",
        ],
    )
    def test_outside_is_403(self, path):
        assert client.get(f"/api/file/{path}").status_code == 403

    def test_symlink_to_outside_is_403(self, project):
        try:
            (project / "uploads/link.txt").symlink_to(project / "backend/s.txt")
        except OSError:
            pytest.skip("この PC ではシンボリックリンクを作れない")
        assert client.get("/api/file/uploads/link.txt").status_code == 403
