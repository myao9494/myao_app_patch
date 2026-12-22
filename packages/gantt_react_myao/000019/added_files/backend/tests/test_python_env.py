"""
Python 実行環境（backend/.venv）の用意と起動スクリプトの約束を確かめるテスト。

仕様（CLAUDE.md「起動」）:
- Python は 3.14（Mac・会社の Windows とも 3.14.9）。サーバーは常に backend/.venv の Python で起動する
- 会社の Windows 端末には uv が無い。setup_windows.bat が pip だけで backend\\.venv を作り、
  uv.lock から書き出した requirements-lock.txt（版固定）を入れる。Windows の起動バッチは uv を使わない
- macOS の start_app.sh / start_dev.sh は backend/ensure_venv.sh で venv を用意してから、その Python で起動する
"""
import re
import tomllib
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = BACKEND_DIR.parent


def _normalize(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower()


def _locked_versions() -> dict[str, str]:
    """uv.lock に記録された依存パッケージ（プロジェクト自身を除く）の名前と版"""
    data = tomllib.loads((BACKEND_DIR / "uv.lock").read_text(encoding="utf-8"))
    return {
        _normalize(pkg["name"]): pkg["version"]
        for pkg in data["package"]
        if "virtual" not in pkg.get("source", {}) and "editable" not in pkg.get("source", {})
    }


def _pinned_versions() -> dict[str, str]:
    """requirements-lock.txt で == 固定されたパッケージの名前と版"""
    pinned: dict[str, str] = {}
    for line in (BACKEND_DIR / "requirements-lock.txt").read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        match = re.match(r"^([A-Za-z0-9._-]+)==([^\s;]+)", line)
        assert match, f"== で版を固定していない行があります: {line}"
        pinned[_normalize(match.group(1))] = match.group(2)
    return pinned


def _read_crlf_batch(name: str) -> str:
    """CRLF で保存されていることを確かめてから中身を返す（LF だと cmd が行を読み違える）"""
    raw = (ROOT_DIR / name).read_bytes()
    assert b"\n" not in raw.replace(b"\r\n", b""), f"{name} に LF だけの改行があります"
    return raw.decode("utf-8")


def test_requirements_lock_pins_every_package_in_uv_lock():
    assert _pinned_versions() == _locked_versions()


def test_requirements_lock_keeps_windows_only_packages():
    text = (BACKEND_DIR / "requirements-lock.txt").read_text(encoding="utf-8")
    assert re.search(r"^colorama==.*sys_platform == 'win32'", text, re.MULTILINE)


def test_python_version_is_314():
    assert (BACKEND_DIR / ".python-version").read_text(encoding="utf-8").strip() == "3.14.9"


def test_setup_windows_batch_contract():
    script = _read_crlf_batch("setup_windows.bat")

    # Python 3.14 を py ランチャー → python の順に探し、uv には頼らない
    assert script.index("py -3.14") < script.index('set "PY_CMD=python"')
    assert "sys.version_info[:2] == (3, 14)" in script
    assert not re.search(r"^\s*uv\s", script, re.MULTILINE | re.IGNORECASE)

    # backend\.venv を作り（壊れている・版が違うときは作り直す）、版固定の一覧を入れる
    assert "%PY_CMD% -m venv --clear .venv" in script
    assert '"%VENV_PY%" -m pip install -r requirements-lock.txt' in script
    assert "/nopause" in script

    labels = {line.strip()[1:].lower() for line in script.splitlines() if line.strip().startswith(":") and not line.strip().startswith("::")}
    goto_targets = {line.strip().split(":")[-1].lower() for line in script.splitlines() if "goto :" in line.lower()}
    assert goto_targets <= labels


def test_windows_start_batches_use_backend_venv_without_uv():
    for name in ("start_app.bat", "start_dev.bat"):
        script = _read_crlf_batch(name)
        assert "uv run" not in script, name
        assert r'set "PYTHON_EXE=%~dp0backend\.venv\Scripts\python.exe"' in script, name
        assert r'call "%~dp0setup_windows.bat" /nopause' in script, name
        assert '"%PYTHON_EXE%" -m uvicorn main:app' in script, name
        # 既存の .venv に Windows 認証（requests-negotiate-sspi）が無ければ、セットアップをやり直してから起動する
        assert script.index('-c "import requests_negotiate_sspi"') < script.index("-m uvicorn"), name


def test_start_app_runs_backend_in_this_window():
    # 別の窓を開かず、起動した窓の中でサーバーを動かす（窓を出さずに起動し、出力を受け取れるように）
    script = _read_crlf_batch("start_app.bat")
    assert 'start "' not in script
    assert "cmd /k" not in script
    assert '"%PYTHON_EXE%" -m uvicorn main:app --host 0.0.0.0 --port %BACKEND_PORT%' in script


def test_only_dev_scripts_watch_for_code_changes():
    # --reload は .venv を含む backend/ の .py を見張り続け、待機中も CPU を使う。普段使いの start_app には付けない
    def server_command(script: str) -> str:
        return next(line for line in script.splitlines() if "-m uvicorn main:app" in line)

    for extension, read in ((".bat", _read_crlf_batch), (".sh", lambda name: (ROOT_DIR / name).read_text(encoding="utf-8"))):
        assert "--reload" not in server_command(read(f"start_app{extension}")), extension
        assert "--reload" in server_command(read(f"start_dev{extension}")), extension


def test_windows_start_batches_kill_only_listening_processes():
    # ポート番号を含む行をすべて止めると、そのポートへつないでいるだけのプロセス
    # （ブラウザ、状態を確かめる Myao Control）まで終了してしまう
    for name in ("start_app.bat", "start_dev.bat"):
        lookups = [line for line in _read_crlf_batch(name).splitlines() if "netstat -aon" in line]
        assert lookups, name
        assert all("findstr LISTENING" in line for line in lookups), name


def test_setup_windows_verifies_windows_auth_package():
    script = _read_crlf_batch("setup_windows.bat")
    assert "from requests_negotiate_sspi import HttpNegotiateAuth; HttpNegotiateAuth()" in script
    assert script.index("HttpNegotiateAuth()") > script.index("pip install -r requirements-lock.txt")


def test_mac_start_scripts_use_backend_venv():
    for name in ("start_app.sh", "start_dev.sh"):
        script = (ROOT_DIR / name).read_text(encoding="utf-8")
        assert 'source "$ROOT_DIR/backend/ensure_venv.sh"' in script, name
        assert '"$BACKEND_PYTHON" -m uvicorn main:app' in script, name
        assert "uv run" not in script, name


def test_mac_start_scripts_kill_only_listening_processes():
    for name in ("start_app.sh", "start_dev.sh"):
        lookups = [line for line in (ROOT_DIR / name).read_text(encoding="utf-8").splitlines() if "lsof " in line]
        assert lookups, name
        assert all("-sTCP:LISTEN" in line for line in lookups), name


def test_ensure_venv_script_contract():
    script = (BACKEND_DIR / "ensure_venv.sh").read_text(encoding="utf-8")
    # uv があれば uv.lock どおりに揃え、無ければ pip で requirements-lock.txt を入れる
    assert "uv sync --frozen --inexact" in script
    assert "requirements-lock.txt" in script
    assert "-m venv --clear" in script
    assert "sys.version_info[:2] == (3, 14)" in script


def test_windows_batches_are_ascii_only():
    """.bat は ASCII だけで書く。cmd は .bat を今のコードページ（cp932）で読むため、
    UTF-8 の日本語があると行を読み違えて文字化けしたエラーを出す"""
    batches = sorted(ROOT_DIR.glob("*.bat"))
    assert batches
    for path in batches:
        bad = [no for no, line in enumerate(path.read_bytes().split(b"\n"), 1) if any(b >= 0x80 for b in line)]
        assert not bad, f"{path.name} の {bad} 行目に ASCII 以外の文字がある"
