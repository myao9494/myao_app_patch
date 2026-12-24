"""
工程行のテンプレートAPIのテスト。
- テンプレートの一覧・作成・変更・削除
- テンプレートから工程行・工程・工程同士のリンクをまとめて作る（日数は稼働日で数える）
- 今ある工程行からテンプレートを作る
2024-01-05 は金曜、2024-01-06/07 は土日。休日に 2024-01-08（月）を入れておく。
"""
import pytest

from services import calendar_files

# gap_label は前の工程との間に出す文字（前の工程 → この工程 のリンクの label になる）
DRAWING_STEPS = [
    {"text": "作成", "owner_id": 0, "duration": 3, "gap": 0, "gap_label": None},
    {"text": "サイン取", "owner_id": 20, "duration": 2, "gap": 1, "gap_label": "設計レビュー中"},
    {"text": "出図", "owner_id": 0, "duration": 1, "gap": 0, "gap_label": None},
]


@pytest.fixture(autouse=True)
def holidays():
    calendar_files.save_holidays(["2024-01-08"])


@pytest.fixture
def template(client) -> dict:
    response = client.post("/api/templates", json={"name": "図面", "steps": DRAWING_STEPS})
    assert response.status_code == 200, response.text
    return response.json()


def sequence(client) -> int:
    return client.get("/api/tasks/update-sequence").json()["sequence"]


def test_create_and_list_templates(client, template):
    assert template["name"] == "図面"
    assert template["steps"] == DRAWING_STEPS
    assert template["created_at"]

    client.post("/api/templates", json={"name": "依頼", "steps": [{"text": "回答待ち", "owner_id": 10}]})
    listed = client.get("/api/templates").json()
    assert [item["name"] for item in listed] == ["依頼", "図面"]
    assert listed[0]["steps"] == [{"text": "回答待ち", "owner_id": 10, "duration": 1, "gap": 0, "gap_label": None}]


def test_template_needs_name_and_valid_steps(client):
    assert client.post("/api/templates", json={"name": " ", "steps": DRAWING_STEPS}).status_code == 400
    assert client.post("/api/templates", json={"name": "空", "steps": []}).status_code == 422
    bad_duration = [{"text": "x", "duration": 0}]
    assert client.post("/api/templates", json={"name": "x", "steps": bad_duration}).status_code == 422
    bad_gap = [{"text": "x", "gap": -1}]
    assert client.post("/api/templates", json={"name": "x", "steps": bad_gap}).status_code == 422


def test_update_and_delete_template(client, template):
    response = client.put(f"/api/templates/{template['id']}", json={"name": "図面（改）"})
    assert response.json()["name"] == "図面（改）"
    assert response.json()["steps"] == DRAWING_STEPS

    new_steps = [{"text": "確認", "owner_id": 30, "duration": 2, "gap": 0, "gap_label": None}]
    response = client.put(f"/api/templates/{template['id']}", json={"steps": new_steps})
    assert response.json()["steps"] == new_steps

    assert client.delete(f"/api/templates/{template['id']}").status_code == 200
    assert client.get("/api/templates").json() == []
    assert client.delete(f"/api/templates/{template['id']}").status_code == 404
    assert client.put(f"/api/templates/{template['id']}", json={"name": "x"}).status_code == 404


def test_instantiate_creates_row_steps_and_links_in_workdays(client, template):
    before = sequence(client)

    response = client.post(
        f"/api/templates/{template['id']}/instantiate",
        json={"text": "図面A-001", "start_date": "2024-01-05"},
    )

    assert response.status_code == 200, response.text
    body = response.json()
    row = body["task"]
    assert row["text"] == "図面A-001"
    assert row["kind_task"] == 4
    assert row["parent"] == 0

    steps = body["children"]
    assert [task["progress"] for task in [row, *steps]] == [0.1] * 4  # 新しく作るものの初期値
    assert [(s["text"], s["owner_id"], s["parent"], s["sortorder"]) for s in steps] == [
        ("作成", 0, row["id"], 0),
        ("サイン取", 20, row["id"], 1),
        ("出図", 0, row["id"], 2),
    ]
    # 作成: 金(5)・火(9)・水(10) の3稼働日（土日と休日の月曜をとばす）
    assert (steps[0]["start_date"], steps[0]["end_date"]) == ("2024-01-05 00:00:00", "2024-01-11 00:00:00")
    # サイン取: 1稼働日空けて（木11をとばして）金(12)・月(15) の2稼働日
    assert (steps[1]["start_date"], steps[1]["end_date"]) == ("2024-01-12 00:00:00", "2024-01-16 00:00:00")
    # 出図: 続けて火(16) の1稼働日
    assert (steps[2]["start_date"], steps[2]["end_date"]) == ("2024-01-16 00:00:00", "2024-01-17 00:00:00")
    assert steps[0]["duration"] == 6  # duration 列は今までどおり休日を含む日数

    assert (row["start_date"], row["end_date"]) == ("2024-01-05 00:00:00", "2024-01-17 00:00:00")
    assert [(link["source"], link["target"], link["type"]) for link in body["links"]] == [
        (steps[0]["id"], steps[1]["id"], 0),
        (steps[1]["id"], steps[2]["id"], 0),
    ]

    # 1回の操作で更新シーケンスは1つだけ進む（自分の変更として再取得を省けるように）
    assert sequence(client) == before + 1
    all_data = client.get("/api/tasks").json()
    assert len(all_data["tasks"]) == 4
    assert len(all_data["links"]) == 2


def test_instantiate_starts_on_next_workday(client, template):
    body = client.post(
        f"/api/templates/{template['id']}/instantiate",
        json={"text": "週末に作る", "start_date": "2024-01-06 00:00:00"},
    ).json()
    assert body["children"][0]["start_date"] == "2024-01-09 00:00:00"


def test_instantiate_under_parent_and_position(client, template, create_task):
    project = create_task("製品X", kind_task=2)
    first = create_task("既存", parent=project["id"])

    body = client.post(
        f"/api/templates/{template['id']}/instantiate",
        json={"text": "図面", "start_date": "2024-01-05", "parent": project["id"], "sortorder": -1},
    ).json()

    assert body["task"]["parent"] == project["id"]
    assert body["task"]["sortorder"] == 0
    assert client.get(f"/api/tasks/{first['id']}").json()["sortorder"] == 1


def test_instantiate_errors(client, template):
    url = f"/api/templates/{template['id']}/instantiate"
    assert client.post(url, json={"text": "x", "start_date": "2024/01/05"}).status_code == 400
    assert client.post(url, json={"text": "x", "start_date": "2024-01-05", "parent": 999}).status_code == 404
    assert client.post("/api/templates/999/instantiate", json={"text": "x", "start_date": "2024-01-05"}).status_code == 404


def test_template_from_process_row_round_trips(client, template):
    row = client.post(
        f"/api/templates/{template['id']}/instantiate",
        json={"text": "図面A-001", "start_date": "2024-01-05"},
    ).json()["task"]

    response = client.post(f"/api/templates/from-task/{row['id']}", json={"name": "図面（写し）"})

    assert response.status_code == 200, response.text
    assert response.json()["name"] == "図面（写し）"
    assert response.json()["steps"] == DRAWING_STEPS


def test_template_from_task_uses_step_order_and_zero_gap_for_overlaps(client, create_task):
    row = create_task("並行あり", kind_task=4)
    create_task("後", parent=row["id"], sortorder=0,
                start_date="2024-01-09 00:00:00", end_date="2024-01-11 00:00:00", owner_id=10)
    create_task("先", parent=row["id"], sortorder=1,
                start_date="2024-01-05 00:00:00", end_date="2024-01-10 00:00:00")

    steps = client.post(f"/api/templates/from-task/{row['id']}", json={"name": "並行"}).json()["steps"]

    # 並び順どおり（日付順ではない）。前の工程と重なる工程の間隔は 0
    assert steps == [
        {"text": "後", "owner_id": 10, "duration": 2, "gap": 0, "gap_label": None},
        {"text": "先", "owner_id": 0, "duration": 2, "gap": 0, "gap_label": None},
    ]


def test_template_from_task_errors(client, create_task):
    plain = create_task("普通のタスク")
    empty_row = create_task("工程なし", kind_task=4)

    assert client.post(f"/api/templates/from-task/{plain['id']}", json={"name": "x"}).status_code == 400
    assert client.post(f"/api/templates/from-task/{empty_row['id']}", json={"name": "x"}).status_code == 400
    assert client.post("/api/templates/from-task/999", json={"name": "x"}).status_code == 404
    assert client.post(f"/api/templates/from-task/{empty_row['id']}", json={"name": " "}).status_code == 400


def test_broken_holiday_file_is_reported(client, template):
    calendar_files.HOLIDAYS_FILE_PATH.write_text("not-a-date\n", encoding="utf-8")

    response = client.post(
        f"/api/templates/{template['id']}/instantiate",
        json={"text": "x", "start_date": "2024-01-05"},
    )

    assert response.status_code == 400
    assert "休日" in response.json()["detail"]


def test_instantiate_puts_gap_labels_on_links_between_steps(client, template):
    created = client.post(
        f"/api/templates/{template['id']}/instantiate",
        json={"text": "図面A-002", "start_date": "2024-01-05"},
    ).json()
    names = {child["id"]: child["text"] for child in created["children"]}

    labels = {(names[link["source"]], names[link["target"]]): link["label"] for link in created["links"]}

    assert labels == {("作成", "サイン取"): "設計レビュー中", ("サイン取", "出図"): None}
