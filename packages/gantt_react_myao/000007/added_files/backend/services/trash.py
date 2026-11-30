"""
ゴミ箱（削除したタスクを戻す）。

- 削除の前に、消えるタスク・それに付いた親子の関係（オカレンス）・リンクを丸ごと控える（snapshot）。
- 戻すときは同じ ID で入れ直す（restore）。タスク ID は使い回さない（models.IdCounter）ので、ぶつからない。
  オカレンスとリンクの ID も、空いていれば同じものを使う（元に戻す・やり直すのコマンドが ID で指すため）。
- 戻すまでの間に、親や、リンクの相手が消えていることがある:
  - 親がもうない親子の関係は戻さない。どの親も残らないタスクは最上位に戻す。
  - 相手がもうないリンクは戻さない。
- 消さずに残ったタスク（ほかにも親があった子孫）への親子の関係は、主の親にはせずに戻す
  （削除のときに主の親が別の親へ移っているため）。
- 工程を消したときに前後の工程をつなぎ直したリンク（bridge_links）は、戻すときに外す。
- 控えは新しい順に MAX_ENTRIES 件まで残し、古いものから消す。
"""
import json

from sqlalchemy.orm import Session

from database import IN_CLAUSE_CHUNK_SIZE
from models import Link as LinkModel
from models import Task as TaskModel
from models import TaskOccurrence as OccurrenceModel
from models import TrashEntry
from services import occurrences, process_schedule
from services.process_rows import can_have_steps
from services.task_text import now_string

MAX_ENTRIES = 200


class TrashRestoreError(ValueError):
    """戻せない（status は HTTP のステータスにする）。"""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def _row_dict(row) -> dict:
    return {column.name: getattr(row, column.name) for column in row.__table__.columns}


def _chunks(ids: list[int]):
    for offset in range(0, len(ids), IN_CLAUSE_CHUNK_SIZE):
        yield ids[offset:offset + IN_CLAUSE_CHUNK_SIZE]


def snapshot(db: Session, root_id: int, task_ids: list[int]) -> TrashEntry:
    """削除する前のタスク・親子の関係・リンクを控える（コミットはしない）。"""
    tasks: list[dict] = []
    occurrence_rows: dict[int, dict] = {}
    link_rows: dict[int, dict] = {}
    for chunk in _chunks(task_ids):
        tasks.extend(_row_dict(task) for task in db.query(TaskModel).filter(TaskModel.id.in_(chunk)))
        for occurrence in db.query(OccurrenceModel).filter(
            OccurrenceModel.parent_id.in_(chunk) | OccurrenceModel.child_id.in_(chunk)
        ):
            occurrence_rows[occurrence.id] = _row_dict(occurrence)
        for link in db.query(LinkModel).filter(LinkModel.source.in_(chunk) | LinkModel.target.in_(chunk)):
            link_rows[link.id] = _row_dict(link)
    root = next((task for task in tasks if task["id"] == root_id), None)
    entry = TrashEntry(
        deleted_at=now_string(),
        root_id=root_id,
        text=root["text"] if root else "",
        task_count=len(tasks),
        payload=json.dumps(
            {
                "tasks": tasks,
                "occurrences": list(occurrence_rows.values()),
                "links": list(link_rows.values()),
                "bridge_links": [],
            },
            ensure_ascii=False,
        ),
    )
    db.add(entry)
    db.flush()
    _prune(db)
    return entry


def add_bridge_links(entry: TrashEntry, links: list[LinkModel]) -> None:
    """工程を消したときに、前後の工程をつなぎ直したリンクを覚える（戻すときに外す）。"""
    payload = json.loads(entry.payload)
    payload["bridge_links"].extend([link.source, link.target] for link in links)
    entry.payload = json.dumps(payload, ensure_ascii=False)


def _prune(db: Session) -> None:
    old = db.query(TrashEntry.id).order_by(TrashEntry.id.desc()).offset(MAX_ENTRIES).all()
    if old:
        db.query(TrashEntry).filter(TrashEntry.id.in_([entry_id for (entry_id,) in old])).delete(
            synchronize_session=False
        )


def restore(db: Session, entry: TrashEntry) -> list[int]:
    """控えからタスク・親子の関係・リンクを戻し、控えを消す（コミットはしない）。戻したタスクの ID を返す。"""
    payload = json.loads(entry.payload)
    task_rows: list[dict] = payload["tasks"]
    restored_ids = {row["id"] for row in task_rows}
    for chunk in _chunks(sorted(restored_ids)):
        if db.query(TaskModel.id).filter(TaskModel.id.in_(chunk)).first() is not None:
            raise TrashRestoreError(409, "同じ ID のタスクがすでにあるため、戻せません")

    existing_ids = {task_id for (task_id,) in db.query(TaskModel.id)}
    available = existing_ids | restored_ids

    for row in task_rows:
        values = dict(row)
        if values.get("parent") and values["parent"] not in available:
            values["parent"] = 0  # 親がもうない → 下のオカレンスで残る親の下か、最上位へ
        db.add(TaskModel(**values))
    db.flush()

    affected_parents: set[int] = set()
    for row in payload["occurrences"]:
        parent_id, child_id = row["parent_id"], row["child_id"]
        if parent_id not in available or child_id not in available:
            continue
        duplicate = db.query(OccurrenceModel).filter(
            OccurrenceModel.parent_id == parent_id, OccurrenceModel.child_id == child_id
        ).first()
        if duplicate is not None:
            continue
        values = dict(row)
        if child_id not in restored_ids:
            values["is_primary"] = 0  # 残ったタスクは、削除のときに主の親が別の親へ移っている
        if db.get(OccurrenceModel, values["id"]) is not None:
            values.pop("id")
        db.add(OccurrenceModel(**values))
        affected_parents.add(parent_id)
    db.flush()

    for task in db.query(TaskModel).filter(TaskModel.id.in_(sorted(restored_ids))):
        occurrences.sync_task(db, task)

    for source, target in payload.get("bridge_links", []):
        db.query(LinkModel).filter(LinkModel.source == source, LinkModel.target == target).delete(
            synchronize_session=False
        )
    for row in payload["links"]:
        if row["source"] not in available or row["target"] not in available:
            continue
        duplicate = db.query(LinkModel).filter(
            LinkModel.source == row["source"], LinkModel.target == row["target"]
        ).first()
        if duplicate is not None:
            continue
        values = dict(row)
        if db.get(LinkModel, values["id"]) is not None:
            values.pop("id")
        db.add(LinkModel(**values))
    db.flush()

    # 工程を戻したら、工程行の期間を工程に合わせる
    for parent_id in affected_parents:
        parent = db.get(TaskModel, parent_id)
        if parent is not None and can_have_steps(parent):
            process_schedule.sync_row_span(db, parent)

    db.delete(entry)
    db.flush()
    return sorted(restored_ids)
