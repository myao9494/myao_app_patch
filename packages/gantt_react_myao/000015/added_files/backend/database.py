"""
SQLite 接続設定。

- DBファイルは既定で backend/gantt.db。起動時のカレントディレクトリには依存しない。
- 環境変数 GANTT_DATABASE_URL で接続先を差し替えられる（テストは必ずこれで一時DBに隔離する）。
"""
import os

from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session, sessionmaker, declarative_base

from config import BACKEND_DIR

DEFAULT_DATABASE_URL = f"sqlite:///{(BACKEND_DIR / 'gantt.db').as_posix()}"
SQLALCHEMY_DATABASE_URL = os.getenv("GANTT_DATABASE_URL", DEFAULT_DATABASE_URL)

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False}
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()

# SQLite のバインド変数の上限を超えないよう、IN 句はこの件数ごとに分ける
IN_CLAUSE_CHUNK_SIZE = 500


def get_db():
    """Dependency for getting database session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db():
    """Initialize database tables."""
    # テーブル定義を読み込んでから作る（models を読んでいないスクリプトから呼ばれても、全テーブルを作る）
    import models  # noqa: F401  （database を読む models との循環を避けて、呼び出し時に読む）

    Base.metadata.create_all(bind=engine)
    # is_pinned 追加前に作られたDBへの後方互換マイグレーション
    with engine.begin() as connection:
        for table_name in ("tasks", "grid_tasks"):
            columns = {
                row[1]
                for row in connection.execute(text(f"PRAGMA table_info({table_name})"))
            }
            if "is_pinned" not in columns:
                connection.execute(
                    text(f"ALTER TABLE {table_name} ADD COLUMN is_pinned INTEGER DEFAULT 0")
                )
        # リンクの文字（工程と工程の間に出す）を足す前に作られたDBへの後方互換マイグレーション
        for table_name in ("links", "grid_links"):
            columns = {
                row[1]
                for row in connection.execute(text(f"PRAGMA table_info({table_name})"))
            }
            if "label" not in columns:
                connection.execute(text(f"ALTER TABLE {table_name} ADD COLUMN label TEXT"))
        # Redmine のチケットのステータスの名前を足す前に作られたDBへの後方互換マイグレーション
        columns = {row[1] for row in connection.execute(text("PRAGMA table_info(redmine_issues)"))}
        if columns and "status_name" not in columns:
            connection.execute(text("ALTER TABLE redmine_issues ADD COLUMN status_name TEXT"))

    # models を読み込むので、循環を避けて呼び出し時に読む
    from services.occurrences import sync_all as sync_occurrences
    from services.owners import ensure_default_owners

    with Session(bind=engine) as db:
        # オーナーのテーブルが空なら、既定の4つ（自分・待・サイン取・他）を入れる
        ensure_default_owners(db)
        # 親子の関係（オカレンス）を tasks.parent に合わせる。初回は今のデータからの移行になる
        task_columns = {row[1] for row in db.execute(text("PRAGMA table_info(tasks)"))}
        if {"parent", "sortorder"} <= task_columns:
            sync_occurrences(db)
            db.commit()
