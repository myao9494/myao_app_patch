"""ステータス・優先度の一覧の控えのテスト"""
from backend.plugins.wip_board import lookups
from backend.plugins.wip_board.issues import high_priority_ids
from backend.plugins.wip_board.redmine_client import RedmineClient

PRIORITIES = {"issue_priorities": [{"id": 1, "name": "低め"}, {"id": 2, "name": "通常", "is_default": True}, {"id": 3, "name": "高め"}]}
STATUSES = {"issue_statuses": [{"id": 1, "name": "新規"}, {"id": 5, "name": "終了", "is_closed": True}]}


def count(fake, path):
    return sum(1 for r in fake.requests if r["path"] == path)


def test_priorities_are_read_once_while_fresh(fake_redmine):
    fake_redmine.add("/enumerations/issue_priorities.json", PRIORITIES)
    client = RedmineClient("http://redmine.test", "k", transport=fake_redmine)
    assert high_priority_ids(client) == frozenset({3})
    assert high_priority_ids(client) == frozenset({3})
    assert count(fake_redmine, "/enumerations/issue_priorities.json") == 1


def test_lists_are_read_again_after_the_ttl(fake_redmine, monkeypatch):
    fake_redmine.add("/issue_statuses.json", STATUSES)
    client = RedmineClient("http://redmine.test", "k", transport=fake_redmine)
    now = [1000.0]
    monkeypatch.setattr(lookups.time, "monotonic", lambda: now[0])
    lookups.status_ids(client)
    now[0] += lookups.TTL_SECONDS + 1
    lookups.status_ids(client)
    assert count(fake_redmine, "/issue_statuses.json") == 2


def test_failures_are_not_cached(fake_redmine):
    client = RedmineClient("http://redmine.test", "k", transport=fake_redmine)
    assert high_priority_ids(client) == frozenset()  # 404: 高いものはないとみなす
    fake_redmine.add("/enumerations/issue_priorities.json", PRIORITIES)
    assert high_priority_ids(client) == frozenset({3})


def test_unknown_status_name_reads_the_list_again(fake_redmine):
    fake_redmine.add("/issue_statuses.json", STATUSES)
    client = RedmineClient("http://redmine.test", "k", transport=fake_redmine)
    assert "保留" not in lookups.status_ids(client)
    fake_redmine.add("/issue_statuses.json", {"issue_statuses": STATUSES["issue_statuses"] + [{"id": 7, "name": "保留"}]})
    assert lookups.status_ids(client, {"保留"})["保留"] == 7
    assert lookups.closed_status_ids(client) == {5}


def test_each_redmine_has_its_own_lists(fake_redmine):
    fake_redmine.add("/issue_statuses.json", STATUSES)
    lookups.status_ids(RedmineClient("http://a.test", "k", transport=fake_redmine))
    lookups.status_ids(RedmineClient("http://b.test", "k", transport=fake_redmine))
    assert count(fake_redmine, "/issue_statuses.json") == 2
