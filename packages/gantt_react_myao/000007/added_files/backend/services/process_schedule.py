"""
工程行の日程の調整。

- 工程を動かした・延ばした・挟んだとき、リンク（FS）でつながった後ろの工程が重なるなら、
  重ならないよう後ろへずらす（前へは戻さない）。ずらした工程は稼働日数を保つ。
- 工程行自身の開始日・終了日は、工程の最初の開始日〜最後の終了日に合わせる。
日数は稼働日（services/workdays.py）で数える。
"""
from collections import defaultdict
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from models import Link as LinkModel
from models import Task as TaskModel
from models import TaskOccurrence as OccurrenceModel
from services import workdays
from services.process_rows import ordered_steps
from services.task_text import DATETIME_FORMAT, calculate_duration, now_string

FINISH_TO_START = 0


def row_steps(db: Session, row: TaskModel) -> list[TaskModel]:
    """工程行の工程（工程行を親とするオカレンスの子）を並び順で返す。"""
    db.flush()
    occurrences = db.query(OccurrenceModel).filter(OccurrenceModel.parent_id == row.id).all()
    child_ids = [occurrence.child_id for occurrence in occurrences]
    tasks = db.query(TaskModel).filter(TaskModel.id.in_(child_ids)).all() if child_ids else []
    return ordered_steps(row, tasks, occurrences)


def touch(task: TaskModel) -> None:
    """更新日時と編集日の履歴を、routers/tasks.py の update_task と同じように付ける。"""
    task.updated_at = now_string()
    today = datetime.now().strftime("%Y-%m-%d")
    if not task.edit_date:
        task.edit_date = today
    elif today not in task.edit_date:
        task.edit_date = f"{task.edit_date},{today}"


def set_dates(task: TaskModel, start: str, end: str) -> None:
    task.start_date = start
    task.end_date = end
    task.duration = calculate_duration(start, end)
    touch(task)


def shift_datetime(value: str, days: int) -> str:
    """'YYYY-MM-DD HH:mm:ss'（日付だけでも可）を days 日ずらす。時刻はそのまま。"""
    text = value.strip()
    parsed = datetime.strptime(text, DATETIME_FORMAT) if len(text) > 10 else datetime.strptime(text, "%Y-%m-%d")
    return (parsed + timedelta(days=days)).strftime(DATETIME_FORMAT)


def step_links(db: Session, steps: list[TaskModel]) -> list[LinkModel]:
    """工程同士のリンク。"""
    ids = [step.id for step in steps]
    if not ids:
        return []
    return db.query(LinkModel).filter(LinkModel.source.in_(ids), LinkModel.target.in_(ids)).all()


def push_successors(db: Session, row: TaskModel, start_ids: list[int], holidays: set) -> None:
    """
    start_ids の工程から FS リンクをたどり、前の工程の終了日より前に始まる工程を、
    前の工程の終了日（休みなら次の稼働日）から始まるようずらす（コミットはしない）。
    """
    steps = {step.id: step for step in row_steps(db, row)}
    successors: dict[int, list[int]] = defaultdict(list)
    for link in step_links(db, list(steps.values())):
        if (link.type or FINISH_TO_START) == FINISH_TO_START:
            successors[link.source].append(link.target)

    queue = [step_id for step_id in start_ids if step_id in steps]
    # リンクが循環していても止まるよう、たどる回数に上限を設ける
    budget = (len(steps) + 1) * (sum(len(targets) for targets in successors.values()) + 1)
    while queue and budget > 0:
        budget -= 1
        source = steps[queue.pop(0)]
        source_end = workdays.parse_date(source.end_date)
        for target_id in successors[source.id]:
            target = steps[target_id]
            start = workdays.parse_date(target.start_date)
            if start >= source_end:
                continue
            end = workdays.parse_date(target.end_date)
            length = max(1, workdays.count_workdays(start, end, holidays))
            new_start = workdays.roll_forward(source_end, holidays)
            new_end = workdays.end_after_workdays(new_start, length, holidays)
            set_dates(target, workdays.format_datetime(new_start), workdays.format_datetime(new_end))
            queue.append(target_id)


def sync_row_span(db: Session, row: TaskModel) -> None:
    """工程行の開始日・終了日を、工程の最初の開始日〜最後の終了日に合わせる（工程がなければそのまま）。"""
    steps = row_steps(db, row)
    if not steps:
        return
    start = min(step.start_date for step in steps)
    end = max(step.end_date for step in steps)
    if (row.start_date, row.end_date) != (start, end):
        set_dates(row, start, end)
