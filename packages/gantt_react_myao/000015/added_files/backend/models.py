from sqlalchemy import Column, Float, Integer, Text, UniqueConstraint, event, text
from sqlalchemy.orm import Session

from database import Base


class Task(Base):
    __tablename__ = "tasks"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    text = Column(Text, nullable=False)
    start_date = Column(Text, nullable=False)  # "YYYY-MM-DD HH:mm:ss"
    end_date = Column(Text, nullable=False)
    duration = Column(Integer)
    progress = Column(Float, default=0.0)
    parent = Column(Integer, default=0)  # 0 = top level
    kind_task = Column(Integer, default=1)  # 1: task, 2: project
    owner_id = Column(Integer, default=0)  # 0: 自分, 10: 待, 20: サイン取, 30: 他
    sortorder = Column(Integer, default=0)
    color = Column(Text)
    textColor = Column(Text)
    ToDo = Column(Text)
    task_schedule = Column(Text)
    folder = Column(Text)
    url_adress = Column(Text)
    mail = Column(Text)
    memo = Column(Text)
    hyperlink = Column(Text)
    edit_date = Column(Text)  # Comma-separated edit dates
    is_pinned = Column(Integer, default=0)
    created_at = Column(Text)
    updated_at = Column(Text)


class Link(Base):
    __tablename__ = "links"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    source = Column(Integer, nullable=False)  # Source task ID
    target = Column(Integer, nullable=False)  # Target task ID
    type = Column(Integer, default=0)  # 0: FS, 1: SS, 2: FF, 3: SF
    label = Column(Text)  # 工程と工程の間に出す文字（例: 設計レビュー中）。空なら出さない


# --- ステージングテーブル（グリッド編集用の一時保存領域） ---

class GridTask(Base):
    """グリッド編集用のステージングタスクテーブル。Taskと同一カラム構成。"""
    __tablename__ = "grid_tasks"

    id = Column(Integer, primary_key=True, index=True)
    text = Column(Text, nullable=False)
    start_date = Column(Text, nullable=False)
    end_date = Column(Text, nullable=False)
    duration = Column(Integer)
    progress = Column(Float, default=0.0)
    parent = Column(Integer, default=0)
    kind_task = Column(Integer, default=1)
    owner_id = Column(Integer, default=0)
    sortorder = Column(Integer, default=0)
    color = Column(Text)
    textColor = Column(Text)
    ToDo = Column(Text)
    task_schedule = Column(Text)
    folder = Column(Text)
    url_adress = Column(Text)
    mail = Column(Text)
    memo = Column(Text)
    hyperlink = Column(Text)
    edit_date = Column(Text)
    is_pinned = Column(Integer, default=0)
    created_at = Column(Text)
    updated_at = Column(Text)


class GridLink(Base):
    """グリッド編集用のステージングリンクテーブル。Linkと同一カラム構成。"""
    __tablename__ = "grid_links"

    id = Column(Integer, primary_key=True, index=True)
    source = Column(Integer, nullable=False)
    target = Column(Integer, nullable=False)
    type = Column(Integer, default=0)
    label = Column(Text)


class GridOccurrence(Base):
    """
    グリッド編集用のステージングの親子の関係。TaskOccurrence と同じカラム構成（一意制約はなし）。
    グリッドで変えられるのは番号（find_no）とメモ（note）だけ。
    """
    __tablename__ = "grid_occurrences"

    id = Column(Integer, primary_key=True, index=True)
    parent_id = Column(Integer, nullable=False)
    child_id = Column(Integer, nullable=False)
    sortorder = Column(Integer, default=0)
    find_no = Column(Text)
    note = Column(Text)
    is_primary = Column(Integer, default=0)


class TaskOccurrence(Base):
    """
    親子の関係（オカレンス）。1つのタスクは複数の親の下に置ける。
    is_primary は「主の親」（tasks.parent と同じ親）の印。CSV・エコシステムAPIとの互換のため、tasks.parent と合わせておく。
    """
    __tablename__ = "task_occurrences"
    __table_args__ = (UniqueConstraint("parent_id", "child_id", name="uq_task_occurrence_parent_child"),)

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    parent_id = Column(Integer, nullable=False, index=True)
    child_id = Column(Integer, nullable=False, index=True)
    sortorder = Column(Integer, default=0)  # この親の中での並び順
    find_no = Column(Text)  # 番号（Teamcenter の Find No. に当たる、人が付ける番号）
    note = Column(Text)  # この親から見たメモ
    is_primary = Column(Integer, default=0)


class Owner(Base):
    """タスクのオーナー（担当）。id は tasks.owner_id に入る値。"""
    __tablename__ = "owners"

    id = Column(Integer, primary_key=True, autoincrement=False)
    label = Column(Text, nullable=False)
    color = Column(Text)  # 工程のバーの既定の色（#RRGGBBAA）。空ならアプリの既定の色
    sortorder = Column(Integer, default=0)


class TaskTemplate(Base):
    """工程行のテンプレート。steps は工程の並び（JSON）。"""
    __tablename__ = "task_templates"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    name = Column(Text, nullable=False)
    steps = Column(Text, nullable=False)  # [{"text", "owner_id", "duration", "gap"}, ...]
    created_at = Column(Text)
    updated_at = Column(Text)


class TrashEntry(Base):
    """
    ゴミ箱。削除1回分（タスクと、一緒に消えた子孫・親子の関係・リンク）を JSON で控えておき、同じ ID で戻せるようにする。
    タスク ID は使い回さない（id_counters）ので、戻すときに別のタスクとぶつからない。
    """
    __tablename__ = "trash_entries"
    # 戻して消えた控えの ID を使い回さない（元に戻す操作が、控えを ID で指すため）
    __table_args__ = {"sqlite_autoincrement": True}

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    deleted_at = Column(Text, nullable=False)  # "YYYY-MM-DD HH:mm:ss"
    root_id = Column(Integer, nullable=False)  # 削除したタスク（子孫は payload に入る）
    text = Column(Text)  # 削除したタスクの名前（一覧に出す）
    task_count = Column(Integer, default=1)  # 一緒に消えたタスクの数（自分を含む）
    payload = Column(Text, nullable=False)  # {"tasks": [...], "occurrences": [...], "links": [...], "bridge_links": [[s, t], ...]}


class IdCounter(Base):
    """
    これまでに使った ID の最大（テーブルごと）。削除したタスクの ID を、新しいタスクに使い回さないために持つ。
    SQLite は AUTOINCREMENT なしのテーブルでは、最大の ID を消すとその番号を次に使い回すため。
    """
    __tablename__ = "id_counters"

    name = Column(Text, primary_key=True)
    last_id = Column(Integer, nullable=False, default=0)


@event.listens_for(Task, "before_insert")
def _assign_task_id(mapper, connection, target):
    """
    新しいタスクの ID を「これまでに使った最大」と「今ある最大」の大きい方 + 1 にする（削除した番号を使い回さない）。
    ID を指定して入れるとき（CSV の読み込みなど）は、その ID までを使ったことにする。
    Obsidian ノートは 【id】 でタスクと結び付くので、番号を使い回すと古いノートが新しいタスクに結び付いてしまう。
    """
    connection.execute(text("INSERT OR IGNORE INTO id_counters (name, last_id) VALUES ('tasks', 0)"))
    if target.id is None:
        connection.execute(
            text(
                "UPDATE id_counters SET last_id = MAX(last_id, (SELECT COALESCE(MAX(id), 0) FROM tasks)) + 1 "
                "WHERE name = 'tasks'"
            )
        )
        target.id = connection.execute(text("SELECT last_id FROM id_counters WHERE name = 'tasks'")).scalar_one()
    else:
        connection.execute(
            text("UPDATE id_counters SET last_id = MAX(last_id, :id) WHERE name = 'tasks'"),
            {"id": int(target.id)},
        )


# 種別を合わせられる（tasks.kind_task と task_occurrences がある）と分かったDB（接続先のURLごと）
_KIND_SYNC_READY: set[str] = set()


def _can_sync_kinds(session) -> bool:
    """移行前の古いDB（列やテーブルがまだない）では合わせない。あると分かったら覚えておく。"""
    bind = session.get_bind()
    key = str(bind.url)
    if key in _KIND_SYNC_READY:
        return True
    columns = {row[1] for row in session.execute(text("PRAGMA table_info(tasks)"))}
    has_occurrences = session.execute(
        text("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'task_occurrences'")
    ).first() is not None
    if "kind_task" in columns and has_occurrences:
        _KIND_SYNC_READY.add(key)
        return True
    return False


@event.listens_for(Session, "before_commit")
def _sync_process_row_kinds(session):
    """
    工程行は「工程（子）を持つタスク」。種別をここで合わせる（どの保存の経路でも同じになるよう、コミットの前に毎回）:
    - 子（親子の関係のオカレンス）を持つタスク（kind_task = 1）は工程行（4）にする
    - 子がなくなった工程行（4）はタスク（1）に戻す
    プロジェクト（2）とマイルストーン（3）は変えない（プロジェクトの子は今までどおり行として出す）。
    """
    session.flush()
    if not _can_sync_kinds(session):
        return
    session.execute(text(
        "UPDATE tasks SET kind_task = 4 WHERE COALESCE(kind_task, 1) = 1 "
        "AND id IN (SELECT parent_id FROM task_occurrences)"
    ))
    session.execute(text(
        "UPDATE tasks SET kind_task = 1 WHERE kind_task = 4 "
        "AND id NOT IN (SELECT parent_id FROM task_occurrences)"
    ))


class AppSetting(Base):
    """アプリの設定（キーごとに JSON の文字列で持つ）。Redmine の設定（key = "redmine"）と稼働日の設定（key = "workdays"）。"""
    __tablename__ = "app_settings"

    key = Column(Text, primary_key=True)
    value = Column(Text, nullable=False)


class RedmineIssue(Base):
    """
    タスクと Redmine のチケットのつながり。タスク ID は使い回さないので、タスクを消しても控えは残してよい
    （ゴミ箱から戻せばまたつながる。同期ではタスクの無いつながりは飛ばす）。
    snapshot は前回そろえたときの値（{"app": {項目: 値}, "redmine": {項目: 値}}）。
    同期のとき、今の値と比べて「どちらが変わったか」を見分けるのに使う。
    """
    __tablename__ = "redmine_issues"

    task_id = Column(Integer, primary_key=True, autoincrement=False)
    issue_id = Column(Integer, nullable=False, index=True)
    project_id = Column(Integer)
    snapshot = Column(Text)
    synced_at = Column(Text)
    # チケットのステータスの名前（「進行中」など）。ガントに出すため、チケットを読んだときに書き直す
    status_name = Column(Text)
