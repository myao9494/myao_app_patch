"""接続確認スクリプト（会社の Redmine で 1 回動かして、使えるか確かめる）のテスト"""
from backend.plugins.wip_board.check_connection import run_checks
from backend.plugins.wip_board.redmine_client import RedmineClient


def _client(fake):
    return RedmineClient("http://redmine.test", "k", transport=fake)


def _setup_ok(fake, admin=False):
    fake.add("/users/current.json", {"user": {"id": 5, "login": "yamada", "firstname": "太郎", "lastname": "山田", "admin": admin}})
    fake.add("/issue_statuses.json", {"issue_statuses": [
        {"id": 1, "name": "新規", "is_closed": False}, {"id": 5, "name": "終了", "is_closed": True}]})
    fake.add("/trackers.json", {"trackers": [{"id": 1, "name": "タスク"}]})
    fake.add("/projects/team.json", {"project": {"id": 1, "name": "チーム", "identifier": "team",
        "trackers": [{"id": 1, "name": "タスク"}],
        "issue_custom_fields": [{"id": 7, "name": "工番"}]}})
    fake.add("/projects/team/memberships.json", {"memberships": [
        {"user": {"id": 5, "name": "山田 太郎"}}, {"group": {"id": 20, "name": "開発G"}}], "total_count": 2})
    fake.add("/issues.json", {"issues": [], "total_count": 12})


def test_reports_everything_needed_for_settings(fake_redmine):
    _setup_ok(fake_redmine)
    text = "\n".join(run_checks(_client(fake_redmine), ["team"]))
    assert "[OK] 接続と API キー" in text
    assert "yamada" in text
    assert "1: 新規" in text and "5: 終了（完了扱い）" in text
    assert "1: タスク" in text
    assert "[OK] プロジェクト team" in text
    assert "5: 山田 太郎" in text
    assert "工番" in text
    assert "未完了のチケット 12 件" in text
    # 管理者でなければ必須かどうかは API で分からないので、画面で確かめるよう案内する
    assert "新しいチケット画面" in text


def test_admin_can_see_required_custom_fields(fake_redmine):
    _setup_ok(fake_redmine, admin=True)
    fake_redmine.add("/custom_fields.json", {"custom_fields": [
        {"id": 7, "name": "工番", "customized_type": "issue", "is_required": True},
        {"id": 8, "name": "備考", "customized_type": "issue", "is_required": False},
        {"id": 9, "name": "社員番号", "customized_type": "user", "is_required": True}]})
    text = "\n".join(run_checks(_client(fake_redmine), ["team"]))
    assert "必須: 7: 工番" in text
    assert "社員番号" not in text


def test_stops_when_key_is_rejected(fake_redmine):
    fake_redmine.add("/users/current.json", {}, status=401)
    lines = run_checks(_client(fake_redmine), ["team"])
    assert lines[0].startswith("[NG] 接続と API キー")
    assert len(fake_redmine.calls) == 1


def test_missing_project_is_reported_and_others_continue(fake_redmine):
    _setup_ok(fake_redmine)
    text = "\n".join(run_checks(_client(fake_redmine), ["nothing", "team"]))
    assert "[NG] プロジェクト nothing" in text
    assert "[OK] プロジェクト team" in text
