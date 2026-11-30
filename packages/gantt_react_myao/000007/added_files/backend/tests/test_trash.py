"""
ゴミ箱のテスト（削除したタスク・工程を、同じ ID で戻す）。
"""
import pytest

from services import calendar_files, trash

STEPS = [
    {"text": "作成", "owner_id": 0, "duration": 3, "gap": 0, "gap_label": "レビュー中"},
    {"text": "サイン取", "owner_id": 20, "duration": 2, "gap": 0},
    {"text": "出図", "owner_id": 0, "duration": 1, "gap": 0},
]


@pytest.fixture(autouse=True)
def holidays():
    calendar_files.save_holidays([])


def create(client, **fields) -> dict:
    body = {"text": "T", "start_date": "2024-01-02 00:00:00", "end_date": "2024-01-04 00:00:00", **fields}
    response = client.post("/api/tasks", json=body)
    assert response.status_code == 200, response.text
    return response.json()


def data(client) -> dict:
    return client.get("/api/tasks").json()


def task_ids(client) -> set[int]:
    return {task["id"] for task in data(client)["tasks"]}


def sequence(client) -> int:
    return client.get("/api/tasks/update-sequence").json()["sequence"]


def test_deleted_task_tree_goes_to_trash_and_comes_back_with_same_ids(client):
    project = create(client, text="設計", kind_task=2)
    child = create(client, text="ボルト", parent=project["id"], memo="M8", hyperlink="https://example.com")
    other = create(client, text="ナット")
    link = client.post("/api/links", json={"source": child["id"], "target": other["id"], "type": 0}).json()

    deleted = client.delete(f"/api/tasks/{project['id']}").json()
    assert deleted["deleted_children"] == [child["id"]]
    assert deleted["trash_id"] is not None
    assert task_ids(client) == {other["id"]}

    entries = client.get("/api/trash").json()
    assert [(entry["id"], entry["text"], entry["task_count"]) for entry in entries] == [
        (deleted["trash_id"], "設計", 2)
    ]

    before = sequence(client)
    response = client.post(f"/api/trash/{deleted['trash_id']}/restore")
    assert response.status_code == 200, response.text
    assert response.json()["restored_ids"] == sorted([project["id"], child["id"]])
    assert sequence(client) == before + 1

    restored = {task["id"]: task for task in data(client)["tasks"]}
    assert restored[child["id"]]["parent"] == project["id"]
    assert restored[child["id"]]["memo"] == "M8"
    assert restored[child["id"]]["hyperlink"] == "https://example.com"
    assert restored[child["id"]]["created_at"] == child["created_at"]
    occurrences = data(client)["occurrences"]
    assert [(o["parent_id"], o["child_id"], o["is_primary"]) for o in occurrences] == [(project["id"], child["id"], 1)]
    assert [(l["id"], l["source"], l["target"]) for l in data(client)["links"]] == [
        (link["id"], child["id"], other["id"])
    ]
    assert client.get("/api/trash").json() == []


def test_restore_skips_missing_parents_and_link_targets(client):
    project = create(client, text="設計", kind_task=2)
    child = create(client, text="ボルト", parent=project["id"])
    other = create(client, text="ナット")
    client.post("/api/links", json={"source": child["id"], "target": other["id"], "type": 0})

    child_trash = client.delete(f"/api/tasks/{child['id']}").json()["trash_id"]
    client.delete(f"/api/tasks/{project['id']}")
    client.delete(f"/api/tasks/{other['id']}")

    assert client.post(f"/api/trash/{child_trash}/restore").status_code == 200
    restored = {task["id"]: task for task in data(client)["tasks"]}
    assert restored[child["id"]]["parent"] == 0  # 親がもうない → 最上位
    assert data(client)["links"] == []
    assert data(client)["occurrences"] == []


def test_restore_keeps_surviving_child_under_its_new_primary_parent(client):
    first = create(client, text="製品A", kind_task=2)
    second = create(client, text="製品B", kind_task=2)
    shared = create(client, text="共通部品", parent=first["id"])
    client.post("/api/occurrences", json={"parent_id": second["id"], "child_id": shared["id"]})

    deleted = client.delete(f"/api/tasks/{first['id']}").json()
    assert deleted["reparented"] == [shared["id"]]

    client.post(f"/api/trash/{deleted['trash_id']}/restore")
    places = {(o["parent_id"], o["is_primary"]) for o in data(client)["occurrences"] if o["child_id"] == shared["id"]}
    # 戻した親の下にも置き直すが、主の親は削除のときに移った先のまま
    assert places == {(first["id"], 0), (second["id"], 1)}
    assert {task["id"]: task for task in data(client)["tasks"]}[shared["id"]]["parent"] == second["id"]


def test_deleted_step_comes_back_and_the_bridging_link_is_removed(client):
    template = client.post("/api/templates", json={"name": "図面", "steps": STEPS}).json()
    row = client.post(
        f"/api/templates/{template['id']}/instantiate", json={"text": "図面A", "start_date": "2024-01-02"}
    ).json()
    ids = {child["text"]: child["id"] for child in row["children"]}
    row_id = row["task"]["id"]
    before_links = {(l["source"], l["target"], l["label"]) for l in data(client)["links"]}

    change = client.delete(f"/api/process-rows/{row_id}/steps/{ids['サイン取']}").json()
    assert change["trash_id"] is not None
    assert {(l["source"], l["target"]) for l in data(client)["links"]} == {(ids["作成"], ids["出図"])}

    assert client.post(f"/api/trash/{change['trash_id']}/restore").status_code == 200
    assert {(l["source"], l["target"], l["label"]) for l in data(client)["links"]} == before_links
    steps = [o["child_id"] for o in sorted(data(client)["occurrences"], key=lambda o: o["sortorder"])]
    assert steps == [ids["作成"], ids["サイン取"], ids["出図"]]
    row_task = {task["id"]: task for task in data(client)["tasks"]}[row_id]
    assert row_task["kind_task"] == 4


def test_restoring_the_last_step_makes_the_row_a_process_row_again(client):
    parent = create(client, text="図面B")
    step = create(client, text="作成", parent=parent["id"], start_date="2024-01-03 00:00:00", end_date="2024-01-10 00:00:00")
    trash_id = client.delete(f"/api/tasks/{step['id']}").json()["trash_id"]
    assert {t["id"]: t for t in data(client)["tasks"]}[parent["id"]]["kind_task"] == 1

    client.post(f"/api/trash/{trash_id}/restore")
    restored_parent = {t["id"]: t for t in data(client)["tasks"]}[parent["id"]]
    assert restored_parent["kind_task"] == 4
    assert (restored_parent["start_date"], restored_parent["end_date"]) == ("2024-01-03 00:00:00", "2024-01-10 00:00:00")


def test_delete_without_trash_leaves_nothing_in_trash(client):
    task = create(client)
    response = client.delete(f"/api/tasks/{task['id']}", params={"trash": "false"}).json()
    assert response["trash_id"] is None
    assert client.get("/api/trash").json() == []


def test_restore_conflict_delete_entry_and_empty_trash(client):
    task = create(client, text="A")
    trash_id = client.delete(f"/api/tasks/{task['id']}").json()["trash_id"]
    client.post("/api/tasks", json={"id": task["id"], "text": "同じID", "start_date": "2024-01-02 00:00:00",
                                    "end_date": "2024-01-03 00:00:00"})
    response = client.post(f"/api/trash/{trash_id}/restore")
    assert response.status_code == 409
    assert len(client.get("/api/trash").json()) == 1  # 戻せなかったら、控えは残す

    assert client.delete(f"/api/trash/{trash_id}").status_code == 200
    assert client.post(f"/api/trash/{trash_id}/restore").status_code == 404

    for text in ("B", "C"):
        client.delete(f"/api/tasks/{create(client, text=text)['id']}")
    assert client.delete("/api/trash").json() == {"deleted_count": 2}
    assert client.get("/api/trash").json() == []


def test_trash_keeps_only_the_newest_entries(client, monkeypatch):
    monkeypatch.setattr(trash, "MAX_ENTRIES", 2)
    for text in ("A", "B", "C"):
        client.delete(f"/api/tasks/{create(client, text=text)['id']}")
    assert [entry["text"] for entry in client.get("/api/trash").json()] == ["C", "B"]


def test_trash_ids_are_not_reused_after_restore(client):
    first = client.delete(f"/api/tasks/{create(client, text='A')['id']}").json()["trash_id"]
    client.post(f"/api/trash/{first}/restore")
    second = client.delete(f"/api/tasks/{create(client, text='B')['id']}").json()["trash_id"]
    assert second > first
