"""
オーナー（担当）APIルーター。
一覧・追加・名前と色の変更・並べ替え・削除を提供する。

- 表示名は、空白だけの名前や、ほかのオーナーと同じ名前にはできない（絞り込みは表示名で行うため）。
- 「自分」（ID 0）は新しいタスクの既定のオーナーなので削除できない。
- タスク（グリッドのステージングを含む）かテンプレートで使われているオーナーは削除できない。
- オーナーの変更ではタスクのデータは変わらないので、更新シーケンスは進めない。
"""
import json
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from database import get_db
from models import GridTask as GridTaskModel
from models import Owner as OwnerModel
from models import Task as TaskModel
from models import TaskTemplate as TaskTemplateModel
from schemas import Owner, OwnerCreate, OwnerOrderRequest, OwnerUpdate
from services.owners import DEFAULT_OWNER_ID, OWNER_ID_STEP

router = APIRouter(prefix="/api/owners", tags=["owners"])


def _ordered(db: Session) -> list[OwnerModel]:
    return db.query(OwnerModel).order_by(OwnerModel.sortorder, OwnerModel.id).all()


def _get_owner_or_404(db: Session, owner_id: int) -> OwnerModel:
    owner = db.get(OwnerModel, owner_id)
    if not owner:
        raise HTTPException(status_code=404, detail="Owner not found")
    return owner


def _validated_label(db: Session, label: str, owner_id: int | None = None) -> str:
    normalized = (label or "").strip()
    if not normalized:
        raise HTTPException(status_code=400, detail="オーナー名を入れてください")
    duplicate = db.query(OwnerModel).filter(OwnerModel.label == normalized)
    if owner_id is not None:
        duplicate = duplicate.filter(OwnerModel.id != owner_id)
    if duplicate.first() is not None:
        raise HTTPException(status_code=409, detail=f"「{normalized}」というオーナーはすでにあります")
    return normalized


def _normalized_color(color: str | None) -> str | None:
    return (color or "").strip() or None


def _is_used_in_templates(db: Session, owner_id: int) -> bool:
    for (steps_json,) in db.query(TaskTemplateModel.steps).all():
        try:
            steps = json.loads(steps_json or "[]")
        except ValueError:
            continue
        if any((step.get("owner_id") or 0) == owner_id for step in steps if isinstance(step, dict)):
            return True
    return False


@router.get("", response_model=List[Owner])
def list_owners(db: Session = Depends(get_db)):
    """オーナーの一覧（並び順）。"""
    return _ordered(db)


@router.post("", response_model=Owner)
def create_owner(request: OwnerCreate, db: Session = Depends(get_db)):
    """オーナーを末尾に追加する。IDは、いちばん大きいIDに10を足したもの。"""
    label = _validated_label(db, request.label)
    max_id = db.query(func.max(OwnerModel.id)).scalar()
    max_sortorder = db.query(func.max(OwnerModel.sortorder)).scalar()
    owner = OwnerModel(
        id=(max_id if max_id is not None else -OWNER_ID_STEP) + OWNER_ID_STEP,
        label=label,
        color=_normalized_color(request.color),
        sortorder=(max_sortorder if max_sortorder is not None else -1) + 1,
    )
    db.add(owner)
    db.commit()
    db.refresh(owner)
    return owner


@router.put("/order", response_model=List[Owner])
def reorder_owners(request: OwnerOrderRequest, db: Session = Depends(get_db)):
    """オーナーを ids の順に並べ替える。ids には全オーナーのIDを1回ずつ入れる。"""
    owners = {owner.id: owner for owner in db.query(OwnerModel).all()}
    if sorted(request.ids) != sorted(owners):
        raise HTTPException(status_code=400, detail="ids には全オーナーのIDを1回ずつ入れてください")
    for sortorder, owner_id in enumerate(request.ids):
        owners[owner_id].sortorder = sortorder
    db.commit()
    return _ordered(db)


@router.put("/{owner_id}", response_model=Owner)
def update_owner(owner_id: int, request: OwnerUpdate, db: Session = Depends(get_db)):
    """オーナーの名前・色を変える（送られてきた項目だけ）。"""
    owner = _get_owner_or_404(db, owner_id)
    fields = request.model_dump(exclude_unset=True)
    if "label" in fields:
        owner.label = _validated_label(db, fields["label"] or "", owner_id)
    if "color" in fields:
        owner.color = _normalized_color(fields["color"])
    db.commit()
    db.refresh(owner)
    return owner


@router.delete("/{owner_id}")
def delete_owner(owner_id: int, db: Session = Depends(get_db)):
    """使われていないオーナーを削除する。"""
    owner = _get_owner_or_404(db, owner_id)
    if owner_id == DEFAULT_OWNER_ID:
        raise HTTPException(status_code=409, detail=f"「{owner.label}」は新しいタスクの既定のオーナーなので削除できません")

    used_count = db.query(TaskModel).filter(TaskModel.owner_id == owner_id).count()
    used_count += db.query(GridTaskModel).filter(GridTaskModel.owner_id == owner_id).count()
    if used_count:
        raise HTTPException(status_code=409, detail=f"「{owner.label}」はタスクで使われているので削除できません")
    if _is_used_in_templates(db, owner_id):
        raise HTTPException(status_code=409, detail=f"「{owner.label}」はテンプレートで使われているので削除できません")

    db.delete(owner)
    db.commit()
    return {"deleted_id": owner_id}
