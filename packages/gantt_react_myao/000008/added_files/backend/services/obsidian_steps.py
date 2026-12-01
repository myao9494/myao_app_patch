"""
工程行の工程と、Obsidian ノートのタスクリスト（Tasks プラグインの書式）との同期。

工程行（kind_task = 4）の hyperlink が .md のノートを指していれば、そのノートに同期の範囲を置く:

    ## 工程
    <!-- gantt-steps: この間はガントチャートと同期します -->
    - [x] 設計 🆔 g101 📅 2026-12-01 ✅ 2026-11-28
    - [ ] 試作 🆔 g102 📅 2026-12-05
    <!-- /gantt-steps -->

- 1行が1工程。🆔 g{工程のタスクID}、📅 は工程の終わりの日（終了日は「最終日の翌日」で保存しているので、その前日）、
  ✅ は完了した日。項目の順番は Tasks プラグインが書き出す順（説明・🆔・📅・✅）に合わせてある
  （プラグインでチェックしても行の並びが変わらず、書き直しが要らない）。
- ガント → ノート（write_changed_notes）: データが変わったら、同期しているノートの範囲を書き直す。
  中身が前回書いたときと同じ工程行は、ファイルを読みもしない。範囲の外は変えない。
  範囲（見出し「## 工程」付き）は、ノートの上の方に置く（place_section）:
  見出し1の「# 概要」があれば、その本文の後ろ（次の見出し1の手前）。無ければプロパティ（先頭の --- で囲んだ所）の直後。
  プロパティも無ければノートの先頭。別の所にあれば、書き直すときにその位置へ移す。
- ノート → ガント（import_note）: Obsidian の専用プラグインが「ノートが変わった」と知らせてきたら、
  そのノートのチェックの状態だけを工程の完了・未完了に取り込む。名前や日付は取り込まない（ガントが正）。
  チェックを外したのは、ノートの方が工程より後に変わったときだけ取り込む（完了にした操作を優先する）。
- 1つのノートは1つの工程行とだけ同期する。工程行を複製するとノートのリンクも写るので、同じノートを指す工程行が
  いくつかあれば、ファイル名の【ID】がその工程行のもの、無ければいちばん古い（ID の小さい）工程行と同期する。
- Obsidian でノートの名前を変えたり移したりしても、ファイル名に【ID】が残っていれば、知らせが来たときに
  その工程行のリンクを付け直す（リンク先のファイルが無くなっているときだけ）。
"""
import os
import re
import tempfile
import threading
import unicodedata
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path

from sqlalchemy.orm import Session

from models import Task as TaskModel
from models import TaskOccurrence as OccurrenceModel
from services import process_schedule, workdays
from services.note_paths import path_key, resolve_existing_path
from services.process_rows import PROCESS_ROW_KIND, is_done, is_process_row, ordered_steps
from services.task_text import DATETIME_FORMAT, now_string, strip_leading_noise

SECTION_START = "<!-- gantt-steps: この間はガントチャートと同期します -->"
SECTION_START_PREFIX = "<!-- gantt-steps"
SECTION_END = "<!-- /gantt-steps -->"
SECTION_HEADING = "## 工程"
STEP_ID_PREFIX = "g"

# Obsidian 側の一覧ノート（Vault からの相対パス）。無ければ作る（あれば中身は変えない）
STEP_LIST_NOTE = Path("03_Dataview") / "ガント工程.md"
STEP_LIST_NOTE_CONTENT = """# ガント工程

ガントチャートの工程行のノートにある工程（🆔 が g で始まるタスク）を集めた一覧です。
ここでチェックを入れても、元のノートの行にチェックが入り、ガントチャートの工程も完了になります。
このノートは、無いときだけガントチャートが作ります。自由に書き換えてかまいません。

## 遅れている工程

```tasks
not done
id regex matches /^g\\d+$/
due before today
sort by due
```

## まだ終わっていない工程

```tasks
not done
id regex matches /^g\\d+$/
group by filename
sort by due
```
"""

_TASK_LINE_RE = re.compile(r"^\s*[-*+]\s+\[(.)\]\s?(.*)$")
_STEP_ID_RE = re.compile(r"🆔\s*" + STEP_ID_PREFIX + r"(\d+)(?![\w-])")
_DONE_DATE_RE = re.compile(r"✅\s*(\d{4}-\d{2}-\d{2})")
# ノートのファイル名の【ID】（routers/tasks.py の _ensure_note が付ける）
_NOTE_TASK_ID_RE = re.compile(r"【(\d+)】")
# Tasks の状態の記号: x は完了、空白と / （進行中）は未完了。- （取り消し）などは取り込まない
_DONE_MARKS = {"x", "X"}
_TODO_MARKS = {" ", "/"}


@dataclass(frozen=True)
class NoteStep:
    """ノートの1行から読んだ工程の状態。done は完了なら True、未完了なら False、取り込まない記号なら None。"""
    done: bool | None
    done_date: str | None


# ガント → ノート: 工程行ごとに、最後に書いたノートのパスと中身（工程のID・名前・日付・完了）を覚える。
# 同じなら書き直さない。ここに無くなった工程行（工程行でなくなった・消えた）は、範囲を空にする。
_written: dict[int, tuple[str, tuple]] = {}
_lock = threading.Lock()


def reset() -> None:
    """覚えている書き込みの記録を消す（テスト用）。"""
    with _lock:
        _written.clear()


# --- ノートの範囲の読み書き ---

def due_date(step: TaskModel) -> str:
    """工程の終わりの日（📅）。終了日は最終日の翌日なので前日にする（開始日より前にはしない）。"""
    start = workdays.parse_date(step.start_date)
    end = workdays.parse_date(step.end_date) - timedelta(days=1)
    return max(start, end).isoformat()


def step_name(step: TaskModel) -> str:
    """ノートに書く工程名（先頭のインデント・アイコンを除き、改行は空白にする）。"""
    return " ".join(strip_leading_noise(step.text).split()) or "（名前なし）"


def render_step_line(step: TaskModel, done_date: str | None) -> str:
    done = is_done(step)
    line = f"- [{'x' if done else ' '}] {step_name(step)} 🆔 {STEP_ID_PREFIX}{step.id} 📅 {due_date(step)}"
    if done:
        line += f" ✅ {done_date or date.today().isoformat()}"
    return line


def _section_bounds(lines: list[str]) -> tuple[int, int] | None:
    """
    範囲の始まりと終わりの行番号（始まりと終わりの組が無ければ None）。
    終わりの印の直前にある始まりの印と組にする。印の片方を消されても、その間にある自分のメモを範囲と取り違えない。
    """
    start = None
    for i, line in enumerate(lines):
        text = line.strip()
        if text.startswith(SECTION_START_PREFIX):
            start = i
        elif text == SECTION_END and start is not None:
            return start, i
    return None


def parse_section(content: str) -> dict[int, NoteStep] | None:
    """範囲の中の工程の行を {工程のタスクID: 状態} にする。範囲が無ければ None。"""
    lines = content.splitlines()
    bounds = _section_bounds(lines)
    if bounds is None:
        return None
    steps: dict[int, NoteStep] = {}
    for line in lines[bounds[0] + 1:bounds[1]]:
        match = _TASK_LINE_RE.match(line)
        if not match:
            continue
        step_id = _STEP_ID_RE.search(match.group(2))
        if not step_id:
            continue  # 🆔 の無い行（Obsidian で足した行）は無視する
        mark = match.group(1)
        done = True if mark in _DONE_MARKS else False if mark in _TODO_MARKS else None
        done_date = _DONE_DATE_RE.search(match.group(2))
        steps[int(step_id.group(1))] = NoteStep(done=done, done_date=done_date.group(1) if done_date else None)
    return steps


OVERVIEW_HEADING = "# 概要"
_FENCE_RE = re.compile(r"^\s*(```|~~~)")


def _is_h1(line: str) -> bool:
    return line.startswith("# ") or line.rstrip() == "#"


def _section_target(lines: list[str]) -> int:
    """
    範囲を入れる行番号。「# 概要」があればその本文の後ろ（次の見出し1の手前。無ければ末尾）、
    無ければプロパティ（先頭の --- から次の --- まで）の直後、それも無ければ先頭。コードブロックの中の # は見出しとみなさない。
    """
    after_properties = 0
    if lines and lines[0].strip() == "---":
        closing = next((i for i in range(1, len(lines)) if lines[i].strip() == "---"), None)
        if closing is not None:
            after_properties = closing + 1
    in_fence = False
    overview = False
    for i in range(after_properties, len(lines)):
        line = lines[i]
        if _FENCE_RE.match(line):
            in_fence = not in_fence
            continue
        if in_fence or not _is_h1(line):
            continue
        if overview:
            return i  # 概要の本文の終わり（次の見出し1の手前）
        overview = line.rstrip() == OVERVIEW_HEADING
    return len(lines) if overview else after_properties


def _remove_section(lines: list[str]) -> list[str]:
    """範囲と、そのすぐ上の見出し「## 工程」を取り除く（前後の空行が2つ続かないようにする）。"""
    bounds = _section_bounds(lines)
    if bounds is None:
        return lines
    start, end = bounds
    if start > 0 and lines[start - 1].strip() == SECTION_HEADING:
        start -= 1
    rest = lines[:start] + lines[end + 1:]
    if 0 < start < len(rest) and rest[start - 1].strip() == "" and rest[start].strip() == "":
        del rest[start]
    while rest and rest[-1].strip() == "":
        rest.pop()
    return rest


def place_section(content: str, step_lines: list[str]) -> str:
    """
    範囲の中身を step_lines にし、決まった位置（_section_target）に置く。今ある範囲は取り除いてから入れ直すので、
    別の所にあれば移る。何度呼んでも同じ結果になる（同じなら書き直さない）。
    """
    lines = _remove_section(content.splitlines())
    block = [SECTION_HEADING, SECTION_START, *step_lines, SECTION_END]
    at = _section_target(lines)
    before = [] if at == 0 or lines[at - 1].strip() == "" else [""]
    after = [] if at >= len(lines) or lines[at].strip() == "" else [""]
    return "\n".join(lines[:at] + before + block + after + lines[at:]) + "\n"


def _read(path: str) -> str:
    with open(path, encoding="utf-8") as file:
        return file.read()


def _write_atomic(path: str, content: str) -> None:
    """書きかけのファイルを Obsidian に読ませないよう、一時ファイルに書いてから置き換える。"""
    folder = os.path.dirname(path)
    fd, temp_path = tempfile.mkstemp(dir=folder, prefix=".gantt-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as file:
            file.write(content)
        os.replace(temp_path, path)
    except BaseException:
        if os.path.exists(temp_path):
            os.remove(temp_path)
        raise


def write_section(path: str, steps: list[TaskModel]) -> bool:
    """ノートの範囲を工程に合わせて書き直す（✅ の日付はノートにあるものを残す）。変えたら True。"""
    content = _read(path)
    in_note = parse_section(content) or {}
    step_lines = [
        render_step_line(step, in_note[step.id].done_date if step.id in in_note else None)
        for step in steps
    ]
    updated = place_section(content, step_lines)
    if updated == content:
        return False
    _write_atomic(path, updated)
    return True


# --- 同期する工程行 ---

@dataclass
class SyncedRow:
    row: TaskModel
    path: str
    steps: list[TaskModel]


def _note_path(row: TaskModel) -> str | None:
    hyperlink = (row.hyperlink or "").strip()
    if not hyperlink.lower().endswith(".md"):
        return None
    return resolve_existing_path(hyperlink)


def _note_task_id(path: str) -> int | None:
    match = _NOTE_TASK_ID_RE.search(Path(path).stem)
    return int(match.group(1)) if match else None


def synced_rows(db: Session) -> list[SyncedRow]:
    """ノート（実在する .md）がつながっている工程行と、その工程（並び順）。1つのノートには1つの工程行。"""
    by_note: dict[str, tuple[TaskModel, str]] = {}
    query = db.query(TaskModel).filter(TaskModel.kind_task == PROCESS_ROW_KIND, TaskModel.hyperlink.isnot(None))
    for row in query.order_by(TaskModel.id).all():
        path = _note_path(row)
        if path is None:
            continue
        key = path_key(path)
        # 複製で同じノートを指す工程行が増えたときは、ノートの【ID】の工程行（無ければ最初の工程行）にする
        if key not in by_note or _note_task_id(path) == row.id:
            by_note[key] = (row, path)
    rows = list(by_note.values())
    if not rows:
        return []
    row_ids = [row.id for row, _ in rows]
    occurrences = db.query(OccurrenceModel).filter(OccurrenceModel.parent_id.in_(row_ids)).all()
    child_ids = {occurrence.child_id for occurrence in occurrences}
    tasks = db.query(TaskModel).filter(TaskModel.id.in_(child_ids)).all() if child_ids else []
    return [SyncedRow(row=row, path=path, steps=ordered_steps(row, tasks, occurrences)) for row, path in rows]


def _content_key(steps: list[TaskModel]) -> tuple:
    return tuple((step.id, step_name(step), due_date(step), is_done(step)) for step in steps)


def write_changed_notes(db: Session, force: bool = False) -> int:
    """
    工程が変わった工程行のノートの範囲を書き直す（force なら全部を確かめる）。書き直したノートの数を返す。
    ノートが読めない・書けないときは、その工程行を飛ばす（次の変更でまた試す）。
    """
    count = 0
    with _lock:
        previous = dict(_written)
        current_paths: list[str] = []
        for synced in synced_rows(db):
            current_paths.append(synced.path)
            state = (synced.path, _content_key(synced.steps))
            if not force and previous.get(synced.row.id) == state:
                continue
            try:
                count += write_section(synced.path, synced.steps)
            except OSError:
                continue  # 覚えている中身を変えないので、次の変更でまた書き直す
            _written[synced.row.id] = state
        # 同期しなくなったノート（工程行でなくなった・消えた・ノートを付け替えた）は、範囲を空にする
        current_keys = {path_key(path) for path in current_paths}
        for row_id, (path, _) in previous.items():
            if path_key(path) in current_keys:
                continue
            try:
                if os.path.isfile(path) and parse_section(_read(path)) is not None:
                    count += write_section(path, [])
            except OSError:
                continue
            if _written.get(row_id, (None,))[0] == path:
                del _written[row_id]
    return count


# --- ノート → ガント ---

def _parse_datetime(value: str | None) -> datetime | None:
    try:
        return datetime.strptime(value or "", DATETIME_FORMAT)
    except ValueError:
        return None


def import_note(db: Session, note_path: str) -> list[int]:
    """
    ノートのチェックの状態を、そのノートがつながっている工程行の工程に取り込む（コミットはしない）。
    完了・未完了を変えた工程のIDを返す。同期していないノートなら何もしない。
    """
    path = resolve_existing_path(unicodedata.normalize("NFC", note_path)) or resolve_existing_path(note_path)
    if path is None:
        return []
    synced = _synced_row_for(db, path) or (_synced_row_for(db, path) if _relink_moved_note(db, path) else None)
    if synced is None:
        return []
    in_note = parse_section(_read(path))
    if not in_note:
        return []
    note_changed_at = datetime.fromtimestamp(os.path.getmtime(path))
    changed: list[int] = []
    for step in synced.steps:
        state = in_note.get(step.id)
        if state is None or state.done is None or state.done == is_done(step):
            continue
        if not state.done:
            # チェックを外したのは、ノートの方が工程より後に変わったときだけ取り込む（完了を優先する）
            step_changed_at = _parse_datetime(step.updated_at)
            if step_changed_at is not None and step_changed_at > note_changed_at:
                continue
        step.progress = 1.0 if state.done else 0.0
        process_schedule.touch(step)
        changed.append(step.id)
    return changed


def _synced_row_for(db: Session, path: str) -> SyncedRow | None:
    key = path_key(path)
    return next((synced for synced in synced_rows(db) if path_key(synced.path) == key), None)


def _relink_moved_note(db: Session, path: str) -> bool:
    """
    名前を変えた・移したノートを、ファイル名の【ID】の工程行につなぎ直す（コミットはしない）。
    その工程行のリンク先の .md が無くなっているときだけ（別のノートにつながっているなら変えない）。
    """
    task_id = _note_task_id(path)
    row = db.get(TaskModel, task_id) if task_id is not None else None
    if row is None or not is_process_row(row):
        return False
    hyperlink = (row.hyperlink or "").strip()
    if not hyperlink.lower().endswith(".md") or resolve_existing_path(hyperlink) is not None:
        return False
    row.hyperlink = path
    row.updated_at = now_string()
    return True


def import_all_notes(db: Session) -> list[int]:
    """同期しているノートを全部読んで、チェックの状態を取り込む（コミットはしない）。"""
    changed: list[int] = []
    for synced in synced_rows(db):
        try:
            changed += import_note(db, synced.path)
        except OSError:
            continue  # 読めないノートは飛ばす
    return changed


def ensure_step_list_note(obsidian_home: str) -> str | None:
    """Vault に一覧ノートが無ければ作る。作ったらそのパスを返す（Vault が無い・既にあるなら None）。"""
    home = Path(obsidian_home).expanduser()
    if not obsidian_home.strip() or not home.is_dir():
        return None
    note = home / STEP_LIST_NOTE
    if note.exists():
        return None
    note.parent.mkdir(parents=True, exist_ok=True)
    note.write_text(STEP_LIST_NOTE_CONTENT, encoding="utf-8", newline="\n")
    return str(note)
