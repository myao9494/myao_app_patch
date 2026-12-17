"""
アプリケーション設定。
仕様:
- 待受ホスト・ポート、データ保存先（data_dir）、各設定ファイル名を環境変数（SEARCH_APP_*）から読み込む。
- data_dir は backend 基準、frontend_dist_dir は project root 基準で絶対パスへ正規化し、起動ディレクトリに依存させない。
- 設定ファイル名にパス区切りを含めることは許可しない（data_dir の外へ書き出さないため）。
- data_dir 配下のパスの解決結果は使い回す（検索のたびに実ファイルへ問い合わせない）。
"""

import os
from functools import lru_cache
from pathlib import Path

from pydantic import BaseModel, ValidationInfo, field_validator


BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_ROOT_DIR = BACKEND_DIR.parent


@lru_cache(maxsize=256)
def _resolve_path(path: Path) -> Path:
    """
    保存先のパスを解決する。設定は検索のたびに読み、Windows の resolve は 1 回で数ミリ秒かかるため結果を使い回す。
    """
    return path.resolve()


class Settings(BaseModel):
    """
    アプリ全体で共有する起動設定と保存先設定を保持する。
    """

    app_name: str = "Local Fulltext Search"
    bind_host: str = os.getenv("SEARCH_APP_HOST", "127.0.0.1")
    bind_port: int = int(os.getenv("SEARCH_APP_PORT", "8079"))
    data_dir: Path = Path(os.getenv("SEARCH_APP_DATA_DIR", str(BACKEND_DIR / "data")))
    database_name: str = os.getenv("SEARCH_APP_DB_NAME", "search.db")
    exclude_keywords_name: str = os.getenv("SEARCH_APP_EXCLUDE_KEYWORDS_NAME", "exclude_keywords.txt")
    web_exclude_keywords_name: str = os.getenv("SEARCH_APP_WEB_EXCLUDE_KEYWORDS_NAME", "web_exclude_keywords.txt")
    web_fetch_mode_name: str = os.getenv("SEARCH_APP_WEB_FETCH_MODE_NAME", "web_fetch_mode.txt")
    hidden_indexed_targets_name: str = os.getenv(
        "SEARCH_APP_HIDDEN_INDEXED_TARGETS_NAME", "hidden_indexed_targets.txt"
    )
    synonym_groups_name: str = os.getenv("SEARCH_APP_SYNONYM_GROUPS_NAME", "synonym_groups.txt")
    obsidian_sidebar_explorer_data_path_name: str = os.getenv(
        "SEARCH_APP_OBSIDIAN_SIDEBAR_EXPLORER_DATA_PATH_NAME", "obsidian_sidebar_explorer_data_path.txt"
    )
    gantt_parent_name: str = os.getenv("SEARCH_APP_GANTT_PARENT_NAME", "gantt_parent.txt")
    launcher_hotkey_name: str = os.getenv("SEARCH_APP_LAUNCHER_HOTKEY_NAME", "launcher_hotkey.txt")
    opencode_working_dir_name: str = os.getenv("SEARCH_APP_OPENCODE_WORKING_DIR_NAME", "opencode_working_dir.txt")
    launcher_memo_name: str = os.getenv("SEARCH_APP_LAUNCHER_MEMO_NAME", "launcher_memo.txt")
    # ランチャーが .py を実行するときの venv（スクリプトと同じ階層に .venv が無いときに使う）
    python_venv_path_name: str = os.getenv("SEARCH_APP_PYTHON_VENV_PATH_NAME", "python_venv_path.txt")
    # ランチャーの OpenCode ペインで使う独自スラッシュコマンド（/pass など）の一覧（JSON）
    launcher_slash_commands_name: str = os.getenv("SEARCH_APP_LAUNCHER_SLASH_COMMANDS_NAME", "launcher_slash_commands.json")
    # ランチャーの opencode CLI ペインの既定の作業フォルダ（Web の設定で未指定・空欄のときに使う）
    opencode_default_working_dir: str = os.getenv(
        "SEARCH_APP_OPENCODE_DEFAULT_WORKING_DIR", str(Path.home() / "000_work" / "AI_work")
    )
    search_target_folders_name: str = os.getenv("SEARCH_APP_SEARCH_TARGET_FOLDERS_NAME", "search_target_folders.txt")
    index_selected_extensions_name: str = os.getenv("SEARCH_APP_INDEX_SELECTED_EXTENSIONS_NAME", "index_selected_extensions.txt")
    custom_content_extensions_name: str = os.getenv("SEARCH_APP_CUSTOM_CONTENT_EXTENSIONS_NAME", "custom_content_extensions.txt")
    custom_filename_extensions_name: str = os.getenv(
        "SEARCH_APP_CUSTOM_FILENAME_EXTENSIONS_NAME", "custom_filename_extensions.txt"
    )
    confirm_index_deletion_name: str = os.getenv("SEARCH_APP_CONFIRM_INDEX_DELETION_NAME", "confirm_index_deletion.txt")
    ai_export_folder_name: str = os.getenv("SEARCH_APP_AI_EXPORT_FOLDER_NAME", "ai_export_folder.txt")
    ai_default_select_count_name: str = os.getenv("SEARCH_APP_AI_DEFAULT_SELECT_COUNT_NAME", "ai_default_select_count.txt")
    ai_figure_pdf_max_mb_name: str = os.getenv("SEARCH_APP_AI_FIGURE_PDF_MAX_MB_NAME", "ai_figure_pdf_max_mb.txt")
    frontend_dist_dir: Path = Path(os.getenv("SEARCH_APP_FRONTEND_DIST_DIR", str(PROJECT_ROOT_DIR / "frontend" / "dist")))

    launcher_autostart: bool = os.getenv("SEARCH_APP_LAUNCHER_AUTOSTART", "0").strip().lower() in {"1", "true", "yes", "on"}
    launcher_log_name: str = os.getenv("SEARCH_APP_LAUNCHER_LOG_NAME", "launcher.log")
    gantt_api_base_url: str = os.getenv("SEARCH_APP_GANTT_API_BASE_URL", "http://localhost:8000/api")
    # 追加の検索対象（Outlook・OneNote・Everything など）の一覧と、チェックの既定・最後の選択（PC ごと。JSON）
    search_sources_name: str = os.getenv("SEARCH_APP_SEARCH_SOURCES_NAME", "search_sources.json")
    # ハーネスのスキルが作る DB（Outlook・OneNote のキャッシュ）を置くフォルダ。既定は %USERPROFILE%\AI_DB
    ai_db_dir: Path = Path(os.getenv("SEARCH_APP_AI_DB_DIR") or str(Path(os.getenv("USERPROFILE") or Path.home()) / "AI_DB"))

    @field_validator("data_dir", "frontend_dist_dir", mode="before")
    @classmethod
    def _normalize_config_paths(cls, value: str | Path, info: ValidationInfo) -> Path:
        """
        設定ファイル系のパスは内部では常に絶対パスへ正規化して保持する。
        相対指定は data_dir を backend 基準、frontend_dist_dir を project root 基準で解決する。
        """
        path = Path(value).expanduser()
        if path.is_absolute():
            return path.resolve()

        base_dir = BACKEND_DIR if info.field_name == "data_dir" else PROJECT_ROOT_DIR
        return (base_dir / path).resolve()

    @field_validator(
        "database_name",
        "exclude_keywords_name",
        "web_exclude_keywords_name",
        "web_fetch_mode_name",
        "hidden_indexed_targets_name",
        "synonym_groups_name",
        "obsidian_sidebar_explorer_data_path_name",
        "gantt_parent_name",
        "launcher_hotkey_name",
        "opencode_working_dir_name",
        "launcher_memo_name",
        "python_venv_path_name",
        "launcher_slash_commands_name",
        "search_target_folders_name",
        "index_selected_extensions_name",
        "custom_content_extensions_name",
        "custom_filename_extensions_name",
        "confirm_index_deletion_name",
        "ai_export_folder_name",
        "ai_default_select_count_name",
        "ai_figure_pdf_max_mb_name",
        "launcher_log_name",
        "search_sources_name",
    )
    @classmethod
    def _validate_file_name(cls, value: str) -> str:
        """
        database_name / exclude_keywords_name はファイル名のみを受け付け、パス区切りや親ディレクトリ指定を混入させない。
        """
        if "/" in value or "\\" in value or Path(value).name != value or value in {"", ".", ".."}:
            raise ValueError("configured file names must not include path separators.")
        return value

    @property
    def database_path(self) -> Path:
        return _resolve_path(self.data_dir / self.database_name)

    @property
    def exclude_keywords_path(self) -> Path:
        return _resolve_path(self.data_dir / self.exclude_keywords_name)

    @property
    def web_exclude_keywords_path(self) -> Path:
        return _resolve_path(self.data_dir / self.web_exclude_keywords_name)

    @property
    def web_fetch_mode_path(self) -> Path:
        """
        Web取得方式は端末固有のプレーンテキスト設定として保存する。
        """
        return _resolve_path(self.data_dir / self.web_fetch_mode_name)

    @property
    def web_browser_profiles_dir(self) -> Path:
        """
        普段使いのブラウザプロファイルと分離した自動取得専用領域を返す。
        """
        return _resolve_path(self.data_dir / "web-browser-profiles")

    @property
    def hidden_indexed_targets_path(self) -> Path:
        return _resolve_path(self.data_dir / self.hidden_indexed_targets_name)

    @property
    def synonym_groups_path(self) -> Path:
        return _resolve_path(self.data_dir / self.synonym_groups_name)

    @property
    def search_target_folders_path(self) -> Path:
        return _resolve_path(self.data_dir / self.search_target_folders_name)

    @property
    def obsidian_sidebar_explorer_data_path_path(self) -> Path:
        return _resolve_path(self.data_dir / self.obsidian_sidebar_explorer_data_path_name)

    @property
    def gantt_parent_path(self) -> Path:
        return _resolve_path(self.data_dir / self.gantt_parent_name)

    @property
    def launcher_hotkey_path(self) -> Path:
        """ランチャーの再起動時に読むショートカット設定ファイルを返す。"""
        return _resolve_path(self.data_dir / self.launcher_hotkey_name)

    @property
    def opencode_working_dir_path(self) -> Path:
        """ランチャー内の opencode CLI が実行される作業フォルダ設定ファイルを返す。"""
        return _resolve_path(self.data_dir / self.opencode_working_dir_name)

    @property
    def python_venv_path_path(self) -> Path:
        """ランチャーが .py を実行するときに使う venv の絶対パスを保存する設定ファイルを返す。"""
        return _resolve_path(self.data_dir / self.python_venv_path_name)

    @property
    def launcher_memo_path(self) -> Path:
        """ランチャー内の永続メモ保存ファイルを返す。"""
        return _resolve_path(self.data_dir / self.launcher_memo_name)

    @property
    def search_sources_path(self) -> Path:
        """追加の検索対象の設定（JSON）の保存ファイルを返す。"""
        return _resolve_path(self.data_dir / self.search_sources_name)

    @property
    def launcher_slash_commands_path(self) -> Path:
        """ランチャーの独自スラッシュコマンド一覧（JSON）の保存ファイルを返す。"""
        return _resolve_path(self.data_dir / self.launcher_slash_commands_name)

    @property
    def confirm_index_deletion_path(self) -> Path:
        return _resolve_path(self.data_dir / self.confirm_index_deletion_name)

    @property
    def ai_export_folder_path(self) -> Path:
        return _resolve_path(self.data_dir / self.ai_export_folder_name)

    @property
    def ai_default_select_count_path(self) -> Path:
        return _resolve_path(self.data_dir / self.ai_default_select_count_name)

    @property
    def ai_figure_pdf_max_mb_path(self) -> Path:
        return _resolve_path(self.data_dir / self.ai_figure_pdf_max_mb_name)

    @property
    def index_selected_extensions_path(self) -> Path:
        return _resolve_path(self.data_dir / self.index_selected_extensions_name)

    @property
    def custom_content_extensions_path(self) -> Path:
        return _resolve_path(self.data_dir / self.custom_content_extensions_name)

    @property
    def custom_filename_extensions_path(self) -> Path:
        return _resolve_path(self.data_dir / self.custom_filename_extensions_name)

    @property
    def launcher_log_path(self) -> Path:
        return (BACKEND_DIR / self.launcher_log_name).resolve()

settings = Settings()
