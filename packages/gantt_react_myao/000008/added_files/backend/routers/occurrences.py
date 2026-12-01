"""
オカレンス（親子の関係）APIルーター。
1つのタスクを複数の親の下に置く（別の親にも追加）、番号とメモの変更、この親から外す、を提供する。
タスクの削除は DELETE /api/tasks/{id}（ほかに親が残る子孫は消さない）。
"""
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from models import Task as TaskModel
from models import TaskOccurrence as OccurrenceModel
from routers.tasks import allocate_sortorder, clone_subtree
from schemas import (
    Occurrence,
    OccurrenceCreate,
    OccurrenceMoveRequest,
    OccurrencePlaceRequest,
    OccurrenceUpdate,
    Task,
)
from services import occurrences, update_sequence
from services.task_text import now_string

router = APIRouter(prefix="/api/occurrences", tags=["occurrences"])


def _get_occurrence_or_404(db: Session, occurrence_id: int) -> OccurrenceModel:
    occurrence = db.get(OccurrenceModel, occurrence_id)
    if not occurrence:
        raise HTTPException(status_code=404, detail="Occurrence not found")
    return occurrence


def _blank_to_none(value: str | None) -> str | None:
    return (value or "").strip() or None


@router.get("", response_model=List[Occurrence])
def list_occurrences(db: Session = Depends(get_db)):
    """全オカレンス（親ごとに並び順）。"""
    return db.query(OccurrenceModel).order_by(
        OccurrenceModel.parent_id, OccurrenceModel.sortorder, OccurrenceModel.id
    ).all()


@router.post("", response_model=Occurrence)
def create_occurrence(request: OccurrenceCreate, db: Session = Depends(get_db)):
    """
    タスク child_id を、親 parent_id の下にも置く。
    最上位にあったタスク（どの親の下にもない）なら、この親が主の親になる（tasks.parent も変わる）。
    """
    for task_id in (request.parent_id, request.child_id):
        if db.get(TaskModel, task_id) is None:
            raise HTTPException(status_code=404, detail=f"Task {task_id} not found")
    exists = db.query(OccurrenceModel).filter(
        OccurrenceModel.parent_id == request.parent_id,
        OccurrenceModel.child_id == request.child_id,
    ).first()
    if exists is not None:
        raise HTTPException(status_code=409, detail="このタスクは、すでにこの親の下にあります")
    try:
        occurrences.ensure_no_cycle(db, request.parent_id, request.child_id)
    except occurrences.OccurrenceCycleError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    sortorder = allocate_sortorder(db, request.parent_id, request.sortorder)
    child = db.get(TaskModel, request.child_id)
    is_first_parent = (
        db.query(OccurrenceModel).filter(OccurrenceModel.child_id == request.child_id).first() is None
    )
    occurrence = OccurrenceModel(
        parent_id=request.parent_id,
        child_id=request.child_id,
        sortorder=sortorder,
        find_no=_blank_to_none(request.find_no),
        note=_blank_to_none(request.note),
        is_primary=1 if is_first_parent else 0,
    )
    db.add(occurrence)
    if is_first_parent:
        child.parent = request.parent_id
        child.sortorder = sortorder
        child.updated_at = now_string()
    db.commit()
    update_sequence.increment()
    db.refresh(occurrence)
    return occurrence


@router.post("/move")
def move_occurrences(request: OccurrenceMoveRequest, db: Session = Depends(get_db)):
    """
    行のドラッグでの並べ替え・親の付け替え。子の場所（今の親）を、親 to_parent_id の下の
    before_child_id の前へ、渡した順に移す（services/occurrences.py の move_places）。
    1回の呼び出しで更新シーケンスを1つだけ進める。
    """
    try:
        occurrences.move_places(
            db,
            [(item.child_id, item.from_parent_id) for item in request.items],
            request.to_parent_id,
            request.before_child_id,
        )
    except occurrences.OccurrenceMoveError as exc:
        db.rollback()
        raise HTTPException(status_code=exc.status, detail=str(exc)) from exc
    now = now_string()
    for item in request.items:
        task = db.get(TaskModel, item.child_id)
        if task is not None:
            task.updated_at = now
    db.commit()
    update_sequence.increment()
    return {"moved": [item.child_id for item in request.items]}


@router.post("/place")
def place_tasks(request: OccurrencePlaceRequest, db: Session = Depends(get_db)):
    """
    検索パネルから落としたタスクを置く。渡した順に、親 to_parent_id の下の before_child_id の前へ並べる。
    - copy: 子孫ごと複製して置く（進捗は0。shift_days 日だけ、複製したすべての開始日・終了日をずらす）。
    - relation: 同じタスクを、その親の下にも置く（「別の親にも追加」と同じ。日付は変えない）。
      最上位には置けない。すでにその親の下にある・循環するなら、何もせずにエラーにする。
    1回の呼び出しで更新シーケンスを1つだけ進める。置いたタスク（copy は複製）とその場所を返す。
    """
    if request.to_parent_id and db.get(TaskModel, request.to_parent_id) is None:
        raise HTTPException(status_code=404, detail=f"Task {request.to_parent_id} not found")
    if request.mode == "relation" and not request.to_parent_id:
        raise HTTPException(status_code=400, detail="リレーションでは最上位に置けません（親の下に置いてください）")
    task_ids = list(dict.fromkeys(request.task_ids))
    sources = []
    for task_id in task_ids:
        task = db.get(TaskModel, task_id)
        if task is None:
            raise HTTPException(status_code=404, detail=f"Task {task_id} not found")
        sources.append(task)

    placed_ids: list[int] = []
    try:
        for source in sources:
            sortorder = allocate_sortorder(db, request.to_parent_id, None)
            if request.mode == "copy":
                clone = clone_subtree(db, source, request.to_parent_id, sortorder, request.shift_days)
                db.flush()
                placed_ids.append(clone.id)
                continue
            exists = db.query(OccurrenceModel).filter(OccurrenceModel.child_id == source.id).all()
            if any(occurrence.parent_id == request.to_parent_id for occurrence in exists):
                raise occurrences.OccurrenceMoveError(
                    409, f"「{source.text}」は、すでにこの親の下にあります"
                )
            try:
                occurrences.ensure_no_cycle(db, request.to_parent_id, source.id)
            except occurrences.OccurrenceCycleError as exc:
                raise occurrences.OccurrenceMoveError(400, f"「{source.text}」: {exc}") from exc
            db.add(OccurrenceModel(
                parent_id=request.to_parent_id,
                child_id=source.id,
                sortorder=sortorder,
                is_primary=0 if exists else 1,
            ))
            if not exists:  # 最上位にあったタスクは、この親が主の親になる
                source.parent = request.to_parent_id
                source.sortorder = sortorder
            source.updated_at = now_string()
            db.flush()
            placed_ids.append(source.id)
        # 置いたものを before_child_id の前へ並べる（同じ親の中での並べ替え）
        occurrences.move_places(
            db, [(task_id, request.to_parent_id) for task_id in placed_ids], request.to_parent_id, request.before_child_id,
        )
    except occurrences.OccurrenceMoveError as exc:
        db.rollback()
        raise HTTPException(status_code=exc.status, detail=str(exc)) from exc
    db.commit()
    update_sequence.increment()

    placed = []
    for task_id in placed_ids:
        occurrence = None
        if request.to_parent_id:
            occurrence = db.query(OccurrenceModel).filter(
                OccurrenceModel.parent_id == request.to_parent_id, OccurrenceModel.child_id == task_id,
            ).first()
        placed.append({"task_id": task_id, "occurrence_id": occurrence.id if occurrence else None})
    return {"placed": placed}


@router.put("/{occurrence_id}", response_model=Occurrence)
def update_occurrence(occurrence_id: int, request: OccurrenceUpdate, db: Session = Depends(get_db)):
    """番号・メモを変える（送られてきた項目だけ。空文字は「なし」）。"""
    occurrence = _get_occurrence_or_404(db, occurrence_id)
    fields = request.model_dump(exclude_unset=True)
    if "find_no" in fields:
        occurrence.find_no = _blank_to_none(fields["find_no"])
    if "note" in fields:
        occurrence.note = _blank_to_none(fields["note"])
    db.commit()
    update_sequence.increment()
    db.refresh(occurrence)
    return occurrence


@router.delete("/{occurrence_id}")
def delete_occurrence(occurrence_id: int, db: Session = Depends(get_db)):
    """
    この親から外す。タスクは消さない。
    主の親から外したら、残る親（いちばん古いオカレンス）の下へ、どの親もなくなれば最上位の末尾へ移す。
    外したあとのタスクを返す。
    """
    occurrence = _get_occurrence_or_404(db, occurrence_id)
    task = occurrences.remove_occurrence(db, occurrence)
    if task is not None:
        task.updated_at = now_string()
    db.commit()
    update_sequence.increment()
    if task is not None:
        db.refresh(task)
    return {"deleted_id": occurrence_id, "task": Task.model_validate(task) if task is not None else None}
