from pydantic import BaseModel, ConfigDict, Field
from typing import Literal, Optional, List


# Task schemas
class TaskBase(BaseModel):
    text: str
    start_date: str
    end_date: str
    duration: Optional[int] = None
    progress: Optional[float] = 0.0
    parent: Optional[int] = 0
    kind_task: Optional[int] = 1
    owner_id: Optional[int] = 0
    sortorder: Optional[int] = 0
    color: Optional[str] = None
    textColor: Optional[str] = None
    ToDo: Optional[str] = None
    task_schedule: Optional[str] = None
    folder: Optional[str] = None
    url_adress: Optional[str] = None
    mail: Optional[str] = None
    memo: Optional[str] = None
    hyperlink: Optional[str] = None
    edit_date: Optional[str] = None
    is_pinned: Optional[bool] = False


class TaskCreate(TaskBase):
    id: Optional[int] = None


class TaskUpdate(BaseModel):
    text: Optional[str] = None
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    duration: Optional[int] = None
    progress: Optional[float] = None
    parent: Optional[int] = None
    kind_task: Optional[int] = None
    owner_id: Optional[int] = None
    sortorder: Optional[int] = None
    color: Optional[str] = None
    textColor: Optional[str] = None
    ToDo: Optional[str] = None
    task_schedule: Optional[str] = None
    folder: Optional[str] = None
    url_adress: Optional[str] = None
    mail: Optional[str] = None
    memo: Optional[str] = None
    hyperlink: Optional[str] = None
    edit_date: Optional[str] = None
    is_pinned: Optional[bool] = None


class Task(TaskBase):
    id: int
    created_at: Optional[str] = None
    updated_at: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


# Link schemas
class LinkBase(BaseModel):
    source: int
    target: int
    type: Optional[int] = 0
    # 工程と工程の間に出す文字（例: 設計レビュー中）。空なら出さない
    label: Optional[str] = None


class LinkCreate(LinkBase):
    pass


class Link(LinkBase):
    id: int

    model_config = ConfigDict(from_attributes=True)


# Occurrence schemas（オカレンス = 親子の関係）
class Occurrence(BaseModel):
    id: int
    parent_id: int
    child_id: int
    sortorder: int = 0
    find_no: Optional[str] = None
    note: Optional[str] = None
    is_primary: bool = False

    model_config = ConfigDict(from_attributes=True)


class OccurrenceCreate(BaseModel):
    """別の親の下にも置く。sortorder の意味は POST /api/tasks と同じ（省略時は末尾）。"""
    parent_id: int
    child_id: int
    sortorder: Optional[int] = None
    find_no: Optional[str] = None
    note: Optional[str] = None


class OccurrencePlace(BaseModel):
    """子の場所（今の親。最上位は 0）。"""
    child_id: int
    from_parent_id: int = 0


class OccurrenceMoveRequest(BaseModel):
    """場所を、親 to_parent_id（最上位は 0）の下の before_child_id の前（省略時は末尾）へ移す。"""
    items: List[OccurrencePlace] = Field(min_length=1)
    to_parent_id: int = 0
    before_child_id: Optional[int] = None


class OccurrencePlaceRequest(BaseModel):
    """
    検索パネルから落としたタスクを、親 to_parent_id（最上位は 0）の下の before_child_id の前（省略時は末尾）に置く。
    mode が copy なら子孫ごと複製して置き（shift_days 日だけ日付をずらす）、relation なら同じタスクをその親の下にも置く。
    """
    mode: Literal["copy", "relation"]
    task_ids: List[int] = Field(min_length=1)
    to_parent_id: int = 0
    before_child_id: Optional[int] = None
    shift_days: int = 0


class OccurrenceUpdate(BaseModel):
    find_no: Optional[str] = None
    note: Optional[str] = None


# Response schemas
class GanttData(BaseModel):
    tasks: List[Task]
    links: List[Link]
    occurrences: List[Occurrence] = []


class DeleteResponse(BaseModel):
    deleted_id: int
    deleted_children: List[int]
    reparented: List[int] = []  # 残ったが親が減ったタスク（主の親が消えたものは、残る親の下へ移る）
    trash_id: Optional[int] = None  # ゴミ箱の控えの ID（ゴミ箱に入れなかったときは None）


class ImportResponse(BaseModel):
    imported_count: int
    skipped_count: int
    errors: List[str]


class TaskOpenInputRequest(BaseModel):
    request_id: int
    task_id: int
    created_at: str


class TaskOpenInputResponse(BaseModel):
    status: str
    task_id: int
    input_opened: bool
    gantt_visible: bool
    request: TaskOpenInputRequest
    visibility_error: Optional[str] = None


# Grid diff schemas（グリッド差分確認用）
class GridDiffItem(BaseModel):
    """差分1件分のスキーマ"""
    id: int
    table: str  # "tasks"・"links"・"occurrences"（親子の関係の番号とメモ）
    field: str  # 変更されたフィールド名
    original: Optional[str] = None  # 本テーブルの値（文字列化）
    current: Optional[str] = None  # ステージングの値（文字列化）


class GridRevertRequest(BaseModel):
    """ステージングの指定差分を元に戻すためのリクエスト"""
    table: str
    id: int
    field: str


class GridDiffResponse(BaseModel):
    """差分一覧レスポンス"""
    diffs: List[GridDiffItem]


class GridCommitResponse(BaseModel):
    """アップロード結果"""
    updated_tasks: int
    updated_links: int
    errors: List[str]
    updated_occurrences: int = 0


class GridOccurrenceUpdate(BaseModel):
    """ステージングの親子の関係の番号・メモ（送った項目だけ。空文字は「なし」）。"""
    find_no: Optional[str] = None
    note: Optional[str] = None


class CsvDiffExample(BaseModel):
    id: str
    label: str
    changed_fields: List[str] = []


class CsvDiffSection(BaseModel):
    added_count: int
    deleted_count: int
    modified_count: int
    unchanged_count: int
    added_examples: List[CsvDiffExample] = []
    deleted_examples: List[CsvDiffExample] = []
    modified_examples: List[CsvDiffExample] = []


class ObsidianCsvSyncHistoryEntry(BaseModel):
    exists: bool = True
    status: str
    checked_at: str
    saved_at: Optional[str] = None
    output_dir: str
    task_csv_path: str
    link_csv_path: str
    summary_json_path: str
    summary_markdown_path: str
    tasks: CsvDiffSection
    links: CsvDiffSection
    # オカレンス（親子の関係）は後から足した項目なので、古い履歴にはない
    occurrence_csv_path: Optional[str] = None
    occurrences: Optional[CsvDiffSection] = None


class ObsidianCsvSyncSummary(BaseModel):
    exists: bool = True
    status: str
    checked_at: str
    saved_at: Optional[str] = None
    output_dir: str
    task_csv_path: str
    link_csv_path: str
    summary_json_path: str
    summary_markdown_path: str
    tasks: CsvDiffSection
    links: CsvDiffSection
    occurrence_csv_path: Optional[str] = None
    occurrences: Optional[CsvDiffSection] = None
    history: List[ObsidianCsvSyncHistoryEntry] = []


class ObsidianCsvSummaryNotFound(BaseModel):
    exists: bool = False
    output_dir: str
    summary_json_path: str
    summary_markdown_path: str


class ResolvedTaskLink(BaseModel):
    task_id: int
    hyperlink: str
    updated: bool = False


class TaskNote(BaseModel):
    """タスクにつないだ Obsidian ノート。note_path は絶対パス、created は今回新しく作ったか。"""
    task_id: int
    note_path: str
    created: bool


class TaskWithNote(TaskNote):
    task: Task


class HolidayListResponse(BaseModel):
    holidays: List[str]
    raw_text: str
    file_path: str


class HolidayCreateRequest(BaseModel):
    date: str


class HolidayRawUpdateRequest(BaseModel):
    raw_text: str


class BusinessTripEntry(BaseModel):
    date: str
    type: str


class BusinessTripListResponse(BaseModel):
    business_trips: List[BusinessTripEntry]
    raw_text: str
    file_path: str


class BusinessTripCreateRequest(BaseModel):
    date: str
    type: str


class BusinessTripRawUpdateRequest(BaseModel):
    raw_text: str


class SynonymGroupsResponse(BaseModel):
    groups: List[List[str]]


# Owner schemas（オーナー）
class Owner(BaseModel):
    id: int
    label: str
    color: Optional[str] = None
    sortorder: int = 0

    model_config = ConfigDict(from_attributes=True)


class OwnerCreate(BaseModel):
    label: str
    color: Optional[str] = None


class OwnerUpdate(BaseModel):
    label: Optional[str] = None
    color: Optional[str] = None


class OwnerOrderRequest(BaseModel):
    """オーナーの並び順。ids に全オーナーのIDを並べたい順に入れる。"""
    ids: List[int]


# Template schemas（工程行のテンプレート）
class TemplateStep(BaseModel):
    """
    工程1つ分。duration は稼働日数、gap は前の工程との間隔（稼働日数）。
    gap_label は前の工程との間に出す文字（例: 設計レビュー中。前の工程 → この工程 のリンクの label）。
    """
    text: str
    owner_id: int = 0
    duration: int = Field(1, ge=1)
    gap: int = Field(0, ge=0)
    gap_label: Optional[str] = None


class TaskTemplateCreate(BaseModel):
    name: str
    steps: List[TemplateStep] = Field(min_length=1)


class TaskTemplateUpdate(BaseModel):
    name: Optional[str] = None
    steps: Optional[List[TemplateStep]] = Field(None, min_length=1)


class TaskTemplate(BaseModel):
    id: int
    name: str
    steps: List[TemplateStep]
    created_at: Optional[str] = None
    updated_at: Optional[str] = None


class TemplateInstantiateRequest(BaseModel):
    """テンプレートから工程行を作る。sortorder の意味は POST /api/tasks と同じ。"""
    text: str
    start_date: str  # YYYY-MM-DD（時刻が付いていてもよい）
    parent: int = 0
    sortorder: Optional[int] = None


class TemplateInstantiateResponse(BaseModel):
    task: Task  # 作った工程行
    children: List[Task]  # 工程（並び順）
    links: List[Link]  # 工程同士のリンク（FS）


class StepScheduleRequest(BaseModel):
    """工程の開始日・終了日（終了日は最終日の翌日）。"""
    start_date: str
    end_date: str


class RowShiftRequest(BaseModel):
    """工程行の全工程を動かす日数（暦の日数。負なら前へ）。"""
    days: int


class StepInsertRequest(BaseModel):
    """
    工程の追加。after_step_id の直後に挟む（省略時は末尾）。duration は稼働日数。
    gap は前の工程との間隔（稼働日数。例: サイン取りの期間として7日空ける）、gap_label はその間の名前
    （前の工程 → この工程 のリンクの label になる）。
    """
    after_step_id: Optional[int] = None
    text: str
    owner_id: int = 0
    duration: int = Field(default=1, ge=1, le=1000)
    gap: int = Field(default=0, ge=0, le=1000)
    gap_label: Optional[str] = None


class ProcessRowChange(BaseModel):
    """工程行の操作の結果。tasks は工程行と、その全工程（操作のあとの値）。"""
    tasks: List[Task]
    links: List[Link]  # 作った・つなぎ直したリンク
    deleted_task_ids: List[int] = []
    deleted_link_ids: List[int] = []
    trash_id: Optional[int] = None  # 工程を消したときの、ゴミ箱の控えの ID


class TemplateFromTaskRequest(BaseModel):
    name: str


class TrashEntry(BaseModel):
    """ゴミ箱の1件（削除1回分）。控えの中身（payload）は返さない。"""
    id: int
    deleted_at: str
    root_id: int
    text: Optional[str] = None
    task_count: int = 1

    model_config = ConfigDict(from_attributes=True)


class TrashRestoreResponse(BaseModel):
    restored_ids: List[int]


class ObsidianNoteChanged(BaseModel):
    """Obsidian の専用プラグインからの「ノートが変わった」の知らせ。path はノートの絶対パス。"""
    path: str


class ObsidianStepImportResponse(BaseModel):
    changed_step_ids: List[int]  # ノートのチェックで完了・未完了を変えた工程


class ObsidianStepSyncResponse(BaseModel):
    changed_step_ids: List[int]  # ノートのチェックで完了・未完了を変えた工程
    written_notes: int  # 工程に合わせて書き直したノートの数
    created_list_note: Optional[str] = None  # 今回作った一覧ノートのパス（作らなかったら None）
