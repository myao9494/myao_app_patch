"""
オーナー（担当）の既定値と、オーナーにまつわる共通の処理。

オーナーは owners テーブルにあり、画面から追加・名前の変更・色の変更・並べ替えができる。
最初から入っている4つ（自分・待・サイン取・他）は、以前からある tasks.owner_id の値と同じID。
"""
from sqlalchemy.orm import Session

from models import Owner as OwnerModel

DEFAULT_OWNER_ID = 0  # 新しいタスクのオーナー。削除できない
DEFAULT_OWNERS = (
    (0, "自分"),
    (10, "待"),
    (20, "サイン取"),
    (30, "他"),
)
OWNER_ID_STEP = 10  # 追加したオーナーのIDは、いちばん大きいIDにこの数を足したもの


def ensure_default_owners(db: Session) -> None:
    """オーナーが1つもなければ、既定の4つを入れる。"""
    if db.query(OwnerModel).first() is not None:
        return
    for sortorder, (owner_id, label) in enumerate(DEFAULT_OWNERS):
        db.add(OwnerModel(id=owner_id, label=label, color=None, sortorder=sortorder))
    db.commit()


def owner_labels(db: Session) -> dict[int, str]:
    """オーナーID → 表示名。"""
    return {owner.id: owner.label for owner in db.query(OwnerModel).all()}


def label_of(owner_id: int | None, labels: dict[int, str]) -> str:
    """表示名。知らないIDなら、IDをそのまま文字にする。"""
    owner_id = owner_id or DEFAULT_OWNER_ID
    return labels.get(owner_id, str(owner_id))
