"""
工程と Obsidian ノートのタスクリストの同期（services/obsidian_steps.py）の API。

- POST /api/obsidian/steps/notify: Obsidian の専用プラグイン（obsidian/gantt-sync）が、同期の範囲のあるノートが
  変わったときに呼ぶ。そのノートのチェックだけを取り込む。
- POST /api/obsidian/steps/sync: ガントの画面を開いたときに1回呼ぶ。ガントを起動していない間のチェックを
  取り込み、全部のノートを工程に合わせ、一覧ノートが無ければ作る。
ガント → ノートの書き直しは、データが変わった応答のあと（main.py のミドルウェア）で行う。
"""
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from database import get_db
from schemas import ObsidianNoteChanged, ObsidianStepImportResponse, ObsidianStepSyncResponse
from services import obsidian_steps, update_sequence

router = APIRouter(prefix="/api/obsidian/steps", tags=["obsidian"])


def _commit_if_changed(db: Session) -> None:
    """工程の完了・未完了か、工程行のリンク（名前を変えたノートへのつなぎ直し）を変えたら保存する。"""
    if db.dirty:
        db.commit()
        update_sequence.increment()


@router.post("/notify", response_model=ObsidianStepImportResponse)
def note_changed(request: ObsidianNoteChanged, db: Session = Depends(get_db)):
    """ノートのチェックの状態を工程に取り込む（同期していないノートなら何もしない。名前を変えたノートはつなぎ直す）。"""
    try:
        changed = obsidian_steps.import_note(db, request.path)
    except OSError:
        changed = []
    _commit_if_changed(db)
    return ObsidianStepImportResponse(changed_step_ids=changed)


@router.post("/sync", response_model=ObsidianStepSyncResponse)
def sync_all(obsidian_home: str | None = None, db: Session = Depends(get_db)):
    """全部のノートのチェックを取り込み、ノートを工程に合わせ、一覧ノートが無ければ作る。"""
    changed = obsidian_steps.import_all_notes(db)
    _commit_if_changed(db)
    written = obsidian_steps.write_changed_notes(db, force=True)
    # 一覧ノートは、画面が Vault の場所を渡してきたときだけ作る（既定の Vault へ勝手に作らない）
    created = None
    if obsidian_home:
        try:
            created = obsidian_steps.ensure_step_list_note(obsidian_home)
        except OSError:
            created = None
    return ObsidianStepSyncResponse(changed_step_ids=changed, written_notes=written, created_list_note=created)
