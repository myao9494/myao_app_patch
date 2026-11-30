"""
ゴミ箱APIルーター。一覧・戻す・完全に削除・空にする。

タスクや工程を削除すると（DELETE /api/tasks/{id}、DELETE /api/process-rows/{row}/steps/{step}）、
消える前のタスク・親子の関係・リンクがここに控えられる（services/trash.py）。
"""
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from models import TrashEntry as TrashEntryModel
from schemas import TrashEntry, TrashRestoreResponse
from services import trash, update_sequence

router = APIRouter(prefix="/api/trash", tags=["trash"])


def _get_entry_or_404(db: Session, entry_id: int) -> TrashEntryModel:
    entry = db.get(TrashEntryModel, entry_id)
    if not entry:
        raise HTTPException(status_code=404, detail="ゴミ箱にありません（すでに戻したか、消しました）")
    return entry


@router.get("", response_model=List[TrashEntry])
def list_trash(db: Session = Depends(get_db)):
    """新しい順に返す。"""
    return db.query(TrashEntryModel).order_by(TrashEntryModel.id.desc()).all()


@router.post("/{entry_id}/restore", response_model=TrashRestoreResponse)
def restore_trash(entry_id: int, db: Session = Depends(get_db)):
    """控えから、タスク・親子の関係・リンクを同じ ID で戻す。"""
    entry = _get_entry_or_404(db, entry_id)
    try:
        restored_ids = trash.restore(db, entry)
    except trash.TrashRestoreError as exc:
        db.rollback()
        raise HTTPException(status_code=exc.status, detail=str(exc)) from exc
    db.commit()
    update_sequence.increment()
    return TrashRestoreResponse(restored_ids=restored_ids)


@router.delete("/{entry_id}")
def delete_trash_entry(entry_id: int, db: Session = Depends(get_db)):
    """1件を完全に削除する（もう戻せない）。"""
    entry = _get_entry_or_404(db, entry_id)
    db.delete(entry)
    db.commit()
    return {"deleted_id": entry_id}


@router.delete("")
def empty_trash(db: Session = Depends(get_db)):
    """ゴミ箱を空にする（もう戻せない）。"""
    count = db.query(TrashEntryModel).delete(synchronize_session=False)
    db.commit()
    return {"deleted_count": count}
