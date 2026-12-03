"""会社で 1 回動かす確認スクリプト（python -m backend.plugins.wip_board.site_check）のテスト

本物の Redmine の代わりに、チケットの作成・更新・削除・ワークフローの制限を持つ偽物を使う。
"""
import json
import os
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

import pytest

from backend.plugins.wip_board import router as wip_router
from backend.plugins.wip_board.redmine_client import RedmineClient
from backend.plugins.wip_board.site_check import main, run_site_check
from wip_fixtures import SAMPLE_CONFIG

STATUSES = [{"id": 1, "name": "新規", "is_closed": False}, {"id": 2, "name": "進行中", "is_closed": False},
            {"id": 4, "name": "フィードバック", "is_closed": False}, {"id": 5, "name": "終了", "is_closed": True}]


class SiteRedmine:
    """会社の Redmine の代わり。チケットを持ち、作成・更新・削除・注記を受け付ける"""

    def __init__(self, members=(5, 6), admin=False, required_fields=(), forbid=(), can_delete=True, multi_id=True):
        self.members = list(members)
        self.admin = admin
        self.required_fields = list(required_fields)
        self.forbid = set(forbid)  # (今のステータス ID, 次のステータス ID) の組は 422
        self.can_delete = can_delete
        self.multi_id = multi_id
        self.issues = {i: {"id": i, "subject": f"既存{i}", "status": 1, "assignee": 5, "journals": []} for i in range(1, 131)}
        self.next_id = 5000
        self.deleted: list[int] = []

    def _json(self, issue):
        status = next(s for s in STATUSES if s["id"] == issue["status"])
        data = {"id": issue["id"], "subject": issue["subject"], "project": {"id": 1, "name": "チーム"},
                "status": {"id": status["id"], "name": status["name"]}, "updated_on": "2026-12-04T09:00:00Z"}
        if issue["assignee"]:
            data["assigned_to"] = {"id": issue["assignee"], "name": f"user{issue['assignee']}"}
        return data

    def __call__(self, url, headers, method="GET", data=None):
        parts = urlsplit(url)
        q = dict(parse_qsl(parts.query))
        path = parts.path
        body = json.loads(data) if data else None
        out = lambda status, obj=None: (status, json.dumps(obj).encode() if obj is not None else b"")
        if headers.get("X-Redmine-API-Key") != "secret":
            return out(401, {})
        if path == "/users/current.json":
            return out(200, {"user": {"id": 5, "login": "yamada", "admin": self.admin}})
        if path == "/issue_statuses.json":
            return out(200, {"issue_statuses": STATUSES})
        if path == "/trackers.json":
            return out(200, {"trackers": [{"id": 1, "name": "タスク"}]})
        if path in ("/projects/team.json", "/projects/quality.json"):
            return out(200, {"project": {"id": 1, "name": "チーム", "trackers": [{"id": 1, "name": "タスク"}],
                                         "issue_custom_fields": [{"id": 7, "name": "工番"}]}})
        if path.endswith("/memberships.json"):
            return out(200, {"memberships": [{"user": {"id": m, "name": f"user{m}"}} for m in self.members]})
        if path == "/custom_fields.json":
            return out(200, {"custom_fields": [{"id": f, "name": "工番", "customized_type": "issue", "is_required": True}
                                               for f in self.required_fields]}) if self.admin else out(403, {})
        if path == "/issues.json" and method == "GET":
            items = sorted(self.issues.values(), key=lambda i: i["id"])
            if "issue_id" in q:
                wanted = {int(x) for x in q["issue_id"].split(",")}
                items = [i for i in items if i["id"] in wanted] if self.multi_id else items[:1]
            if q.get("status_id") == "open":
                items = [i for i in items if i["status"] != 5]
            offset, limit = int(q.get("offset", 0)), int(q.get("limit", 25))
            return out(200, {"issues": [self._json(i) for i in items[offset:offset + limit]], "total_count": len(items)})
        if path == "/issues.json" and method == "POST":
            issue = body["issue"]
            missing = [f for f in self.required_fields if f not in {c["id"] for c in issue.get("custom_fields", [])}]
            if missing:
                return out(422, {"errors": ["工番 を入力してください"]})
            self.next_id += 1
            self.issues[self.next_id] = {"id": self.next_id, "subject": issue["subject"], "status": issue.get("status_id", 1),
                                         "assignee": issue.get("assigned_to_id"), "journals": []}
            return out(201, {"issue": self._json(self.issues[self.next_id])})
        if path.startswith("/issues/") and path.endswith(".json"):
            issue_id = int(path.split("/")[-1].split(".")[0])
            issue = self.issues.get(issue_id)
            if issue is None:
                return out(404, {"errors": ["Not found"]})
            if method == "GET":
                result = self._json(issue)
                result["journals"] = [{"notes": n} for n in issue["journals"]]
                return out(200, {"issue": result})
            if method == "DELETE":
                if not self.can_delete:
                    return out(403, {})
                del self.issues[issue_id]
                self.deleted.append(issue_id)
                return out(204)
            if method == "PUT":
                change = body["issue"]
                if "status_id" in change and (issue["status"], change["status_id"]) in self.forbid:
                    return out(422, {"errors": ["ステータス は不正な値です"]})
                if "assigned_to_id" in change:
                    issue["assignee"] = change["assigned_to_id"] or None
                if "status_id" in change:
                    issue["status"] = change["status_id"]
                if "subject" in change:
                    issue["subject"] = change["subject"]
                if change.get("notes"):
                    issue["journals"].append(change["notes"])
                return out(204)
        return out(404, {"errors": ["Not found"]})


@pytest.fixture
def drawing(tmp_path: Path) -> Path:
    shared = tmp_path / "共有フォルダ"
    shared.mkdir()
    (shared / "チーム.wip.json").write_text(json.dumps({**SAMPLE_CONFIG, "redmine": {**SAMPLE_CONFIG["redmine"], "projects": ["team"]}}), encoding="utf-8")
    path = shared / "チーム.excalidraw"
    path.write_text("", encoding="utf-8")
    return path


def use(monkeypatch, fake):
    monkeypatch.setenv("REDMINE_API_KEY", "secret")
    monkeypatch.setattr(wip_router, "make_client", lambda config: RedmineClient(config.redmine.url, "secret", transport=fake))
    return fake


def text_of(report) -> str:
    return "\n".join(report.lines())


def test_read_only_check_passes_on_a_good_site(drawing, monkeypatch):
    use(monkeypatch, SiteRedmine())
    report = run_site_check(drawing, write=False)
    text = text_of(report)
    assert report.ng_count == 0, text
    for phrase in ["REDMINE_API_KEY", "設定ファイル", "接続と API キー", "ステータス「進行中」", "山田", "佐藤",
                   "未完了のチケット 130 件", "まとめて問い合わせ", "アプリの取り込み", "ロック"]:
        assert phrase in text, phrase
    assert "書き込みの確認は飛ばしました" in text


def test_detects_settings_that_do_not_match_redmine(drawing, monkeypatch):
    config = json.loads((drawing.parent / "チーム.wip.json").read_text(encoding="utf-8"))
    config["columns"] = {"todo": "新規", "wip": "作業中", "pending": "フィードバック", "done": "終了"}
    (drawing.parent / "チーム.wip.json").write_text(json.dumps(config), encoding="utf-8")
    use(monkeypatch, SiteRedmine(members=(5,)))  # 佐藤（6）がプロジェクトのメンバーでない
    text = text_of(run_site_check(drawing, write=False))
    assert "[NG] ステータス「作業中」" in text
    assert "[NG]" in text and "佐藤" in text and "メンバーではありません" in text


def test_detects_unsupported_multi_id_query(drawing, monkeypatch):
    use(monkeypatch, SiteRedmine(multi_id=False))
    text = text_of(run_site_check(drawing, write=False))
    assert "[NG] チケットをまとめて問い合わせ" in text


def test_without_api_key_stops_early(drawing, monkeypatch):
    monkeypatch.delenv("REDMINE_API_KEY", raising=False)
    report = run_site_check(drawing, write=False)
    assert report.ng_count >= 1
    assert "[NG] 環境変数 REDMINE_API_KEY" in text_of(report)


def test_required_custom_field_without_default_is_ng_for_admin(drawing, monkeypatch):
    use(monkeypatch, SiteRedmine(admin=True, required_fields=(7,)))
    text = text_of(run_site_check(drawing, write=False))
    assert "[NG] 必須のカスタムフィールド" in text and "7" in text


def test_write_check_uses_the_app_and_cleans_up(drawing, monkeypatch):
    fake = use(monkeypatch, SiteRedmine())
    report = run_site_check(drawing, write=True)
    text = text_of(report)
    assert report.ng_count == 0, text
    for phrase in ["担当者ありで登録", "同じ付箋をもう一度登録", "担当者なしで登録", "担当者を替える", "担当者を外す",
                   "ステータス「進行中」", "注記", "件名を変える", "ステータス「終了」", "テスト用のチケットを消しました"]:
        assert phrase in text, phrase
    assert len(fake.deleted) == 2
    assert not any(p.name.startswith(".wip-site-check") for p in drawing.parent.iterdir())  # 作業用のフォルダも消す


def test_write_check_reports_workflow_limits_and_leftovers(drawing, monkeypatch):
    fake = use(monkeypatch, SiteRedmine(forbid={(4, 5)}, can_delete=False))
    text = text_of(run_site_check(drawing, write=True))
    assert "[NG] ステータス「終了」" in text and "ステータス は不正な値です" in text
    assert "手で消してください" in text
    assert fake.deleted == []


def test_main_writes_report_file_and_exit_code(drawing, monkeypatch, tmp_path):
    use(monkeypatch, SiteRedmine())
    out = tmp_path / "report.txt"
    code = main(["--drawing", str(drawing), "--report", str(out)])
    assert code == 0
    saved = out.read_text(encoding="utf-8")
    assert "まとめ" in saved and "secret" not in saved


def test_write_needs_confirmation(drawing, monkeypatch, tmp_path):
    fake = use(monkeypatch, SiteRedmine())
    monkeypatch.setattr("builtins.input", lambda prompt="": "no")
    main(["--drawing", str(drawing), "--write", "--report", str(tmp_path / "r.txt")])
    assert fake.next_id == 5000  # 何も作らない
