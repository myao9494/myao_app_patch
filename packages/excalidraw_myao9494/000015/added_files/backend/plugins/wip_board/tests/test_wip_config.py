"""WIP ボードの設定ファイル（図面の隣の <図面名>.wip.json）のテスト"""
import json
from pathlib import Path

import pytest

from backend.plugins.wip_board.config import ConfigError, config_path_for, load_config
from wip_fixtures import SAMPLE_CONFIG


@pytest.mark.parametrize(
    "drawing, expected",
    [
        ("board.excalidraw", "board.wip.json"),
        ("board.excalidraw.md", "board.wip.json"),
        ("board.md", "board.wip.json"),
        ("チーム.excalidraw", "チーム.wip.json"),
    ],
)
def test_config_path_is_next_to_drawing(tmp_path: Path, drawing: str, expected: str):
    assert config_path_for(tmp_path / drawing) == tmp_path / expected


def test_missing_config_returns_none(tmp_path: Path):
    assert load_config(tmp_path / "board.excalidraw") is None


def test_loads_config_with_defaults(tmp_path: Path):
    (tmp_path / "board.wip.json").write_text(json.dumps(SAMPLE_CONFIG), encoding="utf-8")
    config = load_config(tmp_path / "board.excalidraw")
    assert config is not None
    assert [m.key for m in config.members] == ["yamada", "sato"]
    assert config.redmine.projects == ["team", "quality"]
    # 省略した項目は既定値になる
    assert config.columns == {"todo": "新規", "wip": "進行中", "pending": "フィードバック", "done": "終了"}
    assert config.doneRetentionDays == 7
    assert config.startSoonDays == 7
    assert config.redmine.customFields == {}


def test_sync_trackers_default_to_task_and_unit_and_are_cleaned(tmp_path: Path):
    (tmp_path / "board.wip.json").write_text(json.dumps(SAMPLE_CONFIG), encoding="utf-8")
    assert load_config(tmp_path / "board.excalidraw").redmine.syncTrackers == ["タスク", "ユニット"]
    custom = {**SAMPLE_CONFIG, "redmine": {**SAMPLE_CONFIG["redmine"], "syncTrackers": [" バグ ", "タスク", "バグ", ""]}}
    (tmp_path / "board.wip.json").write_text(json.dumps(custom), encoding="utf-8")
    assert load_config(tmp_path / "board.excalidraw").redmine.syncTrackers == ["バグ", "タスク"]


def test_invalid_json_reports_position(tmp_path: Path):
    (tmp_path / "board.wip.json").write_text('{"version": 1,,}', encoding="utf-8")
    with pytest.raises(ConfigError) as excinfo:
        load_config(tmp_path / "board.excalidraw")
    assert "1 行" in str(excinfo.value)


def test_validation_error_names_field(tmp_path: Path):
    broken = {**SAMPLE_CONFIG, "members": []}
    (tmp_path / "board.wip.json").write_text(json.dumps(broken), encoding="utf-8")
    with pytest.raises(ConfigError) as excinfo:
        load_config(tmp_path / "board.excalidraw")
    assert "members" in str(excinfo.value)


def test_member_keys_must_be_unique(tmp_path: Path):
    duplicated = {**SAMPLE_CONFIG, "members": [SAMPLE_CONFIG["members"][0], SAMPLE_CONFIG["members"][0]]}
    (tmp_path / "board.wip.json").write_text(json.dumps(duplicated), encoding="utf-8")
    with pytest.raises(ConfigError) as excinfo:
        load_config(tmp_path / "board.excalidraw")
    assert "yamada" in str(excinfo.value)


def test_api_key_is_never_in_config_model():
    """API トークンは共有フォルダの設定ファイルに入れない（環境変数だけ）"""
    from backend.plugins.wip_board.config import WipConfig, RedmineSettings

    assert "apiKey" not in WipConfig.model_fields
    assert not any("key" in name.lower() for name in RedmineSettings.model_fields)


def test_start_soon_days_is_kept_and_must_not_be_negative(tmp_path: Path):
    """開始日の何日前から「始める仕事」にするか（それより前の付箋は斜線）。0 以上"""
    (tmp_path / "board.wip.json").write_text(json.dumps({**SAMPLE_CONFIG, "startSoonDays": 3}), encoding="utf-8")
    assert load_config(tmp_path / "board.excalidraw").startSoonDays == 3
    (tmp_path / "board.wip.json").write_text(json.dumps({**SAMPLE_CONFIG, "startSoonDays": -1}), encoding="utf-8")
    with pytest.raises(ConfigError) as excinfo:
        load_config(tmp_path / "board.excalidraw")
    assert "startSoonDays" in str(excinfo.value)


def _write(tmp_path: Path, redmine: dict) -> Path:
    (tmp_path / "board.wip.json").write_text(
        json.dumps({**SAMPLE_CONFIG, "redmine": {"url": "http://redmine.test", **redmine}}), encoding="utf-8")
    return tmp_path / "board.excalidraw"


def test_existing_projects_are_main_and_sub_projects_default_to_empty(tmp_path: Path):
    """今までの設定（projects だけ）は、すべてメイン（全タスクを取り込む）として読む"""
    config = load_config(_write(tmp_path, {"projects": ["team", "quality"]}))
    assert config.redmine.projects == ["team", "quality"]
    assert config.redmine.subProjects == []


def test_sub_projects_only_is_allowed_and_main_wins_on_overlap(tmp_path: Path):
    config = load_config(_write(tmp_path, {"projects": [], "subProjects": ["other", "shared"]}))
    assert config.redmine.projects == []
    assert config.redmine.subProjects == ["other", "shared"]
    # 同じプロジェクトが両方にあればメイン（重ねて書いたものは 1 つにする）
    config = load_config(_write(tmp_path, {"projects": ["team", "shared"], "subProjects": ["shared", "other", "other"]}))
    assert config.redmine.subProjects == ["other"]


def test_at_least_one_main_or_sub_project_is_required(tmp_path: Path):
    with pytest.raises(ConfigError, match="プロジェクト"):
        load_config(_write(tmp_path, {"projects": [], "subProjects": []}))
