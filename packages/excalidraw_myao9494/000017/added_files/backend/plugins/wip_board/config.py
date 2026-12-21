"""
WIP ボードの設定ファイル

図面（共有フォルダ）の隣に置く `<図面名>.wip.json`。3 人共通の値だけを持つ。
API トークンは各 PC の環境変数 REDMINE_API_KEY に置き、このファイルには入れない。
"""
import json
import os
from pathlib import Path

from pydantic import BaseModel, Field, ValidationError, model_validator

# 同期の対象にするトラッカー（名前）の既定
DEFAULT_SYNC_TRACKERS = ("タスク", "ユニット")
# 子を持てば「ユニット」の領域に階層で出す親のトラッカー（名前）の既定
DEFAULT_UNIT_TRACKERS = ("ユニット",)

DEFAULT_COLUMNS = {"todo": "新規", "wip": "進行中", "pending": "フィードバック", "done": "終了"}


class ConfigExistsError(Exception):
    """作ろうとした設定ファイルがすでにある（上書きしない）"""


class ConfigError(Exception):
    """設定ファイルが読めない・形が正しくない（メッセージはそのまま画面に出す）"""


class RedmineSettings(BaseModel):
    url: str
    # メインのプロジェクト（識別子）: 担当者を問わず（担当者なし・ボードの人以外も）、未完了のタスクをすべて取り込む。
    # ボードから登録するときの既定は defaultProject（なければメインの先頭、メインがなければサブの先頭）
    projects: list[str] = Field(default_factory=list)
    # サブのプロジェクト: ボードの人それぞれにアサインされたタスクだけを取り込む（担当者なしは取り込まない）。
    # 同じプロジェクトがメインにもあればメインとして扱う（ここからは除く）
    subProjects: list[str] = Field(default_factory=list)
    defaultProject: str | None = None
    trackerId: int | None = None
    # 登録時に入れるカスタムフィールドの既定値（ID → 値）。必須のカスタムフィールドがある Redmine 用
    customFields: dict[str, str] = Field(default_factory=dict)
    # 未完了の子チケットを持つ親（まとめ役）も付箋にするか（既定は載せない。子と違うトラッカーの親（ユニットなど）は既定でも載せる）
    includeParentIssues: bool = False
    # 同期の対象にするトラッカー（名前）。ボードに取り込むのはこのトラッカーのチケットだけ。空ならすべて
    syncTrackers: list[str] = Field(default_factory=lambda: list(DEFAULT_SYNC_TRACKERS))
    # 未完了の子を持てば「ユニット」の領域に階層で出す親のトラッカー（名前。いくつでも。空なら領域に出さない）。
    # 名前は大文字小文字・全角半角を区別しない（「unit」「Unit」「ＵＮＩＴ」は同じ）。親も syncTrackers に入れておくこと
    unitTrackers: list[str] = Field(default_factory=lambda: list(DEFAULT_UNIT_TRACKERS))

    @model_validator(mode="after")
    def _main_or_sub_projects(self):
        self.projects = list(dict.fromkeys(self.projects))
        self.syncTrackers = list(dict.fromkeys(name.strip() for name in self.syncTrackers if name.strip()))
        self.unitTrackers = list(dict.fromkeys(name.strip() for name in self.unitTrackers if name.strip()))
        self.subProjects = [p for p in dict.fromkeys(self.subProjects) if p not in self.projects]
        if not self.projects and not self.subProjects:
            raise ValueError("取り込むプロジェクト（メインかサブ）を 1 つ以上入れてください")
        return self

    @property
    def all_projects(self) -> list[str]:
        """メイン → サブの順のすべてのプロジェクト"""
        return [*self.projects, *self.subProjects]


class Member(BaseModel):
    key: str
    name: str
    color: str = "#e9ecef"
    redmineUserId: int | None = None
    wipLimit: int = 2


class WipConfig(BaseModel):
    version: int = 1
    redmine: RedmineSettings
    members: list[Member] = Field(min_length=1)
    # 列 → Redmine のステータス名（「誰でもできる」は Redmine 未登録なので対応なし）
    columns: dict[str, str] = Field(default_factory=lambda: dict(DEFAULT_COLUMNS))
    doneRetentionDays: int = 7
    # 開始日の何日前から「始める仕事」として付箋をベタ塗りにするか（それより前は斜線。画面の整えで使う）
    startSoonDays: int = Field(default=7, ge=0)

    @model_validator(mode="after")
    def _unique_member_keys(self):
        seen: set[str] = set()
        for member in self.members:
            if member.key in seen:
                raise ValueError(f"members の key が重複しています: {member.key}")
            seen.add(member.key)
        return self


def config_path_for(drawing_path: Path) -> Path:
    """図面のパスから設定ファイルのパスを作る（board.excalidraw / board.excalidraw.md → board.wip.json）。"""
    name = drawing_path.name
    for suffix in (".excalidraw.md", ".excalidraw", ".md"):
        if name.endswith(suffix):
            name = name[: -len(suffix)]
            break
    return drawing_path.parent / f"{name}.wip.json"


def load_config(drawing_path: Path) -> WipConfig | None:
    """設定ファイルを読む。なければ None（= WIP ボードではない図面）。"""
    path = config_path_for(drawing_path)
    if not path.exists():
        return None
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise ConfigError(f"{path.name} の JSON が正しくありません（{exc.lineno} 行 {exc.colno} 列: {exc.msg}）") from exc
    except OSError as exc:
        raise ConfigError(f"{path.name} を読めません: {exc}") from exc
    return validate_config(raw, path.name)


def validate_config(raw: object, name: str) -> WipConfig:
    try:
        return WipConfig.model_validate(raw)
    except ValidationError as exc:
        problems = "; ".join(
            f"{'.'.join(str(p) for p in error['loc']) or '(全体)'}: {error['msg']}" for error in exc.errors()
        )
        raise ConfigError(f"{name} の内容が正しくありません: {problems}") from exc


def save_config(drawing_path: Path, raw: object) -> WipConfig:
    """設定を確かめてから保存する（一時ファイルに書いてから置き換える）。知らない項目（API キーなど）は書かない。"""
    path = config_path_for(drawing_path)
    config = validate_config(raw, path.name)
    tmp = path.with_suffix(f".{os.getpid()}.tmp")
    tmp.write_text(json.dumps(config.model_dump(), ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)
    return config


def create_config(drawing_path: Path, raw: object) -> WipConfig:
    """設定を確かめてから、新しく作る。すでにあれば ConfigExistsError（同時に 2 人が作っても上書きしない）。"""
    path = config_path_for(drawing_path)
    config = validate_config(raw, path.name)
    try:
        with path.open("x", encoding="utf-8") as file:
            file.write(json.dumps(config.model_dump(), ensure_ascii=False, indent=2))
    except FileExistsError as exc:
        raise ConfigExistsError(f"{path.name} はすでにあります") from exc
    return config
