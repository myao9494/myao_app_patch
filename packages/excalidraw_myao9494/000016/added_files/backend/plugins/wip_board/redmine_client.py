"""
Redmine REST API の呼び出し

ふだんは標準ライブラリ urllib だけで書く。社内プロキシは環境変数 HTTP_PROXY / HTTPS_PROXY を urllib がそのまま使う。
テストでは transport を差し替えて、本物の Redmine につながずに試す。

【Windows 認証（NTLM）】社内の Redmine は Windows 認証で守られていて、API キーだけでは 401（WWW-Authenticate: NTLM）に
なる。Windows では requests-negotiate-sspi の HttpNegotiateAuth()（引数なしで、いまログインしている Windows の
アカウントを使う）をいっしょに送る（negotiate_transport。requests で通信する。requests も環境変数のプロキシを使う）。
このパッケージは Windows 専用（requirements.txt で sys_platform == "win32" のときだけ入る）。import できない Mac では
今まで通り urllib で API キーだけを送る。HttpNegotiateAuth は Redmine が 401 で Windows 認証を求めたときだけ働く。

【サーバー証明書】この PC の環境変数 REDMINE_VERIFY_SSL を 0 / false / no / off にすると、証明書を確かめない
（社内の証明書で失敗するとき用。既定は確かめる）。WIP ボードの設定ファイルができる前（初期設定・API キーの確認）にも
効くよう、API キーと同じく PC ごとの環境変数にしている。Windows 認証の通信（requests）で確かめるときは、urllib と同じく
Windows の証明書ストア（社内の CA）も信頼する（windows_ca.py。requests は certifi しか見ないため）。verify はリクエストごとに渡す
（Session に入れるだけだと、環境変数 REQUESTS_CA_BUNDLE に上書きされるため）。
"""
import json
import logging
import os
import re
import ssl
import sys
import threading
import urllib.error
import urllib.request
from collections.abc import Callable, Iterable, Iterator
from typing import Any
from urllib.parse import urlencode, urlsplit

import time

from . import timing, windows_ca

logger = logging.getLogger(__name__)

# Windows 専用（pywin32 が要る）。入っていなければ Windows 認証は使わない。
# Windows で読み込めなかったとき（pywin32 の DLL が読めないなど）は、理由を控えて起動時に警告し、401 の説明にも出す
SSPI_IMPORT_ERROR: str | None = None
try:
    from requests_negotiate_sspi import HttpNegotiateAuth as _HttpNegotiateAuth
except Exception as _exc:  # noqa: BLE001  Mac・Linux では ImportError。Windows の DLL の失敗も逃さない
    _HttpNegotiateAuth = None
    SSPI_IMPORT_ERROR = f"{type(_exc).__name__}: {_exc}"
    if sys.platform == "win32":
        logger.warning("Redmine の Windows 認証（requests-negotiate-sspi）を読み込めません: %s", SSPI_IMPORT_ERROR)

# (url, headers, method, 本文) → (HTTP ステータス, 本文)。GET のときは method と本文を省く
Transport = Callable[..., tuple[int, bytes]]

API_KEY_ENV = "REDMINE_API_KEY"
# API キーを送ってよい Redmine の URL（各 PC の環境変数。共有の .wip.json の URL がこれと違えば同期しない）
URL_ENV = "REDMINE_URL"
VERIFY_SSL_ENV = "REDMINE_VERIFY_SSL"
PAGE_SIZE = 100
TIMEOUT_SECONDS = 20
_FALSE_WORDS = frozenset({"0", "false", "no", "off"})

# Windows 認証（HttpNegotiateAuth）を作る関数。import できなければ None（テストで差し替える）
negotiate_auth_factory: Callable[[], Any] | None = _HttpNegotiateAuth

WINDOWS_AUTH_MISSING = (
    "Redmine が Windows 認証（NTLM）を求めています（401）。この PC に requests-negotiate-sspi が入っていません。"
    "setup_windows.bat を実行し直してから、サーバーを起動し直してください"
)
WINDOWS_AUTH_FAILED = (
    "Redmine の Windows 認証に失敗しました（401）。この Windows のアカウントで、ブラウザーから Redmine を開けるか確かめてください"
)


class RedmineError(Exception):
    """Redmine とのやり取りの失敗（メッセージはそのまま画面に出す）"""

    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


def api_key_from_env() -> str | None:
    """各 PC の環境変数から API キーを読む（共有フォルダや図面には置かない）。
    環境変数になければ（Mac で .zshrc を読まない端末から起動したとき）、「API キーを設定」の保存先から読む。"""
    value = os.environ.get(API_KEY_ENV, "").strip()
    if value:
        return value
    from .apikey import read_saved_key  # apikey が API_KEY_ENV をこのファイルから読むので、循環を避けて後から読み込む

    return read_saved_key()


def url_from_env() -> str | None:
    """この PC の REDMINE_URL。環境変数になければ（Mac）、「API キーを設定」の保存先から読む"""
    value = os.environ.get(URL_ENV, "").strip()
    if value:
        return value
    from .apikey import read_saved_value

    return read_saved_value(URL_ENV)


_PAGE_PATH = re.compile(r"/(projects|issues|my|login|account|users|admin|search|activity|time_entries)(/.*)?$")


def same_redmine(a: str, b: str) -> bool:
    """同じ Redmine の URL か（大文字小文字・末尾の /・Redmine の画面のパスの違いは同じとみなす）"""
    def normalize(url: str) -> str:
        text = url.strip().split("#", 1)[0].split("?", 1)[0].rstrip("/")
        text = _PAGE_PATH.sub("", text).rstrip("/")
        parts = urlsplit(text)
        return f"{parts.scheme.lower()}://{parts.netloc.lower()}{parts.path}"

    return bool(a.strip()) and normalize(a) == normalize(b)


def verify_ssl_from_env() -> bool:
    """サーバー証明書を確かめるか（環境変数 REDMINE_VERIFY_SSL が 0 / false / no / off なら確かめない）。"""
    return os.environ.get(VERIFY_SSL_ENV, "").strip().lower() not in _FALSE_WORDS


def windows_auth_available() -> bool:
    """Windows 認証（requests-negotiate-sspi）をいっしょに送れるか。"""
    return negotiate_auth_factory is not None


def _asks_windows_auth(challenges: Iterable[str]) -> bool:
    """401 の WWW-Authenticate が Windows 認証（NTLM / Negotiate）を求めているか。"""
    text = ", ".join(challenges).lower()
    return "ntlm" in text or "negotiate" in text


def _windows_auth_missing() -> str:
    if sys.platform == "win32" and SSPI_IMPORT_ERROR:
        return f"{WINDOWS_AUTH_MISSING}（読み込めない理由: {SSPI_IMPORT_ERROR}）"
    return WINDOWS_AUTH_MISSING


def _unreachable(reason: object) -> RedmineError:
    return RedmineError(f"Redmine につながりません（{reason}）。URL・ネットワーク・プロキシを確認してください")


def _unverified_context() -> ssl.SSLContext:
    """サーバー証明書を確かめない SSL の設定（REDMINE_VERIFY_SSL を外したとき）。"""
    context = ssl.create_default_context()
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE
    return context


def urllib_transport(
    url: str, headers: dict, method: str = "GET", data: bytes | None = None, *, verify: bool = True
) -> tuple[int, bytes]:
    request = urllib.request.Request(url, headers=headers, method=method, data=data)
    context = _unverified_context() if not verify and url.lower().startswith("https") else None
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS, context=context) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as exc:
        if exc.code == 401 and _asks_windows_auth(exc.headers.get_all("WWW-Authenticate") or []):
            raise RedmineError(_windows_auth_missing()) from exc
        return exc.code, exc.read()
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise _unreachable(getattr(exc, "reason", exc)) from exc


def negotiate_transport(verify: bool = True, session: Any = None) -> Transport:
    """Windows 認証（HttpNegotiateAuth）をいっしょに送る transport（requests で通信する）。"""
    if session is None:
        import requests  # requests-negotiate-sspi が入っていれば、いっしょに入っている

        session = requests.Session()
    session.auth = negotiate_auth_factory()
    # 確かめるときは、certifi に Windows の証明書ストア（社内の CA）を足したファイル（Windows 以外は certifi だけ）
    verify_value: bool | str = (windows_ca.system_bundle("wip-redmine") or True) if verify else False
    session.verify = verify_value
    if not verify:
        try:  # 証明書を確かめないときの警告（InsecureRequestWarning）を毎回出さない
            import urllib3

            urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
        except ImportError:
            pass

    # Session は同時に使わない（Windows 認証の途中の状態を持つ。Redmine にも並列で送らない）
    lock = threading.Lock()

    def transport(url: str, headers: dict, method: str = "GET", data: bytes | None = None) -> tuple[int, bytes]:
        with lock:
            return _send(url, headers, method, data)

    def _send(url: str, headers: dict, method: str, data: bytes | None) -> tuple[int, bytes]:
        try:
            response = session.request(method, url, headers=headers, data=data, timeout=TIMEOUT_SECONDS, verify=verify_value)
        except OSError as exc:  # requests.RequestException は OSError の仲間
            raise _unreachable(exc) from exc
        # Windows 認証で 401 → 認証して送り直した回数（requests-negotiate-sspi は送り直す前の応答を history に残す）
        timing.note_auth_rounds(len(getattr(response, "history", None) or []))
        if response.status_code == 401 and _asks_windows_auth([response.headers.get("WWW-Authenticate", "")]):
            raise RedmineError(WINDOWS_AUTH_FAILED)
        return response.status_code, response.content

    return transport


def default_transport(verify: bool | None = None) -> Transport:
    """通信の方法を選ぶ。Windows 認証を送れれば requests、送れなければ urllib。verify を省くと環境変数で決める。"""
    verify = verify_ssl_from_env() if verify is None else verify
    if windows_auth_available():
        return negotiate_transport(verify)

    def transport(url: str, headers: dict, method: str = "GET", data: bytes | None = None) -> tuple[int, bytes]:
        return urllib_transport(url, headers, method, data, verify=verify)

    return transport


def _error_message(status: int, path: str, body: bytes = b"") -> str:
    if status == 401:
        return "Redmine に API キーを受け付けてもらえません（401）。環境変数 REDMINE_API_KEY の値を確認してください"
    if status == 403:
        return "Redmine に拒否されました（403）。権限がないか、REST API が無効です（管理 → 設定 → API）"
    if status == 404:
        return f"Redmine で見つかりません（404）: {path}。プロジェクトの識別子や URL を確認してください"
    if status == 422:
        try:
            reasons = "、".join(json.loads(body.decode("utf-8")).get("errors", []))
        except (UnicodeDecodeError, ValueError, AttributeError):
            reasons = ""
        return f"Redmine に受け付けてもらえません（422）: {reasons or path}"
    return f"Redmine がエラーを返しました（{status}）: {path}"


# サーバーが動いている間、通信の部品（Windows 認証では requests.Session）を使い回す。
# API の呼び出しごとに作り直すと、そのたびに接続と Windows 認証（401 → 認証して送り直し）からやり直すため
_SHARED_TRANSPORTS: dict[tuple[bool, bool], Transport] = {}
_SHARED_LOCK = threading.Lock()


def shared_transport() -> Transport:
    """証明書を確かめるか（環境変数）と Windows 認証の有無ごとに 1 つの transport"""
    key = (verify_ssl_from_env(), windows_auth_available())
    with _SHARED_LOCK:
        if key not in _SHARED_TRANSPORTS:
            _SHARED_TRANSPORTS[key] = default_transport(key[0])
        return _SHARED_TRANSPORTS[key]


def reset_shared_transport() -> None:
    with _SHARED_LOCK:
        _SHARED_TRANSPORTS.clear()


class RedmineClient:
    def __init__(self, base_url: str, api_key: str, transport: Transport | None = None):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.transport = transport or shared_transport()

    def issue_url(self, issue_id: int) -> str:
        return f"{self.base_url}/issues/{issue_id}"

    def _request(self, method: str, path: str, params: dict | None = None, payload: dict | None = None) -> dict:
        url = self.base_url + path + (f"?{urlencode(params)}" if params else "")
        headers = {"X-Redmine-API-Key": self.api_key, "Accept": "application/json"}
        started = time.perf_counter()
        try:
            if payload is None and method == "GET":
                status, body = self.transport(url, headers)
            elif payload is None:
                status, body = self.transport(url, headers, method, None)
            else:
                headers["Content-Type"] = "application/json"
                status, body = self.transport(url, headers, method, json.dumps(payload).encode("utf-8"))
        except RedmineError:
            # URL と秒数だけを書く（API キーはヘッダーなので url に入らない）
            timing.record_request(method, url, "つながらない", time.perf_counter() - started, None)
            raise
        timing.record_request(method, url, status, time.perf_counter() - started, len(body))
        if status >= 400:
            raise RedmineError(_error_message(status, path, body), status)
        if method != "GET" and not body.strip():
            return {}
        try:
            return json.loads(body.decode("utf-8") or "{}")
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise RedmineError(
                "Redmine の応答が JSON ではありません。URL が正しいか、Redmine の前に別のログイン画面（SSO など）がないか確認してください",
                status,
            ) from exc

    def get(self, path: str, params: dict | None = None) -> dict:
        return self._request("GET", path, params)

    def put(self, path: str, payload: dict) -> dict:
        return self._request("PUT", path, payload=payload)

    def post(self, path: str, payload: dict) -> dict:
        return self._request("POST", path, payload=payload)

    def delete(self, path: str) -> dict:
        return self._request("DELETE", path)

    def issues_by_ids(self, ids: list[int], updated_since: str | None = None) -> list[dict]:
        """ID を指定してチケットを取る（完了しているものも含む）。updated_since があれば、その日時以降に更新されたものだけ。"""
        found: list[dict] = []
        unique = sorted(set(ids))
        for start in range(0, len(unique), PAGE_SIZE):
            chunk = unique[start:start + PAGE_SIZE]
            params = {"issue_id": ",".join(str(i) for i in chunk), "status_id": "*", "limit": PAGE_SIZE, "sort": "id"}
            if updated_since:
                params["updated_on"] = f">={updated_since}"
            found.extend(self.get("/issues.json", params).get("issues", []))
        return sorted(found, key=lambda issue: issue["id"])

    def latest_updated_on(self, project: str) -> str | None:
        """プロジェクトでいちばん最近に更新されたチケットの更新日時（Redmine の時計。軽い: 1 件だけ返す）"""
        data = self.get("/issues.json", {"project_id": project, "status_id": "*", "sort": "updated_on:desc", "limit": 1})
        issues = data.get("issues", [])
        return issues[0].get("updated_on") if issues else None

    def iter_issues_updated_since(self, project: str, since: str) -> Iterator[dict]:
        """プロジェクトのチケットのうち、since 以降に更新されたもの（完了も含む）。ページをたどる。"""
        offset = 0
        while True:
            data = self.get("/issues.json", {
                "project_id": project, "status_id": "*", "updated_on": f">={since}",
                "limit": PAGE_SIZE, "offset": offset, "sort": "id",
            })
            issues = data.get("issues", [])
            yield from issues
            offset += len(issues)
            if not issues or offset >= int(data.get("total_count", 0)):
                return

    def iter_open_issues(self, project: str) -> Iterator[dict]:
        """プロジェクトの未完了チケットを、ページをたどってすべて返す。"""
        offset = 0
        while True:
            data = self.get("/issues.json", {
                "project_id": project, "status_id": "open", "limit": PAGE_SIZE, "offset": offset, "sort": "id",
            })
            issues = data.get("issues", [])
            yield from issues
            offset += len(issues)
            if not issues or offset >= int(data.get("total_count", 0)):
                return

    def iter_open_descendants(self, issue_id: int) -> Iterator[dict]:
        """チケットの未完了の子・孫…（何段下まででも）を、ページをたどってすべて返す（parent_id=~ID）。"""
        offset = 0
        while True:
            data = self.get("/issues.json", {
                "parent_id": f"~{issue_id}", "status_id": "open", "limit": PAGE_SIZE, "offset": offset, "sort": "id",
            })
            issues = data.get("issues", [])
            yield from issues
            offset += len(issues)
            if not issues or offset >= int(data.get("total_count", 0)):
                return
