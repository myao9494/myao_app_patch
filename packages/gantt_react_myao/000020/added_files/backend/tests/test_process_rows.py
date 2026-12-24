"""
工程行の操作APIのテスト（工程の移動・期間変更、工程行の移動、工程の挿入・削除）。

テンプレートから「作成(3) → サイン取(2) → 出図(1)」（稼働日数）の工程行を 2024-01-02（火）から作る。
2024-01-06/07 は土日、2024-01-08（月）は休日にしておく。
- 作成   01-02 〜 01-05（終了日は最終日の翌日）
- サイン取 01-05 〜 01-10（01-05 と 01-09 の2稼働日）
- 出図   01-10 〜 01-11
"""
import pytest

from services import calendar_files

STEPS = [
    {"text": "作成", "owner_id": 0, "duration": 3, "gap": 0},
    {"text": "サイン取", "owner_id": 20, "duration": 2, "gap": 0},
    {"text": "出図", "owner_id": 0, "duration": 1, "gap": 0},
]


@pytest.fixture(autouse=True)
def holidays():
    calendar_files.save_holidays(["2024-01-08"])


@pytest.fixture
def row(client) -> dict:
    template = client.post("/api/templates", json={"name": "図面", "steps": STEPS}).json()
    response = client.post(
        f"/api/templates/{template['id']}/instantiate",
        json={"text": "図面A", "start_date": "2024-01-02"},
    )
    assert response.status_code == 200, response.text
    return response.json()


def sequence(client) -> int:
    return client.get("/api/tasks/update-sequence").json()["sequence"]


def periods(result: dict) -> dict[str, tuple[str, str]]:
    """結果の工程行・工程の期間（日付だけ）を名前ごとに返す。"""
    return {task["text"]: (task["start_date"][:10], task["end_date"][:10]) for task in result["tasks"]}


def step_id(row: dict, text: str) -> int:
    return next(child["id"] for child in row["children"] if child["text"] == text)


def link_pairs(client) -> set[tuple[int, int]]:
    return {(link["source"], link["target"]) for link in client.get("/api/tasks").json()["links"]}


# --- 工程の移動・期間変更 ---

def test_extending_a_step_pushes_linked_successors_by_workdays(client, row):
    before = sequence(client)
    response = client.put(
        f"/api/process-rows/{row['task']['id']}/steps/{step_id(row, '作成')}/schedule",
        json={"start_date": "2024-01-02 00:00:00", "end_date": "2024-01-09 00:00:00"},
    )

    assert response.status_code == 200, response.text
    # サイン取は 01-09 から2稼働日、出図はその後ろへ。工程行の期間も合わせる
    assert periods(response.json()) == {
        "図面A": ("2024-01-02", "2024-01-12"),
        "作成": ("2024-01-02", "2024-01-09"),
        "サイン取": ("2024-01-09", "2024-01-11"),
        "出図": ("2024-01-11", "2024-01-12"),
    }
    assert [task["text"] for task in response.json()["tasks"]] == ["図面A", "作成", "サイン取", "出図"]
    assert sequence(client) == before + 1


def test_moving_a_step_earlier_does_not_pull_successors(client, row):
    response = client.put(
        f"/api/process-rows/{row['task']['id']}/steps/{step_id(row, '出図')}/schedule",
        json={"start_date": "2024-01-15 00:00:00", "end_date": "2024-01-16 00:00:00"},
    )
    assert periods(response.json())["出図"] == ("2024-01-15", "2024-01-16")

    response = client.put(
        f"/api/process-rows/{row['task']['id']}/steps/{step_id(row, '作成')}/schedule",
        json={"start_date": "2024-01-01 00:00:00", "end_date": "2024-01-03 00:00:00"},
    )

    result = periods(response.json())
    assert result["サイン取"] == ("2024-01-05", "2024-01-10")
    assert result["出図"] == ("2024-01-15", "2024-01-16")
    assert result["図面A"] == ("2024-01-01", "2024-01-16")


def test_schedule_validates_the_request(client, row):
    row_id = row["task"]["id"]
    sign_id = step_id(row, "サイン取")
    period = {"start_date": "2024-01-02 00:00:00", "end_date": "2024-01-03 00:00:00"}

    assert client.put(f"/api/process-rows/{row_id}/steps/9999/schedule", json=period).status_code == 404
    assert client.put(f"/api/process-rows/{sign_id}/steps/{sign_id}/schedule", json=period).status_code == 404
    reversed_period = {"start_date": "2024-01-03 00:00:00", "end_date": "2024-01-03 00:00:00"}
    assert client.put(f"/api/process-rows/{row_id}/steps/{sign_id}/schedule", json=reversed_period).status_code == 400
    bad_date = {"start_date": "1/2", "end_date": "2024-01-03 00:00:00"}
    assert client.put(f"/api/process-rows/{row_id}/steps/{sign_id}/schedule", json=bad_date).status_code == 400


def test_link_cycles_do_not_loop_forever(client, row):
    # 出図 → 作成 のリンクを足して循環させても、ずらしは止まる
    client.post("/api/links", json={"source": step_id(row, "出図"), "target": step_id(row, "作成"), "type": 0})

    response = client.put(
        f"/api/process-rows/{row['task']['id']}/steps/{step_id(row, '作成')}/schedule",
        json={"start_date": "2024-01-02 00:00:00", "end_date": "2024-01-09 00:00:00"},
    )

    assert response.status_code == 200


def test_step_placed_under_the_row_as_another_parent_can_be_scheduled(client, row):
    project = client.post("/api/tasks", json={
        "text": "共通", "start_date": "2024-01-02 00:00:00", "end_date": "2024-01-03 00:00:00", "kind_task": 2,
    }).json()
    shared = client.post("/api/tasks", json={
        "text": "関連部署", "start_date": "2024-01-11 00:00:00", "end_date": "2024-01-12 00:00:00", "parent": project["id"],
    }).json()
    client.post("/api/occurrences", json={"parent_id": row["task"]["id"], "child_id": shared["id"]})

    response = client.put(
        f"/api/process-rows/{row['task']['id']}/steps/{shared['id']}/schedule",
        json={"start_date": "2024-01-12 00:00:00", "end_date": "2024-01-15 00:00:00"},
    )

    assert response.status_code == 200, response.text
    # 工程行の工程として返し、工程行の期間も合わせる
    assert [task["text"] for task in response.json()["tasks"]] == ["図面A", "作成", "サイン取", "出図", "関連部署"]
    assert periods(response.json())["図面A"] == ("2024-01-02", "2024-01-15")


# --- 工程行の移動 ---

def test_shift_moves_unfinished_steps_by_calendar_days(client, row):
    response = client.post(f"/api/process-rows/{row['task']['id']}/shift", json={"days": 7})

    assert periods(response.json()) == {
        "図面A": ("2024-01-09", "2024-01-18"),
        "作成": ("2024-01-09", "2024-01-12"),
        "サイン取": ("2024-01-12", "2024-01-17"),
        "出図": ("2024-01-17", "2024-01-18"),
    }


def test_shift_leaves_done_steps_where_they_are(client, row):
    client.put(f"/api/tasks/{step_id(row, '作成')}", json={"progress": 1})

    response = client.post(f"/api/process-rows/{row['task']['id']}/shift", json={"days": 7})

    # 完了した「作成」は動かさず、未完了の工程だけを動かす（工程行の期間は工程に合わせる）
    assert periods(response.json()) == {
        "図面A": ("2024-01-02", "2024-01-18"),
        "作成": ("2024-01-02", "2024-01-05"),
        "サイン取": ("2024-01-12", "2024-01-17"),
        "出図": ("2024-01-17", "2024-01-18"),
    }


def test_shift_moves_every_step_when_all_are_done(client, row):
    for name in ("作成", "サイン取", "出図"):
        client.put(f"/api/tasks/{step_id(row, name)}", json={"progress": 1})

    response = client.post(f"/api/process-rows/{row['task']['id']}/shift", json={"days": 7})

    assert periods(response.json())["作成"] == ("2024-01-09", "2024-01-12")
    assert periods(response.json())["出図"] == ("2024-01-17", "2024-01-18")


def test_shift_moves_the_row_itself_when_it_has_no_steps(client):
    created = client.post("/api/tasks", json={
        "text": "空の工程行", "start_date": "2024-01-02 00:00:00", "end_date": "2024-01-03 00:00:00", "kind_task": 4,
    }).json()

    response = client.post(f"/api/process-rows/{created['id']}/shift", json={"days": -1})

    assert periods(response.json()) == {"空の工程行": ("2024-01-01", "2024-01-02")}


def test_process_row_api_rejects_projects_and_milestones(client):
    # 工程を足せるのはタスクと工程行だけ（プロジェクトの子は行として出す）
    for kind in (2, 3):
        task = client.post("/api/tasks", json={
            "text": "プロジェクト", "kind_task": kind,
            "start_date": "2024-01-02 00:00:00", "end_date": "2024-01-03 00:00:00",
        }).json()
        assert client.post(f"/api/process-rows/{task['id']}/steps", json={"text": "工程"}).status_code == 404


def test_adding_a_step_to_a_task_makes_it_a_process_row_and_removing_it_makes_it_a_task(client):
    task = client.post("/api/tasks", json={
        "text": "ふつうのタスク", "start_date": "2024-01-02 00:00:00", "end_date": "2024-01-03 00:00:00",
    }).json()
    assert task["kind_task"] == 1

    change = client.post(f"/api/process-rows/{task['id']}/steps", json={"text": "作成", "duration": 2}).json()
    row = next(item for item in change["tasks"] if item["id"] == task["id"])
    step = next(item for item in change["tasks"] if item["id"] != task["id"])
    assert row["kind_task"] == 4

    change = client.delete(f"/api/process-rows/{task['id']}/steps/{step['id']}").json()
    row = next(item for item in change["tasks"] if item["id"] == task["id"])
    assert row["kind_task"] == 1


def test_moving_a_task_under_a_task_makes_the_parent_a_process_row(client):
    def create(text):
        return client.post("/api/tasks", json={
            "text": text, "start_date": "2024-01-02 00:00:00", "end_date": "2024-01-03 00:00:00",
        }).json()

    parent = create("親になるタスク")
    child = create("子にするタスク")
    response = client.post("/api/occurrences/move", json={
        "items": [{"child_id": child["id"], "from_parent_id": 0}], "to_parent_id": parent["id"], "before_child_id": None,
    })
    assert response.status_code == 200
    kinds = {task["id"]: task["kind_task"] for task in client.get("/api/tasks").json()["tasks"]}
    assert kinds[parent["id"]] == 4

    # 子を最上位へ戻すと、タスクに戻る
    client.post("/api/occurrences/move", json={
        "items": [{"child_id": child["id"], "from_parent_id": parent["id"]}], "to_parent_id": 0, "before_child_id": None,
    })
    kinds = {task["id"]: task["kind_task"] for task in client.get("/api/tasks").json()["tasks"]}
    assert kinds[parent["id"]] == 1


# --- 工程の挿入 ---

def test_insert_with_gap_starts_after_workdays_and_names_the_gap(client, row):
    # 作成（1/2〜1/4）の後ろに、3稼働日あけて「修正」を入れ、その間を「サイン取り」にする。
    # 1/5（金）から 土日と休日の 1/8（月）を除いて 3稼働日飛ばすと 1/11（木）
    row_id = row["task"]["id"]
    create_id = step_id(row, "作成")

    result = client.post(
        f"/api/process-rows/{row_id}/steps",
        json={"after_step_id": create_id, "text": "修正", "duration": 1, "gap": 3, "gap_label": " サイン取り "},
    ).json()

    assert periods(result)["修正"] == ("2024-01-11", "2024-01-12")
    new_id = next(task["id"] for task in result["tasks"] if task["text"] == "修正")
    labels = {(link["source"], link["target"]): link["label"] for link in client.get("/api/links").json()}
    assert labels[(create_id, new_id)] == "サイン取り"


def test_insert_after_a_step_relinks_and_pushes_successors(client, row):
    row_id = row["task"]["id"]
    create_id, sign_id, release_id = (step_id(row, text) for text in ("作成", "サイン取", "出図"))
    before = sequence(client)

    response = client.post(
        f"/api/process-rows/{row_id}/steps",
        json={"after_step_id": create_id, "text": "上司チェック", "owner_id": 10, "duration": 1},
    )

    assert response.status_code == 200, response.text
    result = response.json()
    assert [task["text"] for task in result["tasks"]] == ["図面A", "作成", "上司チェック", "サイン取", "出図"]
    assert periods(result) == {
        "図面A": ("2024-01-02", "2024-01-12"),
        "作成": ("2024-01-02", "2024-01-05"),
        "上司チェック": ("2024-01-05", "2024-01-06"),
        "サイン取": ("2024-01-09", "2024-01-11"),
        "出図": ("2024-01-11", "2024-01-12"),
    }
    new_step = result["tasks"][2]
    assert new_step["owner_id"] == 10 and new_step["parent"] == row_id
    assert link_pairs(client) == {(create_id, new_step["id"]), (new_step["id"], sign_id), (sign_id, release_id)}
    assert {(link["source"], link["target"]) for link in result["links"]} == {
        (create_id, new_step["id"]), (new_step["id"], sign_id),
    }
    assert sequence(client) == before + 1
    # 新しい工程にも主の親子の関係を作る
    occurrences = client.get("/api/occurrences").json()
    assert any(item["child_id"] == new_step["id"] and item["parent_id"] == row_id for item in occurrences)


def test_insert_without_after_appends_to_the_end(client, row):
    release_id = step_id(row, "出図")

    result = client.post(
        f"/api/process-rows/{row['task']['id']}/steps", json={"text": "手直し", "duration": 2},
    ).json()

    assert [task["text"] for task in result["tasks"]][-1] == "手直し"
    assert result["tasks"][-1]["progress"] == 0.1
    assert periods(result)["手直し"] == ("2024-01-11", "2024-01-13")
    assert (release_id, result["tasks"][-1]["id"]) in link_pairs(client)


def test_insert_into_an_empty_row_starts_at_the_row_start(client):
    created = client.post("/api/tasks", json={
        "text": "空の工程行", "start_date": "2024-01-06 00:00:00", "end_date": "2024-01-07 00:00:00", "kind_task": 4,
    }).json()

    result = client.post(f"/api/process-rows/{created['id']}/steps", json={"text": "最初"}).json()

    # 土曜からなので、次の稼働日（01-09）から。工程行の期間も合わせる
    assert periods(result) == {"空の工程行": ("2024-01-09", "2024-01-10"), "最初": ("2024-01-09", "2024-01-10")}
    assert result["links"] == []


# --- 工程の削除 ---

def test_delete_step_relinks_neighbours_without_moving_dates(client, row):
    row_id = row["task"]["id"]
    create_id, sign_id, release_id = (step_id(row, text) for text in ("作成", "サイン取", "出図"))
    before = sequence(client)

    response = client.delete(f"/api/process-rows/{row_id}/steps/{sign_id}")

    assert response.status_code == 200, response.text
    result = response.json()
    assert [task["text"] for task in result["tasks"]] == ["図面A", "作成", "出図"]
    assert periods(result)["出図"] == ("2024-01-10", "2024-01-11")
    assert result["deleted_task_ids"] == [sign_id]
    assert len(result["deleted_link_ids"]) == 2
    assert link_pairs(client) == {(create_id, release_id)}
    assert sequence(client) == before + 1
    assert client.get(f"/api/tasks/{sign_id}").status_code == 404


def test_delete_first_step_shrinks_the_row(client, row):
    result = client.delete(f"/api/process-rows/{row['task']['id']}/steps/{step_id(row, '作成')}").json()

    assert periods(result)["図面A"] == ("2024-01-05", "2024-01-11")
    assert result["links"] == []


# --- 工程の順番の変更 ---

def reorder(client, row: dict, texts: list[str]):
    return client.put(
        f"/api/process-rows/{row['task']['id']}/steps/order",
        json={"step_ids": [step_id(row, text) for text in texts]},
    )


def test_reorder_relinks_neighbours_and_relays_dates_keeping_workdays(client, row):
    create_id, sign_id, release_id = (step_id(row, text) for text in ("作成", "サイン取", "出図"))
    before = sequence(client)

    response = reorder(client, row, ["サイン取", "作成", "出図"])

    assert response.status_code == 200, response.text
    result = response.json()
    assert [task["text"] for task in result["tasks"]] == ["図面A", "サイン取", "作成", "出図"]
    # サイン取（2稼働日）を最初の開始日から、作成（3稼働日。土日と休日の 1/8 を除く）、出図（1稼働日）の順
    assert periods(result) == {
        "図面A": ("2024-01-02", "2024-01-11"),
        "サイン取": ("2024-01-02", "2024-01-04"),
        "作成": ("2024-01-04", "2024-01-10"),
        "出図": ("2024-01-10", "2024-01-11"),
    }
    assert link_pairs(client) == {(sign_id, create_id), (create_id, release_id)}
    assert sequence(client) == before + 1
    # 今の担当は、新しい順で完了していない最初の工程（サイン取 = オーナー 20）
    assert client.get(f"/api/tasks/{sign_id}").json()["sortorder"] == 0


def test_reorder_back_restores_the_original_schedule(client, row):
    original = periods({"tasks": client.get("/api/tasks").json()["tasks"]})
    reorder(client, row, ["サイン取", "作成", "出図"])

    result = reorder(client, row, ["作成", "サイン取", "出図"]).json()

    for text in ("作成", "サイン取", "出図"):
        assert periods(result)[text] == original[text]


def test_reorder_keeps_steps_before_the_first_change_and_moves_gap_labels_with_the_step(client, row):
    row_id = row["task"]["id"]
    create_id, sign_id, release_id = (step_id(row, text) for text in ("作成", "サイン取", "出図"))
    client.post(
        f"/api/process-rows/{row_id}/steps",
        json={"after_step_id": sign_id, "text": "確認", "duration": 1, "gap": 1, "gap_label": "待ち"},
    )
    current = client.get("/api/tasks").json()["tasks"]
    check_id = next(task["id"] for task in current if task["text"] == "確認")
    row = {**row, "children": [*row["children"], {"id": check_id, "text": "確認"}]}

    result = reorder(client, row, ["作成", "確認", "サイン取", "出図"]).json()

    # 作成はそのまま。確認は 1稼働日の間（待ち）を空けて作成の後ろへ
    assert periods(result)["作成"] == ("2024-01-02", "2024-01-05")
    assert periods(result)["確認"] == ("2024-01-09", "2024-01-10")
    labels = {(link["source"], link["target"]): link["label"] for link in client.get("/api/links").json()}
    assert labels[(create_id, check_id)] == "待ち"
    assert (check_id, sign_id) in labels and (sign_id, release_id) in labels


def test_reorder_rejects_lists_that_are_not_the_row_steps(client, row):
    row_id = row["task"]["id"]
    for step_ids in ([step_id(row, "作成")], [step_id(row, "作成")] * 3, [step_id(row, "作成"), step_id(row, "出図"), 9999]):
        response = client.put(f"/api/process-rows/{row_id}/steps/order", json={"step_ids": step_ids})
        assert response.status_code == 400
