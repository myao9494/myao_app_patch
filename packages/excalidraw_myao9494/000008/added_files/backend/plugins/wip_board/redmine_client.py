"""
Redmine REST API の呼び出し

依存を増やさない（会社 PC の版固定の lock を崩さない）ため、標準ライブラリ urllib だけで書く。
社内プロキシは環境変数 HTTP_PROXY / HTTPS_PROXY を urllib がそのまま使う。
テストでは transport を差し替えて、本物の Redmine につながずに試す。
"""
import json
import os
import urllib.error
import urllib.request
from collections.abc import Callable, Iterator
from urllib.parse import urlencode

# (url, headers, method, 本文) → (HTTP ステータス, 本文)。GET のときは method と本文を省く
Transport = Callable[..., tuple[int, bytes]]

API_KEY_ENV = "REDMINE_API_KEY"
PAGE_SIZE = 100
TIMEOUT_SECONDS = 20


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


def urllib_transport(url: str, headers: dict, method: str = "GET", data: bytes | None = None) -> tuple[int, bytes]:
    request = urllib.request.Request(url, headers=headers, method=method, data=data)
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read()
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        reason = getattr(exc, "reason", exc)
        raise RedmineError(f"Redmine につながりません（{reason}）。URL・ネットワーク・プロキシを確認してください") from exc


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


class RedmineClient:
    def __init__(self, base_url: str, api_key: str, transport: Transport | None = None):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.transport = transport or urllib_transport

    def issue_url(self, issue_id: int) -> str:
        return f"{self.base_url}/issues/{issue_id}"

    def _request(self, method: str, path: str, params: dict | None = None, payload: dict | None = None) -> dict:
        url = self.base_url + path + (f"?{urlencode(params)}" if params else "")
        headers = {"X-Redmine-API-Key": self.api_key, "Accept": "application/json"}
        if payload is None and method == "GET":
            status, body = self.transport(url, headers)
        elif payload is None:
            status, body = self.transport(url, headers, method, None)
        else:
            headers["Content-Type"] = "application/json"
            status, body = self.transport(url, headers, method, json.dumps(payload).encode("utf-8"))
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

    def issues_by_ids(self, ids: list[int]) -> list[dict]:
        """ID を指定してチケットを取る（完了しているものも含む）。"""
        found: list[dict] = []
        unique = sorted(set(ids))
        for start in range(0, len(unique), PAGE_SIZE):
            chunk = unique[start:start + PAGE_SIZE]
            data = self.get("/issues.json", {
                "issue_id": ",".join(str(i) for i in chunk), "status_id": "*", "limit": PAGE_SIZE, "sort": "id",
            })
            found.extend(data.get("issues", []))
        return sorted(found, key=lambda issue: issue["id"])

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
