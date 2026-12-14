"""Windows固有分岐とstart_servers.batの回帰テスト。

OS ごとの分岐（既定アプリ・Explorer・コマンド実行）は backend/system_open.py にあり、
API（backend/main.py）はそれを呼ぶ。sys.platform を差し替えて Windows の経路を確かめる。
"""

from pathlib import Path

from backend import main, system_open


def test_windows_system_opener_uses_startfile(monkeypatch):
    opened = []
    monkeypatch.setattr(system_open.sys, "platform", "win32")
    monkeypatch.setattr(system_open.os, "startfile", opened.append, raising=False)

    system_open.launch_with_system(r"C:\Company Files\drawing.excalidraw")

    assert opened == [r"C:\Company Files\drawing.excalidraw"]


def test_windows_editor_fallback_uses_system_opener(monkeypatch, tmp_path):
    opened = []
    monkeypatch.setattr(system_open.sys, "platform", "win32")
    monkeypatch.setattr(system_open.shutil, "which", lambda _name: None)
    monkeypatch.setattr(system_open, "launch_with_system", opened.append)

    result = main.open_in_editor(main.OpenEditorRequest(path=str(tmp_path)))

    assert result.success is True
    assert result.fallbackUsed is True
    assert opened == [str(tmp_path.resolve())]


def test_windows_open_folder_uses_explorer(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(system_open.sys, "platform", "win32")
    monkeypatch.setattr(system_open.subprocess, "Popen", lambda args, **kwargs: calls.append((args, kwargs)))

    result = main.open_folder(main.OpenFolderRequest(path=str(tmp_path)))

    assert result.success is True
    assert calls == [(["explorer", str(tmp_path.resolve())], {})]


def test_windows_command_normalization_and_spawn(monkeypatch):
    calls = []

    class FakeProcess:
        pid = 1234

    def fake_popen(command, **kwargs):
        calls.append((command, kwargs))
        return FakeProcess()

    monkeypatch.setattr(system_open.sys, "platform", "win32")
    monkeypatch.setattr(system_open.subprocess, "Popen", fake_popen)
    monkeypatch.setattr(system_open.subprocess, "CREATE_NEW_CONSOLE", 0x10, raising=False)

    normalized = system_open.normalize_command_for_platform("cmd C:￥Company￥tool.bat")
    process = system_open.spawn_system_command(normalized, cwd=r"C:\Company Files")

    assert normalized == r"cmd C:\Company\tool.bat"
    assert process.pid == 1234
    assert calls == [
        (
            normalized,
            {
                "shell": True,
                "cwd": r"C:\Company Files",
                "creationflags": 0x10,
            },
        )
    ]


def test_windows_startup_batch_contract():
    script = (Path(__file__).parents[1] / "start_servers.bat").read_text(
        encoding="utf-8"
    )

    # ビルド失敗時は既存サーバーを止めない。
    assert script.index("call npm run build") < script.index("taskkill /PID")

    # backend\.venv の Python だけで起動する。無ければ setup_windows.bat で作ってから起動し、
    # ほかの venv やシステムの python には頼らない。空白を含む絶対パスも引用して起動する。
    assert r'set "PYTHON_EXE=%ROOT_DIR%\backend\.venv\Scripts\python.exe"' in script
    assert r'call "%ROOT_DIR%\setup_windows.bat" /nopause' in script
    for removed in (
        r"backend\venv\Scripts\python.exe",
        r"%ROOT_DIR%\.venv\Scripts\python.exe",
        r"%ROOT_DIR%\venv\Scripts\python.exe",
        'set "PYTHON_EXE=python"',
    ):
        assert removed not in script
    assert (
        '"%PYTHON_EXE%" -c "import fastapi, uvicorn, lzstring, multipart"'
        in script
    )
    # 別の窓を開かず、起動した窓の中でサーバーを動かす。空白を含むパスも引用して移動する。
    assert 'start "Excalidraw Server"' not in script
    assert 'cd /d "%ROOT_DIR%\\backend"' in script
    assert '"%PYTHON_EXE%" -m uvicorn main:app --host 0.0.0.0 --port 3001' in script

    # Windows標準機能だけで待受解放とHTTP readinessを確認する。
    assert "netstat -aon" in script
    assert "taskkill /PID %%P /T /F" in script
    # timeout は標準入力が無いと（Myao Control から起動すると）待たずに終わるので、ping で待つ。
    assert "ping -n 2 127.0.0.1" in script
    assert not any(line.strip().startswith("timeout ") for line in script.splitlines())
    assert "powershell.exe -NoProfile -NonInteractive" in script
    assert "Invoke-WebRequest -UseBasicParsing" in script
    assert "curl.exe" not in script

    # HTTP応答の確認は、同じ窓の裏（start /b）で、サーバーより先に走らせておく。
    assert 'start "" /b powershell.exe -NoProfile -NonInteractive' in script
    assert script.index('start "" /b powershell.exe') < script.index("-m uvicorn main:app")
    assert "Server is ready" in script

    labels = {
        line.strip()[1:].lower()
        for line in script.splitlines()
        if line.strip().startswith(":")
    }
    goto_targets = {
        line.strip().split()[-1].lower()
        for line in script.splitlines()
        if "goto " in line.lower()
    }
    assert goto_targets <= labels


def test_windows_startup_batch_builds_without_breaking_dist():
    script = (Path(__file__).parents[1] / "start_servers.bat").read_text(
        encoding="utf-8"
    )

    # Vite は出力先を空にしてから書き込むため、dist\ へ直接ビルドすると
    # ロック中のファイル（同期ソフト・ウイルス対策など）で失敗したとき dist\ が欠ける。
    # 一時フォルダへビルドし、成功したときだけ dist\ へ反映する。
    assert "call npm run build -- --outDir .dist_build --emptyOutDir" in script
    assert 'robocopy "%ROOT_DIR%\\.dist_build" "%ROOT_DIR%\\dist" /MIR' in script
    assert script.index("call npm run build") < script.index("robocopy")
    assert script.index("robocopy") < script.index("taskkill /PID")

    # ビルドに失敗しても、既存の dist\ があればそのまま起動する。
    assert "Using the existing dist\\" in script

    # ダブルクリック起動でもエラーが読めるよう、失敗時はウィンドウを閉じずに止める。
    lines = [line.strip() for line in script.splitlines()]
    for index, line in enumerate(lines):
        if line == "exit /b 1":
            assert lines[index - 1] == "pause", f"{index + 1}行目の exit の前に pause がない"


def test_build_temp_dir_is_ignored_by_git():
    gitignore = (Path(__file__).parents[1] / ".gitignore").read_text(encoding="utf-8")
    assert ".dist_build/" in gitignore.splitlines()


def test_windows_batch_files_are_ascii_only():
    """.bat は ASCII だけで書く。

    cmd.exe は .bat を 1 行ずつ、そのときのコードページ（日本語の Windows は cp932、chcp 65001 の後は UTF-8）で読む。
    UTF-8 の日本語があると、cp932 では文字化けし、65001 でも行の区切りがずれて
    コメントの断片がコマンドとして実行される（'dist\\' is not recognized ... など）。
    """
    root = Path(__file__).parents[1]
    batch_files = sorted(root.glob("*.bat"))
    assert batch_files
    for path in batch_files:
        data = path.read_bytes()
        bad = [no for no, line in enumerate(data.split(b"\n"), 1) if any(byte > 127 for byte in line)]
        assert not bad, f"{path.name}: ASCII 以外の文字がある行 {bad}"
        assert b"\r\n" in data and data.count(b"\n") == data.count(b"\r\n"), f"{path.name}: 改行は CRLF にする"
