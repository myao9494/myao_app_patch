"""
Redmine のチケットへのリンクを、タスクの Obsidian ノートのプロパティ（先頭の --- で囲んだ所）に置く。

    ---
    created: 2026-12-05 09:00:00
    redmine: http://redmine.example.com/issues/123
    ---

- アプリ → ノート（write_changed_properties）: Redmine につながっていて、hyperlink が実在する .md を指すタスクの
  ノートに `redmine` のプロパティを書く。つながりを外したら、そのプロパティ（チケットの URL のとき）を消す。
  前回書いた中身と同じタスクは、ファイルを読みもしない。プロパティのほかの行・本文は変えない。
- ノート → アプリ（import_note_property）: Obsidian の Gantt Sync プラグインが「ノートが変わった」と知らせてきたら、
  そのノートの `redmine` のプロパティ（チケットの URL・#番号・番号）を読み、タスクのつながりと違えば、
  そのチケットとつなぐ（Redmine にあるか確かめてから）。プロパティを消しただけでは、つながりは外さない
  （次にアプリがノートを書くときに戻る。外すのはアプリの編集画面）。
"""
from __future__ import annotations

import logging
import re
import threading
from pathlib import Path

from sqlalchemy.orm import Session

from models import RedmineIssue as RedmineIssueModel
from models import Task as TaskModel
from services import redmine
from services.note_paths import path_key, resolve_existing_path
from services.obsidian_steps import _read, _write_atomic

logger = logging.getLogger(__name__)

PROPERTY = "redmine"
_PROPERTY_RE = re.compile(rf"^{PROPERTY}\s*:\s*(.*?)\s*$")
_ISSUE_URL_RE = re.compile(r"^(.*?)/issues/(\d+)(?:[/?#].*)?$")
_ISSUE_NUMBER_RE = re.compile(r"^#?(\d+)$")
_NOTE_TASK_ID_RE = re.compile(r"【(\d+)】")

_lock = threading.Lock()
# タスクIDごとに、前回ノートに書いた中身（ノートのパスのキー, 書いた URL か None）
_written: dict[int, tuple[str, str | None]] = {}


def reset() -> None:
    """覚えている書き込みの記録を消す（テスト用）。"""
    with _lock:
        _written.clear()


# --- プロパティの読み書き ---

def _frontmatter_bounds(lines: list[str]) -> tuple[int, int] | None:
    """プロパティの範囲（開きの --- の行, 閉じの --- の行）。無ければ None。"""
    if not lines or lines[0].strip() != "---":
        return None
    closing = next((index for index in range(1, len(lines)) if lines[index].strip() == "---"), None)
    return (0, closing) if closing is not None else None


def _property_span(lines: list[str], bounds: tuple[int, int]) -> tuple[int, int] | None:
    """`redmine:` の行と、そのあとに続く字下げした行（リストの形で書いたとき）の範囲 [始め, 終わり)。"""
    start, closing = bounds
    for index in range(start + 1, closing):
        if _PROPERTY_RE.match(lines[index]):
            end = index + 1
            while end < closing and lines[end][:1] in (" ", "\t") and lines[end].strip():
                end += 1
            return index, end
    return None


def _unquote(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
        return value[1:-1].strip()
    return value


def read_property(content: str) -> str | None:
    """ノートの `redmine` のプロパティの値（リストの形なら最初の項目）。無い・空なら None。"""
    lines = content.split("\n")
    bounds = _frontmatter_bounds(lines)
    span = _property_span(lines, bounds) if bounds else None
    if span is None:
        return None
    first, end = span
    value = _unquote(_PROPERTY_RE.match(lines[first]).group(1))
    if not value:
        items = [_unquote(line.strip()[1:]) for line in lines[first + 1:end] if line.strip().startswith("-")]
        value = next((item for item in items if item), "")
    return value or None


def set_property(content: str, url: str | None) -> str:
    """
    `redmine` のプロパティを url にした中身を返す。url が None なら、チケットの URL・番号が入っているときだけ消す
    （人が書いたほかの値は残す）。プロパティが無ければ足し、プロパティの範囲も無ければ先頭に作る。
    """
    lines = content.split("\n")
    bounds = _frontmatter_bounds(lines)
    span = _property_span(lines, bounds) if bounds else None
    if url is None:
        if span is None or issue_id_from_value(read_property(content) or "") is None:
            return content
        first, end = span
        return "\n".join(lines[:first] + lines[end:])
    new_line = f"{PROPERTY}: {url}"
    if span is not None:
        first, end = span
        return "\n".join(lines[:first] + [new_line] + lines[end:])
    if bounds is not None:
        closing = bounds[1]
        return "\n".join(lines[:closing] + [new_line] + lines[closing:])
    return "\n".join(["---", new_line, "---", *lines]) if content else f"---\n{new_line}\n---\n"


def issue_id_from_value(value: str, base_url: str | None = None) -> int | None:
    """
    プロパティの値からチケット番号を読む。`…/issues/123` の URL、`#123`、`123` を受け付ける。
    base_url を渡したら、URL はその Redmine のもの（http / https の違いは問わない）だけを受け付ける。
    """
    text = value.strip()
    number = _ISSUE_NUMBER_RE.match(text)
    if number:
        return int(number.group(1))
    match = _ISSUE_URL_RE.match(text)
    if match is None:
        return None
    if base_url is not None and _without_scheme(match.group(1)) != _without_scheme(base_url):
        return None
    return int(match.group(2))


def _without_scheme(url: str) -> str:
    return re.sub(r"^[a-z]+://", "", url.strip().rstrip("/"), flags=re.IGNORECASE).lower()


# --- アプリ → ノート ---

def _note_path(task: TaskModel) -> str | None:
    hyperlink = (task.hyperlink or "").strip()
    if not hyperlink.lower().endswith(".md"):
        return None
    return resolve_existing_path(hyperlink)


def write_property(path: str, url: str | None) -> bool:
    """ノートのプロパティを書き直す。変えたら True。"""
    content = _read(path)
    updated = set_property(content, url)
    if updated == content:
        return False
    _write_atomic(path, updated)
    return True


def write_changed_properties(db: Session, force: bool = False) -> int:
    """
    つながり・ノート・Redmine の URL が変わったタスクのノートのプロパティを書き直す（force なら全部を確かめる）。
    書き直したノートの数を返す。読めない・書けないノートは飛ばす（次の変更でまた試す）。
    """
    settings = redmine.load_settings(db)
    links = {link.task_id: link.issue_id for link in db.query(RedmineIssueModel).all()}
    count = 0
    with _lock:
        task_ids = set(links) | set(_written)
        tasks = db.query(TaskModel).filter(TaskModel.id.in_(task_ids)).all() if task_ids else []
        for task in tasks:
            path = _note_path(task)
            previous = _written.get(task.id)
            if path is None:
                _written.pop(task.id, None)
                continue
            issue_id = links.get(task.id)
            url = settings.issue_url(issue_id) if issue_id and settings.base_url else None
            state = (path_key(path), url)
            if not force and previous == state:
                continue
            if url is None and previous is None and not force:
                continue  # 一度も書いていないノートからは消さない
            try:
                count += write_property(path, url)
            except OSError:
                continue
            if url is None:
                _written.pop(task.id, None)
            else:
                _written[task.id] = state
        for task_id in [task_id for task_id in _written if task_id not in {task.id for task in tasks}]:
            del _written[task_id]  # タスクが無くなった
    return count


# --- ノート → アプリ ---

def task_for_note(db: Session, path: str) -> TaskModel | None:
    """ノートがつながっているタスク（hyperlink がそのノート。無ければファイル名の【ID】のタスク）。"""
    key = path_key(path)
    candidates = db.query(TaskModel).filter(TaskModel.hyperlink.isnot(None)).all()
    matched = [task for task in candidates if (task.hyperlink or "").strip() and path_key(task.hyperlink.strip()) == key]
    if matched:
        id_match = _NOTE_TASK_ID_RE.search(Path(path).stem)
        preferred = next((task for task in matched if id_match and task.id == int(id_match.group(1))), None)
        return preferred or min(matched, key=lambda task: task.id)
    id_match = _NOTE_TASK_ID_RE.search(Path(path).stem)
    return db.get(TaskModel, int(id_match.group(1))) if id_match else None


def import_note_property(db: Session, note_path: str) -> int | None:
    """
    ノートの `redmine` のプロパティのチケットと、タスクをつなぐ（違うときだけ。Redmine にあるか確かめてから）。
    つないだらチケット番号を返す。何もしなかったら None。Redmine に届かない・チケットが無いときも None。
    """
    path = resolve_existing_path(note_path)
    if path is None:
        return None
    value = read_property(_read(path))
    if not value:
        return None
    settings = redmine.load_settings(db)
    if not settings.configured:
        return None
    issue_id = issue_id_from_value(value, settings.base_url)
    task = task_for_note(db, path)
    if issue_id is None or task is None:
        return None
    current = db.get(RedmineIssueModel, task.id)
    if current is not None and current.issue_id == issue_id:
        return None
    try:
        with redmine.Client.from_settings(settings) as client:
            redmine.link_issue(db, client, task, issue_id)
    except redmine.RedmineError as exc:
        logger.warning("ノートの Redmine のプロパティ（%s）でつなげませんでした: %s", value, exc.message)
        return None
    return issue_id


def import_all_properties(db: Session) -> list[int]:
    """ノートのあるタスク全部の `redmine` のプロパティを読んで取り込む（アプリを開いたとき）。つないだタスクのID。"""
    if not redmine.load_settings(db).configured:
        return []
    linked: list[int] = []
    seen: set[str] = set()
    for task in db.query(TaskModel).filter(TaskModel.hyperlink.isnot(None)).order_by(TaskModel.id).all():
        path = _note_path(task)
        if path is None or path_key(path) in seen:
            continue
        seen.add(path_key(path))
        try:
            if import_note_property(db, path) is not None:
                linked.append(task.id)
        except OSError:
            continue
    return linked

