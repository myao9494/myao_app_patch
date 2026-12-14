"""
Windows の起動スクリプト（.bat）とポート停止ヘルパーのテスト

仕様:
- リポジトリ直下の .bat は ASCII だけ・改行は CRLF で書く。cmd は .bat を今のコードページ（cp932）で
  読むため、UTF-8 の日本語があると行を読み違えて謎のエラーを出す
- start.bat / start_windows_prod.bat は、ポートを使っているプロセスを見境なく taskkill しない。
  同じ PC で別のアプリ（例: 株アプリ）が 8001 を使っていることがあるため、
  scripts/stop_own_server.ps1 で「このアプリのプロセス（コマンドラインに目印を含む）」だけを止める
- バックエンドのポートは環境変数 FILE_MANAGER_PORT で変えられる（無ければ 8001）。
  開発用の Vite のプロキシ先も同じ変数に従う
- stop_own_server.ps1:
    - ポートが空いていれば何もせず終了コード 0
    - 待ち受けているのが目印を含むプロセス（またはその親）なら、プロセスツリーごと止めて 0
    - 別のプログラムなら止めずに終了コード 2（起動を中止させる）
"""
import os
import socket
import subprocess
import sys
import time
from pathlib import Path

import pytest

REPO_DIR = Path(__file__).resolve().parents[2]
HELPER = REPO_DIR / "scripts" / "stop_own_server.ps1"
START_SCRIPTS = ["start.bat", "start_windows_prod.bat"]


def test_batch_files_are_ascii_with_crlf():
    bats = sorted(REPO_DIR.glob("*.bat"))
    assert bats, "直下に .bat が無い"
    for bat in bats:
        data = bat.read_bytes()
        assert all(b < 0x80 for b in data), f"{bat.name} に ASCII 以外の文字がある"
        assert b"\n" not in data.replace(b"\r\n", b""), f"{bat.name} に LF だけの改行がある"


@pytest.mark.parametrize("name", START_SCRIPTS)
def test_start_scripts_do_not_kill_foreign_processes(name):
    text = (REPO_DIR / name).read_text(encoding="ascii")
    assert "taskkill" not in text.lower(), "ポートの持ち主を確かめずに taskkill している"
    assert "stop_own_server.ps1" in text


@pytest.mark.parametrize("name", START_SCRIPTS)
def test_start_scripts_take_port_from_environment(name):
    text = (REPO_DIR / name).read_text(encoding="ascii")
    assert "FILE_MANAGER_PORT" in text
    assert "set BACKEND_PORT=8001" not in text, "ポートが 8001 に固定されている"


def test_vite_proxy_follows_file_manager_port():
    text = (REPO_DIR / "frontend" / "vite.config.ts").read_text(encoding="utf-8")
    assert "FILE_MANAGER_PORT" in text


# --- stop_own_server.ps1 の動作（Windows だけ） ---

windows_only = pytest.mark.skipif(os.name != "nt", reason="PowerShell ヘルパーは Windows 用")


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _listen(port: int, tag: str) -> subprocess.Popen:
    """コマンドラインに tag を含む待ち受けプロセスを起動する"""
    code = (
        f"# {tag}\n"
        "import socket, time\n"
        "s = socket.socket(); s.bind(('127.0.0.1', %d)); s.listen()\n"
        "time.sleep(60)\n" % port
    )
    proc = subprocess.Popen([sys.executable, "-c", code])
    for _ in range(50):
        with socket.socket() as c:
            if c.connect_ex(("127.0.0.1", port)) == 0:
                return proc
        time.sleep(0.1)
    proc.kill()
    raise RuntimeError("待ち受けプロセスが起動しなかった")


def _run_helper(port: int, marker: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [
            "powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(HELPER),
            "-Port", str(port), "-Marker", marker,
        ],
        capture_output=True, text=True, errors="replace", timeout=60,
    )


@windows_only
def test_helper_returns_zero_when_port_is_free():
    result = _run_helper(_free_port(), "app.main:app")
    assert result.returncode == 0, result.stdout + result.stderr


@windows_only
def test_helper_stops_own_server():
    port = _free_port()
    proc = _listen(port, "app.main:app")
    try:
        result = _run_helper(port, "app.main:app")
        assert result.returncode == 0, result.stdout + result.stderr
        proc.wait(timeout=10)
    finally:
        if proc.poll() is None:
            proc.kill()


@windows_only
def test_helper_leaves_other_program_running():
    port = _free_port()
    proc = _listen(port, "someone_else_server_worker.py")
    try:
        result = _run_helper(port, "app.main:app")
        assert result.returncode == 2, result.stdout + result.stderr
        time.sleep(0.5)
        assert proc.poll() is None, "別のプログラムを止めてしまった"
    finally:
        proc.kill()
