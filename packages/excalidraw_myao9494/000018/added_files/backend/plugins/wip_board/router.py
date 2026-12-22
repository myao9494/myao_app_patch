"""WIP ボードの API（/api/wip/*）"""
import functools
import logging
from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

import os
from urllib.parse import urlsplit

from . import apikey, backup, lookups, pull_cache, snapshots, timing
from .check_connection import run_checks
from .config import ConfigError, ConfigExistsError, WipConfig, config_path_for, create_config, load_config, save_config
from .issue_edit import EditConflictError, EditInputError, IssueChanges, read_issue, update_issue
from .issues import (
    COMMENT_READS_PER_PULL, MISSING, CommentReader, fetch_board_issues, fetch_issues_by_ids, fetch_open_issues, high_priority_ids, normalize_issue, open_descendants,
    unit_parents_of,
)
from .redmine_client import API_KEY_ENV, URL_ENV, RedmineClient, RedmineError, api_key_from_env, same_redmine, url_from_env
from .relatives import read_relatives
from .registry import RegistryLockTimeout, RegistryReadError, load_registry, registry_lock, save_registry
from .setup import list_members, probe

router = APIRouter(prefix="/api/wip", tags=["wip-board"])
logger = logging.getLogger(__name__)


def timed(name: str):
    """呼び出し 1 回を同期の時間のログ（logs/wip-sync.log）に「段階」として書く"""
    def decorate(func):
        @functools.wraps(func)
        def wrapper(*args, **kwargs):
            with timing.stage(name):
                return func(*args, **kwargs)
        return wrapper
    return decorate


class PullRequest(BaseModel):
    filepath: str
    # ボードにあるチケットの ID（Redmine 側の変更を反映するため、今の状態も返す）
    boardIds: list[int] = []
    # 付箋が最新のコメントを読んだときのチケットの更新日時（チケット番号 → 更新日時）。同じなら読み直さない。
    # 古い画面は送らない（そのときは全部読む。1 回の取得で読むのは COMMENT_READS_PER_PULL 件まで）
    commentKnown: dict[int, str | None] = {}
    # 同期の確認画面の取得で返した snapshot。実行の取得でこれを送ると、その後に更新されたチケットだけを読む（snapshots.py）
    since: str | None = None


class PushUpdate(BaseModel):
    """1 件の書き戻し。送られた項目だけ変える（assigneeId: null は担当者なし、dueDate: null は期日なし）"""

    id: int
    assigneeId: int | None = None
    statusName: str | None = None
    subject: str | None = None
    notes: str | None = None
    # 期日（YYYY-MM-DD）
    dueDate: str | None = None
    # 開始日（YYYY-MM-DD。定期タスクの月の枠に入れたとき、次の開始日にする）
    startDate: str | None = None


class PushRequest(BaseModel):
    filepath: str
    updates: list[PushUpdate]


class CreateItem(BaseModel):
    """1 件の登録。elementId は付箋（四角）の要素 ID で、二重登録を防ぐ鍵になる"""

    elementId: str
    subject: str
    project: str
    assigneeId: int | None = None
    statusName: str | None = None
    notes: str | None = None
    # 期日（YYYY-MM-DD。付箋の「期日: 12/10」の行）
    dueDate: str | None = None


class CreateRequest(BaseModel):
    filepath: str
    items: list[CreateItem]


class FilepathRequest(BaseModel):
    filepath: str


class SaveConfigRequest(BaseModel):
    filepath: str
    config: dict


# E2E だけ: テストごとに偽の Redmine を空いたポートで立てるので、この PC（127.0.0.1）の Redmine なら REDMINE_URL と比べない
E2E_LOCAL_REDMINE_ENV = "WIP_E2E_LOCAL_REDMINE"


def _e2e_local_redmine(url: str) -> bool:
    if os.environ.get(E2E_LOCAL_REDMINE_ENV, "").strip() != "1":
        return False
    parts = urlsplit(url.strip())
    return parts.scheme == "http" and parts.hostname == "127.0.0.1"


def redmine_url_allowed(url: str) -> bool:
    """この PC の API キーを、この Redmine に送ってよいか（この PC の REDMINE_URL と同じ Redmine か）"""
    if _e2e_local_redmine(url):
        return True
    pc_url = url_from_env()
    return bool(pc_url) and same_redmine(url, pc_url)


def make_url_client(url: str) -> RedmineClient:
    api_key = api_key_from_env()
    if not api_key:
        raise HTTPException(
            status_code=400,
            detail=f"環境変数 {API_KEY_ENV} が設定されていません。WIP ボードのパネルの「API キーを設定」で、Redmine の個人設定の API アクセスキーを設定してください",
        )
    if redmine_url_allowed(url):
        return RedmineClient(url, api_key)
    pc_url = url_from_env()
    if not pc_url:
        raise HTTPException(
            status_code=400,
            detail=(
                f"この PC の環境変数 {URL_ENV}（API キーを送ってよい Redmine）が設定されていません。"
                "WIP ボードのパネルの「API キーを設定」でキーを入れ直すと、この図面の Redmine の URL もいっしょに保存します"
            ),
        )
    if not same_redmine(url, pc_url):
        # 共有の .wip.json の URL を書き換えられても、この PC の API キーをほかのサーバーへ送らない
        raise HTTPException(
            status_code=400,
            detail=(
                f"この図面の Redmine（{url}）は、この PC の {URL_ENV}（{pc_url}）と違うので、API キーを送りません。"
                f".wip.json の URL を確かめてください。この Redmine を使うなら「API キーを設定」でこの Redmine のキーを入れ直してください"
            ),
        )
    return RedmineClient(url, api_key)


def make_key_client(url: str, api_key: str) -> RedmineClient:
    """保存する前の API キーを試すためのクライアント"""
    return RedmineClient(url, api_key)


def make_client(config: WipConfig) -> RedmineClient:
    return make_url_client(config.redmine.url)


def _require_config(filepath: str) -> WipConfig:
    try:
        config = load_config(Path(filepath))
    except ConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if config is None:
        raise HTTPException(status_code=404, detail=f"{config_path_for(Path(filepath)).name} がありません")
    return config


@router.get("/config")
def get_config(filepath: str):
    """図面の WIP ボード設定。exists が false ならふつうの図面（WIP の画面を出さない）。トークンの値は返さない。"""
    try:
        config = load_config(Path(filepath))
    except ConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "exists": config is not None,
        "configPath": str(config_path_for(Path(filepath))),
        "config": config.model_dump() if config else None,
        "tokenConfigured": api_key_from_env() is not None,
        # キーを、この図面の Redmine に送ってよいか（この PC の REDMINE_URL と同じか）。false なら同期しない
        "redmineUrlMatches": bool(config) and redmine_url_allowed(config.redmine.url),
    }


@router.post("/pull")
@timed("取得")
def pull(request: PullRequest):
    """Redmine からチケットを取ってくる（読み取りだけ）。

    - issues: ボードに載せる候補（メインの未完了でメンバーが担当か担当者なし、サブの未完了でメンバーが担当）
    - boardIssues: ボードにあるチケットの今の状態（完了・メンバー以外の担当も含む）。scope はメイン / サブの未完了か
    - snapshot: この取得の控えの名前。次の取得（同期の実行）で since に送ると、確認画面からの差分だけを読む（snapshots.py）

    確認画面の取得も、この PC のキャッシュ（pull_cache.py）があれば前回の同期からの差分だけを読む。
    """
    config = _require_config(request.filepath)
    client = make_client(config)
    projects = (tuple(config.redmine.projects), tuple(config.redmine.subProjects))
    try:
        high = high_priority_ids(client)
        snapshot = snapshots.take(request.since, request.filepath, client.base_url, projects)
        if snapshot is not None:
            result = _diff_pull(client, config, request, high, projects, snapshot.per_project, snapshot.board_extra,
                                since=snapshot.stamp, stamp=snapshot.stamp, full_at=snapshot.full_at,
                                diff_count=snapshot.diff_count, label="確認画面からの差分")
            if result is not None:
                return result
        cached, reason = pull_cache.load(client.base_url, projects, client.api_key)
        if cached is not None:
            stamp = _clock(client, config)
            result = None if stamp is None else _diff_pull(
                client, config, request, high, projects, cached.per_project, cached.board_extra,
                since=pull_cache.overlapped(cached.stamp), stamp=stamp, full_at=cached.full_at,
                diff_count=cached.diff_count + 1, label=f"キャッシュから差分（全件取得の後 {cached.diff_count + 1} 回目）")
            if result is not None:
                return result
            reason = "Redmine の時計か完了のステータスが読めない"
        return _full_pull(client, config, request, high, projects, reason)
    except RedmineError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


def _scoped_projects(config: WipConfig) -> list[tuple[str, str]]:
    return [("main", p) for p in config.redmine.projects] + [("sub", p) for p in config.redmine.subProjects]


def _clock(client: RedmineClient, config: WipConfig) -> str | None:
    """Redmine の時計（メインのプロジェクトで最後に更新されたチケットの更新日時）。この後の変更は必ずこの日時以降になる"""
    scoped = _scoped_projects(config)
    try:
        return client.latest_updated_on(scoped[0][1]) if scoped else None
    except RedmineError:
        return None  # 読めなくても取得は続ける（次の取得で差分を使わないだけ）


def _merge_projects(per_project: list[tuple[str, str, dict[int, dict]]]) -> tuple[dict[int, dict], dict[int, str]]:
    """プロジェクトごとの未完了チケットを 1 つにする（fetch_open_issues と同じく、先に出た方（メイン）を優先）"""
    raws: dict[int, dict] = {}
    scopes: dict[int, str] = {}
    for scope, _project, found in per_project:
        for issue_id, raw in found.items():
            raws.setdefault(issue_id, raw)
            scopes.setdefault(issue_id, scope)
    return raws, scopes


def _respond(client, config, request: PullRequest, high, raws, scopes, extra, comments) -> dict:
    known = {**extra, **raws}
    board_ids = [i for i in request.boardIds if i in known]  # Redmine で見つからなかったものは返さない（全部読むときと同じ）
    # ボードにある付箋を先に読む（1 回に読めるコメントの件数を、取り込んでいない候補で使い切らない）
    board = fetch_issues_by_ids(client, board_ids, high, scopes, unit_parents_of(raws, config.redmine.unitTrackers), known, comments)
    return {
        "issues": fetch_board_issues(client, config, high, (raws, scopes), comments),
        "boardIssues": board,
        # コメントを読めなかった付箋（確認画面に番号を出す）
        "commentFailed": sorted(comments.failed & set(board_ids)),
    }


def _finish(client, request: PullRequest, projects, body: dict, stamp: str | None, per_project, extra, full_at, diff_count) -> dict:
    """次の取得のために、控え（実行の取得用）とこの PC のキャッシュを書く"""
    if stamp:
        body["snapshot"] = snapshots.keep(snapshots.Snapshot(
            filepath=request.filepath, base_url=client.base_url, projects=projects, stamp=stamp,
            per_project=per_project, board_extra=extra, full_at=full_at, diff_count=diff_count,
        ))
        pull_cache.save(client.base_url, projects, client.api_key, pull_cache.Cached(
            stamp=stamp, per_project=per_project, board_extra=extra, full_at=full_at, diff_count=diff_count,
        ))
    return body


def _full_pull(client, config: WipConfig, request: PullRequest, high, projects, reason: str) -> dict:
    # 一覧より先に Redmine の時計を読む（この後の変更は、必ずこの日時以降の更新日時になる）
    stamp = _clock(client, config)
    per_project = [(scope, project, {raw["id"]: raw for raw in client.iter_open_issues(project)})
                   for scope, project in _scoped_projects(config)]
    raws, scopes = _merge_projects(per_project)
    rest = [i for i in dict.fromkeys(request.boardIds) if i not in raws]
    extra = {raw["id"]: raw for raw in client.issues_by_ids(rest)} if rest else {}
    body = _respond(client, config, request, high, raws, scopes, extra, CommentReader(client, request.commentKnown))
    timing.note(f"全件取り直し（{reason}）" if reason else "全件取り直し")
    return _finish(client, request, projects, body, stamp, per_project, extra, pull_cache.now_seconds(), 0)


def _diff_pull(client, config: WipConfig, request: PullRequest, high, projects, base_per_project, base_extra, *,
               since: str, stamp: str, full_at: float, diff_count: int, label: str) -> dict | None:
    """前の取得（確認画面の控え・この PC のキャッシュ）に、since 以降に更新されたチケットだけを重ねる。
    完了のステータスが分からなければ None（全部読む）"""
    try:
        closed = lookups.closed_status_ids(client)
    except RedmineError:
        return None
    if not closed:
        return None
    per_project = [(scope, project, dict(found)) for scope, project, found in base_per_project]
    before: dict[int, str | None] = {i: raw.get("updated_on") for i, raw in base_extra.items()}
    for _scope, _project, found in base_per_project:
        before.update({i: raw.get("updated_on") for i, raw in found.items()})
    changed: dict[int, dict] = {}
    seen_in: dict[int, list[int]] = {}
    for index, (_scope, project, _found) in enumerate(per_project):
        for raw in client.iter_issues_updated_since(project, since):
            seen_in.setdefault(raw["id"], []).append(index)
            # updated_on>=since なので、控えと同じもの（変わっていない）も返ってくる
            if before.get(raw["id"], object()) != raw.get("updated_on"):
                changed[raw["id"]] = raw
    for issue_id, raw in changed.items():
        # 今あるプロジェクトだけに入れ直す（設定にあるほかのプロジェクトへ移ったものを、前のプロジェクトに残さない）
        for _scope, _project, found in per_project:
            found.pop(issue_id, None)
        if not _is_closed(raw, closed):
            for index in seen_in[issue_id]:
                per_project[index][2][issue_id] = raw
    raws, scopes = _merge_projects(per_project)

    rest = [i for i in dict.fromkeys(request.boardIds) if i not in raws]
    extra = {i: changed.get(i) or base_extra[i] for i in rest if i in changed or i in base_extra}
    recheck = [i for i in extra if i not in changed]
    if recheck:
        again = [raw for raw in client.issues_by_ids(recheck, updated_since=since)
                 if before.get(raw["id"], object()) != raw.get("updated_on")]
        extra.update({raw["id"]: raw for raw in again})
        recheck = [raw["id"] for raw in again]
    unknown = [i for i in rest if i not in extra]  # 前の取得の後にボードに載ったもの
    fresh = client.issues_by_ids(unknown) if unknown else []
    extra.update({raw["id"]: raw for raw in fresh})
    # 実行の取得では、変わったチケットのコメントだけを読む（確認画面で読み切れなかった分を、実行でまた 50 件読まない）
    updated = set(changed) | set(recheck) | {raw["id"] for raw in fresh}
    only = updated if label == "確認画面からの差分" else None
    body = _respond(client, config, request, high, raws, scopes, extra, CommentReader(client, request.commentKnown, only=only))
    timing.note(f"{label}（その後に更新 {len(changed)} 件）")
    # キャッシュには、ほかの図面のボードにある完了チケットも残す（次の全件取得で入れ替わる）
    return _finish(client, request, projects, body, stamp, per_project, {**base_extra, **extra}, full_at, diff_count)


def _is_closed(raw: dict, closed: set[int]) -> bool:
    status = raw.get("status") or {}
    if "is_closed" in status:
        return bool(status["is_closed"])
    return status.get("id") in closed


def _issue_payload(update: PushUpdate, status_ids: dict[str, int]) -> dict:
    issue: dict = {}
    if "assigneeId" in update.model_fields_set:
        issue["assigned_to_id"] = update.assigneeId if update.assigneeId is not None else ""
    if update.statusName is not None:
        if update.statusName not in status_ids:
            raise RedmineError(f"ステータス「{update.statusName}」が Redmine にありません。設定の columns を確認してください")
        issue["status_id"] = status_ids[update.statusName]
    if update.subject is not None:
        issue["subject"] = update.subject
    if update.notes:
        issue["notes"] = update.notes
    if "startDate" in update.model_fields_set:
        issue["start_date"] = update.startDate or ""
    if "dueDate" in update.model_fields_set:
        # 空文字で送ると Redmine は期日を空にする
        issue["due_date"] = update.dueDate or ""
    return issue


class DescendantsRequest(BaseModel):
    filepath: str
    ids: list[int]


@router.post("/descendants")
@timed("子・孫の取得")
def descendants(request: DescendantsRequest):
    """ゴミ箱に入れたチケットの未完了の子・孫…（親を完了にする前に、子から完了にするため）。"""
    config = _require_config(request.filepath)
    client = make_client(config)
    try:
        return {"descendants": {str(issue_id): open_descendants(client, issue_id) for issue_id in request.ids}}
    except RedmineError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.post("/push")
@timed("書き戻し")
def push(request: PushRequest):
    """ボードでの変更（担当・ステータス・件名・注記・開始日・期日）を Redmine に書き戻す。1 件の失敗でほかを止めない。"""
    config = _require_config(request.filepath)
    client = make_client(config)
    status_ids: dict[str, int] = {}
    if any(update.statusName for update in request.updates):
        try:
            status_ids = lookups.status_ids(client, {u.statusName for u in request.updates if u.statusName})
        except RedmineError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

    # Redmine の REST API に一括更新は無い（bulk_update は画面用で API キーでは使えない）ので、1 件ずつ順に書く（並列にはしない）。
    # 書いた後の読み直しは、1 件ずつではなく最後にまとめて一覧で読む（100 件で 1 回）
    results: list[dict] = []
    written: list[PushUpdate] = []
    for update in request.updates:
        try:
            client.put(f"/issues/{update.id}.json", {"issue": _issue_payload(update, status_ids)})
            written.append(update)
            results.append({"id": update.id, "ok": True, "error": None})
        except RedmineError as exc:
            results.append({"id": update.id, "ok": False, "error": str(exc)})
    reread = _reread(client, [u.id for u in written if _needs_check(u)])
    for update in written:
        ignored = _ignored_changes(reread.get(update.id), update)
        if ignored:
            result = next(r for r in results if r["id"] == update.id and r["ok"])
            result.update(ok=False, error=ignored)
    return {"results": results}


def _needs_check(update: PushUpdate) -> bool:
    """Redmine が黙って無視することのある項目（担当・ステータス・開始日・期日）を書いたか"""
    fields = update.model_fields_set
    return update.statusName is not None or bool({"assigneeId", "dueDate", "startDate"} & fields)


def _reread(client: RedmineClient, ids: list[int]) -> dict[int, dict]:
    """書いたチケットをまとめて読み直す。読めなければ空（確かめずに成功とする）"""
    if not ids:
        return {}
    try:
        return {raw["id"]: raw for raw in client.issues_by_ids(ids)}
    except RedmineError:
        return {}


def _ignored_changes(issue: dict | None, update: PushUpdate) -> str | None:
    """書いた担当・ステータス・開始日・期日が本当に変わったかを読み直して確かめる。

    Redmine は、ワークフローで許されないステータスの変更や、割り当てられない担当者、編集できない期日（フィールドの権限）を、
    エラーにせず黙って無視する（204）。
    そのまま成功にすると、付箋だけ動いて次の同期で戻ってしまうので、変わっていなければ理由を返す（失敗として扱う）。
    読み直せないときは確かめずに成功とする。
    """
    check_status = update.statusName is not None
    check_assignee = "assigneeId" in update.model_fields_set
    check_due = "dueDate" in update.model_fields_set
    check_start = "startDate" in update.model_fields_set
    if issue is None or (not check_status and not check_assignee and not check_due and not check_start):
        return None
    problems = []
    actual_status = (issue.get("status") or {}).get("name")
    if check_status and actual_status != update.statusName:
        problems.append(f"ステータスを「{update.statusName}」にできませんでした（Redmine では「{actual_status}」のまま）")
    actual_assignee = (issue.get("assigned_to") or {}).get("id")
    if check_assignee and actual_assignee != update.assigneeId:
        problems.append("担当者を変えられませんでした（割り当てられない人の可能性があります）")
    actual_start = issue.get("start_date") or None
    if check_start and actual_start != (update.startDate or None):
        wanted = update.startDate or "なし"
        problems.append(f"開始日を {wanted} にできませんでした（Redmine では {actual_start or 'なし'} のまま）")
    actual_due = issue.get("due_date") or None
    if check_due and actual_due != (update.dueDate or None):
        wanted = update.dueDate or "なし"
        problems.append(f"期日を {wanted} にできませんでした（Redmine では {actual_due or 'なし'} のまま）")
    if not problems:
        return None
    # 理由（権限・ワークフロー）と対処はパネルがまとめて 1 回だけ出す
    return "、".join(problems)


def _status_ids(client: RedmineClient, need: set[str] | frozenset[str] = frozenset()) -> dict[str, int]:
    return lookups.status_ids(client, need)


def _create_payload(item: CreateItem, config: WipConfig, status_ids: dict[str, int]) -> dict:
    issue: dict = {"project_id": item.project, "subject": item.subject}
    if item.assigneeId is not None:
        issue["assigned_to_id"] = item.assigneeId
    if item.statusName is not None:
        if item.statusName not in status_ids:
            raise RedmineError(f"ステータス「{item.statusName}」が Redmine にありません。設定の columns を確認してください")
        issue["status_id"] = status_ids[item.statusName]
    if item.dueDate:
        issue["due_date"] = item.dueDate
    if config.redmine.trackerId is not None:
        issue["tracker_id"] = config.redmine.trackerId
    if config.redmine.customFields:
        issue["custom_fields"] = [{"id": int(k), "value": v} for k, v in config.redmine.customFields.items()]
    return issue


@router.post("/create")
@timed("登録")
def create(request: CreateRequest):
    """未登録のタスクを Redmine に登録する。

    共有フォルダのロックの中で登録の記録を読み、すでに登録した付箋（elementId）は登録し直さずに既存のチケットを返す。
    1 件の失敗でほかを止めない。待ちの理由（notes）は登録の後に注記として足す。
    1 件ごとに、ロックの日時を新しくし、記録を読み直す（ほかの PC が足した記録を消さない）。
    記録を読めなければその付箋は登録しない。作った後に記録を書けなくても、作ったチケットは返す
    （付箋はチケット番号の付箋に置き換わるので、次の同期で二重に登録しない）。
    """
    drawing = Path(request.filepath)
    config = _require_config(request.filepath)
    client = make_client(config)
    results = []
    try:
        with registry_lock(drawing) as refresh:
            status_ids: dict[str, int] | None = None
            for item in request.items:
                try:
                    refresh()
                    registry = load_registry(drawing)
                    if item.elementId in registry:
                        # もう登録してある（ほかの人の同期が先に登録した）。登録し直さず、そのチケットを返す
                        issue_id = registry[item.elementId]
                        try:
                            found = fetch_issues_by_ids(client, [issue_id])
                        except RedmineError:
                            found = []
                        results.append({"elementId": item.elementId, "ok": True, "existed": True, "error": None,
                                        "issue": found[0] if found else {"id": issue_id}})
                        continue
                    if item.statusName is not None and status_ids is None:
                        status_ids = _status_ids(client, {i.statusName for i in request.items if i.statusName})
                    payload = _create_payload(item, config, status_ids or {})
                    created = client.post("/issues.json", {"issue": payload})["issue"]
                    try:
                        # 問い合わせている間にほかの PC が足した記録を消さないよう、書く直前に読み直す
                        save_registry(drawing, {**load_registry(drawing), item.elementId: created["id"]})
                    except (OSError, RegistryReadError) as exc:
                        logger.warning("登録の記録を書けませんでした（#%s）: %s", created["id"], exc)
                    warning = None
                    wanted = payload.get("status_id")
                    if wanted is not None and (created.get("status") or {}).get("id") != wanted:
                        # 「新規作成 → そのステータス」のワークフローがない Redmine は、作成時のステータスを黙って無視する。
                        # 作った後の変更（新規 → 進行中 など）でそろえる。断られたら、実際のステータスのまま理由を返す
                        actual = (created.get("status") or {}).get("name", "")
                        try:
                            client.put(f"/issues/{created['id']}.json", {"issue": {"status_id": wanted}})
                            # 変更も黙って無視されることがあるので、読み直して確かめる（読めなければ変わったとみなす）
                            try:
                                now = client.get(f"/issues/{created['id']}.json")["issue"].get("status") or {}
                            except (RedmineError, KeyError):
                                now = {"id": wanted, "name": item.statusName}
                            if now.get("id") == wanted:
                                created = {**created, "status": {"id": wanted, "name": item.statusName}}
                            else:
                                warning = f"#{created['id']} は「{item.statusName}」にできず「{actual}」で登録しました"
                        except RedmineError as exc:
                            warning = f"#{created['id']} は「{item.statusName}」にできず「{actual}」で登録しました（{exc}）"
                    if item.notes:
                        try:
                            client.put(f"/issues/{created['id']}.json", {"issue": {"notes": item.notes}})
                        except RedmineError:
                            pass  # 登録はできている。注記は次の同期で書き直される
                    results.append({"elementId": item.elementId, "ok": True, "existed": False, "error": None,
                                    "warning": warning, "issue": normalize_issue(created, client)})
                except (RedmineError, KeyError, RegistryReadError) as exc:
                    results.append({"elementId": item.elementId, "ok": False, "existed": False, "error": str(exc), "issue": None})
    except RegistryLockTimeout as exc:
        raise HTTPException(status_code=423, detail=str(exc)) from exc
    except OSError as exc:
        # ロックを作れない（共有フォルダにつながらない・書けない）。まだ何も登録していない
        raise HTTPException(
            status_code=503, detail=f"共有フォルダに登録の記録を書けません（{exc}）。共有フォルダにつながるか確かめて、同期し直してください"
        ) from exc
    return {"results": results}


class IssueUpdateRequest(BaseModel):
    filepath: str
    id: int
    # 画面を開いたときの updated_on（違っていたら、ほかの人の変更を上書きしないよう保存しない）
    updatedOn: str | None = None
    changes: IssueChanges


@router.get("/issue")
def get_issue(filepath: str, id: int):
    """「タスクの編集」画面に出すチケット（題名・開始日・期日・担当者・ステータス・進捗率・説明）と選べるステータス。issue_edit.py"""
    config = _require_config(filepath)
    client = make_client(config)
    try:
        return read_issue(client, id, high_priority_ids(client))
    except (RedmineError, KeyError) as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get("/relatives")
def get_relatives(filepath: str, id: int):
    """関連タスクの強調: チケットの親・兄弟・子（番号・題名・URL）。relatives.py"""
    config = _require_config(filepath)
    client = make_client(config)
    try:
        return read_relatives(client, id)
    except (RedmineError, KeyError) as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.post("/issue/update")
def post_issue_update(request: IssueUpdateRequest):
    """「タスクの編集」画面の保存。変えた項目だけを Redmine に書き、読み直したチケットを返す。issue_edit.py"""
    config = _require_config(request.filepath)
    client = make_client(config)
    try:
        return update_issue(client, request.id, request.updatedOn, request.changes, high_priority_ids(client))
    except EditInputError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except EditConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except (RedmineError, KeyError) as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.post("/config")
def update_config(request: SaveConfigRequest):
    """設定画面からの保存。形を確かめてから図面の隣の .wip.json に書く（API キーは書かない）。"""
    try:
        config = save_config(Path(request.filepath), request.config)
    except ConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"config": config.model_dump()}


@router.post("/check")
def check(request: FilepathRequest):
    """接続テスト（読み取りだけ）。接続確認スクリプトと同じ内容を 1 行ずつ返す。"""
    config = _require_config(request.filepath)
    if not api_key_from_env():
        return {"ok": False, "lines": [f"[NG] 環境変数 {API_KEY_ENV} が設定されていません（Redmine の個人設定 → API アクセスキー）"]}
    lines = run_checks(make_client(config), config.redmine.all_projects)
    return {"ok": not any(line.startswith("[NG]") for line in lines), "lines": lines}


class BackupRequest(BaseModel):
    filepath: str
    # 人（/api/wip/me の memberKey。わからなければ null で、この PC のログイン名を使う）
    member: str | None = None
    # 保存しようとした図面の中身（.excalidraw の JSON と同じ形）
    data: dict


@router.post("/backup")
def save_backup(request: BackupRequest):
    """保存のたびの、人ごとの控え（この PC のローカルのフォルダ。共有フォルダもその設定も読まない）。backup.py"""
    try:
        path = backup.write_backup(request.filepath, request.data, request.member)
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"控えを書けませんでした: {exc}") from exc
    return {"path": str(path)}


@router.get("/me")
def me(filepath: str):
    """この PC の API キーの持ち主と、設定の人の対応（「自分の作業」の表示に使う）。人にいなければ memberKey は null。"""
    config = _require_config(filepath)
    client = make_client(config)
    try:
        user = client.get("/users/current.json")["user"]
    except (RedmineError, KeyError) as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    member = next((m for m in config.members if m.redmineUserId == user.get("id")), None)
    return {
        "userId": user.get("id"),
        "login": user.get("login"),
        "memberKey": member.key if member else None,
        "memberName": member.name if member else None,
    }


# --- この PC の API キー（環境変数 REDMINE_API_KEY）を画面から設定する ---

class SaveApiKeyRequest(BaseModel):
    apiKey: str
    # あれば、保存する前にこの Redmine で試す（受け付けてもらえないキーは保存しない）
    url: str | None = None


@router.get("/apikey")
def apikey_info():
    """保存先（Windows はユーザー環境変数、Mac はシェルの設定ファイル）と、今キーがあるか（値は返さない）"""
    return {**apikey.storage_of(), "configured": bool(api_key_from_env())}


@router.post("/apikey")
def save_apikey(request: SaveApiKeyRequest):
    """API キーを Redmine で試してから保存し、動いているサーバーにもすぐ効かせる。キーは返さず、ログにも出さない"""
    url = (request.url or "").strip()
    try:
        key = apikey.validate(request.apiKey)
        saved_url = apikey.validate_url(url) if url else None
    except apikey.ApiKeyError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    user_name = None
    if url:
        try:
            user = make_key_client(url, key).get("/users/current.json").get("user", {})
        except RedmineError as exc:
            if exc.status == 401:
                raise HTTPException(
                    status_code=400,
                    detail="Redmine にこの API キーを受け付けてもらえません（401）。「個人設定」→「API アクセスキー」の値か確かめてください",
                ) from exc
            raise HTTPException(status_code=502, detail=str(exc)) from exc
        user_name = f"{user.get('lastname', '')} {user.get('firstname', '')}".strip() or user.get("login")
    try:
        # 試した Redmine の URL を、キーを送ってよい Redmine（REDMINE_URL）としていっしょに保存する
        target = apikey.save_api_key(key, url=saved_url)
    except apikey.ApiKeyError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    os.environ[API_KEY_ENV] = key
    if saved_url:
        os.environ[URL_ENV] = saved_url
    return {"target": target, "userName": user_name}


# --- WIP ボードを始める（設定のない図面に .wip.json を作る） ---

class SetupUrlRequest(BaseModel):
    url: str


class SetupMembersRequest(BaseModel):
    url: str
    projects: list[str]


@router.get("/setup/defaults")
def setup_defaults():
    """設定画面の下書きの URL（各 PC の環境変数 REDMINE_URL。なければ空）と、API キーがあるか（値は返さない）"""
    return {"url": (url_from_env() or "").strip(), "tokenConfigured": bool(api_key_from_env())}


@router.post("/setup/probe")
def setup_probe(request: SetupUrlRequest):
    """API キーの持ち主・プロジェクト・ステータス名（読むだけ）"""
    client = make_url_client(request.url.strip())
    try:
        return probe(client)
    except RedmineError as exc:
        raise HTTPException(status_code=502, detail=f"Redmine につながりません: {exc}") from exc


@router.post("/setup/members")
def setup_members(request: SetupMembersRequest):
    """選んだプロジェクトのメンバー（読むだけ）"""
    client = make_url_client(request.url.strip())
    try:
        return {"members": list_members(client, request.projects)}
    except RedmineError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"プロジェクトのメンバーを読めません（{exc}）。人の名前と Redmine のユーザー ID を手で入れてください",
        ) from exc


@router.post("/setup/create")
def setup_create(request: SaveConfigRequest):
    """設定ファイルを新しく作る。すでにあれば 409 で、上書きしない"""
    try:
        config = create_config(Path(request.filepath), request.config)
    except ConfigExistsError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"config": config.model_dump(), "configPath": str(config_path_for(Path(request.filepath)))}


class CommentsRequest(BaseModel):
    filepath: str
    # チケット番号 → 付箋が覚えているチケットの更新日時（控えの鍵。/api/wip/pull で返した updatedOn）
    items: dict[int, str | None] = Field(max_length=COMMENT_READS_PER_PULL)


@router.post("/comments")
@timed("コメントの続き")
def comments(request: CommentsRequest):
    """同期の取得で読み切れなかった最新のコメントを、1 件ずつ順に読む（同期のあとに画面が少しずつ呼ぶ）。読めなかったものは failed"""
    reader = CommentReader(make_client(_require_config(request.filepath)))
    found = {i: reader.read({"id": i, "updated_on": updated}) for i, updated in request.items.items()}
    return {"comments": {i: c for i, c in found.items() if c is not MISSING}, "failed": sorted(reader.failed)}


class SyncTimingStage(BaseModel):
    name: str
    ms: float


class SyncTimingRequest(BaseModel):
    filepath: str
    label: str
    stages: list[SyncTimingStage]


@router.post("/sync-timing")
def sync_timing(request: SyncTimingRequest):
    """画面で測った同期の段階ごとの時間を、同期の時間のログに書く（図面の名前と秒数だけ）"""
    stages = "・".join(f"{stage.name} {stage.ms / 1000:.2f}秒" for stage in request.stages)
    timing.write(f"[画面] {request.label} {Path(request.filepath).name}: {stages}")
    return {"ok": True}
