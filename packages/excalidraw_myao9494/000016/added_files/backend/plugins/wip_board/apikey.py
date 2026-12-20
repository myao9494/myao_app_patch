"""
Redmine の API キーを、この PC の環境変数 REDMINE_API_KEY として保存する（パネルの「API キーを設定」）

- Windows: ユーザー環境変数（HKEY_CURRENT_USER\\Environment）に書き、ほかのアプリに変更を知らせる（WM_SETTINGCHANGE）。
  これから開くコマンドプロンプト・エクスプローラーから起動したサーバーに効く
- 図面の Redmine の URL があれば、キーを送ってよい Redmine として REDMINE_URL もいっしょに保存する（同期はこの URL の Redmine にだけキーを送る）
- Mac: ログインシェルの設定ファイル（zsh は ~/.zshrc、bash は ~/.bash_profile）の `export REDMINE_API_KEY=...` の行を
  書き換える（なければ末尾に足す）。ほかの行はそのまま。シンボリックリンクならリンク先に書く
- どちらも、動いているこのサーバーの環境変数にも入れるので、起動し直さなくてもすぐ使える
- Mac は環境変数にキーがないとき、設定ファイルの行を直接読む（`zsh --no_rcs` の端末・アプリから起動しても効く。read_saved_key）
- キーは英数字だけ受け付ける（Redmine の API キーは 40 文字の英数字。シェルの設定ファイルに書くので、記号を通さない）
- E2E では環境変数 WIP_APIKEY_RC_FILE で書き込み先のファイルを差し替え、本物の ~/.zshrc に触らない
"""
import os
import re
import sys
import tempfile
from collections.abc import Callable
from pathlib import Path

from .redmine_client import API_KEY_ENV, URL_ENV

RC_FILE_ENV = "WIP_APIKEY_RC_FILE"
WINDOWS_TARGET = f"ユーザー環境変数 {API_KEY_ENV}（HKEY_CURRENT_USER\\Environment）"
_KEY_PATTERN = re.compile(r"[A-Za-z0-9]{8,128}")
# Redmine の URL（キーを送ってよい Redmine）。シェルの設定ファイルに書くので、URL に使う文字だけ通す
_URL_PATTERN = re.compile(r"https?://[A-Za-z0-9.\-]+(?::[0-9]+)?(?:/[A-Za-z0-9._~%/\-]*)?")
_VALUE_PATTERNS = {API_KEY_ENV: r"[A-Za-z0-9]+", URL_ENV: _URL_PATTERN.pattern}
_COMMENTS = {
    API_KEY_ENV: "# Redmine の API キー（WIP ボードの「API キーを設定」で書き込み）",
    URL_ENV: "# API キーを送ってよい Redmine の URL（WIP ボードの「API キーを設定」で書き込み）",
}


def _export_line(name: str) -> re.Pattern:
    return re.compile(rf"^\s*export\s+{name}=")


def _read_line(name: str) -> re.Pattern:
    return re.compile(rf"""^\s*export\s+{name}=["']?({_VALUE_PATTERNS[name]})["']?\s*(?:#.*)?$""")



WindowsWriter = Callable[[str, str], None]


class ApiKeyError(Exception):
    """API キーを保存できない（メッセージはそのまま画面に出す）"""


def current_platform() -> str:
    return sys.platform


def validate(api_key: str) -> str:
    value = api_key.strip()
    if not _KEY_PATTERN.fullmatch(value):
        raise ApiKeyError(
            "API キーは英数字 8〜128 文字です。Redmine の「個人設定」→「API アクセスキー」の「表示」で出る値を貼り付けてください"
        )
    return value


def validate_url(url: str) -> str:
    value = url.strip().rstrip("/")
    if not _URL_PATTERN.fullmatch(value):
        raise ApiKeyError("Redmine の URL は http:// か https:// で始まる URL にしてください（空白や記号は使えません）")
    return value


def _rc_file(home: Path | None, shell: str | None) -> Path:
    override = os.environ.get(RC_FILE_ENV, "").strip()
    if override:
        return Path(override)
    home = home or Path.home()
    shell_name = Path(shell if shell is not None else os.environ.get("SHELL", "")).name
    return home / (".bash_profile" if shell_name == "bash" else ".zshrc")


def storage_of(platform: str | None = None, home: Path | None = None, shell: str | None = None) -> dict:
    """保存先の説明（画面に出す）。platform は windows / mac / other"""
    platform = platform or current_platform()
    if platform == "win32":
        return {"platform": "windows", "target": WINDOWS_TARGET}
    if platform == "darwin":
        return {"platform": "mac", "target": str(_rc_file(home, shell))}
    return {"platform": "other", "target": None}


def read_saved_key(platform: str | None = None, home: Path | None = None, shell: str | None = None) -> str | None:
    """Mac で、環境変数にキーがないとき保存先のシェルの設定ファイルから読む。

    `zsh --no_rcs` の端末やアプリから起動したサーバーは .zshrc を読み込まないので、保存したキーが環境変数に入らない。
    環境変数は書き換えない（読むだけ）。Windows はユーザー環境変数が起動時に入るので読まない
    """
    return read_saved_value(API_KEY_ENV, platform, home, shell)


def read_saved_value(name: str, platform: str | None = None, home: Path | None = None, shell: str | None = None) -> str | None:
    """read_saved_key と同じ読み方で、REDMINE_API_KEY・REDMINE_URL を読む"""
    if (platform or current_platform()) != "darwin":
        return None
    try:
        path = _rc_file(home, shell)
        real = path.resolve() if path.is_symlink() else path
        text = real.read_text(encoding="utf-8")
    except OSError:
        return None
    found = None
    pattern = _read_line(name)
    for line in text.splitlines():  # 最後の行が勝つ（シェルが上から順に読むのと同じ）
        match = pattern.match(line)
        if match:
            found = match.group(1)
    return found


def _replace_export(old: str, name: str, value: str) -> str:
    line = f'export {name}="{value}"'
    lines = old.splitlines()
    pattern = _export_line(name)
    found = [i for i, text in enumerate(lines) if pattern.match(text)]
    if found:
        lines[found[0]] = line
        lines = [text for i, text in enumerate(lines) if i not in found[1:]]
        return "\n".join(lines) + "\n"
    return old + ("" if not old or old.endswith("\n") else "\n") + f"{_COMMENTS[name]}\n{line}\n"


def _write_rc(path: Path, values: dict[str, str]) -> None:
    real = path.resolve() if path.is_symlink() else path
    old = real.read_text(encoding="utf-8") if real.exists() else ""
    new = old
    for name, value in values.items():
        new = _replace_export(new, name, value)
    real.parent.mkdir(parents=True, exist_ok=True)
    mode = real.stat().st_mode & 0o777 if real.exists() else 0o600
    fd, tmp = tempfile.mkstemp(dir=real.parent, prefix=f".{real.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as file:
            file.write(new)
        os.chmod(tmp, mode)
        os.replace(tmp, real)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def _write_windows_user_env(name: str, value: str) -> None:
    import ctypes
    import winreg  # Windows だけにある

    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment", 0, winreg.KEY_SET_VALUE) as key:
        winreg.SetValueEx(key, name, 0, winreg.REG_SZ, value)
    # 開いているエクスプローラーなどに「環境変数が変わった」と知らせる（届かなくても保存はできている）
    HWND_BROADCAST, WM_SETTINGCHANGE, SMTO_ABORTIFHUNG = 0xFFFF, 0x001A, 0x0002
    result = ctypes.c_size_t()
    try:
        ctypes.windll.user32.SendMessageTimeoutW(
            HWND_BROADCAST, WM_SETTINGCHANGE, 0, "Environment", SMTO_ABORTIFHUNG, 5000, ctypes.byref(result)
        )
    except OSError:
        pass


def save_api_key(
    api_key: str,
    url: str | None = None,
    platform: str | None = None,
    home: Path | None = None,
    shell: str | None = None,
    windows_writer: WindowsWriter | None = None,
) -> str:
    """API キー（と、あれば送ってよい Redmine の URL）を保存して、保存先の説明を返す。動いているサーバーの環境変数は呼ぶ側が変える"""
    values = {API_KEY_ENV: validate(api_key)}
    if url is not None:
        values[URL_ENV] = validate_url(url)
    platform = platform or current_platform()
    if platform == "win32":
        try:
            for name, value in values.items():
                (windows_writer or _write_windows_user_env)(name, value)
        except OSError as exc:
            raise ApiKeyError(f"ユーザー環境変数に書けませんでした（{exc}）") from exc
        return WINDOWS_TARGET
    if platform == "darwin":
        path = _rc_file(home, shell)
        try:
            _write_rc(path, values)
        except OSError as exc:
            raise ApiKeyError(f"{path} に書けませんでした（{exc}）") from exc
        return str(path)
    raise ApiKeyError(f"この OS（{platform}）では保存できません。環境変数 {API_KEY_ENV}・{URL_ENV} を手で設定してください")
