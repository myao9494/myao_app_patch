"""
オカレンス（親子の関係）の共通の処理。

1つのタスクは複数の親の下に置ける。親子の関係ごとに task_occurrences の1行があり、
並び順・番号（find_no）・メモ（note）を持つ。どの親のオカレンスもないタスクが最上位。

【tasks.parent（主の親）】
CSV（バックアップ・復元）とエコシステムAPIとの互換のために、tasks.parent / sortorder を残している。
- tasks.parent は「主の親」。主の親へのオカレンスには is_primary = 1 の印を付ける。
- tasks.parent / tasks.sortorder を書き換える処理（作成・更新・複製・グリッド・CSV）は、
  書き換えたあとに sync_task / sync_all を呼んで、主のオカレンスを合わせる。
- 主のオカレンスがなくなったとき（主の親から外した・主の親を削除した）は、残っているうちで
  いちばん古いオカレンスを主にし、tasks.parent をその親にする。
"""
from collections import defaultdict
from typing import Iterable

from sqlalchemy.orm import Session

from models import Task as TaskModel
from models import TaskOccurrence as OccurrenceModel


class OccurrenceCycleError(ValueError):
    """親をたどると自分自身に戻る関係になる。"""


class OccurrenceMoveError(ValueError):
    """場所の移動ができない（status は HTTP のステータスにする）。"""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


# --- 主のオカレンスを tasks.parent に合わせる ---

def _promote(task: TaskModel, occurrence: OccurrenceModel) -> None:
    """occurrence を主にし、tasks.parent / sortorder をその親に合わせる。"""
    occurrence.is_primary = 1
    task.parent = occurrence.parent_id
    task.sortorder = occurrence.sortorder or 0


def _oldest(occurrences: Iterable[OccurrenceModel]) -> OccurrenceModel | None:
    return min(occurrences, key=lambda occurrence: occurrence.id or 0, default=None)


def _sync(db: Session, task: TaskModel, occurrences: list[OccurrenceModel]) -> None:
    """task の主のオカレンスを tasks.parent に合わせる。occurrences は task が子のオカレンスすべて。"""
    primary = next((occurrence for occurrence in occurrences if occurrence.is_primary), None)
    parent_id = task.parent or 0

    if parent_id == 0:
        if primary is not None:
            db.delete(primary)
            occurrences = [occurrence for occurrence in occurrences if occurrence is not primary]
        # ほかの親が残っていれば、その親の下へ（どの親のオカレンスもないタスクだけが最上位）
        remaining = _oldest(occurrences)
        if remaining is not None:
            _promote(task, remaining)
        return

    same_parent = next((occurrence for occurrence in occurrences if occurrence.parent_id == parent_id), None)
    if primary is not None and primary is not same_parent:
        if same_parent is not None:
            db.delete(primary)  # 移動先にすでに置かれていた → 元の場所は消える（移動）
        else:
            primary.parent_id = parent_id
            same_parent = primary
    if same_parent is None:
        same_parent = OccurrenceModel(parent_id=parent_id, child_id=task.id)
        db.add(same_parent)
    for occurrence in occurrences:
        if occurrence is not same_parent:
            occurrence.is_primary = 0
    same_parent.is_primary = 1
    same_parent.sortorder = task.sortorder or 0


def sync_task(db: Session, task: TaskModel) -> None:
    """1つのタスクの主のオカレンスを tasks.parent / sortorder に合わせる（コミットはしない）。"""
    db.flush()  # 新しいタスクのIDを確定させる
    occurrences = db.query(OccurrenceModel).filter(OccurrenceModel.child_id == task.id).all()
    _sync(db, task, occurrences)
    db.flush()


def sync_all(db: Session) -> None:
    """
    全タスクの主のオカレンスを tasks.parent / sortorder に合わせ、なくなったタスクへのオカレンスを消す
    （コミットはしない）。起動時（今のデータからの移行）と、まとめて書き換える処理のあとに呼ぶ。
    """
    db.flush()
    tasks = {task.id: task for task in db.query(TaskModel).all()}
    by_child: dict[int, list[OccurrenceModel]] = defaultdict(list)
    for occurrence in db.query(OccurrenceModel).all():
        if occurrence.parent_id not in tasks or occurrence.child_id not in tasks:
            db.delete(occurrence)
        else:
            by_child[occurrence.child_id].append(occurrence)
    for task in tasks.values():
        if (task.parent or 0) and task.parent not in tasks:
            continue  # 親が存在しない（壊れた）データには、オカレンスを作らない
        _sync(db, task, by_child.get(task.id, []))
    db.flush()


# --- 並び順 ---

def shift_siblings(db: Session, parent_id: int, from_sortorder: int | None) -> None:
    """親 parent_id の下のオカレンスの並び順を1つずつ後ろへずらす（from_sortorder 以降。None なら全部）。"""
    if not parent_id:
        return
    query = db.query(OccurrenceModel).filter(OccurrenceModel.parent_id == parent_id)
    if from_sortorder is not None:
        query = query.filter(OccurrenceModel.sortorder >= from_sortorder)
    query.update({OccurrenceModel.sortorder: OccurrenceModel.sortorder + 1}, synchronize_session=False)


def next_sortorder(db: Session, parent_id: int) -> int:
    """親 parent_id の下の末尾の並び順。"""
    orders = [order or 0 for (order,) in db.query(OccurrenceModel.sortorder).filter(OccurrenceModel.parent_id == parent_id)]
    return max(orders, default=-1) + 1


# --- 関係のたどり方 ---

def children_by_parent(db: Session) -> dict[int, list[OccurrenceModel]]:
    """親ID → その下のオカレンス（並び順）。"""
    result: dict[int, list[OccurrenceModel]] = defaultdict(list)
    for occurrence in db.query(OccurrenceModel).order_by(OccurrenceModel.sortorder, OccurrenceModel.id).all():
        result[occurrence.parent_id].append(occurrence)
    return result


def ensure_no_cycle(db: Session, parent_id: int, child_id: int) -> None:
    """parent_id の下に child_id を置くと循環するなら OccurrenceCycleError。"""
    if parent_id == child_id:
        raise OccurrenceCycleError("タスクを自分自身の下には置けません")
    parents_of: dict[int, list[int]] = defaultdict(list)
    for parent, child in db.query(OccurrenceModel.parent_id, OccurrenceModel.child_id).all():
        parents_of[child].append(parent)
    # parent_id の先祖に child_id がいれば循環する
    stack = [parent_id]
    seen = {parent_id}
    while stack:
        current = stack.pop()
        for ancestor in parents_of.get(current, []):
            if ancestor == child_id:
                raise OccurrenceCycleError("親をたどると自分自身に戻るので、この親の下には置けません")
            if ancestor not in seen:
                seen.add(ancestor)
                stack.append(ancestor)


# --- 削除 ---

def plan_task_deletion(db: Session, task_id: int) -> tuple[list[int], list[int]]:
    """
    タスク task_id を削除するときに、一緒に消すタスク（子孫のうち、ほかに親が残らないもの）と、
    残るが親が減るタスクを返す。戻り値は (一緒に消す子孫のID（深さ優先順）, 親が減るタスクのID)。
    """
    children = children_by_parent(db)
    parents_of: dict[int, set[int]] = defaultdict(set)
    for occurrence_list in children.values():
        for occurrence in occurrence_list:
            parents_of[occurrence.child_id].add(occurrence.parent_id)

    deleted = {task_id}
    order: list[int] = []
    stack = [task_id]
    while stack:
        current = stack.pop()
        for occurrence in reversed(children.get(current, [])):
            child = occurrence.child_id
            if child in deleted:
                continue
            # 親がすべて消えるときだけ一緒に消す（別の親が後から消えると分かったら、そのときに消す）
            if parents_of[child] <= deleted:
                deleted.add(child)
                order.append(child)
                stack.append(child)

    survivors = {
        occurrence.child_id
        for parent in deleted
        for occurrence in children.get(parent, [])
        if occurrence.child_id not in deleted
    }
    return order, sorted(survivors)


def detach_from_parents(db: Session, task_ids: Iterable[int], parent_ids: set[int]) -> None:
    """task_ids の、parent_ids の下のオカレンスを消し、主がなくなったタスクは残る親の下へ移す。"""
    for task_id in task_ids:
        occurrences = db.query(OccurrenceModel).filter(OccurrenceModel.child_id == task_id).all()
        removed_primary = False
        for occurrence in occurrences:
            if occurrence.parent_id in parent_ids:
                removed_primary = removed_primary or bool(occurrence.is_primary)
                db.delete(occurrence)
        remaining = [occurrence for occurrence in occurrences if occurrence.parent_id not in parent_ids]
        task = db.get(TaskModel, task_id)
        if task is None or not removed_primary:
            continue
        oldest = _oldest(remaining)
        if oldest is not None:
            _promote(task, oldest)
        else:
            task.parent = 0
    db.flush()


def remove_occurrence(db: Session, occurrence: OccurrenceModel) -> TaskModel | None:
    """オカレンスを1つ消す（「この親から外す」）。主の親から外したら、残る親の下か最上位へ移す。"""
    task = db.get(TaskModel, occurrence.child_id)
    was_primary = bool(occurrence.is_primary)
    db.delete(occurrence)
    db.flush()
    if task is not None and was_primary:
        remaining = db.query(OccurrenceModel).filter(OccurrenceModel.child_id == task.id).all()
        oldest = _oldest(remaining)
        if oldest is not None:
            _promote(task, oldest)
        else:
            task.parent = 0
            top_orders = [order or 0 for (order,) in db.query(TaskModel.sortorder).filter(TaskModel.parent == 0)]
            task.sortorder = max(top_orders, default=-1) + 1
    db.flush()
    return task


# --- 場所の移動（行のドラッグでの並べ替え・親の付け替え） ---

def _place_children(db: Session, parent_id: int) -> list[tuple[int, OccurrenceModel | None]]:
    """親 parent_id の下の子（並び順）。最上位（0）は tasks.parent = 0 のタスク、それ以外はオカレンス。"""
    if parent_id == 0:
        tasks = db.query(TaskModel).filter(TaskModel.parent == 0).order_by(TaskModel.sortorder, TaskModel.id).all()
        return [(task.id, None) for task in tasks]
    rows = (
        db.query(OccurrenceModel)
        .filter(OccurrenceModel.parent_id == parent_id)
        .order_by(OccurrenceModel.sortorder, OccurrenceModel.id)
        .all()
    )
    return [(occurrence.child_id, occurrence) for occurrence in rows]


def move_places(
    db: Session,
    items: list[tuple[int, int]],
    to_parent_id: int,
    before_child_id: int | None,
) -> None:
    """
    子の場所（(子のID, 今の親のID)。最上位は親 0）を、親 to_parent_id の下の before_child_id の前
    （None なら末尾）へ、渡した順に移す（コミットはしない）。移した先の親の下の並び順は 0 から振り直す。
    - 主の親から移したら tasks.parent も移す。主でない親から移したら、その親子の関係だけを付け替える。
    - 最上位から親の下へ移すと、その親が主の親になる。最上位へ移せるのは、ほかに親がないタスクだけ。
    - 移した先にすでに同じタスクがある・循環する・タスクや場所がないときは OccurrenceMoveError。
    """
    if to_parent_id and db.get(TaskModel, to_parent_id) is None:
        raise OccurrenceMoveError(404, f"Task {to_parent_id} not found")
    moved_ids: list[int] = []
    for child_id, from_parent_id in items:
        task = db.get(TaskModel, child_id)
        if task is None:
            raise OccurrenceMoveError(404, f"Task {child_id} not found")
        if child_id in moved_ids:
            continue
        moved_ids.append(child_id)
        occurrences = db.query(OccurrenceModel).filter(OccurrenceModel.child_id == child_id).all()
        current = next((occurrence for occurrence in occurrences if occurrence.parent_id == from_parent_id), None)
        if from_parent_id == 0:
            if occurrences:
                raise OccurrenceMoveError(404, f"タスク {child_id} は最上位にありません")
        elif current is None:
            raise OccurrenceMoveError(404, f"タスク {child_id} は親 {from_parent_id} の下にありません")
        if from_parent_id == to_parent_id:
            continue  # 同じ親の中での並べ替え

        if to_parent_id == 0:
            if len(occurrences) > 1:
                raise OccurrenceMoveError(400, "ほかの親の下にもあるタスクは、最上位へは移せません（「この親から外す」を使ってください）")
            db.delete(current)
            task.parent = 0
            db.flush()
            continue

        if any(occurrence.parent_id == to_parent_id for occurrence in occurrences):
            raise OccurrenceMoveError(409, f"タスク {child_id} は、すでに移す先の親の下にあります")
        try:
            ensure_no_cycle(db, to_parent_id, child_id)
        except OccurrenceCycleError as exc:
            raise OccurrenceMoveError(400, str(exc)) from exc
        if current is None:  # 最上位から → 最初の親なので主の親
            db.add(OccurrenceModel(parent_id=to_parent_id, child_id=child_id, sortorder=0, is_primary=1))
            task.parent = to_parent_id
        else:
            current.parent_id = to_parent_id
            if current.is_primary:
                task.parent = to_parent_id
        db.flush()

    # 移した先の親の下を、移したものを before_child_id の前に入れた順で振り直す
    siblings = _place_children(db, to_parent_id)
    moved = [entry for child_id in moved_ids for entry in siblings if entry[0] == child_id]
    others = [entry for entry in siblings if entry[0] not in moved_ids]
    index = next((i for i, entry in enumerate(others) if entry[0] == before_child_id), len(others))
    ordered = others[:index] + moved + others[index:]
    for sortorder, (child_id, occurrence) in enumerate(ordered):
        task = db.get(TaskModel, child_id)
        if occurrence is not None:
            occurrence.sortorder = sortorder
            if occurrence.is_primary and task is not None:
                task.sortorder = sortorder
        elif task is not None:
            task.sortorder = sortorder
    db.flush()
