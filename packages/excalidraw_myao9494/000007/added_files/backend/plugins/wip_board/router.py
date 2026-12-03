"""WIP ボードの API（/api/wip/*）"""
from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from .check_connection import run_checks
from .config import ConfigError, WipConfig, config_path_for, load_config, save_config
from .issues import fetch_board_issues, fetch_issues_by_ids, normalize_issue
from .redmine_client import API_KEY_ENV, RedmineClient, RedmineError, api_key_from_env
from .registry import RegistryLockTimeout, load_registry, registry_lock, save_registry

router = APIRouter(prefix="/api/wip", tags=["wip-board"])


class PullRequest(BaseModel):
    filepath: str
    # ボードにあるチケットの ID（Redmine 側の変更を反映するため、今の状態も返す）
    boardIds: list[int] = []


class PushUpdate(BaseModel):
    """1 件の書き戻し。送られた項目だけ変える（assigneeId: null は担当者なし）"""

    id: int
    assigneeId: int | None = None
    statusName: str | None = None
    subject: str | None = None
    notes: str | None = None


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


class CreateRequest(BaseModel):
    filepath: str
    items: list[CreateItem]


class FilepathRequest(BaseModel):
    filepath: str


class SaveConfigRequest(BaseModel):
    filepath: str
    config: dict


def make_client(config: WipConfig) -> RedmineClient:
    api_key = api_key_from_env()
    if not api_key:
        raise HTTPException(
            status_code=400,
            detail=f"環境変数 {API_KEY_ENV} が設定されていません。Redmine の個人設定の API アクセスキーを設定し、サーバーを起動し直してください",
        )
    return RedmineClient(config.redmine.url, api_key)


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

    - issues: ボードに載せる候補（設定したプロジェクトの未完了で、メンバーが担当か担当者なし）
    - boardIssues: ボードにあるチケットの今の状態（完了・メンバー以外の担当も含む）
    """
    config = _require_config(request.filepath)
    client = make_client(config)
    try:
        return {
            "issues": fetch_board_issues(client, config),
            "boardIssues": fetch_issues_by_ids(client, request.boardIds),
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
    return issue


@router.post("/push")
def push(request: PushRequest):
    """ボードでの変更（担当・ステータス・件名・注記）を Redmine に書き戻す。1 件の失敗でほかを止めない。"""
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
            results.append({"id": update.id, "ok": True, "error": None})
        except RedmineError as exc:
            results.append({"id": update.id, "ok": False, "error": str(exc)})
    return {"results": results}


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
    """
    drawing = Path(request.filepath)
    config = _require_config(request.filepath)
    client = make_client(config)
    results = []
    try:
        with registry_lock(drawing):
            registry = load_registry(drawing)
            status_ids: dict[str, int] | None = None
            for item in request.items:
                try:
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
                    created = client.post("/issues.json", {"issue": _create_payload(item, config, status_ids or {})})["issue"]
                    registry[item.elementId] = created["id"]
                    save_registry(drawing, registry)
                    if item.notes:
                        try:
                            client.put(f"/issues/{created['id']}.json", {"issue": {"notes": item.notes}})
                        except RedmineError:
                            pass  # 登録はできている。注記は次の同期で書き直される
                    results.append({"elementId": item.elementId, "ok": True, "existed": False, "error": None,
                                    "issue": normalize_issue(created, client)})
                except (RedmineError, KeyError) as exc:
                    results.append({"elementId": item.elementId, "ok": False, "existed": False, "error": str(exc), "issue": None})
    except RegistryLockTimeout as exc:
        raise HTTPException(status_code=423, detail=str(exc)) from exc
    return {"results": results}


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
    lines = run_checks(make_client(config), config.redmine.projects)
    return {"ok": not any(line.startswith("[NG]") for line in lines), "lines": lines}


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
