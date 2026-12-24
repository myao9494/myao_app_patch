"""
工程行のテンプレートAPIルーター。

テンプレートは「工程名・オーナー・稼働日数・前の工程との間隔（稼働日数）」の並び。
- POST /api/templates/{id}/instantiate: テンプレートから工程行（kind_task = 4）と工程（子タスク）、
  工程同士のリンク（FS）をまとめて作る。1回の呼び出しで更新シーケンスを1つだけ進める。
- POST /api/templates/from-task/{task_id}: 今ある工程行から、工程の並びを取り出してテンプレートにする。
日数は稼働日（土日と休日を除いた日。services/workdays.py）で数える。
"""
import json
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from models import Link as LinkModel
from models import Task as TaskModel
from models import TaskTemplate as TaskTemplateModel
from routers.tasks import allocate_sortorder
from schemas import (
    TaskTemplate,
    TaskTemplateCreate,
    TaskTemplateUpdate,
    TemplateFromTaskRequest,
    TemplateInstantiateRequest,
    TemplateInstantiateResponse,
    TemplateStep,
)
from services import occurrences, process_schedule, update_sequence, workdays
from services.calendar_files import CalendarValidationError
from services.process_rows import PROCESS_ROW_KIND
from services.task_text import NEW_TASK_PROGRESS, calculate_duration, now_string, sanitize_task_text

router = APIRouter(prefix="/api/templates", tags=["templates"])


def _to_schema(template: TaskTemplateModel) -> TaskTemplate:
    return TaskTemplate(
        id=template.id,
        name=template.name,
        steps=[TemplateStep(**step) for step in json.loads(template.steps or "[]")],
        created_at=template.created_at,
        updated_at=template.updated_at,
    )


def _dump_steps(steps: list[TemplateStep]) -> str:
    return json.dumps([step.model_dump() for step in steps], ensure_ascii=False)


def _validated_name(name: str | None) -> str:
    normalized = (name or "").strip()
    if not normalized:
        raise HTTPException(status_code=400, detail="テンプレート名を入れてください")
    return normalized


def _get_template_or_404(db: Session, template_id: int) -> TaskTemplateModel:
    template = db.get(TaskTemplateModel, template_id)
    if not template:
        raise HTTPException(status_code=404, detail="Template not found")
    return template


def _holidays(db: Session) -> set:
    try:
        return workdays.load_holiday_set(db)
    except CalendarValidationError as exc:
        raise HTTPException(status_code=400, detail=f"休日の設定が読めません: {exc}") from exc


@router.get("", response_model=List[TaskTemplate])
def list_templates(db: Session = Depends(get_db)):
    """テンプレートの一覧（名前順）。"""
    templates = db.query(TaskTemplateModel).order_by(TaskTemplateModel.name, TaskTemplateModel.id).all()
    return [_to_schema(template) for template in templates]


@router.post("", response_model=TaskTemplate)
def create_template(request: TaskTemplateCreate, db: Session = Depends(get_db)):
    now = now_string()
    template = TaskTemplateModel(
        name=_validated_name(request.name),
        steps=_dump_steps(request.steps),
        created_at=now,
        updated_at=now,
    )
    db.add(template)
    db.commit()
    db.refresh(template)
    return _to_schema(template)


@router.put("/{template_id}", response_model=TaskTemplate)
def update_template(template_id: int, request: TaskTemplateUpdate, db: Session = Depends(get_db)):
    """テンプレートの名前・工程を変える（送られてきた項目だけ）。"""
    template = _get_template_or_404(db, template_id)
    if request.name is not None:
        template.name = _validated_name(request.name)
    if request.steps is not None:
        template.steps = _dump_steps(request.steps)
    template.updated_at = now_string()
    db.commit()
    db.refresh(template)
    return _to_schema(template)


@router.delete("/{template_id}")
def delete_template(template_id: int, db: Session = Depends(get_db)):
    template = _get_template_or_404(db, template_id)
    db.delete(template)
    db.commit()
    return {"deleted_id": template_id}


@router.post("/{template_id}/instantiate", response_model=TemplateInstantiateResponse)
def instantiate_template(template_id: int, request: TemplateInstantiateRequest, db: Session = Depends(get_db)):
    """
    テンプレートから工程行を作る。
    最初の工程は開始日（休日なら次の稼働日）から始め、以降の工程は前の工程の終了日から
    間隔の稼働日数だけ空けて始める。各工程は稼働日数ぶんの期間を持つ。
    """
    template = _to_schema(_get_template_or_404(db, template_id))
    parent_id = request.parent or 0
    if parent_id and db.get(TaskModel, parent_id) is None:
        raise HTTPException(status_code=404, detail="Parent task not found")
    try:
        cursor = workdays.parse_date(request.start_date)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="start_date は YYYY-MM-DD で入れてください") from exc

    holidays = _holidays(db)
    periods = []
    for step in template.steps:
        start = workdays.skip_workdays(cursor, step.gap, holidays)
        end = workdays.end_after_workdays(start, step.duration, holidays)
        periods.append((step, start, end))
        cursor = end

    now = now_string()
    row_start = workdays.format_datetime(periods[0][1])
    row_end = workdays.format_datetime(periods[-1][2])
    row = TaskModel(
        text=sanitize_task_text(request.text),
        start_date=row_start,
        end_date=row_end,
        duration=calculate_duration(row_start, row_end),
        progress=NEW_TASK_PROGRESS,
        parent=parent_id,
        kind_task=PROCESS_ROW_KIND,
        owner_id=0,
        sortorder=allocate_sortorder(db, parent_id, request.sortorder),
        is_pinned=0,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    db.flush()  # 工程の parent に使うIDを確定させる

    children: list[TaskModel] = []
    for sortorder, (step, start, end) in enumerate(periods):
        start_text = workdays.format_datetime(start)
        end_text = workdays.format_datetime(end)
        child = TaskModel(
            text=sanitize_task_text(step.text),
            start_date=start_text,
            end_date=end_text,
            duration=calculate_duration(start_text, end_text),
            progress=NEW_TASK_PROGRESS,
            parent=row.id,
            kind_task=1,
            owner_id=step.owner_id,
            sortorder=sortorder,
            is_pinned=0,
            created_at=now,
            updated_at=now,
        )
        db.add(child)
        children.append(child)
    db.flush()
    for task in [row, *children]:
        occurrences.sync_task(db, task)  # 工程行と工程の主のオカレンスを作る

    # 工程と工程の間の文字（テンプレートの gap_label）は、前の工程 → この工程 のリンクに持たせる
    links = [
        LinkModel(
            source=previous.id,
            target=current.id,
            type=process_schedule.FINISH_TO_START,
            label=(step.gap_label or '').strip() or None,
        )
        for previous, current, step in zip(children, children[1:], template.steps[1:])
    ]
    db.add_all(links)
    db.commit()
    update_sequence.increment()

    for item in [row, *children, *links]:
        db.refresh(item)
    return TemplateInstantiateResponse(task=row, children=children, links=links)


@router.post("/from-task/{task_id}", response_model=TaskTemplate)
def create_template_from_task(task_id: int, request: TemplateFromTaskRequest, db: Session = Depends(get_db)):
    """
    工程行の工程（並び順）から、工程名・オーナー・稼働日数・前の工程との間隔を取り出してテンプレートにする。
    前の工程と重なっている工程の間隔は 0 にする。
    """
    name = _validated_name(request.name)
    row = db.get(TaskModel, task_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Task not found")
    if (row.kind_task or 1) != PROCESS_ROW_KIND:
        raise HTTPException(status_code=400, detail="テンプレートにできるのは工程行だけです")

    children = process_schedule.row_steps(db, row)  # 工程行を親とするオカレンスの子（並び順）
    if not children:
        raise HTTPException(status_code=400, detail="工程がない工程行はテンプレートにできません")

    holidays = _holidays(db)
    # 前の工程 → この工程 のリンクの文字（工程と工程の間に出す文字）
    labels = {
        (link.source, link.target): link.label
        for link in db.query(LinkModel).filter(LinkModel.target.in_([child.id for child in children])).all()
        if link.label
    }
    steps: list[TemplateStep] = []
    previous_end = None
    previous_id = None
    for child in children:
        try:
            start = workdays.parse_date(child.start_date)
            end = workdays.parse_date(child.end_date)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"工程 {child.id} の日付が読めません") from exc
        gap = workdays.count_workdays(previous_end, start, holidays) if previous_end else 0
        steps.append(
            TemplateStep(
                text=child.text,
                owner_id=child.owner_id or 0,
                duration=max(1, workdays.count_workdays(start, end, holidays)),
                gap=gap,
                gap_label=labels.get((previous_id, child.id)) if previous_id is not None else None,
            )
        )
        previous_end = max(end, previous_end) if previous_end else end
        previous_id = child.id

    return create_template(TaskTemplateCreate(name=name, steps=steps), db)
