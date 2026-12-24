"""
Redmine との連携（設定・チケットの登録・つなぐ・同期）。

【設定】app_settings の key = "redmine" に JSON で持つ（URL・API キー・使うプロジェクト・既定のトラッカー・
自動の確認の間隔）。API キーは画面には返さない（has_api_key だけ返す）。

【登録】タスク1件を Redmine のチケットにする（register_task）。
- いちばん近い「登録済みの祖先」（主の親をたどる）があれば、そのチケットの子にし、プロジェクトもその祖先に合わせる。
  無ければ、指定したプロジェクトの最上位に作る。
- 工程（工程行の子）は登録しない。工程は工程行のチケットの説明に、チェックボックスの一覧として入る。
- 担当者は自分（API キーの持ち主）、トラッカーは設定の既定（未設定なら Redmine のプロジェクトの既定）。
- まとめて登録（register_tree）は、タスクとその子孫（主の親子をたどる。工程は除く）を親から順に登録する。

【同期】compute_diff で、つながっているチケットと項目ごとに比べる。比べる項目（app の値 / Redmine の値）:
- subject: タスク名 / 題名
- start_date / due_date: 開始日 / 開始日、終了日の前日（終了日は最終日の翌日で持つため）/ 期日
- progress: 進捗（％。工程行は完了した工程の割合）/ 進捗率（終了のステータスなら 100）
- memo: memo / 説明から工程の一覧を除いた部分
- step:{工程のタスクID}（工程行だけ。工程ごとに1項目）: 工程の完了 / 説明の工程の一覧のチェック
  工程ごとに比べるので、アプリと Redmine で別々の工程を完了にしても、それぞれ取り込む・送るができる。
前回そろえたときの値（snapshot）と比べて、変わった側を見分ける（app だけ・Redmine だけ・両方＝競合）。
今そろっていない値でも、前回「このままにする」を選んだ（snapshot と同じ）なら出さない。
apply_changes で、項目ごとに「取り込む（Redmine → app）」「送る（app → Redmine）」「このままにする」を行い、
そのあとの両方の値を snapshot に控える。

【自分のチケットの取り込み】API キーの本人（/users/current）が担当のチケット（assigned_to_id=me。既定は未完了だけ、
include_closed で終了したものも）を一覧にし（list_my_issues）、選んだものをタスクにしてつなぐ（import_my_issues）。
タスクは最上位のプロジェクト「Redmine の自分のチケット」（app_settings の key = "redmine_my_issues" に ID を持つ。
消されていたら作り直す）の下に置き、題名・開始日・期日・進捗・memo（説明）を写して、そのときの両方の値を
snapshot に控える。あとは登録したタスクと同じく「Redmine 同期」で項目ごとに取り込む・送るを選ぶ。
すでにどれかのタスクとつながっているチケットは取り込まない（二重にしない）。

【親チケット】アプリでいちばん近い登録済みの祖先（主の親をたどる）があれば、そのチケットを親チケットとして
比べる（項目 parent）。ガントでタスクを移すと「アプリで変更」になり、送ると parent_issue_id を変える。
祖先のチケットが別のプロジェクトなら、プロジェクトも祖先のものに移す（Redmine は既定では別のプロジェクトの
親を受け付けない）。登録済みの祖先が無いときは比べない（Redmine の親はそのまま。外しもしない）。
Redmine で親を変えても、ガントのタスクは動かさない（取り込めない。「このままにする」は選べる）。

【ステータス】チケットを読んだとき（登録・つなぐ・取り込み・同期の比較と適用）に、ステータスの名前を
redmine_issues.status_name に控え、GET /api/tasks の redmine_issues でガントに渡す。

【認証】API キーはヘッダー（X-Redmine-API-Key）で送る。社内の Redmine が Windows 認証（NTLM / Negotiate）で
守られていると、API キーだけでは 401（WWW-Authenticate: NTLM）になる。そこで Windows では
requests-negotiate-sspi の HttpNegotiateAuth()（引数なしで、いまログインしている Windows のアカウントを使う）を
いっしょに送る（NegotiateTransport が httpx の通信を requests に渡す）。このパッケージは Windows 専用なので、
入っていない（import できない）Mac などでは、今まで通り httpx だけで API キーを送る。
HttpNegotiateAuth は Redmine が 401 で Windows 認証を求めたときだけ働くので、Windows 認証の無い Redmine にも害はない。
【証明書】設定の verify_ssl（既定は True）を False にすると、サーバー証明書を確かめない（社内の証明書で失敗するとき用）。
Windows 認証の通信（requests）では、確かめるときは certifi に Windows の証明書ストア（社内の CA）を足して確かめ
（services/windows_ca.py）、verify はリクエストごとに渡す（環境変数 REQUESTS_CA_BUNDLE に上書きされないように）。
"""
from __future__ import annotations

import json
import os
import logging
import re
import sys
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any, Callable, Iterable

import httpx

logger = logging.getLogger(__name__)

# Windows 専用（pywin32 が要る）。入っていなければ Windows 認証は使わない。
# Windows で読み込めなかったとき（pywin32 の DLL が読めないなど）は、理由を控えて起動時に警告し、401 の説明にも出す
_SSPI_IMPORT_ERROR: str | None = None
try:
    from requests_negotiate_sspi import HttpNegotiateAuth as _HttpNegotiateAuth
except Exception as _exc:  # noqa: BLE001  Mac・Linux では ImportError。Windows の DLL の失敗も逃さない
    _HttpNegotiateAuth = None
    _SSPI_IMPORT_ERROR = f"{type(_exc).__name__}: {_exc}"
    if sys.platform == "win32":
        logger.warning("Redmine の Windows 認証（requests-negotiate-sspi）を読み込めません: %s", _SSPI_IMPORT_ERROR)
from sqlalchemy.orm import Session

from models import AppSetting
from models import RedmineIssue as RedmineIssueModel
from models import Task as TaskModel
from models import TaskOccurrence as OccurrenceModel
from services import occurrences as occurrence_service
from services import process_schedule, windows_ca
from services.process_rows import PROCESS_ROW_KIND, is_done, is_process_row, ordered_steps
from services.task_text import NEW_TASK_PROGRESS, calculate_duration, now_string, sanitize_task_text, strip_leading_noise

SETTINGS_KEY = "redmine"
# 取り込んだ自分のチケットを置くプロジェクト（タスクの ID）を持つ app_settings の key
MY_ISSUES_KEY = "redmine_my_issues"
MY_ISSUES_PARENT_TEXT = "Redmine の自分のチケット"
DEFAULT_AUTO_CHECK_MINUTES = 10
REQUEST_TIMEOUT_SECONDS = 20.0
# 1回の一覧の取得で読むチケットの数（Redmine の limit の上限）
ISSUES_PAGE_SIZE = 100

# 説明に入れる工程の一覧の見出し。Markdown でも Textile でもただの文字として出る書き方にしてある
STEP_SECTION_TITLE = "【工程（ガントチャートと同期）】"
# 工程の1行。「* [x] 設計（〜2026-12-01） [g101]」。[g{工程のタスクID}] で工程と結び付ける。
# 印は「<!-- g101 -->」（Markdown のコメント。CommonMark / Markdown の Redmine では画面に出ない）でもよい
_STEP_LINE_RE = re.compile(r"^\s*[-*+]\s+\[([ xX])\]\s+(.*?)\s*(?:\[g(\d+)\]|<!--\s*g(\d+)\s*-->)\s*$")
# 工程の印の書き方（設定の step_marker）
MARKER_BRACKET = "bracket"  # [g101]。どの書式でも同じに見える
MARKER_COMMENT = "comment"  # <!-- g101 -->。CommonMark / Markdown なら隠れる（Textile ではそのまま出る）
MARKERS = (MARKER_BRACKET, MARKER_COMMENT)
# 同期の画面に出す、Redmine の新しいコメントの数（チケットごと）
MAX_COMMENTS = 3

FIELD_LABELS = {
    "subject": "タスク名",
    "start_date": "開始日",
    "due_date": "期日",
    "progress": "進捗",
    "memo": "memo（説明）",
}
FIELDS = tuple(FIELD_LABELS)
# 工程ごとの項目の名前（step:{工程のタスクID}）
STEP_FIELD_PREFIX = "step:"


def step_field(step_id: int | str) -> str:
    return f"{STEP_FIELD_PREFIX}{step_id}"


def is_step_field(name: str) -> bool:
    return name.startswith(STEP_FIELD_PREFIX)
# 子を持つチケットでは、Redmine が子から計算することがある項目（既定の設定「子チケットから算出」）
DERIVED_FIELDS = frozenset({"start_date", "due_date", "progress"})
FIRST_TIME_NOTE = "つないだばかりのチケットです。どちらに合わせるか選んでください"
DERIVED_NOTE = "親チケット: Redmine は子チケットから計算することがあるので、Redmine 側の変化は出しません"
# 親チケット（いちばん近い登録済みの祖先のチケット）。比べるのは、アプリで登録済みの祖先があるときだけ
PARENT_FIELD = "parent"
PARENT_LABEL = "親チケット"
PARENT_NO_SNAPSHOT_NOTE = "前回の親チケットを控えていない（この機能より前に登録した）ので、どちらで変わったか分かりません。選んでください"
PARENT_NO_PULL_NOTE = "親チケットは送るだけです（Redmine の親に合わせてガントでタスクを移すことはしない）"

# テストで Redmine の代わりの応答を返すためのトランスポート（httpx.MockTransport）
_transport: httpx.BaseTransport | None = None


def set_transport(transport: httpx.BaseTransport | None) -> None:
    """Redmine への通信の行き先を差し替える（テスト用）。None で元に戻す。"""
    global _transport
    _transport = transport


# Windows 認証（HttpNegotiateAuth）を作る関数。import できなければ None（テストで差し替える）
_negotiate_auth_factory: Callable[[], Any] | None = _HttpNegotiateAuth


def windows_auth_available() -> bool:
    """Windows 認証（requests-negotiate-sspi）をいっしょに送れるか。"""
    return _negotiate_auth_factory is not None


def _new_requests_session() -> Any:
    """requests の Session を作る（Windows 認証を使うときだけ呼ぶ。テストで差し替える）。"""
    import requests  # requests-negotiate-sspi が入っていれば、いっしょに入っている

    return requests.Session()


# requests に渡さない（requests が自分で付ける・付け直す）ヘッダー。
# accept-encoding は、httpx が解凍できて requests が解凍できない形式（zstd など）を名乗らないよう、requests に任せる
_HOP_HEADERS = frozenset({"host", "content-length", "connection", "transfer-encoding", "accept-encoding"})
# requests が中身を解凍して返すので、httpx の応答には付けないヘッダー
_DECODED_HEADERS = frozenset({"content-encoding", "content-length", "transfer-encoding"})


class NegotiateTransport(httpx.BaseTransport):
    """
    httpx の通信を requests に渡し、Windows 認証（HttpNegotiateAuth）をいっしょに送るトランスポート。
    401 で Windows 認証を求められたら、HttpNegotiateAuth が同じ接続で認証して送り直す。
    """

    def __init__(self, auth: Any, verify: bool = True, session: Any = None):
        self._session = session if session is not None else _new_requests_session()
        self._session.auth = auth
        # 確かめるときは、certifi に Windows の証明書ストア（社内の CA）を足したファイル（Windows 以外は certifi だけ）
        self._verify: bool | str = (windows_ca.system_bundle("gantt-redmine") or True) if verify else False
        self._session.verify = self._verify
        if not verify:
            _quiet_insecure_warning()

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        timeout = request.extensions.get("timeout") or {}
        headers = {key: value for key, value in request.headers.items() if key.lower() not in _HOP_HEADERS}
        try:
            response = self._session.request(
                request.method,
                str(request.url),
                headers=headers,
                data=request.read() or None,
                timeout=(timeout.get("connect") or REQUEST_TIMEOUT_SECONDS, timeout.get("read") or REQUEST_TIMEOUT_SECONDS),
                allow_redirects=False,
                # リクエストごとに渡す（Session の verify は、環境変数 REQUESTS_CA_BUNDLE があると上書きされるため）
                verify=self._verify,
            )
        except OSError as exc:  # requests.RequestException は OSError の仲間
            raise httpx.ConnectError(str(exc), request=request) from exc
        return httpx.Response(
            response.status_code,
            headers=[(key, value) for key, value in response.headers.items() if key.lower() not in _DECODED_HEADERS],
            content=response.content,
            request=request,
        )

    def close(self) -> None:
        self._session.close()


def _quiet_insecure_warning() -> None:
    """証明書を確かめないときの警告（InsecureRequestWarning）を、通信のたびに出さない。"""
    try:
        import urllib3

        urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
    except ImportError:
        pass


class RedmineError(Exception):
    """Redmine とのやり取りの失敗。status は API の応答のステータスにする。"""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


# --- 設定 ---

# ブラウザーで開いている Redmine の画面の URL を貼られたら、Redmine のトップの URL にする
_PAGE_PATH_RE = re.compile(r"/(projects|issues|my|login|account|users|admin|search|activity|time_entries)(/.*)?$")


def normalize_url(url: str) -> str:
    """
    Redmine の URL を、トップ（サブディレクトリに置いたならそこ）にそろえる。
    例: https://example.com/redmine/projects/alpha/issues?x=1 → https://example.com/redmine
    """
    text = url.strip().split("#", 1)[0].split("?", 1)[0].rstrip("/")
    return _PAGE_PATH_RE.sub("", text).rstrip("/")


# 同期の対象にするトラッカー（名前）の既定。プロジェクトを登録するときのトラッカー
DEFAULT_SYNC_TRACKERS = ("タスク", "ユニット")
PROJECT_KIND = 2  # タスクの種別: プロジェクト
UNIT_TRACKER_NAME = "ユニット"


def clean_tracker_names(names: Iterable[Any]) -> list[str]:
    """トラッカー名の一覧（空白を除き、空と重なりを取り除く。順は保つ）"""
    return list(dict.fromkeys(name.strip() for name in names if isinstance(name, str) and name.strip()))


@dataclass
class Settings:
    url: str = ""
    api_key: str = ""
    projects: list[dict] = field(default_factory=list)  # [{"id", "identifier", "name"}]
    tracker_id: int | None = None
    auto_check_minutes: int = DEFAULT_AUTO_CHECK_MINUTES
    # アプリで完了（進捗100%）にしたものを送るとき、チケットをこのステータスにする（None なら変えない）
    closed_status_id: int | None = None
    # 説明の工程の行に付ける印の書き方
    step_marker: str = MARKER_BRACKET
    # サーバー証明書を確かめるか（社内の証明書で失敗するなら False）
    verify_ssl: bool = True
    # 同期の対象にするトラッカー（名前）。「自分のチケット」の一覧に出すもの。空ならすべて
    sync_trackers: list[str] = field(default_factory=lambda: list(DEFAULT_SYNC_TRACKERS))
    # API キーを入れたときの URL。URL を画面で変えたら、キーを入れ直すまで（環境変数のキーも）使わない。
    # None は前の版で保存した設定（確かめた URL を持たない）で、そのまま使う
    key_url: str | None = None
    # 画面で URL を変えたら、環境変数 REDMINE_API_KEY（前の Redmine 用）は使わない（REDMINE_URL も環境変数なら使う）
    ignore_env_key: bool = False

    @property
    def key_matches_url(self) -> bool:
        return self.key_url is None or normalize_url(self.key_url) == normalize_url(self.url)

    @property
    def base_url(self) -> str:
        return self.url.strip().rstrip("/")

    @property
    def configured(self) -> bool:
        return bool(self.base_url and self.api_key)

    def issue_url(self, issue_id: int) -> str:
        return f"{self.base_url}/issues/{issue_id}"


# excalidraw の WIP ボードと同じ環境変数。あれば保存した設定より優先する（空なら保存した設定を使う）
URL_ENV = "REDMINE_URL"
API_KEY_ENV = "REDMINE_API_KEY"
VERIFY_SSL_ENV = "REDMINE_VERIFY_SSL"
_FALSE_WORDS = {"0", "false", "no", "off"}


def _env(name: str) -> str:
    return os.environ.get(name, "").strip()


def env_api_key_used(stored: Settings) -> bool:
    """環境変数 REDMINE_API_KEY を使うか（保存した設定 stored を見て決める）"""
    if not _env(API_KEY_ENV):
        return False
    if _env(URL_ENV):
        return True
    return stored.key_matches_url and not stored.ignore_env_key


def env_overrides(stored: Settings | None = None) -> dict[str, bool]:
    """どの項目を環境変数から読んでいるか（画面に出す）。stored は保存した設定"""
    api_key = env_api_key_used(stored) if stored is not None else bool(_env(API_KEY_ENV))
    return {"url": bool(_env(URL_ENV)), "api_key": api_key, "verify_ssl": bool(_env(VERIFY_SSL_ENV))}


def load_settings(db: Session) -> Settings:
    """実際に使う設定（保存した設定に、環境変数 REDMINE_URL・REDMINE_API_KEY・REDMINE_VERIFY_SSL を上書きしたもの）。
    設定を変えて保存するときは load_stored_settings を使う（環境変数の値を保存しないため）。"""
    settings = load_stored_settings(db)
    # URL を画面で変えてキーを入れ直していなければ、前の Redmine 用のキーを新しい URL へ送らない
    # （URL も環境変数なら、PC の持ち主が決めた組み合わせなので使う）
    key_allowed = bool(_env(URL_ENV)) or settings.key_matches_url
    if not key_allowed:
        settings.api_key = ""
    if _env(URL_ENV):
        settings.url = normalize_url(_env(URL_ENV))
    if env_api_key_used(settings):
        settings.api_key = _env(API_KEY_ENV)
    if _env(VERIFY_SSL_ENV):
        settings.verify_ssl = _env(VERIFY_SSL_ENV).lower() not in _FALSE_WORDS
    return settings


def load_stored_settings(db: Session) -> Settings:
    """保存してある設定（環境変数は見ない。URL を変えてキーを入れ直していなくても api_key はそのまま返す）"""
    row = db.get(AppSetting, SETTINGS_KEY)
    if row is None:
        return Settings()
    try:
        data = json.loads(row.value)
    except ValueError:
        return Settings()
    return Settings(
        url=str(data.get("url") or ""),
        api_key=str(data.get("api_key") or ""),
        projects=[_clean_project(project) for project in data.get("projects") or [] if isinstance(project, dict)],
        tracker_id=_optional_int(data.get("tracker_id")),
        auto_check_minutes=_auto_check_minutes(data.get("auto_check_minutes", DEFAULT_AUTO_CHECK_MINUTES)),
        closed_status_id=_optional_int(data.get("closed_status_id")),
        step_marker=data.get("step_marker") if data.get("step_marker") in MARKERS else MARKER_BRACKET,
        verify_ssl=data.get("verify_ssl") is not False,
        sync_trackers=(
            clean_tracker_names(data["sync_trackers"])
            if isinstance(data.get("sync_trackers"), list)
            else list(DEFAULT_SYNC_TRACKERS)
        ),
        key_url=str(data["key_url"]) if isinstance(data.get("key_url"), str) else None,
        ignore_env_key=data.get("ignore_env_key") is True,
    )


def _auto_check_minutes(value: Any) -> int:
    """自動の確認の間隔（分）。0 なら確かめない。"""
    return max(0, _optional_int(value) or 0)


def save_settings(db: Session, settings: Settings) -> None:
    value = json.dumps(
        {
            "url": settings.url.strip(),
            "api_key": settings.api_key.strip(),
            "projects": settings.projects,
            "tracker_id": settings.tracker_id,
            "auto_check_minutes": settings.auto_check_minutes,
            "closed_status_id": settings.closed_status_id,
            "step_marker": settings.step_marker,
            "verify_ssl": settings.verify_ssl,
            "sync_trackers": settings.sync_trackers,
            "key_url": settings.key_url,
            "ignore_env_key": settings.ignore_env_key,
        },
        ensure_ascii=False,
    )
    row = db.get(AppSetting, SETTINGS_KEY)
    if row is None:
        db.add(AppSetting(key=SETTINGS_KEY, value=value))
    else:
        row.value = value


def _optional_int(value: Any) -> int | None:
    try:
        return int(value) if value not in (None, "") else None
    except (TypeError, ValueError):
        return None


def _clean_project(project: dict) -> dict:
    return {
        "id": int(project.get("id") or 0),
        "identifier": str(project.get("identifier") or ""),
        "name": str(project.get("name") or project.get("identifier") or ""),
    }


# --- Redmine の REST API ---

def _make_transport(verify: bool) -> httpx.BaseTransport | None:
    """通信の行き先。テストの差し替え → Windows 認証（使えれば）→ httpx の既定（None）の順に選ぶ。"""
    if _transport is not None:
        return _transport
    if _negotiate_auth_factory is not None:
        return NegotiateTransport(_negotiate_auth_factory(), verify=verify)
    return None


class Client:
    def __init__(self, url: str, api_key: str, verify_ssl: bool = True):
        if not url.strip() or not api_key.strip():
            raise RedmineError(400, "Redmine の URL と API キーを設定してください（ハンバーガーメニューの「Redmine の設定」）")
        self._client = httpx.Client(
            base_url=url.strip().rstrip("/"),
            headers={"X-Redmine-API-Key": api_key.strip(), "Accept": "application/json"},
            timeout=REQUEST_TIMEOUT_SECONDS,
            verify=verify_ssl,
            transport=_make_transport(verify_ssl),
        )
        self._closed_status_ids: set[int] | None = None
        self._tracker_ids: dict[str, int] | None = None

    @classmethod
    def from_settings(cls, settings: Settings) -> "Client":
        return cls(settings.url, settings.api_key, verify_ssl=settings.verify_ssl)

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> "Client":
        return self

    def __exit__(self, *exc_info) -> None:
        self.close()

    def _request(self, method: str, path: str, **kwargs) -> dict:
        try:
            response = self._client.request(method, path, **kwargs)
        except httpx.HTTPError as exc:
            raise RedmineError(502, f"Redmine につながりません: {exc}") from exc
        if response.status_code in (200, 201):
            try:
                return response.json()
            except ValueError as exc:
                raise RedmineError(502, "Redmine の応答を読めませんでした（URL が正しいか確かめてください）") from exc
        if response.status_code == 204:
            return {}
        raise RedmineError(*_describe_failure(response))

    def current_user(self) -> dict:
        return self._request("GET", "/users/current.json")["user"]

    def projects(self) -> list[dict]:
        projects: list[dict] = []
        offset = 0
        while True:
            data = self._request("GET", "/projects.json", params={"limit": ISSUES_PAGE_SIZE, "offset": offset})
            page = data.get("projects") or []
            projects.extend(page)
            offset += len(page)
            if not page or offset >= int(data.get("total_count") or 0):
                return projects

    def trackers(self) -> list[dict]:
        return self._request("GET", "/trackers.json").get("trackers") or []

    def tracker_id_named(self, name: str) -> int | None:
        """名前のトラッカーの ID（無ければ None）。一覧は1つの Client で1度だけ読む。"""
        if self._tracker_ids is None:
            self._tracker_ids = {str(t.get("name")): int(t["id"]) for t in self.trackers() if "id" in t}
        return self._tracker_ids.get(name)

    def statuses(self) -> list[dict]:
        return self._request("GET", "/issue_statuses.json").get("issue_statuses") or []

    def parent_issue_ids(self, issue_ids: Iterable[int]) -> set[int]:
        """issue_ids のうち、子チケットを持つもの（Redmine で直接足した子も含む）。"""
        ids = sorted(set(issue_ids))
        parents: set[int] = set()
        for start in range(0, len(ids), ISSUES_PAGE_SIZE):
            chunk = ",".join(str(issue_id) for issue_id in ids[start:start + ISSUES_PAGE_SIZE])
            offset = 0
            while True:
                data = self._request(
                    "GET",
                    "/issues.json",
                    params={"parent_id": chunk, "status_id": "*", "limit": ISSUES_PAGE_SIZE, "offset": offset},
                )
                page = data.get("issues") or []
                parents.update(int(issue["parent"]["id"]) for issue in page if issue.get("parent"))
                offset += len(page)
                if not page or offset >= int(data.get("total_count") or 0):
                    break
        return parents

    def assigned_issues(self, include_closed: bool = False) -> list[dict]:
        """API キーの本人が担当のチケット（期日の早い順）。include_closed なら終了したものも。"""
        issues: list[dict] = []
        offset = 0
        while True:
            data = self._request(
                "GET",
                "/issues.json",
                params={
                    "assigned_to_id": "me",
                    "status_id": "*" if include_closed else "open",
                    "sort": "due_date,id",
                    "limit": ISSUES_PAGE_SIZE,
                    "offset": offset,
                },
            )
            page = data.get("issues") or []
            issues.extend(page)
            offset += len(page)
            if not page or offset >= int(data.get("total_count") or 0):
                return issues

    def create_issue(self, fields: dict) -> dict:
        return self._request("POST", "/issues.json", json={"issue": fields})["issue"]

    def update_issue(self, issue_id: int, fields: dict) -> None:
        self._request("PUT", f"/issues/{issue_id}.json", json={"issue": fields})

    def get_issue(self, issue_id: int) -> dict:
        return self._request("GET", f"/issues/{issue_id}.json")["issue"]

    def journals(self, issue_id: int) -> list[dict]:
        """チケットの履歴（コメント・変更）。古い順。"""
        return self._request("GET", f"/issues/{issue_id}.json", params={"include": "journals"})["issue"].get("journals") or []

    def issues_by_ids(self, issue_ids: Iterable[int]) -> dict[int, dict]:
        """チケットを番号でまとめて読む（終了したものも）。見つからない・見られないものは入らない。"""
        ids = sorted(set(issue_ids))
        found: dict[int, dict] = {}
        for start in range(0, len(ids), ISSUES_PAGE_SIZE):
            chunk = ids[start:start + ISSUES_PAGE_SIZE]
            data = self._request(
                "GET",
                "/issues.json",
                params={
                    "issue_id": ",".join(str(issue_id) for issue_id in chunk),
                    "status_id": "*",
                    "limit": ISSUES_PAGE_SIZE,
                },
            )
            for issue in data.get("issues") or []:
                found[int(issue["id"])] = issue
        return found

    def is_closed(self, issue: dict) -> bool:
        """チケットが終了のステータスか。応答に is_closed が無い古い Redmine では、ステータスの一覧で判定する。"""
        status = issue.get("status") or {}
        if "is_closed" in status:
            return bool(status["is_closed"])
        if self._closed_status_ids is None:
            statuses = self.statuses()
            self._closed_status_ids = {int(item["id"]) for item in statuses if item.get("is_closed")}
        return int(status.get("id") or 0) in self._closed_status_ids


def status_name_of(issue: dict | None) -> str | None:
    """チケットのステータスの名前（無ければ None）。"""
    name = ((issue or {}).get("status") or {}).get("name")
    return str(name) if name else None


def remember_status(link: RedmineIssueModel, issue: dict | None) -> None:
    """読んだチケットのステータスの名前を、つながりに控える（ガントに出す）。"""
    if issue is not None:
        link.status_name = status_name_of(issue)


def _describe_failure(response: httpx.Response) -> tuple[int, str]:
    code = response.status_code
    if code == 401 and _asks_windows_auth(response):
        if windows_auth_available():
            return 400, "Redmine の Windows 認証に失敗しました（この Windows のアカウントで、ブラウザーから Redmine を開けるか確かめてください）"
        reason = f"（読み込めない理由: {_SSPI_IMPORT_ERROR}）" if sys.platform == "win32" and _SSPI_IMPORT_ERROR else ""
        return 400, (
            "Redmine が Windows 認証（NTLM）を求めています。Windows で requests-negotiate-sspi を入れてください"
            f"（setup_windows.bat を実行し直すと入ります）{reason}"
        )
    if code == 401:
        return 400, "Redmine の API キーが違います（または REST API が有効になっていません）"
    if code == 403:
        return 400, "Redmine でこの操作をする権限がありません"
    if code == 404:
        return 404, "Redmine に見つかりません（URL・チケット番号・プロジェクトを確かめてください）"
    if code == 422:
        try:
            errors = response.json().get("errors") or []
        except ValueError:
            errors = []
        return 400, "Redmine が受け付けませんでした: " + ("、".join(str(error) for error in errors) or "入力の誤り")
    return 502, f"Redmine がエラーを返しました（{code}）"


def _asks_windows_auth(response: httpx.Response) -> bool:
    """401 の応答が Windows 認証（NTLM / Negotiate）を求めているか。"""
    challenge = ", ".join(response.headers.get_list("www-authenticate")).lower()
    return "ntlm" in challenge or "negotiate" in challenge


# --- 説明（description）の工程の一覧 ---

def normalize_text(value: str | None) -> str:
    return (value or "").replace("\r\n", "\n").replace("\r", "\n").strip()


def split_description(description: str | None) -> tuple[str, list[str]]:
    """説明を「工程の一覧を除いた部分」と「工程の一覧の行」に分ける（一覧が無ければ行は空）。"""
    lines = normalize_text(description).split("\n")
    try:
        start = next(index for index, line in enumerate(lines) if line.strip() == STEP_SECTION_TITLE)
    except StopIteration:
        return normalize_text(description), []
    end = start + 1
    while end < len(lines) and _STEP_LINE_RE.match(lines[end]):
        end += 1
    rest = "\n".join(lines[:start] + lines[end:])
    return normalize_text(re.sub(r"\n{3,}", "\n\n", rest)), lines[start + 1:end]


def parse_step_lines(lines: Iterable[str]) -> dict[str, dict]:
    """工程の一覧の行を {"工程のタスクID": {"done", "name"}} にする。"""
    steps: dict[str, dict] = {}
    for line in lines:
        match = _STEP_LINE_RE.match(line)
        if match:
            steps[match.group(3) or match.group(4)] = {"done": match.group(1) in "xX", "name": match.group(2)}
    return steps


def build_description(memo: str, step_lines: list[str]) -> str:
    parts = [normalize_text(memo)] if normalize_text(memo) else []
    if step_lines:
        parts.append("\n".join([STEP_SECTION_TITLE, *step_lines]))
    return "\n\n".join(parts)


def _step_name(step: TaskModel) -> str:
    return " ".join(strip_leading_noise(step.text).split()) or "（名前なし）"


def render_step_line(step: TaskModel, done: bool | None = None, marker: str = MARKER_BRACKET) -> str:
    """工程の1行。done を渡したら、工程の完了の代わりにそれでチェックを付ける。"""
    checked = is_done(step) if done is None else done
    mark = f"<!-- g{step.id} -->" if marker == MARKER_COMMENT else f"[g{step.id}]"
    return f"* [{'x' if checked else ' '}] {_step_name(step)}（〜{due_date_of(step)}） {mark}"


# --- 日付 ---

def _parse_day(value: str | None) -> date | None:
    try:
        return date.fromisoformat((value or "").strip()[:10])
    except ValueError:
        return None


def due_date_of(task: TaskModel) -> str | None:
    """終わりの日（終了日は最終日の翌日で持っているので、その前日。開始日より前にはしない）。"""
    start = _parse_day(task.start_date)
    end = _parse_day(task.end_date)
    if end is None:
        return None
    due = end - timedelta(days=1)
    return max(start, due).isoformat() if start else due.isoformat()


def _with_day(original: str | None, day: date) -> str:
    """'YYYY-MM-DD HH:mm:ss' の日付だけを day にする（時刻はそのまま。無ければ 00:00:00）。"""
    time_part = (original or "").strip()[11:19] or "00:00:00"
    return f"{day.isoformat()} {time_part}"


# --- 項目の値 ---

@dataclass
class TaskContext:
    task: TaskModel
    steps: list[TaskModel]

    @property
    def is_process_row(self) -> bool:
        return is_process_row(self.task)


def load_steps(db: Session, task: TaskModel) -> list[TaskModel]:
    if not is_process_row(task):
        return []
    db.flush()
    occurrences = db.query(OccurrenceModel).filter(OccurrenceModel.parent_id == task.id).all()
    child_ids = [occurrence.child_id for occurrence in occurrences]
    children = db.query(TaskModel).filter(TaskModel.id.in_(child_ids)).all() if child_ids else []
    return ordered_steps(task, children, occurrences)


def app_values(context: TaskContext) -> dict[str, Any]:
    task = context.task
    values: dict[str, Any] = {
        "subject": task.text or "",
        "start_date": (task.start_date or "")[:10] or None,
        "due_date": due_date_of(task),
        "memo": normalize_text(task.memo),
    }
    if context.is_process_row:
        steps = context.steps
        values["progress"] = (
            round(sum(1 for step in steps if is_done(step)) * 100 / len(steps)) if steps else round((task.progress or 0) * 100)
        )
        values.update({step_field(step.id): is_done(step) for step in steps})
    else:
        values["progress"] = round((task.progress or 0) * 100)
    return values


def _issue_parent_id(issue: dict) -> int | None:
    parent = issue.get("parent") or {}
    return int(parent["id"]) if parent.get("id") else None


def redmine_values(issue: dict, closed: bool, process_row: bool) -> dict[str, Any]:
    memo, step_lines = split_description(issue.get("description"))
    values: dict[str, Any] = {
        "subject": issue.get("subject") or "",
        "start_date": issue.get("start_date") or None,
        "due_date": issue.get("due_date") or None,
        "memo": memo,
        "progress": 100 if closed else int(issue.get("done_ratio") or 0),
        PARENT_FIELD: _issue_parent_id(issue),
    }
    if process_row:
        values.update({step_field(step_id): item["done"] for step_id, item in parse_step_lines(step_lines).items()})
    return values


def _display(field_name: str, value: Any, names: dict[str, str]) -> str:
    if value is None or value == "":
        return "（なし）"
    if field_name == "progress":
        return f"{value}%"
    if is_step_field(field_name):
        return "☑ 完了" if value else "☐ 未完了"
    return str(value)


# --- 項目ごとの比較 ---

@dataclass
class LinkedTask:
    link: RedmineIssueModel
    context: TaskContext
    issue: dict | None  # 見つからなければ None
    closed: bool = False
    # 子チケットを持つ（開始日・期日・進捗率は Redmine が子から計算することがある）
    is_parent_issue: bool = False
    # アプリでいちばん近い登録済みの祖先のチケット番号（無ければ None）と、そのチケット（読めなければ None）
    app_parent: int | None = None
    parent_issue: dict | None = None
    # Redmine での今の親チケット（題名を出すため。読めなければ None）
    redmine_parent_issue: dict | None = None

    def snapshot(self) -> dict:
        try:
            data = json.loads(self.link.snapshot or "{}")
        except ValueError:
            data = {}
        return {"app": data.get("app") or {}, "redmine": data.get("redmine") or {}}

    def app(self) -> dict:
        return {**app_values(self.context), PARENT_FIELD: self.app_parent}

    def redmine(self) -> dict:
        assert self.issue is not None
        return redmine_values(self.issue, self.closed, self.context.is_process_row)

    def fields(self) -> list[str]:
        """比べる項目。工程行なら、工程ごとの項目（アプリの並び順、そのあとに説明にだけある工程）も。"""
        parent = [PARENT_FIELD] if self.app_parent is not None else []
        if not self.context.is_process_row:
            return [*FIELDS, *parent]
        steps = [step_field(step.id) for step in self.context.steps]
        if self.issue is not None:
            steps += [name for name in self.redmine() if is_step_field(name) and name not in steps]
        return [*FIELDS, *parent, *steps]


_MISSING = object()


def can_pull(linked: LinkedTask, field_name: str, redmine_value: Any) -> bool:
    """Redmine の値をタスクに取り込めるか。"""
    if field_name == PARENT_FIELD:
        return False  # Redmine の親に合わせてガントでタスクを移すことはしない
    if field_name in ("start_date", "due_date"):
        # 工程行の期間は工程から決まるので取り込まない。Redmine で空なら取り込めない
        return not linked.context.is_process_row and _parse_day(redmine_value) is not None
    if field_name == "progress" and linked.context.is_process_row:
        # 工程行は「終了（100%）」だけ取り込める（全工程を完了にする）
        return redmine_value == 100
    if field_name == "subject":
        return bool(str(redmine_value or "").strip())
    if is_step_field(field_name):
        # アプリにある工程で、説明にもあるものだけ
        return redmine_value is not None and any(step_field(step.id) == field_name for step in linked.context.steps)
    return True


def diff_items(linked: LinkedTask, settings: Settings) -> list[dict]:
    base = {
        "task_id": linked.context.task.id,
        "issue_id": linked.link.issue_id,
        "task_text": linked.context.task.text,
        "issue_url": settings.issue_url(linked.link.issue_id),
    }
    if linked.issue is None:
        return [{
            **base,
            "field": "missing",
            "label": "チケット",
            "state": "missing",
            "app_display": "",
            "redmine_display": "見つかりません（削除された・見る権限がない）",
            "can_pull": False,
            "can_push": False,
            "note": None,
        }]
    snapshot = linked.snapshot()
    # つないだばかり（一度もそろえていない）なら、どちらも「変わった」ことになる。どちらに合わせるかを選んでもらう
    first_time = not snapshot["app"] and not snapshot["redmine"]
    app_now = linked.app()
    redmine_now = linked.redmine()
    _, step_lines = split_description(linked.issue.get("description"))
    step_names = {step_field(step_id): item["name"] for step_id, item in parse_step_lines(step_lines).items()}
    step_names.update({step_field(step.id): _step_name(step) for step in linked.context.steps})
    items: list[dict] = []
    for name in linked.fields():
        app_value = app_now.get(name)
        redmine_value = redmine_now.get(name)
        if app_value == redmine_value:
            continue
        app_changed = snapshot["app"].get(name, _MISSING) != app_value
        redmine_changed = snapshot["redmine"].get(name, _MISSING) != redmine_value
        no_parent_snapshot = name == PARENT_FIELD and PARENT_FIELD not in snapshot["app"] and not first_time
        derived = linked.is_parent_issue and name in DERIVED_FIELDS
        if derived:
            # 親チケットの計算された値の変化は、Redmine で人が変えたものではないので出さない。アプリで変えたときだけ出す
            redmine_changed = False
        if is_step_field(name) and (app_value is None or redmine_value is None):
            # 工程を足した・消した（説明の一覧の書き直しが要る）。アプリの側の変化として出す
            app_changed, redmine_changed = True, False
        if not app_changed and not redmine_changed:
            continue  # 前回「このままにする」を選んだ差
        state = "conflict" if app_changed and redmine_changed else ("app" if app_changed else "redmine")
        if name == PARENT_FIELD:
            items.append({
                **base,
                "field": name,
                "label": PARENT_LABEL,
                "state": state,
                "app_display": _parent_display(app_value, linked.parent_issue),
                "redmine_display": _parent_display(redmine_value, linked.redmine_parent_issue),
                "can_pull": False,
                "can_push": True,
                "note": _parent_note(linked, no_parent_snapshot and state == "conflict"),
            })
            continue
        items.append({
            **base,
            "field": name,
            "label": f"工程「{step_names.get(name, name)}」" if is_step_field(name) else FIELD_LABELS[name],
            "state": state,
            "app_display": _display(name, app_value, {}),
            "redmine_display": (
                f"{redmine_value}%（{(linked.issue.get('status') or {}).get('name') or '終了'}）"
                if name == "progress" and linked.closed
                else _display(name, redmine_value, {})
            ),
            "can_pull": can_pull(linked, name, redmine_value),
            "can_push": not (name in ("start_date", "due_date") and app_value is None),
            "note": DERIVED_NOTE if derived else (FIRST_TIME_NOTE if first_time and state == "conflict" else None),
        })
    return items


def load_linked_tasks(db: Session, client: Client, task_ids: Iterable[int] | None = None) -> list[LinkedTask]:
    """つながっているタスク（タスクが今あるものだけ）と、そのチケットを読む。"""
    query = db.query(RedmineIssueModel)
    if task_ids is not None:
        ids = list(task_ids)
        if not ids:
            return []
        query = query.filter(RedmineIssueModel.task_id.in_(ids))
    links = query.order_by(RedmineIssueModel.task_id).all()
    tasks = {
        task.id: task
        for task in db.query(TaskModel).filter(TaskModel.id.in_([link.task_id for link in links])).all()
    } if links else {}
    links = [link for link in links if link.task_id in tasks]
    issues = client.issues_by_ids(link.issue_id for link in links) if links else {}
    app_parents = {link.task_id: app_parent_of(db, tasks[link.task_id]) for link in links}
    wanted_parents = {issue_id for issue_id in app_parents.values() if issue_id is not None}
    if any(app_parents.values()):
        # 親を比べるタスクがあれば、Redmine での今の親も題名を出せるよう読む
        wanted_parents |= {
            _issue_parent_id(issues[link.issue_id])
            for link in links
            if app_parents[link.task_id] is not None and link.issue_id in issues and _issue_parent_id(issues[link.issue_id])
        }
    missing_parents = {issue_id for issue_id in wanted_parents if issue_id not in issues}
    parent_issues = {**issues, **(client.issues_by_ids(missing_parents) if missing_parents else {})}
    issue_ids = [link.issue_id for link in links if link.issue_id in issues]
    parent_ids = client.parent_issue_ids(issue_ids) if issue_ids else set()
    parent_ids |= {int(issue["parent"]["id"]) for issue in issues.values() if issue.get("parent")}
    linked: list[LinkedTask] = []
    for link in links:
        task = tasks[link.task_id]
        issue = issues.get(link.issue_id)
        remember_status(link, issue)
        linked.append(LinkedTask(
            link=link,
            context=TaskContext(task=task, steps=load_steps(db, task)),
            issue=issue,
            closed=client.is_closed(issue) if issue is not None else False,
            is_parent_issue=link.issue_id in parent_ids,
            app_parent=app_parents[link.task_id],
            parent_issue=parent_issues.get(app_parents[link.task_id]) if app_parents[link.task_id] else None,
            redmine_parent_issue=parent_issues.get(_issue_parent_id(issue)) if issue is not None and _issue_parent_id(issue) else None,
        ))
    return linked


def compute_diff(db: Session, settings: Settings, with_comments: bool = False) -> dict:
    """
    with_comments なら、Redmine 側に変更があるチケットについて、前回そろえてから付いたコメント（新しい順に
    MAX_COMMENTS 件まで）も読む（同期の画面用。自動の確認では読まない）。
    """
    comments: list[dict] = []
    with Client.from_settings(settings) as client:
        linked = load_linked_tasks(db, client)
        items = [item for entry in linked for item in diff_items(entry, settings)]
        if with_comments:
            changed = {item["task_id"] for item in items if item["state"] in ("redmine", "conflict")}
            for entry in linked:
                if entry.context.task.id in changed and entry.issue is not None:
                    comments += new_comments(entry, client.journals(entry.link.issue_id))
    db.commit()  # 読んだチケットのステータスの名前を控える
    return {"items": items, "checked_at": now_string(), "linked_count": len(linked), "comments": comments}


def _local_time(value: str | None) -> str | None:
    """Redmine の日時（UTC の ISO 形式）を、このパソコンの時刻の「YYYY-MM-DD HH:MM:SS」にする。"""
    if not value:
        return None
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone().strftime("%Y-%m-%d %H:%M:%S")


def new_comments(linked: LinkedTask, journals: list[dict]) -> list[dict]:
    """前回そろえてから付いたコメント（本文のある履歴）。新しい順に MAX_COMMENTS 件まで。"""
    since = linked.link.synced_at or ""
    found: list[dict] = []
    for journal in journals:
        notes = normalize_text(journal.get("notes"))
        created = _local_time(journal.get("created_on"))
        if not notes or created is None or (since and created <= since):
            continue
        found.append({
            "task_id": linked.context.task.id,
            "issue_id": linked.link.issue_id,
            "author": ((journal.get("user") or {}).get("name") or ""),
            "created_on": created,
            "notes": notes,
        })
    return list(reversed(found))[:MAX_COMMENTS]


def store_snapshot(link: RedmineIssueModel, app: dict, redmine: dict, fields: Iterable[str] | None = None) -> None:
    """そろえたあとの値を控える。fields を指定したら、その項目だけを書き換える。"""
    try:
        data = json.loads(link.snapshot or "{}")
    except ValueError:
        data = {}
    stored_app = data.get("app") or {}
    stored_redmine = data.get("redmine") or {}
    for name in (fields if fields is not None else set(app) | set(redmine)):
        if name in app:
            stored_app[name] = app[name]
        if name in redmine:
            stored_redmine[name] = redmine[name]
    link.snapshot = json.dumps({"app": stored_app, "redmine": stored_redmine}, ensure_ascii=False)
    link.synced_at = now_string()


# --- 取り込む（Redmine → app） ---

def pull_field(linked: LinkedTask, field_name: str, redmine_now: dict) -> None:
    task = linked.context.task
    value = redmine_now.get(field_name)
    if field_name == "subject":
        task.text = sanitize_task_text(value)
    elif field_name == "memo":
        task.memo = value or None
    elif field_name == "start_date":
        day = _parse_day(value)
        start = _with_day(task.start_date, day)
        end = task.end_date
        if (_parse_day(end) or day) <= day:
            end = _with_day(task.end_date, day + timedelta(days=1))
        process_schedule.set_dates(task, start, end)
        return
    elif field_name == "due_date":
        day = _parse_day(value)
        start_day = _parse_day(task.start_date) or day
        if day < start_day:
            day = start_day
        process_schedule.set_dates(task, task.start_date, _with_day(task.end_date, day + timedelta(days=1)))
        return
    elif field_name == "progress":
        if linked.context.is_process_row:
            for step in linked.context.steps:
                if not is_done(step):
                    step.progress = 1.0
                    process_schedule.touch(step)
        else:
            task.progress = max(0.0, min(1.0, int(value or 0) / 100))
    elif is_step_field(field_name):
        for step in linked.context.steps:
            if step_field(step.id) == field_name and value is not None and value != is_done(step):
                step.progress = 1.0 if value else 0.0
                process_schedule.touch(step)
    process_schedule.touch(task)


# --- 送る（app → Redmine） ---

def push_fields(linked: LinkedTask, field_names: set[str], app_now: dict, settings: Settings | None = None) -> dict:
    """送る項目から、チケットの更新の内容を作る。完了（100%）を送るとき、設定があればチケットを終了のステータスにする。"""
    assert linked.issue is not None
    fields: dict[str, Any] = {}
    if "subject" in field_names:
        fields["subject"] = app_now["subject"]
    if "start_date" in field_names:
        fields["start_date"] = app_now["start_date"]
    if "due_date" in field_names:
        fields["due_date"] = app_now["due_date"]
    if "progress" in field_names:
        fields["done_ratio"] = app_now["progress"]
    if PARENT_FIELD in field_names and app_now.get(PARENT_FIELD) is not None:
        fields["parent_issue_id"] = app_now[PARENT_FIELD]
        if _moves_project(linked):
            # Redmine は既定では別のプロジェクトの親を受け付けないので、親のプロジェクトへ移す
            fields["project_id"] = _issue_project(linked.parent_issue)["id"]
    step_names = {name for name in field_names if is_step_field(name)}
    if "memo" in field_names or step_names:
        redmine_memo, redmine_step_lines = split_description(linked.issue.get("description"))
        memo = app_now["memo"] if "memo" in field_names else redmine_memo
        if step_names:
            # 一覧はアプリの工程で書き直す。送らない工程のチェックは、Redmine の今のチェックのまま残す
            in_redmine = {step_field(step_id): item["done"] for step_id, item in parse_step_lines(redmine_step_lines).items()}
            step_lines = [
                render_step_line(
                    step,
                    None if step_field(step.id) in step_names or step_field(step.id) not in in_redmine
                    else in_redmine[step_field(step.id)],
                    settings.step_marker if settings is not None else MARKER_BRACKET,
                )
                for step in linked.context.steps
            ]
        else:
            step_lines = redmine_step_lines
        fields["description"] = build_description(memo, step_lines)
        if step_names and linked.context.steps and "progress" not in field_names:
            fields["done_ratio"] = app_now["progress"]
    if (
        settings is not None
        and settings.closed_status_id
        and fields.get("done_ratio") == 100
        and not linked.closed
    ):
        fields["status_id"] = settings.closed_status_id
    return fields


# --- 同期の適用 ---

def _issue_project(issue: dict | None) -> dict:
    return (issue or {}).get("project") or {}


def _moves_project(linked: LinkedTask) -> bool:
    """親を送るとき、プロジェクトも祖先のチケットのものに移すか。"""
    target = _issue_project(linked.parent_issue).get("id")
    return bool(target) and target != _issue_project(linked.issue).get("id")


def _parent_display(issue_id: int | None, issue: dict | None) -> str:
    if issue_id is None:
        return "（なし）"
    subject = (issue or {}).get("subject")
    return f"#{issue_id} {subject}" if subject else f"#{issue_id}"


def _parent_note(linked: LinkedTask, no_snapshot: bool) -> str:
    notes = []
    if no_snapshot:
        notes.append(PARENT_NO_SNAPSHOT_NOTE)
    if _moves_project(linked):
        source = _issue_project(linked.issue).get("name") or "今のプロジェクト"
        target = _issue_project(linked.parent_issue).get("name") or "親のプロジェクト"
        notes.append(f"送ると、親チケットのプロジェクトへ移します（{source} → {target}）")
    notes.append(PARENT_NO_PULL_NOTE)
    return "。".join(note.rstrip("。") for note in notes)


def _should_push_derived_progress(linked: LinkedTask, actions: dict[str, str], redmine_now: dict) -> bool:
    """
    工程のチェックを取り込んだ工程行で、進捗（工程から決まる）も送るか。
    進捗を選んだとき・Redmine で人が進捗率を変えたとき（控えと違う）は、送らない（同期の画面で選んでもらう）。
    """
    if not linked.context.is_process_row or "progress" in actions:
        return False
    if not any(is_step_field(name) and action == "pull" for name, action in actions.items()):
        return False
    previous = linked.snapshot()["redmine"].get("progress", _MISSING)
    redmine_progress = redmine_now.get("progress")
    if previous is not _MISSING and previous != redmine_progress and not linked.is_parent_issue:
        return False
    return linked.app()["progress"] != redmine_progress


def apply_changes(db: Session, settings: Settings, requests: list[dict]) -> dict:
    """
    requests: [{"task_id", "field", "action"}]。action は pull（取り込む）/ push（送る）/ accept（このままにする）/
    unlink（つながりを外す。チケットが見つからないとき）。
    """
    by_task: dict[int, dict[str, str]] = {}
    for item in requests:
        by_task.setdefault(int(item["task_id"]), {})[str(item["field"])] = str(item["action"])

    unlinked = 0
    for task_id, actions in list(by_task.items()):
        if "unlink" in actions.values():
            link = db.get(RedmineIssueModel, task_id)
            if link is not None:
                db.delete(link)
                unlinked += 1
            del by_task[task_id]

    pulled = pushed = accepted = 0
    errors: list[str] = []
    app_changed = unlinked > 0
    if by_task:
        with Client.from_settings(settings) as client:
            for linked in load_linked_tasks(db, client, by_task.keys()):
                if linked.issue is None:
                    errors.append(f"[{linked.context.task.id}] チケット #{linked.link.issue_id} が見つかりません")
                    continue
                actions = {name: action for name, action in by_task[linked.context.task.id].items() if name in linked.fields()}
                redmine_now = linked.redmine()
                for name, action in list(actions.items()):
                    if action != "pull":
                        continue
                    if can_pull(linked, name, redmine_now.get(name)):
                        pull_field(linked, name, redmine_now)
                        pulled += 1
                        app_changed = True
                    else:
                        del actions[name]  # 取り込めない項目は控えも変えない（次の同期でまた出す）
                if _should_push_derived_progress(linked, actions, redmine_now):
                    # 工程のチェックを取り込むと工程行の進捗が変わる。次の同期で「アプリで変更」と出ないよう、続けて送る
                    actions["progress"] = "push"
                push_names = {name for name, action in actions.items() if action == "push"}
                if push_names:
                    try:
                        client.update_issue(linked.link.issue_id, push_fields(linked, push_names, linked.app(), settings))
                        linked.issue = client.get_issue(linked.link.issue_id)
                        linked.closed = client.is_closed(linked.issue)
                        remember_status(linked.link, linked.issue)
                        linked.link.project_id = _issue_project(linked.issue).get("id") or linked.link.project_id
                        pushed += len(push_names)
                    except RedmineError as exc:
                        errors.append(f"[{linked.context.task.id}] #{linked.link.issue_id}: {exc.message}")
                        actions = {name: action for name, action in actions.items() if action != "push"}
                accepted += sum(1 for action in actions.values() if action == "accept")
                store_snapshot(linked.link, linked.app(), linked.redmine(), actions.keys())
    db.commit()
    return {
        "pulled": pulled,
        "pushed": pushed,
        "accepted": accepted,
        "unlinked": unlinked,
        "errors": errors,
        "app_changed": app_changed,
    }


# --- 登録・つなぐ ---

def _primary_parent(db: Session, task: TaskModel) -> TaskModel | None:
    parent_id = task.parent or 0
    return db.get(TaskModel, parent_id) if parent_id else None


def is_step(db: Session, task: TaskModel) -> bool:
    """工程（主の親が工程行）か。"""
    parent = _primary_parent(db, task)
    return parent is not None and (parent.kind_task or 1) == PROCESS_ROW_KIND


def nearest_registered_ancestor(db: Session, task: TaskModel) -> RedmineIssueModel | None:
    """主の親をたどって、いちばん近い登録済みの祖先のつながり。"""
    seen = {task.id}
    current = _primary_parent(db, task)
    while current is not None and current.id not in seen:
        link = db.get(RedmineIssueModel, current.id)
        if link is not None:
            return link
        seen.add(current.id)
        current = _primary_parent(db, current)
    return None


def app_parent_of(db: Session, task: TaskModel) -> int | None:
    """アプリでの親チケット（いちばん近い登録済みの祖先のチケット番号。無ければ None）。"""
    ancestor = nearest_registered_ancestor(db, task)
    return ancestor.issue_id if ancestor is not None else None


def registration_target(db: Session, task: TaskModel) -> dict:
    """登録するときの行き先（登録済みの祖先があれば、その子・同じプロジェクト）。画面の表示に使う。"""
    ancestor = nearest_registered_ancestor(db, task)
    if ancestor is None:
        return {"parent_task_id": None, "parent_issue_id": None, "project_id": None}
    return {"parent_task_id": ancestor.task_id, "parent_issue_id": ancestor.issue_id, "project_id": ancestor.project_id}


def register_task(
    db: Session,
    client: Client,
    settings: Settings,
    task: TaskModel,
    project_id: int | None,
    user_id: int | None,
) -> RedmineIssueModel:
    if db.get(RedmineIssueModel, task.id) is not None:
        raise RedmineError(409, f"[{task.id}] はもう Redmine に登録してあります")
    if is_step(db, task):
        raise RedmineError(400, "工程は登録しません（工程行のチケットの説明に、チェックボックスの一覧として入ります）")
    ancestor = nearest_registered_ancestor(db, task)
    if ancestor is not None:
        project_id = ancestor.project_id
    if not project_id:
        raise RedmineError(400, "登録するプロジェクトを選んでください")

    context = TaskContext(task=task, steps=load_steps(db, task))
    values = app_values(context)
    fields: dict[str, Any] = {
        "project_id": project_id,
        "subject": values["subject"],
        "start_date": values["start_date"],
        "due_date": values["due_date"],
        "done_ratio": values["progress"],
        "description": build_description(
            values["memo"], [render_step_line(step, marker=settings.step_marker) for step in context.steps]
        ),
    }
    if ancestor is not None:
        fields["parent_issue_id"] = ancestor.issue_id
    if settings.tracker_id:
        fields["tracker_id"] = settings.tracker_id
    if (task.kind_task or 1) == PROJECT_KIND:
        # プロジェクトはユニットで登録する（Redmine に無ければ、設定の登録するトラッカー）
        unit_id = client.tracker_id_named(UNIT_TRACKER_NAME)
        if unit_id:
            fields["tracker_id"] = unit_id
    if user_id:
        fields["assigned_to_id"] = user_id
    if settings.closed_status_id and values["progress"] == 100:
        fields["status_id"] = settings.closed_status_id
    issue = client.create_issue({key: value for key, value in fields.items() if value is not None})
    link = RedmineIssueModel(
        task_id=task.id,
        issue_id=int(issue["id"]),
        project_id=int((issue.get("project") or {}).get("id") or project_id),
    )
    remember_status(link, issue)
    store_snapshot(
        link,
        {**values, PARENT_FIELD: ancestor.issue_id if ancestor is not None else None},
        redmine_values(issue, client.is_closed(issue), context.is_process_row),
    )
    db.add(link)
    db.commit()
    return link


def registration_count(db: Session, task: TaskModel) -> int:
    """「子孫もまとめて登録」で登録する件数（登録済みは数えない）。"""
    registered = {link.task_id for link in db.query(RedmineIssueModel.task_id).all()}
    return sum(1 for item in subtree_in_order(db, task) if item.id not in registered)


def subtree_in_order(db: Session, root: TaskModel) -> list[TaskModel]:
    """タスクと、主の親子をたどった子孫（工程は除く）を、親が先になる順で返す。"""
    occurrences = (
        db.query(OccurrenceModel)
        .filter(OccurrenceModel.is_primary == 1)
        .order_by(OccurrenceModel.parent_id, OccurrenceModel.sortorder, OccurrenceModel.id)
        .all()
    )
    children: dict[int, list[int]] = {}
    for occurrence in occurrences:
        children.setdefault(occurrence.parent_id, []).append(occurrence.child_id)
    tasks = {task.id: task for task in db.query(TaskModel).all()}
    ordered: list[TaskModel] = []
    seen: set[int] = set()

    def visit(task: TaskModel) -> None:
        if task.id in seen:
            return
        seen.add(task.id)
        ordered.append(task)
        if is_process_row(task):
            return  # 工程は工程行の説明に入る
        for child_id in children.get(task.id, []):
            if child_id in tasks:
                visit(tasks[child_id])

    visit(root)
    return ordered


def link_issue(db: Session, client: Client, task: TaskModel, issue_id: int) -> RedmineIssueModel:
    """既にあるチケットとタスクをつなぐ（前回の値は控えないので、違う項目は次の同期で「両方」として出る）。"""
    issue = client.get_issue(issue_id)
    link = db.get(RedmineIssueModel, task.id)
    if link is None:
        link = RedmineIssueModel(task_id=task.id, issue_id=issue_id)
        db.add(link)
    link.issue_id = issue_id
    link.project_id = int((issue.get("project") or {}).get("id") or 0) or None
    link.snapshot = None
    link.synced_at = None
    remember_status(link, issue)
    db.commit()
    return link



# --- 自分のチケットの取り込み ---

def _issue_dates(issue: dict) -> tuple[date, date]:
    """チケットの開始日と最終日。片方しか無ければそちらに合わせ、どちらも無ければ今日。最終日は開始日より前にしない。"""
    start = _parse_day(issue.get("start_date"))
    due = _parse_day(issue.get("due_date"))
    start = start or due or date.today()
    due = due or start
    return start, max(start, due)


def list_my_issues(db: Session, client: Client, settings: Settings, include_closed: bool = False) -> dict:
    """API キーの本人が担当のチケットの一覧。取り込み済み（どれかのタスクとつながっている）なら、そのタスクの ID も付ける。"""
    user = client.current_user()
    linked = {
        link.issue_id: link.task_id
        for link in db.query(RedmineIssueModel).all()
        if db.get(TaskModel, link.task_id) is not None
    }
    trackers = set(settings.sync_trackers)
    issues = []
    for issue in client.assigned_issues(include_closed=include_closed):
        tracker_name = (issue.get("tracker") or {}).get("name") or ""
        if trackers and tracker_name not in trackers:
            continue  # 同期の対象にしないトラッカー
        issue_id = int(issue["id"])
        issues.append({
            "issue_id": issue_id,
            "subject": issue.get("subject") or "",
            "project_id": (issue.get("project") or {}).get("id"),
            "project_name": (issue.get("project") or {}).get("name") or "",
            "status_name": status_name_of(issue) or "",
            "is_closed": client.is_closed(issue),
            "start_date": issue.get("start_date") or None,
            "due_date": issue.get("due_date") or None,
            "done_ratio": int(issue.get("done_ratio") or 0),
            "url": settings.issue_url(issue_id),
            "task_id": linked.get(issue_id),
            "tracker_name": tracker_name,
        })
    name = " ".join(part for part in (user.get("lastname"), user.get("firstname")) if part) or user.get("login", "")
    return {"user_name": name, "issues": issues}


def _my_issues_parent(db: Session, start: date, end: date) -> TaskModel:
    """取り込んだチケットを置くプロジェクト。無ければ（消されていたら）最上位の末尾に作る。期間は取り込むチケットを含むよう広げる。"""
    row = db.get(AppSetting, MY_ISSUES_KEY)
    try:
        parent_id = int(json.loads(row.value).get("parent_task_id") or 0) if row is not None and row.value else 0
    except (ValueError, TypeError, AttributeError):
        parent_id = 0
    parent = db.get(TaskModel, parent_id) if parent_id else None
    end_text = f"{(end + timedelta(days=1)).isoformat()} 00:00:00"
    if parent is None:
        now = now_string()
        top = db.query(TaskModel.sortorder).filter(TaskModel.parent == 0).all()
        parent = TaskModel(
            text=MY_ISSUES_PARENT_TEXT,
            start_date=f"{start.isoformat()} 00:00:00",
            end_date=end_text,
            duration=1,
            progress=NEW_TASK_PROGRESS,
            parent=0,
            kind_task=2,
            owner_id=0,
            sortorder=max((order or 0 for (order,) in top), default=-1) + 1,
            created_at=now,
            updated_at=now,
        )
        parent.duration = calculate_duration(parent.start_date, parent.end_date)
        db.add(parent)
        occurrence_service.sync_task(db, parent)
        value = json.dumps({"parent_task_id": parent.id})
        if row is None:
            db.add(AppSetting(key=MY_ISSUES_KEY, value=value))
        else:
            row.value = value
        return parent
    parent_start = _parse_day(parent.start_date) or start
    parent_end = _parse_day(parent.end_date) or (end + timedelta(days=1))
    new_start = min(parent_start, start)
    new_end = max(parent_end, end + timedelta(days=1))
    if (new_start, new_end) != (parent_start, parent_end):
        process_schedule.set_dates(parent, _with_day(parent.start_date, new_start), _with_day(parent.end_date, new_end))
    return parent


def import_my_issues(db: Session, client: Client, settings: Settings, issue_ids: Iterable[int]) -> dict:
    """
    チケットをタスクにしてつなぐ（取り込んだ自分のチケットのプロジェクトの下の末尾に、番号の順で足す）。
    すでにどれかのタスクとつながっているもの・見つからないものは飛ばす。
    """
    wanted = sorted({int(issue_id) for issue_id in issue_ids})
    linked_ids = {
        link.issue_id
        for link in db.query(RedmineIssueModel).all()
        if db.get(TaskModel, link.task_id) is not None
    }
    found = client.issues_by_ids(issue_id for issue_id in wanted if issue_id not in linked_ids) if wanted else {}
    targets = [found[issue_id] for issue_id in wanted if issue_id in found]
    skipped = len(wanted) - len(targets)
    if not targets:
        return {"imported": [], "skipped": skipped, "parent_task_id": None}

    spans = [_issue_dates(issue) for issue in targets]
    parent = _my_issues_parent(db, min(start for start, _ in spans), max(end for _, end in spans))
    sortorder = occurrence_service.next_sortorder(db, parent.id)
    imported: list[RedmineIssueModel] = []
    for issue, (start, due) in zip(targets, spans):
        closed = client.is_closed(issue)
        values = redmine_values(issue, closed, process_row=False)
        now = now_string()
        task = TaskModel(
            text=sanitize_task_text(values["subject"]) or f"#{issue['id']}",
            start_date=f"{start.isoformat()} 00:00:00",
            end_date=f"{(due + timedelta(days=1)).isoformat()} 00:00:00",
            progress=values["progress"] / 100,
            parent=parent.id,
            kind_task=1,
            owner_id=0,
            sortorder=sortorder,
            memo=values["memo"] or None,
            created_at=now,
            updated_at=now,
        )
        task.duration = calculate_duration(task.start_date, task.end_date)
        sortorder += 1
        db.add(task)
        occurrence_service.sync_task(db, task)
        link = RedmineIssueModel(
            task_id=task.id,
            issue_id=int(issue["id"]),
            project_id=int((issue.get("project") or {}).get("id") or 0) or None,
        )
        remember_status(link, issue)
        # 取り込んだときの両方の値を控える（Redmine の値とアプリの値の小さな違い、例えば日付の無いチケットは、同期に出さない）
        store_snapshot(link, {**app_values(TaskContext(task=task, steps=[])), PARENT_FIELD: app_parent_of(db, task)}, values)
        db.add(link)
        imported.append(link)
    db.commit()
    return {"imported": imported, "skipped": skipped, "parent_task_id": parent.id}
