"""WIP ボードの API（/api/wip/*）"""
import logging
from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

import os

from . import apikey, backup
from .check_connection import run_checks
from .config import ConfigError, ConfigExistsError, WipConfig, config_path_for, create_config, load_config, save_config
from .issue_edit import EditConflictError, EditInputError, IssueChanges, read_issue, update_issue
from .issues import fetch_board_issues, fetch_issues_by_ids, fetch_open_issues, high_priority_ids, normalize_issue
from .redmine_client import API_KEY_ENV, RedmineClient, RedmineError, api_key_from_env
from .relatives import read_relatives
from .registry import RegistryLockTimeout, RegistryReadError, load_registry, registry_lock, save_registry
from .setup import list_members, probe

router = APIRouter(prefix="/api/wip", tags=["wip-board"])
logger = logging.getLogger(__name__)


class PullRequest(BaseModel):
    filepath: str
    # ボードにあるチケットの ID（Redmine 側の変更を反映するため、今の状態も返す）
    boardIds: list[int] = []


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


def make_url_client(url: str) -> RedmineClient:
    api_key = api_key_from_env()
    if not api_key:
        raise HTTPException(
            status_code=400,
            detail=f"環境変数 {API_KEY_ENV} が設定されていません。WIP ボードのパネルの「API キーを設定」で、Redmine の個人設定の API アクセスキーを設定してください",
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
    }


@router.post("/pull")
def pull(request: PullRequest):
    """Redmine からチケットを取ってくる（読み取りだけ）。

    - issues: ボードに載せる候補（メインの未完了でメンバーが担当か担当者なし、サブの未完了でメンバーが担当）
    - boardIssues: ボードにあるチケットの今の状態（完了・メンバー以外の担当も含む）。scope はメイン / サブの未完了か
    """
    config = _require_config(request.filepath)
    client = make_client(config)
    try:
        high = high_priority_ids(client)
        opened = fetch_open_issues(client, config)
        return {
            "issues": fetch_board_issues(client, config, high, opened),
            "boardIssues": fetch_issues_by_ids(client, request.boardIds, high, opened[1]),
        }
    except RedmineError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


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


@router.post("/push")
def push(request: PushRequest):
    """ボードでの変更（担当・ステータス・件名・注記・開始日・期日）を Redmine に書き戻す。1 件の失敗でほかを止めない。"""
    config = _require_config(request.filepath)
    client = make_client(config)
    status_ids: dict[str, int] = {}
    if any(update.statusName for update in request.updates):
        try:
            status_ids = {s["name"]: s["id"] for s in client.get("/issue_statuses.json").get("issue_statuses", [])}
        except RedmineError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

    results = []
    for update in request.updates:
        try:
            client.put(f"/issues/{update.id}.json", {"issue": _issue_payload(update, status_ids)})
            ignored = _ignored_changes(client, update)
            if ignored:
                results.append({"id": update.id, "ok": False, "error": ignored})
            else:
                results.append({"id": update.id, "ok": True, "error": None})
        except RedmineError as exc:
            results.append({"id": update.id, "ok": False, "error": str(exc)})
    return {"results": results}


def _ignored_changes(client: RedmineClient, update: PushUpdate) -> str | None:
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
    if not check_status and not check_assignee and not check_due and not check_start:
        return None
    try:
        issue = client.get(f"/issues/{update.id}.json")["issue"]
    except (RedmineError, KeyError):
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


def _status_ids(client: RedmineClient) -> dict[str, int]:
    return {s["name"]: s["id"] for s in client.get("/issue_statuses.json").get("issue_statuses", [])}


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
                        status_ids = _status_ids(client)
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
    try:
        key = apikey.validate(request.apiKey)
    except apikey.ApiKeyError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    user_name = None
    url = (request.url or "").strip()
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
        target = apikey.save_api_key(key)
    except apikey.ApiKeyError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    os.environ[API_KEY_ENV] = key
    return {"target": target, "userName": user_name}


# --- WIP ボードを始める（設定のない図面に .wip.json を作る） ---

URL_ENV = "REDMINE_URL"


class SetupUrlRequest(BaseModel):
    url: str


class SetupMembersRequest(BaseModel):
    url: str
    projects: list[str]


@router.get("/setup/defaults")
def setup_defaults():
    """設定画面の下書きの URL（各 PC の環境変数 REDMINE_URL。なければ空）と、API キーがあるか（値は返さない）"""
    return {"url": os.environ.get(URL_ENV, "").strip(), "tokenConfigured": bool(api_key_from_env())}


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
