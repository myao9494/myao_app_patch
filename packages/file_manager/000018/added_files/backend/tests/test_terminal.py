"""
WebSocket ターミナルAPIのテスト
対話型シェルを右ペイン下部へ埋め込むため、PTY経由での入出力を確認する
"""
import os
import asyncio
from pathlib import Path
from unittest.mock import Mock

import pytest


def _receive_until_exit(websocket, limit: int = 40) -> str:
    """シェル終了までWebSocketメッセージを収集する"""
    chunks: list[str] = []

    for _ in range(limit):
        message = websocket.receive_json()
        if message["type"] == "output":
            chunks.append(message["data"])
        elif message["type"] == "exit":
            break

    return "".join(chunks)


class TestTerminalWebSocket:
    """WebSocket /api/terminal/ws エンドポイントのテスト"""

    def test_terminal_executes_commands_in_requested_directory(self, client, temp_dir, monkeypatch):
        """指定ディレクトリを開始位置にしてシェルコマンドを実行できる"""
        from app.routers import terminal

        if os.name == "nt":
            return

        monkeypatch.setattr(terminal, "get_shell_command", lambda cwd=None: ["/bin/sh", "-i"])
        command = "pwd\nexit\n"

        with client.websocket_connect(f"/api/terminal/ws?cwd={temp_dir}") as websocket:
            websocket.send_json({
                "type": "input",
                "data": command,
            })

            output = _receive_until_exit(websocket)

        assert str(temp_dir) in output

    def test_terminal_falls_back_to_default_directory_for_invalid_cwd(self, client, temp_dir, monkeypatch):
        """存在しない開始ディレクトリ指定時はデフォルトディレクトリへフォールバックする"""
        from app.routers import terminal

        if os.name == "nt":
            return

        fallback_dir = temp_dir / "fallback"
        fallback_dir.mkdir()

        monkeypatch.setenv("FILE_MANAGER_START_DIR", str(fallback_dir))
        monkeypatch.setattr(terminal, "get_shell_command", lambda cwd=None: ["/bin/sh", "-i"])
        command = "pwd\nexit\n"

        invalid_dir = temp_dir / "missing"

        with client.websocket_connect(f"/api/terminal/ws?cwd={invalid_dir}") as websocket:
            websocket.send_json({
                "type": "input",
                "data": command,
            })

            output = _receive_until_exit(websocket)

        assert str(fallback_dir) in output

    @pytest.mark.anyio
    async def test_empty_output_does_not_leave_terminal_session_hanging(self, monkeypatch):
        """出力ストリーム終了時にシェル待機で固まらず、セッションを後始末する。"""
        from app.routers import terminal

        class EmptyOutputShell(terminal.ShellProcess):
            def __init__(self, cwd: Path):
                super().__init__(cwd)
                self.terminated = False

            async def start(self) -> None:
                return None

            async def read_chunk(self) -> bytes:
                return b""

            async def write_input(self, data: str) -> None:
                return None

            async def wait(self) -> int:
                await asyncio.Future()
                return 0

            async def terminate(self) -> None:
                self.terminated = True

        class FakeWebSocket:
            def __init__(self):
                self.messages: list[dict[str, object]] = []
                self.closed = False

            async def accept(self) -> None:
                return None

            async def send_json(self, message: dict[str, object]) -> None:
                self.messages.append(message)

            async def receive_text(self) -> str:
                await asyncio.Future()
                return ""

            async def close(self) -> None:
                self.closed = True

        shell = EmptyOutputShell(Path.cwd())
        websocket = FakeWebSocket()
        monkeypatch.setattr(terminal, "create_shell_process", lambda _cwd: shell)

        from app.security import SESSION_TOKEN

        await asyncio.wait_for(terminal.terminal_websocket(websocket, token=SESSION_TOKEN.value), timeout=0.5)

        assert shell.terminated is True
        assert websocket.closed is True


class TestTerminalProtocolValidation:
    """端末WebSocketの入力値検証を確認する。"""

    def test_normalize_terminal_size_uses_defaults_for_invalid_values(self):
        """不正なリサイズ値で接続を切らず、既定値へ戻す。"""
        from app.routers.terminal import normalize_terminal_size

        assert normalize_terminal_size("invalid", None) == (80, 24)

    def test_normalize_terminal_size_clamps_extreme_values(self):
        """過大・過小なリサイズ値を安全な範囲へ制限する。"""
        from app.routers.terminal import normalize_terminal_size

        assert normalize_terminal_size(0, 100_000) == (1, 1_000)


class TestPipeShellProcess:
    """Windows向けパイプシェルの出力読み取りを検証する"""

    def test_get_shell_command_uses_quiet_unicode_cmd_on_windows_by_default(self, monkeypatch):
        """Windowsでは既定で静かなコマンドプロンプトを使う"""
        from app.routers import terminal

        monkeypatch.setattr(terminal.platform, "system", lambda: "Windows")
        monkeypatch.delenv("FILE_MANAGER_WINDOWS_TERMINAL_SHELL", raising=False)
        monkeypatch.setenv("COMSPEC", "C:\\Windows\\System32\\cmd.exe")

        assert terminal.get_shell_command() == ["C:\\Windows\\System32\\cmd.exe", "/Q"]

    def test_get_shell_command_can_use_powershell_on_windows(self, monkeypatch):
        """環境変数で PowerShell へ切り替えられる"""
        from app.routers import terminal

        monkeypatch.setattr(terminal.platform, "system", lambda: "Windows")
        monkeypatch.setenv("FILE_MANAGER_WINDOWS_TERMINAL_SHELL", "powershell")
        monkeypatch.setattr(terminal.shutil, "which", lambda name: "powershell.exe" if name == "powershell" else None)

        assert terminal.get_shell_command() == [
            "powershell.exe",
            "-NoLogo",
            "-NoProfile",
            "-NoExit",
            "-Command",
            "[Console]::InputEncoding=[System.Text.UTF8Encoding]::new($false); [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)",
        ]

    def test_read_chunk_prefers_read1_for_streaming_output(self):
        """read1が使える場合はそれを優先して逐次出力を取得する"""
        from app.routers.terminal import PipeShellProcess

        stdout = Mock()
        stdout.read1.return_value = b"prompt> "
        stdout.read.side_effect = AssertionError("read() should not be used when read1() is available")

        shell = PipeShellProcess(Path.cwd())
        shell.process = Mock(stdout=stdout)

        import asyncio

        chunk = asyncio.run(shell.read_chunk())

        assert chunk == b"prompt> "
        stdout.read1.assert_called_once_with(4096)

    def test_read_chunk_falls_back_to_read_when_read1_is_unavailable(self):
        """read1がない場合はreadでフォールバックする"""
        from app.routers.terminal import PipeShellProcess

        stdout = Mock(spec=["read"])
        stdout.read.return_value = b"prompt> "

        shell = PipeShellProcess(Path.cwd())
        shell.process = Mock(stdout=stdout)

        import asyncio

        chunk = asyncio.run(shell.read_chunk())

        assert chunk == b"prompt> "
        stdout.read.assert_called_once_with(1)

    def test_write_input_normalizes_enter_on_windows(self, monkeypatch):
        """WindowsではEnterをシェル向けにCRLFへ正規化する"""
        from app.routers.terminal import PipeShellProcess

        stdin = Mock()
        shell = PipeShellProcess(Path.cwd())
        shell.process = Mock(stdin=stdin)
        monkeypatch.setattr("app.routers.terminal.os.name", "nt")

        import asyncio

        asyncio.run(shell.write_input("\r"))

        stdin.write.assert_called_once_with(b"\r\n")
        stdin.flush.assert_called_once_with()

    def test_write_input_uses_windows_shell_encoding(self, monkeypatch):
        """Windowsではシェル設定に応じた文字コードで入力をエンコードする"""
        from app.routers.terminal import PipeShellProcess

        stdin = Mock()
        shell = PipeShellProcess(Path.cwd())
        shell.process = Mock(stdin=stdin)
        shell.encoding = "cp932"
        monkeypatch.setattr("app.routers.terminal.os.name", "nt")

        import asyncio

        asyncio.run(shell.write_input("日本語\r"))

        stdin.write.assert_called_once_with("日本語\r\n".encode("cp932", errors="replace"))
        stdin.flush.assert_called_once_with()

    def test_decode_output_uses_windows_shell_encoding(self):
        """Windowsではシェル設定に応じた文字コードで出力をデコードする"""
        from app.routers.terminal import PipeShellProcess

        shell = PipeShellProcess(Path.cwd())
        shell.output_encoding = "cp932"
        import codecs
        shell.decoder = codecs.getincrementaldecoder(shell.output_encoding)(errors="replace")

        assert shell.decode_output("日本語".encode("cp932")) == "日本語"


class TestWindowsFallback:
    """Windowsでpywinptyが不安定な場合のフォールバックを検証する"""

    def test_terminal_falls_back_to_pipe_when_primary_shell_start_fails(self, client, monkeypatch):
        """Windowsでは初期シェル起動失敗時にPipeShellProcessへフォールバックする"""
        from app.routers import terminal

        class BrokenShell(terminal.ShellProcess):
            async def start(self) -> None:
                raise RuntimeError("primary failed")

            async def read_chunk(self) -> bytes:
                return b""

            async def write_input(self, data: str) -> None:
                return None

            async def wait(self) -> int:
                return 0

            async def terminate(self) -> None:
                return None

        class WorkingPipeShell(terminal.ShellProcess):
            def __init__(self, cwd: Path):
                super().__init__(cwd)
                self.started = False

            async def start(self) -> None:
                self.started = True

            async def read_chunk(self) -> bytes:
                return b"fallback ok"

            async def write_input(self, data: str) -> None:
                return None

            async def wait(self) -> int:
                return 0

            async def terminate(self) -> None:
                return None

        monkeypatch.setattr(terminal.platform, "system", lambda: "Windows")
        monkeypatch.setattr(terminal, "create_shell_process", lambda cwd: BrokenShell(cwd))
        monkeypatch.setattr(terminal, "PipeShellProcess", WorkingPipeShell)

        with client.websocket_connect("/api/terminal/ws") as websocket:
            ready = websocket.receive_json()
            message = websocket.receive_json()

        assert ready["type"] == "ready"
        assert ready["localEcho"] is True
        assert message["type"] == "output"
        assert "fallback ok" in message["data"]


class TestWindowsShellSelection:
    """Windows のシェル実装選択を検証する"""

    def test_create_shell_process_uses_pipe_by_default_on_windows(self, monkeypatch):
        """Windows では既定で安定な PipeShellProcess を使う"""
        from app.routers import terminal

        monkeypatch.setattr(terminal.platform, "system", lambda: "Windows")
        monkeypatch.delenv("FILE_MANAGER_WINDOWS_TERMINAL_BACKEND", raising=False)

        shell = terminal.create_shell_process(Path.cwd())

        assert isinstance(shell, terminal.PipeShellProcess)

    def test_create_shell_process_uses_winpty_only_when_opted_in(self, monkeypatch):
        """pywinpty は明示 opt-in のときだけ利用する"""
        from app.routers import terminal

        monkeypatch.setattr(terminal.platform, "system", lambda: "Windows")
        monkeypatch.setenv("FILE_MANAGER_WINDOWS_TERMINAL_BACKEND", "winpty")
        monkeypatch.setitem(__import__("sys").modules, "winpty", object())

        shell = terminal.create_shell_process(Path.cwd())

        assert isinstance(shell, terminal.WinPtyShellProcess)


class TestWindowsNetworkFolder:
    """cmd.exe は \\\\server\\share 形式をカレントにできない（C:\\Windows で開く）ので、そこだけ PowerShell で開く"""

    @pytest.fixture
    def windows(self, monkeypatch):
        from app.routers import terminal

        monkeypatch.setattr(terminal.platform, "system", lambda: "Windows")
        monkeypatch.delenv("FILE_MANAGER_WINDOWS_TERMINAL_SHELL", raising=False)
        monkeypatch.setenv("COMSPEC", "cmd.exe")
        monkeypatch.setattr(terminal.shutil, "which", lambda name: "powershell.exe" if name == "powershell" else None)
        return terminal

    @pytest.mark.parametrize("cwd", [
        "\\\\server\\share\\repo",
        "//server/share/repo",
        "\\\\?\\UNC\\server\\share\\repo",
    ])
    def test_uses_powershell_on_network_folder(self, windows, cwd):
        assert windows.get_shell_command(Path(cwd))[0] == "powershell.exe"
        assert windows.get_shell_label(Path(cwd)) == "PowerShell"

    @pytest.mark.parametrize("cwd", ["C:\\work\\repo", "Z:\\repo", "\\\\?\\C:\\work\\repo"])
    def test_keeps_cmd_on_drive_letter(self, windows, cwd):
        assert windows.get_shell_command(Path(cwd)) == ["cmd.exe", "/Q"]
        assert windows.get_shell_label(Path(cwd)) == "cmd"

    def test_explicit_cmd_setting_still_uses_powershell_on_network_folder(self, windows, monkeypatch):
        monkeypatch.setenv("FILE_MANAGER_WINDOWS_TERMINAL_SHELL", "cmd")

        assert windows.get_shell_command(Path("//server/share"))[0] == "powershell.exe"

    def test_pipe_shell_starts_powershell_in_network_folder(self, windows, monkeypatch):
        """起動コマンド・開始フォルダ・文字コードがそろって PowerShell 用になる"""
        popen = Mock()
        monkeypatch.setattr(windows.subprocess, "Popen", popen)
        monkeypatch.setattr(windows.locale, "getpreferredencoding", lambda _=False: "cp932")
        cwd = Path("//server/share/repo")

        shell = windows.PipeShellProcess(cwd)
        asyncio.run(shell.start())

        assert popen.call_args.args[0][0] == "powershell.exe"
        assert popen.call_args.kwargs["cwd"] == cwd
        assert shell.encoding == "utf-8"
        assert shell.decode_output("日本語".encode("utf-8")) == "日本語"

    def test_pipe_shell_keeps_locale_encoding_for_cmd(self, windows, monkeypatch):
        monkeypatch.setattr(windows.locale, "getpreferredencoding", lambda _=False: "cp932")

        shell = windows.PipeShellProcess(Path("C:\\work"))

        assert shell.encoding == "cp932"


class TestTerminalReadyMessage:
    """接続初期化時のクライアント設定通知を検証する"""

    def test_should_use_local_echo_for_pipe_shell(self):
        """PipeShellProcess 利用時はクライアント側エコーを有効化する"""
        from app.routers.terminal import PipeShellProcess, PtyShellProcess, should_use_local_echo

        assert should_use_local_echo(PipeShellProcess(Path.cwd())) is True
        assert should_use_local_echo(PtyShellProcess(Path.cwd())) is False


@pytest.mark.skipif(os.name == "nt", reason="POSIX の PTY（add_reader）は Windows のイベントループに無い")
class TestPosixPtyResourceUsage:
    """POSIX PTYが共有スレッドプールを占有しないことを検証する。"""

    @pytest.mark.anyio
    async def test_read_chunk_uses_event_loop_fd_reader(self, monkeypatch):
        """待機時間の長いPTY読み取りに asyncio.to_thread を使わない。"""
        from app.routers.terminal import PtyShellProcess

        read_fd, write_fd = os.pipe()
        shell = PtyShellProcess(Path.cwd())
        shell.master_fd = read_fd

        async def reject_to_thread(*_args, **_kwargs):
            raise AssertionError("PTY read must not consume the default thread pool")

        monkeypatch.setattr(asyncio, "to_thread", reject_to_thread)

        read_task = asyncio.create_task(shell.read_chunk())
        await asyncio.sleep(0)
        os.write(write_fd, b"ready")

        try:
            assert await asyncio.wait_for(read_task, timeout=1) == b"ready"
        finally:
            os.close(write_fd)
            os.close(read_fd)
            shell.master_fd = None


class TestTerminalCompletion:
    """タブ補完の補助ロジックを検証する"""

    def test_build_completion_result_completes_single_directory(self, temp_dir):
        """ディレクトリが一意なら残りを補完して区切り文字を足す"""
        from app.routers.terminal import build_completion_result

        (temp_dir / "Documents").mkdir()

        result = build_completion_result(temp_dir, "cd Doc")

        assert result["append"].endswith("uments" + os.sep)
        assert result["line"].endswith("Documents" + os.sep)

    def test_build_completion_result_extends_common_prefix_for_multiple_matches(self, temp_dir):
        """複数候補でも共通接頭辞が伸びる場合はそこまで補完する"""
        from app.routers.terminal import build_completion_result

        (temp_dir / "alpha-one").mkdir()
        (temp_dir / "alpha-two").mkdir()

        result = build_completion_result(temp_dir, "cd al")

        assert result["append"] == "pha-"
        assert result["line"].endswith("alpha-")

    def test_build_completion_result_handles_quoted_paths(self, temp_dir):
        """引用符付きトークンでも補完できる"""
        from app.routers.terminal import build_completion_result

        (temp_dir / "Program Files").mkdir()

        result = build_completion_result(temp_dir, 'cd "Prog')

        assert result["append"].endswith("ram Files" + os.sep)
        assert result["line"].endswith('"Program Files' + os.sep)


class TestTerminalCwdTracking:
    """cd コマンドに伴うカレントディレクトリ追跡を検証する"""

    def test_resolve_next_terminal_cwd_handles_parent_directory(self, temp_dir):
        """cd .. で親ディレクトリへ更新する"""
        from app.routers.terminal import resolve_next_terminal_cwd

        child = temp_dir / "child"
        child.mkdir()

        assert resolve_next_terminal_cwd(child, "cd ..").samefile(temp_dir)

    def test_resolve_next_terminal_cwd_handles_relative_directory(self, temp_dir):
        """相対パス指定の cd を現在ディレクトリ基準で解決する"""
        from app.routers.terminal import resolve_next_terminal_cwd

        child = temp_dir / "child"
        child.mkdir()

        assert resolve_next_terminal_cwd(temp_dir, "cd child").samefile(child)

    def test_resolve_next_terminal_cwd_ignores_missing_directory(self, temp_dir):
        """存在しない移動先は現在ディレクトリのままにする"""
        from app.routers.terminal import resolve_next_terminal_cwd

        assert resolve_next_terminal_cwd(temp_dir, "cd missing") == temp_dir
