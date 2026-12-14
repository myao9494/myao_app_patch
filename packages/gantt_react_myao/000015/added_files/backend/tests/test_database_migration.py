"""
init_db() の後方互換マイグレーション（is_pinned 追加前に作られたDBの読み込み）のテスト。
"""
from sqlalchemy import create_engine, text

import database

OLD_TASK_COLUMNS = (
    "id INTEGER PRIMARY KEY, text TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL"
)


def column_names(engine, table: str) -> set[str]:
    with engine.connect() as connection:
        return {row[1] for row in connection.execute(text(f"PRAGMA table_info({table})"))}


def test_init_db_adds_is_pinned_to_databases_created_before_the_column_existed(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{(tmp_path / 'old.db').as_posix()}")
    with engine.begin() as connection:
        for table in ("tasks", "grid_tasks"):
            connection.execute(text(f"CREATE TABLE {table} ({OLD_TASK_COLUMNS})"))
        connection.execute(
            text("INSERT INTO tasks (id, text, start_date, end_date) VALUES (1, 'Old', 's', 'e')")
        )
    monkeypatch.setattr(database, "engine", engine)

    database.init_db()

    assert "is_pinned" in column_names(engine, "tasks")
    assert "is_pinned" in column_names(engine, "grid_tasks")
    with engine.connect() as connection:
        assert connection.execute(text("SELECT text, is_pinned FROM tasks")).one() == ("Old", 0)
    engine.dispose()


def test_init_db_twice_does_not_fail_or_change_the_schema(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{(tmp_path / 'new.db').as_posix()}")
    monkeypatch.setattr(database, "engine", engine)

    database.init_db()
    columns = column_names(engine, "tasks")
    database.init_db()

    assert column_names(engine, "tasks") == columns
    engine.dispose()


def test_init_db_creates_every_table_even_when_models_were_not_imported(tmp_path):
    """スクリプトから init_db だけを呼んでも（models を読み込んでいなくても）、全テーブルを作ること。"""
    import os
    import subprocess
    import sys
    from pathlib import Path

    db_path = tmp_path / "standalone.db"
    backend_dir = Path(__file__).resolve().parents[1]
    env = {**os.environ, "GANTT_DATABASE_URL": f"sqlite:///{db_path.as_posix()}"}
    subprocess.run(
        [sys.executable, "-c", "from database import init_db; init_db()"],
        cwd=backend_dir, env=env, check=True, capture_output=True,
    )

    engine = create_engine(f"sqlite:///{db_path.as_posix()}")
    with engine.connect() as connection:
        tables = {row[0] for row in connection.execute(text("SELECT name FROM sqlite_master WHERE type = 'table'"))}
    engine.dispose()
    assert {"tasks", "links", "task_occurrences", "owners", "task_templates", "id_counters", "trash_entries"} <= tables


def test_init_db_adds_status_name_to_old_redmine_links(tmp_path, monkeypatch):
    """チケットのステータスの名前（redmine_issues.status_name）を足す前に作られたDBでも、列を足してつながりを残す。"""
    engine = create_engine(f"sqlite:///{(tmp_path / 'old_redmine.db').as_posix()}")
    with engine.begin() as connection:
        connection.execute(text(
            "CREATE TABLE redmine_issues (task_id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL, "
            "project_id INTEGER, snapshot TEXT, synced_at TEXT)"
        ))
        connection.execute(text("INSERT INTO redmine_issues (task_id, issue_id, project_id) VALUES (1, 12, 3)"))
    monkeypatch.setattr(database, "engine", engine)

    database.init_db()

    assert "status_name" in column_names(engine, "redmine_issues")
    with engine.connect() as connection:
        assert connection.execute(text("SELECT issue_id, status_name FROM redmine_issues")).one() == (12, None)
    engine.dispose()
