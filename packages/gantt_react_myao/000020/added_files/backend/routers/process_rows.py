"""
工程行の操作APIルーター（自作ガントチャートの工程行の編集で使う）。

- PUT    /api/process-rows/{row_id}/steps/{step_id}/schedule: 工程を動かす・期間を変える
- POST   /api/process-rows/{row_id}/shift: 工程行の全工程をまとめて動かす
- PUT    /api/process-rows/{row_id}/steps/order: 工程の順番を変える（リンクをつなぎ直し、日程を並べ直す）
- POST   /api/process-rows/{row_id}/steps: 工程を挟む（または末尾に足す）
- DELETE /api/process-rows/{row_id}/steps/{step_id}: 工程を消し、前後の工程をリンクでつなぎ直す

どれも、リンクでつながった後ろの工程が重なるなら後ろへずらし、工程行の期間を工程に合わせる
（services/process_schedule.py）。1回の呼び出しで1回だけコミットし、更新シーケンスを1つだけ進める。
工程の完了は、ふつうのタスクの更新（進捗を1にする）で行う。
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from models import Link as LinkModel
from models import Task as TaskModel
from models import TaskOccurrence as OccurrenceModel
from routers.tasks import allocate_sortorder, delete_task_tree
from schemas import ProcessRowChange, RowShiftRequest, StepInsertRequest, StepOrderRequest, StepScheduleRequest
from services import occurrences, process_schedule, update_sequence, workdays
from services import trash as trash_service
from services.calendar_files import CalendarValidationError
from services.process_rows import can_have_steps, shift_targets
from services.task_text import NEW_TASK_PROGRESS, calculate_duration, now_string, sanitize_task_text

router = APIRouter(prefix="/api/process-rows", tags=["process-rows"])


def _holidays(db: Session) -> set:
    try:
        return workdays.load_holiday_set(db)
    except CalendarValidationError as exc:
        raise HTTPException(status_code=400, detail=f"休日の設定が読めません: {exc}") from exc


def _get_row_or_404(db: Session, row_id: int) -> TaskModel:
    row = db.get(TaskModel, row_id)
    # タスクにも工程を足せる（最初の工程を足すと工程行になる。種別はコミットのときに自動で合わせる）
    if row is None or not can_have_steps(row):
        raise HTTPException(status_code=404, detail="Process row not found")
    return row


def _get_step_or_404(db: Session, row: TaskModel, step_id: int) -> TaskModel:
    """工程行の工程（工程行を親とするオカレンスの子）。主でない親として置いた工程も含む。"""
    step = db.get(TaskModel, step_id)
    if step is None or step.id not in {candidate.id for candidate in process_schedule.row_steps(db, row)}:
        raise HTTPException(status_code=404, detail="Step not found in this process row")
    return step


def _validated_period(start: str, end: str) -> tuple[str, str]:
    try:
        start_text = process_schedule.shift_datetime(start, 0)
        end_text = process_schedule.shift_datetime(end, 0)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="日付は YYYY-MM-DD HH:mm:ss で入れてください") from exc
    if end_text <= start_text:
        raise HTTPException(status_code=400, detail="終了日は開始日より後にしてください")
    return start_text, end_text


def _finish(
    db: Session,
    row: TaskModel,
    links: list[LinkModel] | None = None,
    deleted_task_ids: list[int] | None = None,
    deleted_link_ids: list[int] | None = None,
) -> ProcessRowChange:
    """工程行の期間を合わせてコミットし、工程行と全工程を返す。"""
    process_schedule.sync_row_span(db, row)
    db.commit()
    update_sequence.increment()
    db.refresh(row)
    steps = process_schedule.row_steps(db, row)
    for link in links or []:
        db.refresh(link)
    return ProcessRowChange(
        tasks=[row, *steps],
        links=links or [],
        deleted_task_ids=deleted_task_ids or [],
        deleted_link_ids=deleted_link_ids or [],
    )


@router.put("/{row_id}/steps/{step_id}/schedule", response_model=ProcessRowChange)
def schedule_step(row_id: int, step_id: int, request: StepScheduleRequest, db: Session = Depends(get_db)):
    """工程の開始日・終了日を変える。後ろの工程が重なるなら、重ならないようずらす。"""
    row = _get_row_or_404(db, row_id)
    step = _get_step_or_404(db, row, step_id)
    start, end = _validated_period(request.start_date, request.end_date)
    process_schedule.set_dates(step, start, end)
    db.flush()
    process_schedule.push_successors(db, row, [step.id], _holidays(db))
    return _finish(db, row)


@router.post("/{row_id}/shift", response_model=ProcessRowChange)
def shift_row(row_id: int, request: RowShiftRequest, db: Session = Depends(get_db)):
    """
    工程行の工程を、暦の日数で同じだけ動かす。完了した工程は動かさず、未完了の工程だけを動かす
    （すべて完了なら全部。工程がなければ工程行自身を動かす）。
    """
    row = _get_row_or_404(db, row_id)
    if request.days != 0:
        targets = shift_targets(process_schedule.row_steps(db, row)) or [row]
        for task in targets:
            process_schedule.set_dates(
                task,
                process_schedule.shift_datetime(task.start_date, request.days),
                process_schedule.shift_datetime(task.end_date, request.days),
            )
    return _finish(db, row)


@router.put("/{row_id}/steps/order", response_model=ProcessRowChange)
def reorder_steps(row_id: int, request: StepOrderRequest, db: Session = Depends(get_db)):
    """
    工程の順番を変える（step_ids は工程行の全工程の ID を新しい順に）。
    - 並びの隣どうしをつなぐリンク（FS）を、新しい並びの隣どうしにつなぎ直す。間の名前（リンクの label）は、
      後ろの工程に付いて一緒に動く。隣どうしでない工程の間のリンクはそのまま。
    - 順番が変わった最初の位置から後ろの工程を、新しい順に並べ直す（それより前の工程は動かさない）。各工程は、
      前の工程の終わりから、その工程の前の間隔（稼働日数。元の並びで前の工程の終わりから空いていた日数。
      重なっていたら 0）だけ空けて始める。先頭の工程は、元の先頭の工程の開始日（休みなら次の稼働日）から始める。
      各工程は稼働日数を保つ。
    """
    row = _get_row_or_404(db, row_id)
    steps = process_schedule.row_steps(db, row)
    old_ids = [step.id for step in steps]
    if len(request.step_ids) != len(old_ids) or set(request.step_ids) != set(old_ids):
        raise HTTPException(status_code=400, detail="工程行の工程をすべて、1回ずつ並べてください")
    if request.step_ids == old_ids:
        return _finish(db, row)
    by_id = {step.id: step for step in steps}
    new_steps = [by_id[step_id] for step_id in request.step_ids]
    holidays = _holidays(db)

    # 元の並びでの、各工程の前の間隔（稼働日数）と、前の工程 → この工程 のリンクの間の名前
    gaps = {steps[0].id: 0}
    for previous, step in zip(steps, steps[1:]):
        gaps[step.id] = workdays.count_workdays(
            workdays.parse_date(previous.end_date), workdays.parse_date(step.start_date), holidays
        )
    old_pairs = set(zip(old_ids, old_ids[1:]))
    labels: dict[int, str | None] = {}
    deleted_link_ids: list[int] = []
    for link in process_schedule.step_links(db, steps):
        if (link.source, link.target) in old_pairs:
            labels[link.target] = link.label
            deleted_link_ids.append(link.id)
            db.delete(link)
    db.flush()
    remaining = {(link.source, link.target) for link in process_schedule.step_links(db, steps)}
    links: list[LinkModel] = []
    for previous, step in zip(new_steps, new_steps[1:]):
        if (previous.id, step.id) in remaining:
            continue
        link = LinkModel(
            source=previous.id, target=step.id, type=process_schedule.FINISH_TO_START, label=labels.get(step.id)
        )
        db.add(link)
        links.append(link)

    # 並び順（オカレンスの sortorder。主のオカレンスなら tasks.sortorder も）
    occurrence_by_child = {
        occurrence.child_id: occurrence
        for occurrence in db.query(OccurrenceModel).filter(OccurrenceModel.parent_id == row.id).all()
    }
    for index, step in enumerate(new_steps):
        occurrence = occurrence_by_child[step.id]
        occurrence.sortorder = index
        if occurrence.is_primary:
            step.sortorder = index
        process_schedule.touch(step)

    # 順番が変わった最初の位置から後ろを並べ直す
    first_changed = next(index for index, (old, new) in enumerate(zip(old_ids, request.step_ids)) if old != new)
    # 先頭から並べ直すときは元の最初の工程の開始日から、そうでなければ前の工程の終わりから
    first_start = first_changed == 0
    cursor = workdays.parse_date(steps[0].start_date if first_start else new_steps[first_changed - 1].end_date)
    for index, step in enumerate(new_steps[first_changed:]):
        start_day = workdays.parse_date(step.start_date)
        length = max(1, workdays.count_workdays(start_day, workdays.parse_date(step.end_date), holidays))
        start = workdays.roll_forward(cursor, holidays) if first_start and index == 0 else workdays.skip_workdays(
            cursor, gaps[step.id], holidays
        )
        end = workdays.end_after_workdays(start, length, holidays)
        process_schedule.set_dates(step, workdays.format_datetime(start), workdays.format_datetime(end))
        cursor = end
    db.flush()
    return _finish(db, row, links=links, deleted_link_ids=deleted_link_ids)


@router.post("/{row_id}/steps", response_model=ProcessRowChange)
def insert_step(row_id: int, request: StepInsertRequest, db: Session = Depends(get_db)):
    """
    工程を挟む。after_step_id の工程の直後に置き、その工程から出ていたリンクを新しい工程から出すようにして、
    前の工程 → 新しい工程 をリンクでつなぐ。後ろの工程は重ならないようずらす。
    after_step_id がなければ末尾に足し、最後の工程からリンクでつなぐ。
    gap（稼働日数）があれば前の工程の終わりからその分だけ空けて始め、gap_label をその間の名前（リンクの label）にする。
    """
    row = _get_row_or_404(db, row_id)
    steps = process_schedule.row_steps(db, row)
    after = _get_step_or_404(db, row, request.after_step_id) if request.after_step_id is not None else (
        steps[-1] if steps else None
    )
    holidays = _holidays(db)

    begin = workdays.parse_date(after.end_date if after else row.start_date)
    # 前の工程の終わり（休みなら次の稼働日）から、間隔の稼働日数だけ空けて始める
    start = workdays.skip_workdays(begin, request.gap, holidays)
    end = workdays.end_after_workdays(start, request.duration, holidays)
    start_text, end_text = workdays.format_datetime(start), workdays.format_datetime(end)

    is_last = after is None or after.id == steps[-1].id
    sortorder = allocate_sortorder(db, row.id, None if is_last else (after.sortorder or 0) + 1)
    now = now_string()
    step = TaskModel(
        text=sanitize_task_text(request.text),
        start_date=start_text,
        end_date=end_text,
        duration=calculate_duration(start_text, end_text),
        progress=NEW_TASK_PROGRESS,
        parent=row.id,
        kind_task=1,
        owner_id=request.owner_id,
        sortorder=sortorder,
        is_pinned=0,
        created_at=now,
        updated_at=now,
    )
    db.add(step)
    db.flush()
    occurrences.sync_task(db, step)

    links: list[LinkModel] = []
    if after is not None:
        step_ids = {candidate.id for candidate in steps}
        for link in db.query(LinkModel).filter(LinkModel.source == after.id).all():
            if link.target in step_ids:
                link.source = step.id  # 前の工程 → 次の工程 を、新しい工程 → 次の工程 にする
                links.append(link)
        link = LinkModel(
            source=after.id,
            target=step.id,
            type=process_schedule.FINISH_TO_START,
            label=(request.gap_label or '').strip() or None,
        )
        db.add(link)
        links.append(link)
    db.flush()
    process_schedule.push_successors(db, row, [step.id], holidays)
    return _finish(db, row, links=links)


@router.delete("/{row_id}/steps/{step_id}", response_model=ProcessRowChange)
def delete_step(row_id: int, step_id: int, trash: bool = True, db: Session = Depends(get_db)):
    """
    工程を消す。消した工程の前後の工程を、リンクでつなぎ直す（日程は動かさない）。
    trash（既定）なら、ゴミ箱に控えて trash_id を返す。戻すと、つなぎ直したリンクは外す。
    """
    row = _get_row_or_404(db, row_id)
    step = _get_step_or_404(db, row, step_id)
    step_ids = {candidate.id for candidate in process_schedule.row_steps(db, row)} - {step.id}
    predecessors = [
        link.source for link in db.query(LinkModel).filter(LinkModel.target == step.id).all() if link.source in step_ids
    ]
    successors = [
        link.target for link in db.query(LinkModel).filter(LinkModel.source == step.id).all() if link.target in step_ids
    ]

    deleted_children, _, deleted_link_ids, entry = delete_task_tree(db, step.id, keep_in_trash=trash)

    links: list[LinkModel] = []
    for source in predecessors:
        for target in successors:
            exists = db.query(LinkModel).filter(LinkModel.source == source, LinkModel.target == target).first()
            if source != target and exists is None:
                link = LinkModel(source=source, target=target, type=process_schedule.FINISH_TO_START)
                db.add(link)
                links.append(link)
    db.flush()
    if entry is not None:
        trash_service.add_bridge_links(entry, links)
    db.expire(row)  # 消した工程を row_steps に残さない
    change = _finish(
        db,
        row,
        links=links,
        deleted_task_ids=[step.id, *deleted_children],
        deleted_link_ids=deleted_link_ids,
    )
    change.trash_id = entry.id if entry is not None else None
    return change
