"""WIP ボードの API（/api/wip/*）のテスト。Redmine は偽物に差し替える"""
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.plugins.wip_board import router as wip_router
from backend.plugins.wip_board.redmine_client import RedmineClient
from wip_fixtures import SAMPLE_CONFIG, make_issue

client = TestClient(app)


@pytest.fixture
def drawing(tmp_path: Path) -> Path:
    path = tmp_path / "board.excalidraw"
    (tmp_path / "board.wip.json").write_text(json.dumps(SAMPLE_CONFIG), encoding="utf-8")
    return path


@pytest.fixture
def use_fake(monkeypatch, fake_redmine):
    monkeypatch.setenv("REDMINE_API_KEY", "secret")
    monkeypatch.setattr(
        wip_router, "make_client",
        lambda config: RedmineClient(config.redmine.url, "secret", transport=fake_redmine),
    )
    return fake_redmine


def test_config_missing_means_not_a_wip_board(tmp_path: Path):
    response = client.get("/api/wip/config", params={"filepath": str(tmp_path / "plain.excalidraw")})
    assert response.status_code == 200
    assert response.json()["exists"] is False


def test_config_returns_settings_and_token_state_without_token(drawing, monkeypatch):
    monkeypatch.setenv("REDMINE_API_KEY", "do-not-leak")
    body = client.get("/api/wip/config", params={"filepath": str(drawing)}).json()
    assert body["exists"] is True
    assert body["tokenConfigured"] is True
    assert body["config"]["members"][0]["name"] == "山田"
    assert "do-not-leak" not in json.dumps(body)


def test_config_broken_returns_400(tmp_path: Path):
    (tmp_path / "board.wip.json").write_text("{", encoding="utf-8")
    response = client.get("/api/wip/config", params={"filepath": str(tmp_path / "board.excalidraw")})
    assert response.status_code == 400
    assert "board.wip.json" in response.json()["detail"]


def test_pull_returns_all_open_issues_of_main_projects(drawing, use_fake):
    """メインのプロジェクトは担当者を問わず全部（ボードの人以外が担当のものも）"""
    use_fake.add("/issues.json", {"issues": [
        make_issue(1301, "試験データ作成", assignee=(6, "佐藤")),
        make_issue(1313, "備品発注"),
        make_issue(1400, "他チームの仕事", assignee=(99, "他人")),
    ], "total_count": 3}, project_id="team")
    use_fake.add("/issues.json", {"issues": [
        make_issue(1301, "試験データ作成", assignee=(6, "佐藤")),  # 親子プロジェクトで重複しても 1 件
        make_issue(1500, "品質の確認", project=(2, "品質"), assignee=(5, "山田"), status=(2, "進行中")),
    ], "total_count": 2}, project_id="quality")

    response = client.post("/api/wip/pull", json={"filepath": str(drawing)})
    assert response.status_code == 200
    issues = {i["id"]: i for i in response.json()["issues"]}
    assert sorted(issues) == [1301, 1313, 1400, 1500]
    assert issues[1301] == {
        "id": 1301, "subject": "試験データ作成", "projectId": 1, "projectName": "チーム",
        "assigneeId": 6, "assigneeName": "佐藤", "statusId": 1, "statusName": "新規",
        "updatedOn": "2026-12-01T09:00:00Z", "url": "http://redmine.test/issues/1301",
        "startDate": None, "dueDate": None, "priorityName": None, "priorityHigh": False, "scope": "main",
        "parentId": None, "trackerName": "タスク", "unitArea": False,  # 履歴を読めない（偽物は 404）ので lastComment は付けない
    }
    assert issues[1313]["assigneeId"] is None


@pytest.fixture
def main_and_sub(tmp_path: Path) -> Path:
    """メイン: team（全タスク）、サブ: other・quality（ボードの人にアサインされたものだけ）。quality は両方 → メイン"""
    redmine = {"url": "http://redmine.test", "projects": ["team", "quality"], "subProjects": ["other", "quality"], "defaultProject": "team"}
    (tmp_path / "board.wip.json").write_text(json.dumps({**SAMPLE_CONFIG, "redmine": redmine}), encoding="utf-8")
    return tmp_path / "board.excalidraw"


def test_pull_takes_all_tasks_from_main_and_only_board_members_tasks_from_sub(main_and_sub, use_fake):
    use_fake.add("/issues.json", {"issues": [
        make_issue(1, "メインの山田", assignee=(5, "山田")),
        make_issue(2, "メインの担当者なし"),
        make_issue(4, "メインの他人", assignee=(99, "他人")),
    ], "total_count": 3}, project_id="team")
    use_fake.add("/issues.json", {"issues": [
        make_issue(3, "品質の担当者なし", project=(2, "品質")),
    ], "total_count": 1}, project_id="quality")
    use_fake.add("/issues.json", {"issues": [
        make_issue(10, "サブの佐藤", project=(3, "他部署"), assignee=(6, "佐藤")),
        make_issue(11, "サブの担当者なし", project=(3, "他部署")),
        make_issue(12, "サブの他人", project=(3, "他部署"), assignee=(99, "他人")),
        make_issue(2, "メインと重なる（メイン扱い）"),
    ], "total_count": 4}, project_id="other")

    body = client.post("/api/wip/pull", json={"filepath": str(main_and_sub)}).json()
    issues = {i["id"]: i["scope"] for i in body["issues"]}
    assert issues == {1: "main", 2: "main", 3: "main", 4: "main", 10: "sub"}
    # quality は両方に書いてあるのでメインとして 1 回だけ読む
    projects = [r["query"].get("project_id") for r in use_fake.requests
                if r["path"] == "/issues.json" and r["query"].get("status_id") == "open"]
    assert sorted(p for p in projects if p) == ["other", "quality", "team"]


def test_pull_tells_which_board_tickets_are_in_main_or_sub(main_and_sub, use_fake):
    """ボードにあるチケットの scope: メインの未完了 = main、サブの未完了 = sub（担当を問わない）、それ以外 = null"""
    use_fake.add("/issues.json", {"issues": [make_issue(1, "メイン")], "total_count": 1}, project_id="team")
    use_fake.add("/issues.json", {"issues": [], "total_count": 0}, project_id="quality")
    use_fake.add("/issues.json", {"issues": [
        make_issue(11, "サブで担当が外れた", project=(3, "他部署")),
    ], "total_count": 1}, project_id="other")
    use_fake.add("/issues.json", {"issues": [
        make_issue(20, "終わった", status=(5, "終了")),
    ], "total_count": 1}, issue_id="20")  # 未完了の一覧で取れた 1・11 は取り直さない
    body = client.post("/api/wip/pull", json={"filepath": str(main_and_sub), "boardIds": [1, 11, 20]}).json()
    assert {i["id"]: i["scope"] for i in body["boardIssues"]} == {1: "main", 11: "sub", 20: None}
    assert [i["id"] for i in body["issues"]] == [1]


def _all_trackers(drawing: Path, **redmine) -> None:
    """同期の対象にするトラッカーを選ばない（すべて）設定にする"""
    path = drawing.with_name("board.wip.json")
    config = json.loads(path.read_text(encoding="utf-8"))
    path.write_text(json.dumps({**config, "redmine": {**config["redmine"], "syncTrackers": [], **redmine}}), encoding="utf-8")


def test_pull_takes_only_selected_trackers_and_parents_of_another_tracker(drawing, use_fake):
    """既定はタスクとユニット。ほかのトラッカーは取り込まない。
    未完了の子を持つ親は、子と違うトラッカー（ユニットの下にタスク）なら載せ、同じトラッカー（タスクの下にタスク）なら載せない"""
    use_fake.add("/issues.json", {"issues": [
        make_issue(1, "吐出ユニット", assignee=(5, "山田"), tracker=(5, "ユニット")),
        make_issue(2, "ノズルの図面", assignee=(5, "山田"), parent=1),
        make_issue(3, "画面の不具合", assignee=(5, "山田"), tracker=(2, "バグ")),
        make_issue(4, "試作（まとめ）", assignee=(5, "山田"), parent=1),
        make_issue(5, "試作の手配", assignee=(5, "山田"), parent=4),
    ], "total_count": 5}, project_id="team")
    use_fake.add("/issues.json", {"issues": [], "total_count": 0}, project_id="quality")
    body = client.post("/api/wip/pull", json={"filepath": str(drawing)}).json()
    assert [i["id"] for i in body["issues"]] == [1, 2, 5]

    # 選び直せる
    _all_trackers(drawing, syncTrackers=["バグ"])
    body = client.post("/api/wip/pull", json={"filepath": str(drawing)}).json()
    assert [i["id"] for i in body["issues"]] == [3]


def test_pull_skips_parent_issues_that_have_open_children(drawing, use_fake):
    # 親（まとめ役。子と同じトラッカー）は付箋にしない。子が別のプロジェクトにあっても親とみなす。子がすべて終わった親は作業として載せる
    use_fake.add("/issues.json", {"issues": [
        make_issue(1, "新製品X", assignee=(5, "山田")),
        make_issue(2, "部品の手配", assignee=(5, "山田"), parent=1),
        make_issue(4, "サブ: 金型", assignee=(5, "山田"), parent=1),
        make_issue(20, "まとめ（子は品質）"),
    ], "total_count": 4}, project_id="team")
    use_fake.add("/issues.json", {"issues": [
        make_issue(21, "品質の子", project=(2, "品質"), assignee=(6, "佐藤"), parent=20),
    ], "total_count": 1}, project_id="quality")

    ids = [i["id"] for i in client.post("/api/wip/pull", json={"filepath": str(drawing)}).json()["issues"]]
    assert ids == [2, 4, 21]


def test_pull_includes_parent_issues_when_configured(tmp_path: Path, use_fake):
    (tmp_path / "board.wip.json").write_text(json.dumps(
        {**SAMPLE_CONFIG, "redmine": {**SAMPLE_CONFIG["redmine"], "includeParentIssues": True}}), encoding="utf-8")
    use_fake.add("/issues.json", {"issues": [
        make_issue(1, "新製品X", assignee=(5, "山田")),
        make_issue(2, "部品の手配", assignee=(5, "山田"), parent=1),
    ], "total_count": 2}, project_id="team")
    use_fake.add("/issues.json", {"issues": [], "total_count": 0}, project_id="quality")
    body = client.post("/api/wip/pull", json={"filepath": str(tmp_path / "board.excalidraw")}).json()
    assert [i["id"] for i in body["issues"]] == [1, 2]


def test_pull_without_token_is_400(drawing, monkeypatch):
    monkeypatch.delenv("REDMINE_API_KEY", raising=False)
    response = client.post("/api/wip/pull", json={"filepath": str(drawing)})
    assert response.status_code == 400
    assert "REDMINE_API_KEY" in response.json()["detail"]


def test_pull_redmine_error_is_502_with_message(drawing, use_fake):
    use_fake.add("/issues.json", {"errors": []}, status=401)
    response = client.post("/api/wip/pull", json={"filepath": str(drawing)})
    assert response.status_code == 502
    assert "API キー" in response.json()["detail"]


def test_pull_without_config_is_404(tmp_path: Path, use_fake):
    response = client.post("/api/wip/pull", json={"filepath": str(tmp_path / "plain.excalidraw")})
    assert response.status_code == 404


def test_pull_also_returns_current_state_of_board_tickets(drawing, use_fake):
    """ボードにあるチケットは、完了していてもメンバー以外が担当でも今の状態を返す（Redmine 側の変更を反映するため）"""
    use_fake.add("/issues.json", {"issues": [], "total_count": 0}, project_id="team")
    use_fake.add("/issues.json", {"issues": [], "total_count": 0}, project_id="quality")
    use_fake.add("/issues.json", {"issues": [
        make_issue(1301, "試験データ作成", assignee=(99, "他人"), status=(5, "終了")),
    ], "total_count": 1}, issue_id="1301,1302")
    body = client.post("/api/wip/pull", json={"filepath": str(drawing), "boardIds": [1302, 1301]}).json()
    assert body["issues"] == []
    assert [(i["id"], i["assigneeId"], i["statusName"]) for i in body["boardIssues"]] == [(1301, 99, "終了")]


STATUSES = {"issue_statuses": [
    {"id": 1, "name": "新規", "is_closed": False}, {"id": 2, "name": "進行中", "is_closed": False},
    {"id": 4, "name": "フィードバック", "is_closed": False}, {"id": 5, "name": "終了", "is_closed": True}]}


def test_push_writes_only_given_fields(drawing, use_fake):
    use_fake.add("/issue_statuses.json", STATUSES)
    use_fake.add("/issues/1301.json", b"", status=204, method="PUT")
    use_fake.add("/issues/1302.json", b"", status=204, method="PUT")
    use_fake.add("/issues/1303.json", b"", status=204, method="PUT")
    response = client.post("/api/wip/push", json={"filepath": str(drawing), "updates": [
        {"id": 1301, "assigneeId": 6, "statusName": "進行中"},
        {"id": 1302, "assigneeId": None},
        {"id": 1303, "subject": "新しい件名", "notes": "待ち: 業者の見積り"},
    ]})
    assert response.status_code == 200
    assert response.json()["results"] == [{"id": 1301, "ok": True, "error": None},
                                          {"id": 1302, "ok": True, "error": None},
                                          {"id": 1303, "ok": True, "error": None}]
    writes = {w["path"]: w["json"]["issue"] for w in use_fake.writes()}
    assert writes["/issues/1301.json"] == {"assigned_to_id": 6, "status_id": 2}
    assert writes["/issues/1302.json"] == {"assigned_to_id": ""}  # 担当者なし（共通の段）
    assert writes["/issues/1303.json"] == {"subject": "新しい件名", "notes": "待ち: 業者の見積り"}


def test_push_failure_of_one_does_not_stop_others(drawing, use_fake):
    use_fake.add("/issue_statuses.json", STATUSES)
    use_fake.add("/issues/1301.json", {"errors": ["ステータス は不正な値です"]}, status=422, method="PUT")
    use_fake.add("/issues/1302.json", b"", status=204, method="PUT")
    results = client.post("/api/wip/push", json={"filepath": str(drawing), "updates": [
        {"id": 1301, "statusName": "終了"}, {"id": 1302, "statusName": "存在しない"}, {"id": 1303, "subject": "x"},
    ]}).json()["results"]
    assert results[0]["ok"] is False and "不正な値" in results[0]["error"]
    assert results[1]["ok"] is False and "存在しない" in results[1]["error"]
    assert results[2]["ok"] is False and "404" in results[2]["error"]
    assert [w["path"] for w in use_fake.writes()] == ["/issues/1301.json", "/issues/1303.json"]


def test_push_detects_changes_redmine_silently_ignored(drawing, use_fake):
    # Redmine はワークフローで許されないステータスの変更・割り当てられない担当者を、エラーにせず黙って無視する（204）。
    # 書いた後に読み直し、変わっていなければ失敗にする（付箋は動かしたまま、次の同期でやり直す）
    use_fake.add("/issue_statuses.json", STATUSES)
    for number in (1301, 1302, 1303):
        use_fake.add(f"/issues/{number}.json", b"", status=204, method="PUT")
    use_fake.add("/issues.json", {"issues": [
        make_issue(1301, "a", assignee=(7, "鈴木"), status=(2, "進行中")),
        make_issue(1302, "b", assignee=(5, "山田"), status=(1, "新規")),
        make_issue(1303, "c", assignee=(6, "佐藤"), status=(1, "新規")),
    ], "total_count": 3}, issue_id="1301,1302,1303", status_id="*")
    results = client.post("/api/wip/push", json={"filepath": str(drawing), "updates": [
        {"id": 1301, "statusName": "新規"},             # 進行中 → 新規 が許されていない
        {"id": 1302, "assigneeId": 6},                  # 担当者にできない
        {"id": 1303, "assigneeId": 6, "statusName": "新規"},  # 変わった
    ]}).json()["results"]
    assert results[0]["ok"] is False
    # 1 件ごとの理由は短く（権限・ワークフローの説明と対処は、パネルがまとめて 1 回だけ出す）
    assert results[0]["error"] == "ステータスを「新規」にできませんでした（Redmine では「進行中」のまま）"
    assert results[1]["ok"] is False and "担当" in results[1]["error"]
    assert results[2] == {"id": 1303, "ok": True, "error": None}
    # 書いた後の読み直しは 1 件ずつではなく、まとめて 1 回（順に書いてから読む。並列にはしない）
    assert [(r["method"], r["path"]) for r in use_fake.requests] == [
        ("GET", "/issue_statuses.json"),
        ("PUT", "/issues/1301.json"), ("PUT", "/issues/1302.json"), ("PUT", "/issues/1303.json"),
        ("GET", "/issues.json"),
    ]


def test_push_does_not_reread_when_only_subject_or_notes_were_written(drawing, use_fake):
    """件名・注記だけなら Redmine が黙って無視することはないので、読み直さない"""
    use_fake.add("/issues/1303.json", b"", status=204, method="PUT")
    results = client.post("/api/wip/push", json={"filepath": str(drawing), "updates": [
        {"id": 1303, "subject": "新しい件名", "notes": "待ち: 回答"}]}).json()["results"]
    assert results == [{"id": 1303, "ok": True, "error": None}]
    assert [(r["method"], r["path"]) for r in use_fake.requests] == [("PUT", "/issues/1303.json")]


def test_push_counts_as_written_when_the_reread_fails(drawing, use_fake):
    """読み直せないときは確かめずに成功とする（今までどおり）"""
    use_fake.add("/issues/1304.json", b"", status=204, method="PUT")
    use_fake.add("/issues.json", {"errors": []}, status=500, issue_id="1304")
    results = client.post("/api/wip/push", json={"filepath": str(drawing), "updates": [
        {"id": 1304, "dueDate": "2026-12-20"}]}).json()["results"]
    assert results == [{"id": 1304, "ok": True, "error": None}]


def test_push_writes_and_clears_due_date(drawing, use_fake):
    # ボードの「期日: 12/20」の行 → due_date。行を消したら期日を消す（空文字で送ると Redmine は期日を空にする）
    use_fake.add("/issues/1304.json", b"", status=204, method="PUT")
    use_fake.add("/issues/1305.json", b"", status=204, method="PUT")
    use_fake.add("/issues.json", {"issues": [make_issue(1304, "a", due_date="2026-12-20"), make_issue(1305, "b")],
                                  "total_count": 2}, issue_id="1304,1305")
    results = client.post("/api/wip/push", json={"filepath": str(drawing), "updates": [
        {"id": 1304, "dueDate": "2026-12-20"}, {"id": 1305, "dueDate": None},
    ]}).json()["results"]
    assert results == [{"id": 1304, "ok": True, "error": None}, {"id": 1305, "ok": True, "error": None}]
    writes = {w["path"]: w["json"]["issue"] for w in use_fake.writes()}
    assert writes["/issues/1304.json"] == {"due_date": "2026-12-20"}
    assert writes["/issues/1305.json"] == {"due_date": ""}


def test_push_detects_due_date_redmine_silently_ignored(drawing, use_fake):
    # 期日を編集できないロール（フィールドの権限）だと、Redmine は黙って無視する。読み直して失敗にする
    use_fake.add("/issues/1304.json", b"", status=204, method="PUT")
    use_fake.add("/issues.json", {"issues": [make_issue(1304, "a", due_date="2026-12-10")], "total_count": 1}, issue_id="1304")
    results = client.post("/api/wip/push", json={"filepath": str(drawing), "updates": [
        {"id": 1304, "dueDate": "2026-12-20"},
    ]}).json()["results"]
    assert results[0]["ok"] is False
    assert results[0]["error"] == "期日を 2026-12-20 にできませんでした（Redmine では 2026-12-10 のまま）"


def test_push_writes_start_date_with_due_date(drawing, use_fake):
    # 定期タスクの月の枠に入れた → 開始日と期日を 1 年後へ（1 回の PUT で送り、期日 < 開始日のエラーにしない）
    use_fake.add("/issues/1306.json", b"", status=204, method="PUT")
    use_fake.add("/issues.json", {"issues": [make_issue(1306, "a", start_date="2027-03-01", due_date="2027-03-20")],
                                  "total_count": 1}, issue_id="1306")
    results = client.post("/api/wip/push", json={"filepath": str(drawing), "updates": [
        {"id": 1306, "startDate": "2027-03-01", "dueDate": "2027-03-20"},
    ]}).json()["results"]
    assert results == [{"id": 1306, "ok": True, "error": None}]
    assert use_fake.writes()[0]["json"]["issue"] == {"start_date": "2027-03-01", "due_date": "2027-03-20"}


def test_push_detects_start_date_redmine_silently_ignored(drawing, use_fake):
    use_fake.add("/issues/1306.json", b"", status=204, method="PUT")
    use_fake.add("/issues.json", {"issues": [make_issue(1306, "a", start_date="2026-03-02")], "total_count": 1}, issue_id="1306")
    results = client.post("/api/wip/push", json={"filepath": str(drawing), "updates": [
        {"id": 1306, "startDate": "2027-03-01"},
    ]}).json()["results"]
    assert results[0]["ok"] is False
    assert results[0]["error"] == "開始日を 2027-03-01 にできませんでした（Redmine では 2026-03-02 のまま）"


def test_push_without_token_is_400(drawing, monkeypatch):
    monkeypatch.delenv("REDMINE_API_KEY", raising=False)
    response = client.post("/api/wip/push", json={"filepath": str(drawing), "updates": [{"id": 1, "subject": "x"}]})
    assert response.status_code == 400


def test_pull_returns_start_and_due_dates(drawing, use_fake):
    use_fake.add("/issues.json", {"issues": [
        make_issue(1, "a", assignee=(5, "山田"), start_date="2026-12-10", due_date="2026-12-20"),
    ], "total_count": 1}, project_id="team")
    use_fake.add("/issues.json", {"issues": [], "total_count": 0}, project_id="quality")
    issue = client.post("/api/wip/pull", json={"filepath": str(drawing)}).json()["issues"][0]
    assert (issue["startDate"], issue["dueDate"]) == ("2026-12-10", "2026-12-20")


PRIORITIES = {"issue_priorities": [
    {"id": 1, "name": "低め", "is_default": False}, {"id": 2, "name": "通常", "is_default": True},
    {"id": 3, "name": "高め", "is_default": False}, {"id": 4, "name": "急いで", "is_default": False},
]}


def test_pull_returns_priority_and_whether_it_is_above_default(drawing, use_fake):
    # 既定（通常）より上の優先度（高め・急いで）を「高い」とする。付箋に印を出すのに使う
    use_fake.add("/enumerations/issue_priorities.json", PRIORITIES)
    use_fake.add("/issues.json", {"issues": [
        make_issue(1, "a", assignee=(5, "山田"), priority=(4, "急いで")),
        make_issue(2, "b", assignee=(5, "山田"), priority=(2, "通常")),
        make_issue(3, "c", assignee=(5, "山田"), priority=(1, "低め")),
    ], "total_count": 3}, project_id="team")
    use_fake.add("/issues.json", {"issues": [], "total_count": 0}, project_id="quality")
    use_fake.add("/issues.json", {"issues": [make_issue(9, "z", priority=(3, "高め"))]}, issue_id="9")
    body = client.post("/api/wip/pull", json={"filepath": str(drawing), "boardIds": [9]}).json()
    assert [(i["priorityName"], i["priorityHigh"]) for i in body["issues"]] == [("急いで", True), ("通常", False), ("低め", False)]
    assert (body["boardIssues"][0]["priorityName"], body["boardIssues"][0]["priorityHigh"]) == ("高め", True)


def test_pull_works_without_priority_list(drawing, use_fake):
    # 優先度の一覧を読めない Redmine でも取り込める（高いものがないとみなす）
    use_fake.add("/issues.json", {"issues": [make_issue(1, "a", assignee=(5, "山田"), priority=(4, "急いで"))], "total_count": 1},
                 project_id="team")
    use_fake.add("/issues.json", {"issues": [], "total_count": 0}, project_id="quality")
    body = client.post("/api/wip/pull", json={"filepath": str(drawing), "boardIds": []}).json()
    assert body["issues"][0]["priorityHigh"] is False


def test_me_matches_api_key_owner_to_member(drawing, use_fake):
    use_fake.add("/users/current.json", {"user": {"id": 6, "login": "sato"}})
    assert client.get("/api/wip/me", params={"filepath": str(drawing)}).json() == {
        "userId": 6, "login": "sato", "memberKey": "sato", "memberName": "佐藤"}


def test_me_when_owner_is_not_a_member(drawing, use_fake):
    use_fake.add("/users/current.json", {"user": {"id": 99, "login": "other"}})
    body = client.get("/api/wip/me", params={"filepath": str(drawing)}).json()
    assert body["memberKey"] is None and body["userId"] == 99
