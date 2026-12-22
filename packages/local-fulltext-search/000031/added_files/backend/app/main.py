"""
アプリケーションエントリポイント。
仕様:
- 起動時にDBスキーマと各種バックグラウンドサービス（スケジューラー、変更追跡、ランチャー）を初期化。
- 起動時に前回使用されたベクトル検索モデルが記録されている場合のみ自動ロード（初回や未記録時は未ロード状態で待機）。
- リクエストごとに短命のDB接続を利用する。
"""

# OpenMP / Tokenizers のスレッド設定は app.runtime_env に集約している（app パッケージ import 時に環境変数を適用済み）
from app.runtime_env import apply_torch_thread_limit

apply_torch_thread_limit()

from contextlib import asynccontextmanager
import logging
from logging.handlers import QueueHandler, QueueListener, RotatingFileHandler
from pathlib import Path
from queue import SimpleQueue
import re

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse

from app.api.files import router as files_router
from app.api.folders import router as folders_router
from app.api.index import router as index_router
from app.api.launcher import router as launcher_router
from app.api.search import router as search_router
from app.api.vector import router as vector_router
from app.api.export import router as export_router
from app.api.ecosystem import router as ecosystem_router
from app.api.search_sources import router as search_sources_router

from app.access_control import AccessMiddleware, PolicyCORSMiddleware
from app.config import BACKEND_DIR, settings
from app.security import ACCESS_POLICY, SESSION_TOKEN
from app.db.connection import get_connection
from app.services.path_service import AbsolutePathRequiredError
from app.db.schema import initialize_schema
from app.services.scheduler_service import SchedulerMonitor
from app.services.launcher_service import LauncherManager
from app.services.change_tracking_service import ChangeTrackingService
from app.services.index_service import IndexService


def configure_logging() -> QueueListener:
    """
    INFO以上のログを標準出力とファイルへ非同期に流し、検索処理をディスクI/Oで待たせない。
    ファイルはサイズでローテーションし、常駐運用でも際限なく肥大しないようにする。
    """
    formatter = logging.Formatter("%(asctime)s - %(name)s - %(levelname)s - %(message)s")
    stream_handler = logging.StreamHandler()
    stream_handler.setFormatter(formatter)
    file_handler = RotatingFileHandler(
        BACKEND_DIR / "backend.log",
        maxBytes=LOG_FILE_MAX_BYTES,
        backupCount=LOG_FILE_BACKUP_COUNT,
        encoding="utf-8",
    )
    file_handler.setFormatter(formatter)

    log_queue: SimpleQueue[logging.LogRecord] = SimpleQueue()
    queue_handler = QueueHandler(log_queue)
    root_logger = logging.getLogger()
    root_logger.handlers.clear()
    root_logger.setLevel(logging.INFO)
    root_logger.addHandler(queue_handler)

    listener = QueueListener(log_queue, stream_handler, file_handler, respect_handler_level=True)
    listener.start()
    return listener


logger = logging.getLogger(__name__)
# backend.log は 10MB ごとにローテーションし、直近 5 世代（合計 約60MB）だけを残す
LOG_FILE_MAX_BYTES = 10 * 1024 * 1024
LOG_FILE_BACKUP_COUNT = 5
# Vite の印は base64url（英数字と - _）。frontend/public/sw.js の判定と揃える
HASHED_ASSET_PATTERN = re.compile(r".*-[0-9A-Za-z_-]{6,}\.(js|css|mjs)$")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """起動時にDBスキーマとスケジューラーモニターを準備する。"""
    log_listener = configure_logging()
    scheduler_monitor = None
    change_tracking_service = None
    launcher_manager = LauncherManager()
    try:
        startup_connection = get_connection()
        try:
            initialize_schema(startup_connection)
            IndexService(connection=startup_connection).recover_interrupted_indexing()
        finally:
            startup_connection.close()
        scheduler_monitor = SchedulerMonitor()
        scheduler_monitor.start()
        change_tracking_service = ChangeTrackingService()
        change_tracking_service.start()
        app.state.scheduler_monitor = scheduler_monitor
        app.state.change_tracking_service = change_tracking_service
        app.state.launcher_manager = launcher_manager
        app.state.log_listener = log_listener
        launcher_manager.autostart_if_enabled()

        # 前回保存されたベクトルモデルをバックグラウンドで自動ロードする（記録が残っている場合のみ、初回は待機）。
        # ロードは CPU で 1 分近くかかることがあり、待つとそのあいだキーワード検索も使えない
        from app.vector.state import vector_state
        try:
            if vector_state.start_saved_model_load():
                logger.info("起動時ベクトルモデル自動ロード: バックグラウンドで開始しました")
            else:
                logger.info("起動時ベクトルモデル自動ロード: 記録がないためスキップしました（初回待機状態）")
        except Exception as e:
            logger.warning("起動時のベクトルモデル自動ロードに失敗しました: %s", e)

        yield
    finally:
        launcher_manager.stop()
        if scheduler_monitor is not None:
            scheduler_monitor.stop()
        if change_tracking_service is not None:
            change_tracking_service.stop()
        log_listener.stop()


def create_app() -> FastAPI:
    app = FastAPI(title=settings.app_name, lifespan=lifespan)

    @app.exception_handler(AbsolutePathRequiredError)
    async def reject_relative_path(_request: Request, error: AbsolutePathRequiredError) -> JSONResponse:
        return JSONResponse(status_code=422, content={"detail": str(error)})

    # CORS は全許可にしない。この PC・Tailscale の画面と access.local.json の extraOrigins だけ（app/access_control.py）
    app.add_middleware(
        PolicyCORSMiddleware,
        store=ACCESS_POLICY,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    # いちばん外側: 接続元（この PC と Tailscale）・Host・Origin を確かめる
    app.add_middleware(AccessMiddleware, store=ACCESS_POLICY)

    @app.get("/api/session")
    def session_token(request: Request):
        """ファイルの削除のトークン。同じオリジンの画面（とブラウザ以外）にだけ渡す"""
        if not SESSION_TOKEN.handed_out_to(request.headers.get("origin"), request.headers.get("host")):
            return JSONResponse(status_code=403, content={"detail": "ほかのページにはトークンを渡しません"})
        return {"token": SESSION_TOKEN.value}

    app.include_router(files_router)
    app.include_router(folders_router)
    app.include_router(index_router)
    app.include_router(launcher_router)
    app.include_router(search_router)
    app.include_router(vector_router)
    app.include_router(export_router)
    app.include_router(ecosystem_router)  # ハーネスやほかのアプリ向けの名乗り（docs/architecture.md）
    app.include_router(search_sources_router)  # 追加の検索対象（docs/search_sources_spec.md）


    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    frontend_dist = settings.frontend_dist_dir
    index_file = frontend_dist / "index.html"

    def build_static_cache_headers(path: Path) -> dict[str, str]:
        """配信ファイル種別ごとに適切なキャッシュヘッダーを返す。"""
        if path.name in {"index.html", "sw.js", "manifest.webmanifest", "manifest.json"}:
            return {"Cache-Control": "no-cache, no-store, must-revalidate"}

        if HASHED_ASSET_PATTERN.fullmatch(path.name):
            return {"Cache-Control": "public, max-age=31536000, immutable"}

        return {"Cache-Control": "public, max-age=3600"}

    if frontend_dist.exists() and index_file.exists():
        @app.get("/", include_in_schema=False)
        async def serve_frontend_root() -> FileResponse:
            return FileResponse(index_file, headers=build_static_cache_headers(index_file))

        @app.get("/{full_path:path}", include_in_schema=False)
        async def serve_frontend(full_path: str) -> FileResponse:
            if full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="Not found")

            try:
                requested_path = (frontend_dist / full_path).resolve()
                requested_path.relative_to(frontend_dist.resolve())
            except ValueError as error:
                raise HTTPException(status_code=404, detail="Not found") from error

            if requested_path.is_file():
                return FileResponse(requested_path, headers=build_static_cache_headers(requested_path))

            return FileResponse(index_file, headers=build_static_cache_headers(index_file))

    return app


app = create_app()
