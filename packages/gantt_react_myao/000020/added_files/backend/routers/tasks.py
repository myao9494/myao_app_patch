"""
タスクAPIルーター。
タスクのCRUD、再帰クローン、並び替え、Obsidianノート作成・リンク再解決、更新シーケンス取得を提供する。
データを変更したら update_sequence.increment() を呼び、他のブラウザタブの自動更新を促す。
"""
import os
import re
import unicodedata
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from config import default_obsidian_home
from database import IN_CLAUSE_CHUNK_SIZE, get_db
from models import Task as TaskModel, Link as LinkModel, TaskOccurrence as OccurrenceModel
from models import TrashEntry as TrashEntryModel
from models import RedmineIssue as RedmineIssueModel
from schemas import (
    Task,
    TaskCreate,
    TaskUpdate,
    GanttData,
    DeleteResponse,
    ResolvedTaskLink,
    TaskNote,
    TaskWithNote,
)
from services import occurrences, trash, update_sequence
from services.note_paths import path_key, resolve_existing_path
from services.task_text import (
    DEFAULT_TASK_TEXT,
    NEW_TASK_PROGRESS,
    REQUIRED_TASK_FIELDS,
    calculate_duration,
    now_string,
    sanitize_task_text,
)

router = APIRouter(prefix="/api/tasks", tags=["tasks"])

# ファイル名に使えない文字（Obsidianノートのファイル名では _ に置換する）
INVALID_FILENAME_CHARS_RE = re.compile(r'[\\/:*?"<>|]')
# クローン時にコピーするカラム（id・親子関係・進捗・日時系は個別に設定する）
CLONE_COPY_FIELDS = (
    "text", "start_date", "end_date", "duration", "kind_task", "owner_id",
    "color", "textColor", "ToDo", "task_schedule", "folder", "url_adress",
    "mail", "memo", "hyperlink", "is_pinned",
)


def _shift_date(value: str | None, days: int) -> str | None:
    """日付文字列（YYYY-MM-DD[ HH:MM:SS]）を days 日ずらす。読めない値はそのまま。"""
    if not value or not days:
        return value
    date_part, _, time_part = value.partition(" ")
    try:
        shifted = datetime.strptime(date_part, "%Y-%m-%d") + timedelta(days=days)
    except ValueError:
        return value
    return shifted.strftime("%Y-%m-%d") + (f" {time_part}" if time_part else "")


def clone_subtree(
    db: Session, source: TaskModel, parent_id: int, sortorder: int, shift_days: int = 0,
) -> TaskModel:
    """
    source を子孫ごと複製し、親 parent_id の下の sortorder に置く（進捗は新しいタスクの初期値。コミットはしない）。
    shift_days を渡すと、複製したすべてのタスクの開始日・終了日をその日数だけずらす（期間・間隔は保つ）。
    挿入位置の兄弟をずらすのは呼び出し側。
    """
    now = now_string()
    # 先に親子の関係を読んでおく（クローン先がコピー元の配下でも、作成中の複製を辿らないようにする）
    children_of = occurrences.children_by_parent(db)
    tasks_by_id = {task.id: task for task in db.query(TaskModel).all()}
    # コピー元ID → 複製。同じ子が部分木の中で2つの親の下にあるときは、1つだけ複製して2つの親の下に置く
    cloned: dict[int, TaskModel] = {}

    def clone_recursive(original: TaskModel, new_parent_id: int, new_sortorder: int) -> TaskModel:
        new_task = TaskModel(
            **{field: getattr(original, field) for field in CLONE_COPY_FIELDS},
            progress=NEW_TASK_PROGRESS,
            parent=new_parent_id,
            sortorder=new_sortorder,
            created_at=now,
            updated_at=now,
        )
        if shift_days:
            new_task.start_date = _shift_date(new_task.start_date, shift_days)
            new_task.end_date = _shift_date(new_task.end_date, shift_days)
        db.add(new_task)
        occurrences.sync_task(db, new_task)  # 子の parent に使うIDを確定させ、主のオカレンスを作る
        cloned[original.id] = new_task

        for occurrence in children_of.get(original.id, []):
            child = tasks_by_id.get(occurrence.child_id)
            if child is None:
                continue
            if child.id in cloned:
                copied = OccurrenceModel(
                    parent_id=new_task.id, child_id=cloned[child.id].id, sortorder=occurrence.sortorder, is_primary=0,
                )
                db.add(copied)
            else:
                clone_recursive(child, new_task.id, occurrence.sortorder or 0)
                copied = db.query(OccurrenceModel).filter(
                    OccurrenceModel.parent_id == new_task.id,
                    OccurrenceModel.child_id == cloned[child.id].id,
                ).one()
            copied.find_no = occurrence.find_no
            copied.note = occurrence.note

        return new_task

    return clone_recursive(source, parent_id, sortorder)


def _get_task_or_404(db: Session, task_id: int) -> TaskModel:
    task = db.get(TaskModel, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


def allocate_sortorder(db: Session, parent_id: int, requested: int | None) -> int:
    """
    親 parent_id の下に新しいタスクを置くときの並び順を決め、必要なら既存の兄弟をずらす（コミットはしない）。
    - 負の値: 先頭（既存の兄弟を1つずつ後ろへずらす）
    - 正の値: その位置（それ以降の兄弟を1つずつ後ろへずらす）
    - 0 または None: 末尾
    """
    siblings = db.query(TaskModel).filter(TaskModel.parent == parent_id)
    if requested is not None and requested < 0:
        siblings.update({TaskModel.sortorder: TaskModel.sortorder + 1})
        occurrences.shift_siblings(db, parent_id, None)  # ほかの親を持つ兄弟（オカレンス）も合わせてずらす
        return 0
    if requested is not None and requested > 0:
        siblings.filter(TaskModel.sortorder >= requested).update(
            {TaskModel.sortorder: TaskModel.sortorder + 1}
        )
        occurrences.shift_siblings(db, parent_id, requested)
        return requested
    max_sortorder = db.query(func.max(TaskModel.sortorder)).filter(TaskModel.parent == parent_id).scalar()
    candidates = [max_sortorder if max_sortorder is not None else -1]
    if parent_id:
        candidates.append(occurrences.next_sortorder(db, parent_id) - 1)
    return max(candidates) + 1


def _is_path_under_home(path_value: str, obsidian_home: str) -> bool:
    normalized_path = path_key(path_value)
    normalized_home = path_key(obsidian_home)
    return normalized_path == normalized_home or normalized_path.startswith(normalized_home + os.sep)


def _find_obsidian_note_by_task_id(obsidian_home: str, task_id: int) -> str | None:
    """Search the Obsidian vault for a note that still contains the task id marker."""
    token = f"【{task_id}】"
    home = Path(obsidian_home).expanduser()
    if not home.exists():
        return None

    for candidate in home.rglob(f"*{token}*.md"):
        if candidate.is_file():
            return str(candidate)

    return None


@router.get("", response_model=GanttData)
def get_all_tasks(db: Session = Depends(get_db)):
    """Get all tasks and links."""
    tasks = db.query(TaskModel).order_by(TaskModel.parent, TaskModel.sortorder).all()
    links = db.query(LinkModel).all()
    occurrence_rows = (
        db.query(OccurrenceModel).order_by(OccurrenceModel.parent_id, OccurrenceModel.sortorder, OccurrenceModel.id).all()
    )
    redmine_issues = db.query(RedmineIssueModel).all()
    return GanttData(tasks=tasks, links=links, occurrences=occurrence_rows, redmine_issues=redmine_issues)


@router.get("/update-sequence")
def get_update_sequence():
    """現在のGanttデータ更新シーケンス番号を取得する。"""
    return {"sequence": update_sequence.current()}


@router.get("/{task_id}", response_model=Task)
def get_task(task_id: int, db: Session = Depends(get_db)):
    """Get a single task by ID."""
    return _get_task_or_404(db, task_id)


@router.post("", response_model=Task)
def create_task(task: TaskCreate, db: Session = Depends(get_db)):
    """
    Create a new task.

    sortorder の解釈:
    - 負の値: 同じ親の先頭に追加（既存の兄弟を1つずつ後ろへずらす）
    - 正の値: その位置に挿入（それ以降の兄弟を1つずつ後ろへずらす）
    - 0 または未指定: 同じ親の末尾に追加
    """
    if task.id is not None and db.get(TaskModel, task.id) is not None:
        raise HTTPException(status_code=409, detail=f"Task {task.id} already exists")

    now = now_string()
    duration = task.duration or calculate_duration(task.start_date, task.end_date)
    parent_id = task.parent or 0
    new_sortorder = allocate_sortorder(db, parent_id, task.sortorder)

    db_task = TaskModel(
        **({"id": task.id} if task.id is not None else {}),
        text=sanitize_task_text(task.text),
        start_date=task.start_date,
        end_date=task.end_date,
        duration=duration,
        progress=NEW_TASK_PROGRESS if task.progress is None else task.progress,
        parent=parent_id,
        kind_task=task.kind_task or 1,
        owner_id=task.owner_id or 0,
        sortorder=new_sortorder,
        color=task.color,
        textColor=task.textColor,
        ToDo=task.ToDo,
        task_schedule=task.task_schedule,
        folder=task.folder,
        url_adress=task.url_adress,
        mail=task.mail,
        memo=task.memo,
        hyperlink=task.hyperlink,
        edit_date=task.edit_date,
        is_pinned=1 if task.is_pinned else 0,
        created_at=now,
        updated_at=now,
    )
    db.add(db_task)
    occurrences.sync_task(db, db_task)
    db.commit()
    update_sequence.increment()
    db.refresh(db_task)
    return db_task


@router.post("/with-note", response_model=TaskWithNote)
def create_task_with_note(task: TaskCreate, obsidian_home: str | None = None, db: Session = Depends(get_db)):
    """
    タスクを作り、そのタスクの Obsidian ノートも作って、タスクとノートのパスを 1 回で返す。
    タスクの作り方は POST /api/tasks と同じ。ノートは POST /api/tasks/{id}/note と同じ。
    ノートの作成に失敗しても、タスクは作成済みのまま残る（detail に ID を書く。続きは POST /api/tasks/{id}/note）。
    """
    obsidian_home = _resolve_obsidian_home(obsidian_home)  # Vault が無いなら、タスクも作らない
    db_task = create_task(task, db)
    try:
        note_path, created = _ensure_note(db, db_task, obsidian_home)
    except HTTPException as e:
        raise HTTPException(
            status_code=e.status_code,
            detail=f"タスク {db_task.id} は作成済みですが、ノートを作れませんでした: {e.detail}",
        )
    return TaskWithNote(task_id=db_task.id, note_path=note_path, created=created, task=db_task)


@router.put("/{task_id}", response_model=Task)
def update_task(task_id: int, task: TaskUpdate, db: Session = Depends(get_db)):
    """Update a task. 送られてきた項目だけを更新する。"""
    db_task = _get_task_or_404(db, task_id)

    update_data = {
        key: value
        for key, value in task.model_dump(exclude_unset=True).items()
        if not (key in REQUIRED_TASK_FIELDS and value is None)
    }

    if update_data.get("text") is not None:
        update_data["text"] = sanitize_task_text(update_data["text"])
    if update_data.get("is_pinned") is not None:
        update_data["is_pinned"] = 1 if update_data["is_pinned"] else 0

    # 日付が変わったら期間を再計算する
    if "start_date" in update_data or "end_date" in update_data:
        start = update_data.get("start_date", db_task.start_date)
        end = update_data.get("end_date", db_task.end_date)
        update_data["duration"] = calculate_duration(start, end)

    update_data["updated_at"] = now_string()

    # 編集日の履歴（カンマ区切り）に今日を追記する
    today = datetime.now().strftime("%Y-%m-%d")
    if db_task.edit_date:
        if today not in db_task.edit_date:
            update_data["edit_date"] = f"{db_task.edit_date},{today}"
    else:
        update_data["edit_date"] = today

    for key, value in update_data.items():
        setattr(db_task, key, value)
    if "parent" in update_data or "sortorder" in update_data:
        occurrences.sync_task(db, db_task)  # 主の親（tasks.parent）が変わったら、主のオカレンスも動かす

    db.commit()
    update_sequence.increment()
    db.refresh(db_task)
    return db_task


def delete_task_tree(
    db: Session, task_id: int, keep_in_trash: bool
) -> tuple[list[int], list[int], list[int], "TrashEntryModel | None"]:
    """
    タスクと、ほかに親が残らない子孫を消す（コミットはしない）。ほかに親がある子孫は残し、
    主の親が消えたものは残る親の下へ移す。消したタスクに付いたリンクとオカレンスも消す。
    keep_in_trash なら、消す前にゴミ箱へ控える（services/trash.py）。
    戻り値は (一緒に消した子孫のID, 親が減ったタスクのID, 消したリンクのID, ゴミ箱の控え)。
    """
    deleted_children, reparented = occurrences.plan_task_deletion(db, task_id)
    all_ids = [task_id, *deleted_children]
    entry = trash.snapshot(db, task_id, all_ids) if keep_in_trash else None
    occurrences.detach_from_parents(db, reparented, set(all_ids))

    deleted_link_ids: list[int] = []
    for offset in range(0, len(all_ids), IN_CLAUSE_CHUNK_SIZE):
        chunk = all_ids[offset:offset + IN_CLAUSE_CHUNK_SIZE]
        link_filter = LinkModel.source.in_(chunk) | LinkModel.target.in_(chunk)
        deleted_link_ids.extend(link_id for (link_id,) in db.query(LinkModel.id).filter(link_filter))
        db.query(LinkModel).filter(link_filter).delete(synchronize_session=False)
        db.query(OccurrenceModel).filter(
            OccurrenceModel.parent_id.in_(chunk) | OccurrenceModel.child_id.in_(chunk)
        ).delete(synchronize_session=False)
        db.query(TaskModel).filter(TaskModel.id.in_(chunk)).delete(synchronize_session=False)
    return deleted_children, reparented, deleted_link_ids, entry


@router.delete("/{task_id}", response_model=DeleteResponse)
def delete_task(task_id: int, trash: bool = True, db: Session = Depends(get_db)):
    """
    タスクを削除する。子孫のうち、ほかに親が残らないものは一緒に削除し、ほかに親があるものは残す
    （残ったタスクのうち主の親が消えたものは、残る親の下へ移る。reparented に入れて返す）。
    削除したタスクに付いたリンクとオカレンスも消す。
    trash（既定）なら、ゴミ箱に控えて trash_id を返す（POST /api/trash/{id}/restore で戻せる）。
    元に戻す操作で、作ったばかりのタスクを消すときは trash=false にする。
    """
    _get_task_or_404(db, task_id)
    deleted_children, reparented, _, entry = delete_task_tree(db, task_id, keep_in_trash=trash)
    db.commit()
    update_sequence.increment()
    return DeleteResponse(
        deleted_id=task_id,
        deleted_children=deleted_children,
        reparented=reparented,
        trash_id=entry.id if entry is not None else None,
    )


def _resolve_obsidian_home(obsidian_home: str | None) -> str:
    """Vault のパスを決める（指定がなければ環境変数 OBSIDIAN_HOME か既定値）。無いフォルダーなら 400。"""
    home = obsidian_home or default_obsidian_home()
    # Vault が無い場所（環境変数の未設定・書き間違い）に、フォルダーごと作ってしまわない
    if not os.path.isdir(os.path.expanduser(home)):
        raise HTTPException(status_code=400, detail=f"Obsidian home not found: {home}")
    return home


_NOTE_TASK_ID_RE = re.compile(r"【(\d+)】")


def _note_path_from_link(hyperlink: str | None, obsidian_home: str) -> str | None:
    """
    hyperlink がノート（.md）を指していれば、そのパス（実在するかは見ない）。ノートでなければ None。
    読める形: 絶対パス、Vault からの相対パス、file:// の URL、Obsidian の URL（obsidian://open?vault=…&file=… / &path=…）。
    Obsidian の URL の file は拡張子を省けるので、無ければ .md を足す。別の Vault の URL は None。
    """
    link = (hyperlink or "").strip().strip('"\'')
    if not link:
        return None
    if link.lower().startswith("obsidian://"):
        query = parse_qs(urlparse(link).query)
        if query.get("path"):
            link = query["path"][0]
        elif query.get("file"):
            vault = query.get("vault", [""])[0]
            if vault and unicodedata.normalize("NFC", vault) != unicodedata.normalize("NFC", Path(obsidian_home).expanduser().name):
                return None
            link = query["file"][0]
            if not link.lower().endswith(".md"):
                link += ".md"
        else:
            return None
    elif link.lower().startswith("file://"):
        link = unquote(urlparse(link).path)
    elif "://" in link:
        return None  # http などの URL
    if not link.lower().endswith(".md"):
        return None
    path = Path(link).expanduser()
    if not path.is_absolute():
        path = Path(obsidian_home).expanduser() / path
    return str(path)


def _existing_note(db_task: TaskModel, obsidian_home: str) -> str | None:
    """
    タスクの hyperlink の、Vault の中にあるノート。ファイルが見つからなければ、ファイル名の【ID】で Vault から探し直す
    （名前を変えた・移したノート）。どちらも無ければ None。
    """
    note_path = _note_path_from_link(db_task.hyperlink, obsidian_home)
    if note_path is None:
        return None
    existing = resolve_existing_path(note_path)
    if existing and Path(existing).is_file() and _is_path_under_home(existing, obsidian_home):
        return existing
    return _find_obsidian_note_by_task_id(obsidian_home, db_task.id)


def _mark_note_with_task_id(note_path: str, task_id: int) -> str:
    """
    ノートのファイル名に【ID】を付ける（同じフォルダーのまま「名前【ID】.md」にする）。「O」で作ったノートと同じく、
    Obsidian で名前を変えた・移したあとも、【ID】でタスクのノートと分かるようにするため。
    ファイル名にもう【ID】がある（ほかのタスクの ID でも）・同じ名前のファイルがあるときは、名前を変えない。
    """
    path = Path(note_path)
    if _NOTE_TASK_ID_RE.search(path.stem):
        return note_path
    renamed = path.with_name(f"{path.stem}【{task_id}】{path.suffix}")
    if renamed.exists():
        return note_path
    try:
        path.rename(renamed)
    except OSError as e:
        raise HTTPException(status_code=500, detail=f"Failed to rename Obsidian note file: {str(e)}")
    return str(renamed)


def _ensure_note(db: Session, db_task: TaskModel, obsidian_home: str | None) -> tuple[str, bool]:
    """
    タスクの Obsidian ノートを用意し、タスクの hyperlink にそのパスを保存する。戻り値は (ノートの絶対パス, 今回新しく作ったか)。

    hyperlink が Vault の中の既にあるノート（.md）なら、新しく作らずにそのノートをつなぐ。ファイル名に【ID】が
    無ければ付ける（_mark_note_with_task_id。中身は変えない）。
    それ以外は新しく作る。作成先: {obsidian_home}/01_data/{YYYY}/{MM}/{DD}/{タスク名}【{id}】.md
    同名ファイルが既にあれば作り直さず、そのパスをリンクする（中身は変えない）。
    """
    task_id = db_task.id
    created = False

    obsidian_home = _resolve_obsidian_home(obsidian_home)
    now = datetime.now()
    existing_note = _existing_note(db_task, obsidian_home)
    if existing_note is not None:
        return _link_note(db, db_task, _mark_note_with_task_id(existing_note, task_id)), False

    # 年・月・日を別々に join する（"%Y/%m/%d" を 1 つで渡すと、Windows で区切りが / と \ の混ざったパスになる）
    folder_path = os.path.join(obsidian_home, "01_data", now.strftime("%Y"), now.strftime("%m"), now.strftime("%d"))
    os.makedirs(folder_path, exist_ok=True)

    # macOS/Obsidian で扱いやすいよう NFC に正規化する
    text_content = db_task.text.strip() if db_task.text else DEFAULT_TASK_TEXT
    text_content = unicodedata.normalize('NFC', text_content)

    safe_title = INVALID_FILENAME_CHARS_RE.sub('_', text_content).strip()
    file_path = os.path.join(folder_path, f"{safe_title}【{task_id}】.md")

    if not os.path.exists(file_path):
        # APFSの正規化差異（NFC/NFD）で見つからないだけの既存ファイルを探す
        existing_path = resolve_existing_path(file_path)
        if existing_path:
            file_path = existing_path
        else:
            content = f"---\ncreated: {now.strftime('%Y-%m-%d %H:%M:%S')}\ntags:\n---\n\n"
            try:
                with open(file_path, "w", encoding="utf-8", newline="\n") as f:
                    f.write(content)
            except Exception as e:
                raise HTTPException(status_code=500, detail=f"Failed to create Obsidian note file: {str(e)}")
            created = True

    return _link_note(db, db_task, file_path), created


def _link_note(db: Session, db_task: TaskModel, file_path: str) -> str:
    """タスクの hyperlink をノートのパスにして保存する（ほかのタブが取り直せるよう、更新シーケンスを進める）。"""
    db_task.hyperlink = file_path
    db_task.updated_at = now_string()
    db.commit()
    update_sequence.increment()
    db.refresh(db_task)
    return file_path


@router.post("/{task_id}/obsidian", response_model=Task)
def create_obsidian_note(task_id: int, obsidian_home: str | None = None, db: Session = Depends(get_db)):
    """Create an Obsidian note for the task and update its hyperlink（画面の「O」キー用。タスク全体を返す）。"""
    db_task = _get_task_or_404(db, task_id)
    _ensure_note(db, db_task, obsidian_home)
    return db_task


@router.post("/{task_id}/note", response_model=TaskNote)
def create_task_note(task_id: int, obsidian_home: str | None = None, db: Session = Depends(get_db)):
    """
    タスクの Obsidian ノートを作り（あれば再利用し）、そのパスだけを返す（AI などの外部呼び出し用）。
    画面の「O」と同じ処理。ノートの中身を書くのは呼び出し側（返ったパスのファイルへ書く）。
    """
    db_task = _get_task_or_404(db, task_id)
    note_path, created = _ensure_note(db, db_task, obsidian_home)
    return TaskNote(task_id=task_id, note_path=note_path, created=created)


@router.post("/{task_id}/resolve-link", response_model=ResolvedTaskLink)
def resolve_task_link(task_id: int, obsidian_home: str | None = None, db: Session = Depends(get_db)):
    """Resolve a task hyperlink, re-linking Obsidian notes by task id if the file was renamed."""
    db_task = _get_task_or_404(db, task_id)
    if not db_task.hyperlink:
        raise HTTPException(status_code=404, detail="Task hyperlink not found")

    current_path = db_task.hyperlink.strip()
    resolved_path = resolve_existing_path(current_path)
    if resolved_path:
        updated = path_key(resolved_path) != path_key(current_path)
    else:
        # ファイルが見つからない場合は、Vault内のノートに限りタスクIDのマーカー【id】で探し直す
        if not obsidian_home or not _is_path_under_home(current_path, obsidian_home):
            raise HTTPException(status_code=404, detail="Linked file not found")

        resolved_path = _find_obsidian_note_by_task_id(obsidian_home, task_id)
        if not resolved_path:
            raise HTTPException(status_code=404, detail=f"Obsidian note not found for task id {task_id}")
        updated = True

    if updated:
        db_task.hyperlink = resolved_path
        db_task.updated_at = now_string()
        db.commit()

    return ResolvedTaskLink(task_id=task_id, hyperlink=resolved_path, updated=updated)


@router.post("/{task_id}/clone", response_model=Task)
def clone_task(task_id: int, target_id: int | None = None, db: Session = Depends(get_db)):
    """
    タスクを再帰的にクローンする（進捗は0に戻す）。
    target_id が指定された場合、そのタスクの後ろ（同じ parent, sortorder+1）に挿入する。
    指定なしの場合はコピー元タスクの直後に挿入する。
    """
    db_task = _get_task_or_404(db, task_id)

    if target_id is not None:
        anchor = db.get(TaskModel, target_id)
        if not anchor:
            raise HTTPException(status_code=404, detail="Target task not found")
    else:
        anchor = db_task
    insert_parent = anchor.parent
    insert_sortorder = anchor.sortorder + 1

    # 挿入位置以降の兄弟を1つずつ後ろへずらす
    db.query(TaskModel).filter(
        TaskModel.parent == insert_parent,
        TaskModel.sortorder >= insert_sortorder
    ).update({TaskModel.sortorder: TaskModel.sortorder + 1})
    occurrences.shift_siblings(db, insert_parent, insert_sortorder)

    cloned_task = clone_subtree(db, db_task, insert_parent, insert_sortorder)
    db.commit()
    update_sequence.increment()
    db.refresh(cloned_task)
    return cloned_task
