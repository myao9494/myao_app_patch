"""
Redmine 連携の API（設定・接続の確認・登録・つなぐ / 外す・同期）。処理は services/redmine.py。
Redmine への通信は同期の httpx で行うので、エンドポイントは def（スレッドプールで動く）にしてある。
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from models import RedmineIssue as RedmineIssueModel
from models import Task as TaskModel
from schemas import (
    RedmineApplyRequest,
    RedmineApplyResult,
    RedmineConnectRequest,
    RedmineConnectResult,
    RedmineDiff,
    RedmineImportRequest,
    RedmineImportResult,
    RedmineIssueRef,
    RedmineLinkRequest,
    RedmineMyIssues,
    RedmineRegisterRequest,
    RedmineRegisterResult,
    RedmineSettingsIn,
    RedmineSettingsOut,
    RedmineTarget,
)
from services import redmine, redmine_notes, update_sequence
from services.redmine import Client, RedmineError

router = APIRouter(prefix="/api/redmine", tags=["redmine"])


def _settings_out(settings: redmine.Settings, stored: redmine.Settings) -> RedmineSettingsOut:
    """settings は実際に使う設定（load_settings）、stored は保存した設定（環境変数のキーを使うかを決める）"""
    return RedmineSettingsOut(
        url=settings.url,
        has_api_key=bool(settings.api_key),
        projects=settings.projects,
        tracker_id=settings.tracker_id,
        auto_check_minutes=settings.auto_check_minutes,
        closed_status_id=settings.closed_status_id,
        step_marker=settings.step_marker,
        verify_ssl=settings.verify_ssl,
        sync_trackers=settings.sync_trackers,
        windows_auth=redmine.windows_auth_available(),
        from_env=redmine.env_overrides(stored),
    )


def _http_error(exc: RedmineError) -> HTTPException:
    return HTTPException(status_code=exc.status, detail=exc.message)


def _get_task(db: Session, task_id: int) -> TaskModel:
    task = db.get(TaskModel, task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@router.get("/settings", response_model=RedmineSettingsOut)
def get_settings(db: Session = Depends(get_db)):
    return _settings_out(redmine.load_settings(db), redmine.load_stored_settings(db))


@router.put("/settings", response_model=RedmineSettingsOut)
def update_settings(body: RedmineSettingsIn, db: Session = Depends(get_db)):
    # 保存してある設定を変える（環境変数の値は保存しない）
    settings = redmine.load_stored_settings(db)
    if body.url is not None:
        old_url = redmine.normalize_url(settings.url)
        settings.url = redmine.normalize_url(body.url)
        if body.api_key is None and settings.url != old_url:
            if old_url:
                # 前の Redmine 用のキーは新しい URL で使わない（入れ直してもらう。環境変数のキーも同じ）
                settings.api_key = ""
                settings.ignore_env_key = True
                if settings.key_url is None:
                    settings.key_url = old_url
            else:
                settings.key_url = settings.url  # 初めて URL を決めるだけ（送り先を変えたわけではない）
    if body.api_key is not None:
        settings.api_key = body.api_key.strip()
        settings.key_url = settings.url
    if body.projects is not None:
        settings.projects = [project.model_dump() for project in body.projects]
    if body.clear_tracker:
        settings.tracker_id = None
    elif body.tracker_id is not None:
        settings.tracker_id = body.tracker_id
    if body.auto_check_minutes is not None:
        settings.auto_check_minutes = body.auto_check_minutes
    if body.clear_closed_status:
        settings.closed_status_id = None
    elif body.closed_status_id is not None:
        settings.closed_status_id = body.closed_status_id
    if body.step_marker is not None:
        settings.step_marker = body.step_marker
    if body.verify_ssl is not None:
        settings.verify_ssl = body.verify_ssl
    if body.sync_trackers is not None:
        settings.sync_trackers = redmine.clean_tracker_names(body.sync_trackers)
    redmine.save_settings(db, settings)
    db.commit()
    if body.url is not None:
        # チケットの URL が変わるので、ノートの redmine のプロパティを書き直す
        try:
            redmine_notes.write_changed_properties(db)
        except OSError:
            pass
    return _settings_out(redmine.load_settings(db), redmine.load_stored_settings(db))


@router.post("/connect", response_model=RedmineConnectResult)
def connect(body: RedmineConnectRequest, db: Session = Depends(get_db)):
    """接続を確かめ、選べるプロジェクトとトラッカーの一覧を返す（保存はしない）。"""
    settings = redmine.load_settings(db)
    url = redmine.normalize_url(body.url) if body.url is not None and body.url.strip() else settings.url
    if body.api_key is not None and body.api_key.strip():
        api_key = body.api_key
    elif url == redmine.normalize_url(settings.url):
        api_key = settings.api_key
    else:
        # 保存したキーは、そのキーを入れた Redmine にだけ送る
        raise HTTPException(status_code=400, detail="URL を変えたときは、その Redmine の API キーも入れてください")
    verify_ssl = settings.verify_ssl if body.verify_ssl is None else body.verify_ssl
    try:
        with Client(url, api_key, verify_ssl=verify_ssl) as client:
            user = client.current_user()
            projects = client.projects()
            trackers = client.trackers()
            statuses = client.statuses()
    except RedmineError as exc:
        if exc.status == 404:
            raise HTTPException(status_code=404, detail="その URL に Redmine が見つかりません（Redmine のトップの URL を入れてください）")
        raise _http_error(exc)
    name = " ".join(part for part in (user.get("lastname"), user.get("firstname")) if part) or user.get("login", "")
    return RedmineConnectResult(
        url=url,
        user_name=name,
        projects=[{"id": p["id"], "identifier": p.get("identifier", ""), "name": p.get("name", "")} for p in projects],
        trackers=[{"id": t["id"], "name": t.get("name", "")} for t in trackers],
        statuses=[{"id": s["id"], "name": s.get("name", ""), "is_closed": bool(s.get("is_closed"))} for s in statuses],
    )


@router.get("/my-issues", response_model=RedmineMyIssues)
def list_my_issues(include_closed: bool = False, db: Session = Depends(get_db)):
    """API キーの本人が担当のチケット（既定は未完了だけ）。取り込み済みなら task_id が付く。"""
    settings = redmine.load_settings(db)
    try:
        with Client.from_settings(settings) as client:
            return redmine.list_my_issues(db, client, settings, include_closed=include_closed)
    except RedmineError as exc:
        raise _http_error(exc)


@router.post("/my-issues/import", response_model=RedmineImportResult)
def import_my_issues(body: RedmineImportRequest, db: Session = Depends(get_db)):
    """選んだチケットをタスクにしてつなぐ（プロジェクト「Redmine の自分のチケット」の下へ）。"""
    settings = redmine.load_settings(db)
    try:
        with Client.from_settings(settings) as client:
            result = redmine.import_my_issues(db, client, settings, body.issue_ids)
    except RedmineError as exc:
        raise _http_error(exc)
    if result["imported"]:
        update_sequence.increment()
    return RedmineImportResult(
        imported=[RedmineIssueRef.model_validate(link) for link in result["imported"]],
        skipped=result["skipped"],
        parent_task_id=result["parent_task_id"],
    )


@router.get("/target/{task_id}", response_model=RedmineTarget)
def get_target(task_id: int, db: Session = Depends(get_db)):
    """登録するときの行き先（親のチケット・プロジェクト）。"""
    task = _get_task(db, task_id)
    return RedmineTarget(
        **redmine.registration_target(db, task),
        is_step=redmine.is_step(db, task),
        subtree_count=redmine.registration_count(db, task),
    )


@router.post("/issues", response_model=RedmineRegisterResult)
def register(body: RedmineRegisterRequest, db: Session = Depends(get_db)):
    """
    タスクをチケットにする。with_children なら子孫（工程は除く）も親から順に登録する（登録済みは飛ばす）。
    途中で失敗したら、そこまでに登録した分を返し、error に理由を書く（1件目で失敗したらエラーの応答にする）。
    """
    settings = redmine.load_settings(db)
    root = _get_task(db, body.task_id)
    targets = redmine.subtree_in_order(db, root) if body.with_children else [root]
    registered: list[RedmineIssueRef] = []
    skipped = 0
    error: str | None = None
    try:
        with Client.from_settings(settings) as client:
            user_id = int(client.current_user().get("id") or 0) or None
            for task in targets:
                if db.get(RedmineIssueModel, task.id) is not None and (body.with_children or task is not root):
                    skipped += 1
                    continue
                try:
                    link = redmine.register_task(db, client, settings, task, body.project_id, user_id)
                except RedmineError as exc:
                    if not registered and task is root:
                        raise
                    error = f"[{task.id}] {task.text}: {exc.message}"
                    break
                registered.append(RedmineIssueRef.model_validate(link))
    except RedmineError as exc:
        raise _http_error(exc)
    finally:
        if registered:
            update_sequence.increment()
    return RedmineRegisterResult(registered=registered, skipped=skipped, error=error)


@router.put("/links/{task_id}", response_model=RedmineIssueRef)
def link_issue(task_id: int, body: RedmineLinkRequest, db: Session = Depends(get_db)):
    """既にあるチケットとつなぐ（チケットがあるか確かめてから）。"""
    task = _get_task(db, task_id)
    settings = redmine.load_settings(db)
    try:
        with Client.from_settings(settings) as client:
            link = redmine.link_issue(db, client, task, body.issue_id)
    except RedmineError as exc:
        raise _http_error(exc)
    update_sequence.increment()
    return RedmineIssueRef.model_validate(link)


@router.delete("/links/{task_id}")
def unlink_issue(task_id: int, db: Session = Depends(get_db)):
    """つながりを外す（Redmine のチケットは消さない）。"""
    link = db.get(RedmineIssueModel, task_id)
    if link is None:
        raise HTTPException(status_code=404, detail="Redmine につながっていません")
    db.delete(link)
    db.commit()
    update_sequence.increment()
    return {"task_id": task_id}


@router.get("/sync", response_model=RedmineDiff)
def get_sync_diff(comments: bool = False, db: Session = Depends(get_db)):
    """つながっているチケットと比べた差（前回そろえてから変わったもの）。comments なら新しいコメントも読む。"""
    settings = redmine.load_settings(db)
    try:
        return redmine.compute_diff(db, settings, with_comments=comments)
    except RedmineError as exc:
        raise _http_error(exc)


@router.post("/sync", response_model=RedmineApplyResult)
def apply_sync(body: RedmineApplyRequest, db: Session = Depends(get_db)):
    settings = redmine.load_settings(db)
    try:
        result = redmine.apply_changes(db, settings, [item.model_dump() for item in body.items])
    except RedmineError as exc:
        raise _http_error(exc)
    if result.pop("app_changed"):
        update_sequence.increment()
    return result
