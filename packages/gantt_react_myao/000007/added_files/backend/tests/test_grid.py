"""
グリッド編集API（/api/grid）のテスト。
ステージング（grid_tasks / grid_links / grid_occurrences）への編集、差分取得、元に戻す、本テーブルへの反映を検証する。
"""
import pytest

import database
from models import Link as LinkModel
from models import Task as TaskModel

TASK_ID = 4
LINK_ID = 7


@pytest.fixture(autouse=True)
def staged_grid(client, db):
    """本テーブルにタスク1件・リンク1件を用意し、ステージングを初期化する。"""
    db.add_all([
        TaskModel(
            id=TASK_ID,
            text="Original Task",
            start_date="2024-03-01 00:00:00",
            end_date="2024-03-02 00:00:00",
            duration=1,
            progress=0.0,
            parent=0,
            kind_task=1,
            owner_id=0,
            sortorder=0,
        ),
        LinkModel(id=LINK_ID, source=1, target=2, type=0),
    ])
    db.commit()
    assert client.post("/api/grid/init").json() == {
        "status": "ok", "tasks_count": 1, "links_count": 1, "occurrences_count": 0,
    }


def diffs(client) -> list[dict]:
    return client.get("/api/grid/diff").json()["diffs"]


def diff_fields(client) -> dict[str, tuple]:
    return {diff["field"]: (diff["original"], diff["current"]) for diff in diffs(client)}


def test_no_diff_right_after_init(client):
    assert diffs(client) == []


def test_editing_staging_does_not_change_main_table(client):
    client.put(f"/api/grid/tasks/{TASK_ID}", json={"text": "Edited"})

    assert client.get(f"/api/tasks/{TASK_ID}").json()["text"] == "Original Task"
    assert diffs(client) == [{
        "id": TASK_ID, "table": "tasks", "field": "text",
        "original": "Original Task", "current": "Edited",
    }]


def test_null_values_for_required_columns_are_ignored(client):
    """グリッドで必須セルを空にしても（null が送られても）エラーにせず、元の値を保つ。"""
    response = client.put(f"/api/grid/tasks/{TASK_ID}", json={
        "text": None,
        "start_date": None,
        "end_date": None,
        "duration": None,
        "memo": None,
    })

    assert response.status_code == 200
    assert "text" not in diff_fields(client)
    assert "start_date" not in diff_fields(client)
    assert "end_date" not in diff_fields(client)


def test_staged_text_is_sanitized(client):
    client.put(f"/api/grid/tasks/{TASK_ID}", json={"text": "　📄 Edited"})

    assert diff_fields(client)["text"] == ("Original Task", "Edited")


def test_changing_end_date_recalculates_duration(client):
    client.put(f"/api/grid/tasks/{TASK_ID}", json={"end_date": "2024-03-06 00:00:00"})

    fields = diff_fields(client)
    assert fields["end_date"] == ("2024-03-02 00:00:00", "2024-03-06 00:00:00")
    assert fields["duration"] == ("1", "5")


def test_changing_start_date_recalculates_duration(client):
    client.put(f"/api/grid/tasks/{TASK_ID}", json={"start_date": "2024-02-28"})

    assert diff_fields(client)["duration"] == ("1", "3")


def test_changing_only_duration_recalculates_end_date(client):
    client.put(f"/api/grid/tasks/{TASK_ID}", json={"duration": 10})

    fields = diff_fields(client)
    assert fields["duration"] == ("1", "10")
    assert fields["end_date"] == ("2024-03-02 00:00:00", "2024-03-11 00:00:00")


def test_updating_missing_staged_rows_returns_404(client):
    assert client.put("/api/grid/tasks/999", json={"text": "x"}).status_code == 404
    assert client.put("/api/grid/links/999", json={"source": 1}).status_code == 404


def test_link_edit_is_staged_and_ignores_unknown_keys(client):
    response = client.put(f"/api/grid/links/{LINK_ID}", json={"target": 5, "id": 99, "metadata": "x"})

    assert response.status_code == 200
    assert diffs(client) == [{
        "id": LINK_ID, "table": "links", "field": "target", "original": "2", "current": "5",
    }]


def test_revert_restores_single_field(client):
    client.put(f"/api/grid/tasks/{TASK_ID}", json={"text": "Edited", "memo": "note"})

    response = client.post("/api/grid/revert", json={"table": "tasks", "id": TASK_ID, "field": "text"})

    assert response.status_code == 200
    assert diff_fields(client) == {"memo": (None, "note")}


def test_revert_rejects_invalid_requests(client):
    assert client.post(
        "/api/grid/revert", json={"table": "unknown", "id": TASK_ID, "field": "text"}
    ).status_code == 400
    assert client.post(
        "/api/grid/revert", json={"table": "tasks", "id": TASK_ID, "field": "metadata"}
    ).status_code == 400
    assert client.post(
        "/api/grid/revert", json={"table": "tasks", "id": 999, "field": "text"}
    ).status_code == 404


def test_commit_applies_staged_changes_and_bumps_sequence(client):
    client.put(f"/api/grid/tasks/{TASK_ID}", json={"text": "Edited", "progress": 0.5})
    client.put(f"/api/grid/links/{LINK_ID}", json={"type": 2})

    response = client.post("/api/grid/commit")

    assert response.json() == {"updated_tasks": 1, "updated_links": 1, "errors": [], "updated_occurrences": 0}
    task = client.get(f"/api/tasks/{TASK_ID}").json()
    assert (task["text"], task["progress"]) == ("Edited", 0.5)
    assert client.get("/api/links").json()[0]["type"] == 2
    assert diffs(client) == []
    assert client.get("/api/tasks/update-sequence").json()["sequence"] == 1


def test_commit_changing_parent_moves_primary_occurrence(client, db):
    db.add(TaskModel(id=9, text="New parent", start_date="2024-03-01 00:00:00", end_date="2024-03-02 00:00:00"))
    db.commit()
    client.post("/api/grid/init")
    client.put(f"/api/grid/tasks/{TASK_ID}", json={"parent": 9})

    client.post("/api/grid/commit")

    occurrences = client.get("/api/tasks").json()["occurrences"]
    assert [(o["parent_id"], o["child_id"], o["is_primary"]) for o in occurrences] == [(9, TASK_ID, True)]


def test_commit_without_diff_does_not_write_or_bump_sequence(client, monkeypatch):
    session_class = database.SessionLocal.class_
    original_commit = session_class.commit
    commit_calls = []

    def counting_commit(self):
        commit_calls.append(1)
        return original_commit(self)

    monkeypatch.setattr(session_class, "commit", counting_commit)

    response = client.post("/api/grid/commit")

    assert response.json() == {"updated_tasks": 0, "updated_links": 0, "errors": [], "updated_occurrences": 0}
    assert commit_calls == []
    assert client.get("/api/tasks/update-sequence").json()["sequence"] == 0


def test_init_discards_previous_staged_edits(client):
    client.put(f"/api/grid/tasks/{TASK_ID}", json={"text": "Edited"})

    client.post("/api/grid/init")

    assert diffs(client) == []


# --- 親子の関係（番号とメモ） ---

@pytest.fixture
def shared_child(client, db):
    """親 10・11 の下にある子 12（11 の下は主でない親）を用意して、ステージングを初期化し直す。"""
    db.add_all([
        TaskModel(id=10, text="P1", start_date="2024-03-01 00:00:00", end_date="2024-03-02 00:00:00", kind_task=2),
        TaskModel(id=11, text="P2", start_date="2024-03-01 00:00:00", end_date="2024-03-02 00:00:00", kind_task=2),
        TaskModel(id=12, text="C", start_date="2024-03-01 00:00:00", end_date="2024-03-02 00:00:00", parent=10),
    ])
    db.commit()
    occurrence = client.post("/api/occurrences", json={"parent_id": 11, "child_id": 12, "find_no": "A-1"}).json()
    client.post("/api/grid/init")
    return occurrence


def test_occurrence_find_no_and_note_are_staged_and_committed(client, shared_child):
    sequence = client.get("/api/tasks/update-sequence").json()["sequence"]

    response = client.put(f"/api/grid/occurrences/{shared_child['id']}", json={"find_no": "A-2", "note": " メモ "})
    assert response.status_code == 200
    assert [(d["table"], d["id"], d["field"], d["original"], d["current"]) for d in diffs(client)] == [
        ("occurrences", shared_child["id"], "find_no", "A-1", "A-2"),
        ("occurrences", shared_child["id"], "note", None, "メモ"),
    ]
    # 反映するまで本テーブルは変わらない
    assert next(o for o in client.get("/api/occurrences").json() if o["id"] == shared_child["id"])["find_no"] == "A-1"

    result = client.post("/api/grid/commit").json()

    assert result["updated_occurrences"] == 1
    saved = next(o for o in client.get("/api/occurrences").json() if o["id"] == shared_child["id"])
    assert (saved["find_no"], saved["note"]) == ("A-2", "メモ")
    assert client.get("/api/tasks/update-sequence").json()["sequence"] == sequence + 1


def test_occurrence_diff_can_be_reverted(client, shared_child):
    client.put(f"/api/grid/occurrences/{shared_child['id']}", json={"find_no": ""})
    assert diff_fields(client) == {"find_no": ("A-1", None)}

    response = client.post("/api/grid/revert", json={"table": "occurrences", "id": shared_child["id"], "field": "find_no"})

    assert response.status_code == 200
    assert diffs(client) == []


def test_updating_missing_staged_occurrence_returns_404(client):
    assert client.put("/api/grid/occurrences/999", json={"find_no": "1"}).status_code == 404

