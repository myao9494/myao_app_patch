"""
オカレンス（親子の関係・複数の親）のテスト。
- tasks.parent（主の親）を書き換える処理のたびに、主のオカレンスが合うこと（作成・更新・並べ替え・複製・起動時の移行）
- 別の親にも追加・番号とメモ・この親から外す
- タスクの削除: ほかに親が残る子孫は消さない
"""
from sqlalchemy import create_engine, text

import database
from models import Task as TaskModel
from models import TaskOccurrence as OccurrenceModel


def occurrences_of(client) -> list[tuple[int, int, int, bool]]:
    """(parent_id, child_id, sortorder, is_primary) の一覧。"""
    data = client.get("/api/tasks").json()["occurrences"]
    return sorted((o["parent_id"], o["child_id"], o["sortorder"], o["is_primary"]) for o in data)


def add_parent(client, parent_id: int, child_id: int, **fields) -> dict:
    response = client.post("/api/occurrences", json={"parent_id": parent_id, "child_id": child_id, **fields})
    assert response.status_code == 200, response.text
    return response.json()


def get_task(client, task_id: int) -> dict:
    return client.get(f"/api/tasks/{task_id}").json()


# --- 主のオカレンスと tasks.parent ---

def test_creating_child_creates_primary_occurrence(client, create_task):
    project = create_task("P", kind_task=2)
    top = create_task("Top")
    child = create_task("C", parent=project["id"])

    assert occurrences_of(client) == [(project["id"], child["id"], 0, True)]
    assert top["parent"] == 0


def test_moving_task_moves_primary_occurrence(client, create_task):
    a = create_task("A", kind_task=2)
    b = create_task("B", kind_task=2)
    child = create_task("C", parent=a["id"])

    client.put(f"/api/tasks/{child['id']}", json={"parent": b["id"], "sortorder": 3})
    assert occurrences_of(client) == [(b["id"], child["id"], 3, True)]

    client.put(f"/api/tasks/{child['id']}", json={"parent": 0})
    assert occurrences_of(client) == []


def test_init_db_migrates_existing_parents(tmp_path, monkeypatch, client):
    engine = create_engine(f"sqlite:///{(tmp_path / 'existing.db').as_posix()}")
    database.Base.metadata.create_all(bind=engine, tables=[TaskModel.__table__])
    with engine.begin() as connection:
        connection.execute(text(
            "INSERT INTO tasks (id, text, start_date, end_date, parent, sortorder) VALUES "
            "(1, 'P', 's', 'e', 0, 0), (2, 'C1', 's', 'e', 1, 5), (3, 'C2', 's', 'e', 1, 6)"
        ))
    monkeypatch.setattr(database, "engine", engine)

    database.init_db()
    database.init_db()  # 2回目は何も増やさない

    with engine.connect() as connection:
        rows = connection.execute(text(
            "SELECT parent_id, child_id, sortorder, is_primary FROM task_occurrences ORDER BY child_id"
        )).all()
    assert rows == [(1, 2, 5, 1), (1, 3, 6, 1)]
    engine.dispose()


def test_sync_all_skips_tasks_whose_parent_is_missing(db):
    from services import occurrences

    db.add(TaskModel(id=1, text="迷子", start_date="s", end_date="e", parent=999))
    db.commit()
    occurrences.sync_all(db)
    db.commit()

    assert db.query(OccurrenceModel).count() == 0


# --- 別の親にも追加 ---

def test_add_second_parent_keeps_primary(client, create_task):
    a = create_task("A", kind_task=2)
    b = create_task("B", kind_task=2)
    create_task("B の既存の子", parent=b["id"])
    child = create_task("共有のレビュー", parent=a["id"])

    occurrence = add_parent(client, b["id"], child["id"], find_no=" 10 ", note="Bから見たメモ")

    assert occurrence["is_primary"] is False
    assert occurrence["sortorder"] == 1  # 省略時は B の末尾
    assert (occurrence["find_no"], occurrence["note"]) == ("10", "Bから見たメモ")
    assert get_task(client, child["id"])["parent"] == a["id"]  # 主の親は変わらない


def test_adding_parent_to_top_level_task_makes_it_primary(client, create_task):
    a = create_task("A", kind_task=2)
    top = create_task("Top")

    occurrence = add_parent(client, a["id"], top["id"])

    assert occurrence["is_primary"] is True
    assert get_task(client, top["id"])["parent"] == a["id"]


def test_add_parent_errors(client, create_task):
    a = create_task("A", kind_task=2)
    child = create_task("C", parent=a["id"])
    grandchild = create_task("G", parent=child["id"])

    def post(parent_id, child_id):
        return client.post("/api/occurrences", json={"parent_id": parent_id, "child_id": child_id})

    assert post(a["id"], child["id"]).status_code == 409  # すでにこの親の下
    assert post(child["id"], child["id"]).status_code == 400  # 自分自身の下
    assert post(grandchild["id"], a["id"]).status_code == 400  # 循環（A の子孫の下に A）
    assert post(999, child["id"]).status_code == 404
    assert post(a["id"], 999).status_code == 404


def test_update_find_no_and_note(client, create_task):
    a = create_task("A", kind_task=2)
    child = create_task("C", parent=a["id"])
    occurrence_id = client.get("/api/occurrences").json()[0]["id"]

    response = client.put(f"/api/occurrences/{occurrence_id}", json={"find_no": "20", "note": "メモ"})
    assert (response.json()["find_no"], response.json()["note"]) == ("20", "メモ")

    response = client.put(f"/api/occurrences/{occurrence_id}", json={"note": ""})
    assert (response.json()["find_no"], response.json()["note"]) == ("20", None)
    assert client.put("/api/occurrences/999", json={"note": "x"}).status_code == 404
    assert child["parent"] == a["id"]


def test_occurrence_changes_advance_update_sequence_once(client, create_task):
    a = create_task("A", kind_task=2)
    b = create_task("B", kind_task=2)
    child = create_task("C", parent=a["id"])
    before = client.get("/api/tasks/update-sequence").json()["sequence"]

    add_parent(client, b["id"], child["id"])

    assert client.get("/api/tasks/update-sequence").json()["sequence"] == before + 1


# --- この親から外す ---

def test_remove_secondary_occurrence_keeps_task(client, create_task):
    a = create_task("A", kind_task=2)
    b = create_task("B", kind_task=2)
    child = create_task("C", parent=a["id"])
    secondary = add_parent(client, b["id"], child["id"])

    response = client.delete(f"/api/occurrences/{secondary['id']}")

    assert response.status_code == 200
    assert response.json()["task"]["parent"] == a["id"]
    assert occurrences_of(client) == [(a["id"], child["id"], 0, True)]


def test_remove_primary_occurrence_moves_task_to_remaining_parent(client, create_task):
    a = create_task("A", kind_task=2)
    b = create_task("B", kind_task=2)
    child = create_task("C", parent=a["id"])
    secondary = add_parent(client, b["id"], child["id"])
    primary_id = next(o["id"] for o in client.get("/api/occurrences").json() if o["is_primary"])

    response = client.delete(f"/api/occurrences/{primary_id}")

    assert response.json()["task"]["parent"] == b["id"]
    assert occurrences_of(client) == [(b["id"], child["id"], secondary["sortorder"], True)]


def test_remove_last_occurrence_moves_task_to_top_level_end(client, create_task):
    a = create_task("A", kind_task=2)
    child = create_task("C", parent=a["id"])
    occurrence_id = client.get("/api/occurrences").json()[0]["id"]

    task = client.delete(f"/api/occurrences/{occurrence_id}").json()["task"]

    assert task["parent"] == 0
    assert task["sortorder"] == 1  # 最上位の A（0）の後ろ
    assert occurrences_of(client) == []
    assert client.delete(f"/api/occurrences/{occurrence_id}").status_code == 404
    assert child["id"] == task["id"]


# --- タスクの削除 ---

def test_delete_keeps_descendants_that_have_another_parent(client, create_task):
    a = create_task("A", kind_task=2)
    b = create_task("B", kind_task=2)
    shared = create_task("共有", parent=a["id"])
    only_a = create_task("Aだけ", parent=a["id"])
    under_shared = create_task("共有の子", parent=shared["id"])
    add_parent(client, b["id"], shared["id"])

    response = client.delete(f"/api/tasks/{a['id']}")

    body = response.json()
    assert body["deleted_children"] == [only_a["id"]]
    assert body["reparented"] == [shared["id"]]
    remaining = {task["id"]: task for task in client.get("/api/tasks").json()["tasks"]}
    assert set(remaining) == {b["id"], shared["id"], under_shared["id"]}
    assert remaining[shared["id"]]["parent"] == b["id"]  # 主の親が消えたので B の下へ
    assert occurrences_of(client) == [
        (b["id"], shared["id"], 0, True),
        (shared["id"], under_shared["id"], 0, True),
    ]


def test_delete_removes_child_whose_parents_are_all_deleted(client, create_task):
    """部分木の中の2つの親の下にある子は、両方の親と一緒に消える。"""
    root = create_task("Root", kind_task=2)
    left = create_task("L", parent=root["id"])
    right = create_task("R", parent=root["id"])
    diamond = create_task("D", parent=left["id"])
    add_parent(client, right["id"], diamond["id"])

    body = client.delete(f"/api/tasks/{root['id']}").json()

    assert sorted(body["deleted_children"]) == sorted([left["id"], right["id"], diamond["id"]])
    assert body["reparented"] == []
    assert client.get("/api/tasks").json() == {"tasks": [], "links": [], "occurrences": [], "redmine_issues": []}


# --- 複製 ---

def test_clone_copies_occurrence_info_and_shared_children_once(client, create_task, db):
    root = create_task("Root", kind_task=2)
    left = create_task("L", parent=root["id"])
    right = create_task("R", parent=root["id"])
    diamond = create_task("D", parent=left["id"])
    add_parent(client, right["id"], diamond["id"], find_no="30", note="Rから見たメモ")

    cloned = client.post(f"/api/tasks/{root['id']}/clone").json()

    tasks = client.get("/api/tasks").json()["tasks"]
    assert len(tasks) == 8  # 4つのタスクがそれぞれ1回ずつ複製される
    occ = {(o.parent_id, o.child_id): o for o in db.query(OccurrenceModel).all()}
    cloned_children = [child for (parent, child) in occ if parent == cloned["id"]]
    assert len(cloned_children) == 2
    cloned_diamonds = {child for (parent, child) in occ if parent in cloned_children}
    assert len(cloned_diamonds) == 1  # 共有の子は1つだけ複製され、2つの親の下に置かれる
    copied = [o for o in occ.values() if o.child_id in cloned_diamonds and o.find_no == "30"]
    assert len(copied) == 1 and copied[0].note == "Rから見たメモ"


def test_template_instantiate_creates_primary_occurrences(client, create_task):
    project = create_task("P", kind_task=2)
    template = client.post("/api/templates", json={"name": "t", "steps": [{"text": "a"}, {"text": "b"}]}).json()

    body = client.post(
        f"/api/templates/{template['id']}/instantiate",
        json={"text": "row", "start_date": "2024-01-05", "parent": project["id"]},
    ).json()

    row_id = body["task"]["id"]
    steps = [step["id"] for step in body["children"]]
    assert occurrences_of(client) == [
        (project["id"], row_id, 0, True),
        (row_id, steps[0], 0, True),
        (row_id, steps[1], 1, True),
    ]


def test_new_child_goes_after_secondary_siblings(client, create_task):
    a = create_task("A", kind_task=2)
    b = create_task("B", kind_task=2)
    other = create_task("Other")
    add_parent(client, a["id"], other["id"])  # other は最上位にあったので、A が主の親になる
    shared = create_task("Shared", parent=b["id"])
    add_parent(client, a["id"], shared["id"])  # A の下（2番目）

    created = create_task("New", parent=a["id"])

    assert created["sortorder"] == 2


# --- 場所の移動（行のドラッグ） ---

def move(client, items, to_parent_id=0, before_child_id=None):
    return client.post("/api/occurrences/move", json={
        "items": [{"child_id": child, "from_parent_id": parent} for child, parent in items],
        "to_parent_id": to_parent_id,
        "before_child_id": before_child_id,
    })


def children_order(client, parent_id: int) -> list[int]:
    """親の下の子の並び（最上位は tasks.parent = 0 のタスク）。"""
    if parent_id == 0:
        tasks = [task for task in client.get("/api/tasks").json()["tasks"] if task["parent"] == 0]
        return [task["id"] for task in sorted(tasks, key=lambda task: (task["sortorder"], task["id"]))]
    data = client.get("/api/occurrences").json()
    rows = sorted((o for o in data if o["parent_id"] == parent_id), key=lambda o: (o["sortorder"], o["id"]))
    return [o["child_id"] for o in rows]


def test_move_reorders_within_the_same_parent(client, create_task):
    a = create_task("A", kind_task=2)
    c1, c2, c3 = (create_task(name, parent=a["id"]) for name in ("1", "2", "3"))
    sequence = client.get("/api/tasks/update-sequence").json()["sequence"]

    response = move(client, [(c3["id"], a["id"])], a["id"], before_child_id=c1["id"])

    assert response.status_code == 200, response.text
    assert children_order(client, a["id"]) == [c3["id"], c1["id"], c2["id"]]
    assert get_task(client, c3["id"])["sortorder"] == 0  # 主の親の並び順も合わせる
    assert client.get("/api/tasks/update-sequence").json()["sequence"] == sequence + 1


def test_move_primary_place_moves_tasks_parent(client, create_task):
    a = create_task("A", kind_task=2)
    b = create_task("B", kind_task=2)
    child = create_task("C", parent=a["id"])
    other = create_task("D", parent=b["id"])

    move(client, [(child["id"], a["id"])], b["id"])

    assert get_task(client, child["id"])["parent"] == b["id"]
    assert children_order(client, b["id"]) == [other["id"], child["id"]]
    assert occurrences_of(client) == sorted([(b["id"], other["id"], 0, True), (b["id"], child["id"], 1, True)])


def test_move_secondary_place_keeps_primary_parent(client, create_task):
    a = create_task("A", kind_task=2)
    b = create_task("B", kind_task=2)
    c = create_task("C", kind_task=2)
    child = create_task("X", parent=a["id"])
    add_parent(client, b["id"], child["id"], find_no="7")

    move(client, [(child["id"], b["id"])], c["id"])

    assert get_task(client, child["id"])["parent"] == a["id"]
    moved = next(o for o in client.get("/api/occurrences").json() if o["parent_id"] == c["id"])
    assert moved["child_id"] == child["id"] and moved["find_no"] == "7" and not moved["is_primary"]


def test_move_between_top_level_and_parent(client, create_task):
    a = create_task("A", kind_task=2)
    top = create_task("T")

    move(client, [(top["id"], 0)], a["id"])
    assert get_task(client, top["id"])["parent"] == a["id"]
    assert occurrences_of(client) == [(a["id"], top["id"], 0, True)]

    move(client, [(top["id"], a["id"])], 0, before_child_id=a["id"])
    assert get_task(client, top["id"])["parent"] == 0
    assert occurrences_of(client) == []
    assert children_order(client, 0) == [top["id"], a["id"]]


def test_move_several_places_keeps_their_order(client, create_task):
    a = create_task("A", kind_task=2)
    b = create_task("B", kind_task=2)
    c1, c2 = (create_task(name, parent=a["id"]) for name in ("1", "2"))
    d = create_task("D", parent=b["id"])

    move(client, [(c2["id"], a["id"]), (c1["id"], a["id"])], b["id"], before_child_id=d["id"])

    assert children_order(client, b["id"]) == [c2["id"], c1["id"], d["id"]]
    assert children_order(client, a["id"]) == []


def test_move_errors(client, create_task):
    a = create_task("A", kind_task=2)
    b = create_task("B", kind_task=2)
    child = create_task("C", parent=a["id"])
    add_parent(client, b["id"], child["id"])
    grandchild = create_task("G", parent=child["id"])

    # ほかの親もあるタスクは最上位へ移せない
    assert move(client, [(child["id"], a["id"])], 0).status_code == 400
    # 移す先にすでにある
    assert move(client, [(child["id"], a["id"])], b["id"]).status_code == 409
    # 自分の子孫の下へは移せない
    assert move(client, [(child["id"], a["id"])], grandchild["id"]).status_code == 400
    # その場所にない・タスクがない
    assert move(client, [(grandchild["id"], a["id"])], b["id"]).status_code == 404
    assert move(client, [(9999, 0)], b["id"]).status_code == 404
    assert move(client, [(child["id"], a["id"])], 9999).status_code == 404
    # 失敗した移動は何も変えない
    assert get_task(client, child["id"])["parent"] == a["id"]


# --- 検索パネルから落として置く（コピー / リレーション） ---

def place(client, mode: str, task_ids: list[int], to_parent_id: int, before_child_id=None, shift_days=0):
    return client.post("/api/occurrences/place", json={
        "mode": mode, "task_ids": task_ids, "to_parent_id": to_parent_id,
        "before_child_id": before_child_id, "shift_days": shift_days,
    })


def children_ids(client, parent_id: int) -> list[int]:
    data = client.get("/api/tasks").json()["occurrences"]
    return [o["child_id"] for o in sorted(
        (o for o in data if o["parent_id"] == parent_id), key=lambda o: (o["sortorder"], o["id"]),
    )]


def test_place_relation_puts_same_task_before_child(client, create_task):
    a = create_task("A", kind_task=2)
    b = create_task("B", kind_task=2)
    x = create_task("X", parent=a["id"])
    y = create_task("Y", parent=b["id"])
    z = create_task("Z", parent=b["id"])
    before = client.get("/api/tasks/update-sequence").json()["sequence"]

    response = place(client, "relation", [x["id"]], b["id"], before_child_id=z["id"])
    assert response.status_code == 200, response.text
    placed = response.json()["placed"]
    assert [item["task_id"] for item in placed] == [x["id"]]
    assert placed[0]["occurrence_id"] is not None
    assert children_ids(client, b["id"]) == [y["id"], x["id"], z["id"]]
    assert children_ids(client, a["id"]) == [x["id"]]  # 元の場所はそのまま
    assert get_task(client, x["id"])["parent"] == a["id"]  # 主の親は変わらない
    assert get_task(client, x["id"])["start_date"] == x["start_date"]  # 日付は変えない
    assert client.get("/api/tasks/update-sequence").json()["sequence"] == before + 1


def test_place_relation_rejects_top_level_duplicate_and_cycle(client, create_task):
    a = create_task("A", kind_task=2)
    x = create_task("X", parent=a["id"])
    child = create_task("C", parent=x["id"])

    assert place(client, "relation", [x["id"]], 0).status_code == 400
    assert place(client, "relation", [x["id"]], a["id"]).status_code == 409
    assert place(client, "relation", [x["id"]], child["id"]).status_code == 400
    # 何も変わっていない
    assert occurrences_of(client) == [(a["id"], x["id"], 0, True), (x["id"], child["id"], 0, True)]


def test_place_copy_clones_subtree_shifts_dates_and_orders(client, create_task):
    a = create_task("A", kind_task=2)
    b = create_task("B", kind_task=2)
    src = create_task("Src", parent=a["id"], start_date="2026-11-02 00:00:00", end_date="2026-11-05 00:00:00", progress=0.5)
    create_task("Sub", parent=src["id"], start_date="2026-11-03 00:00:00", end_date="2026-11-04 00:00:00")
    first = create_task("First", parent=b["id"])

    response = place(client, "copy", [src["id"]], b["id"], before_child_id=first["id"], shift_days=7)
    assert response.status_code == 200, response.text
    clone_id = response.json()["placed"][0]["task_id"]
    assert clone_id != src["id"]
    clone = get_task(client, clone_id)
    assert (clone["text"], clone["parent"], clone["progress"]) == ("Src", b["id"], 0.1)
    assert (clone["start_date"], clone["end_date"]) == ("2026-11-09 00:00:00", "2026-11-12 00:00:00")
    sub_clone = children_ids(client, clone_id)
    assert len(sub_clone) == 1
    assert get_task(client, sub_clone[0])["start_date"] == "2026-11-10 00:00:00"
    assert children_ids(client, b["id"]) == [clone_id, first["id"]]
    # コピー元は動かない
    assert get_task(client, src["id"])["start_date"] == "2026-11-02 00:00:00"


def test_place_copy_to_top_level_keeps_given_order(client, create_task):
    a = create_task("A", kind_task=2)
    x = create_task("X", parent=a["id"])
    y = create_task("Y", parent=a["id"])

    response = place(client, "copy", [x["id"], y["id"]], 0, before_child_id=a["id"])
    assert response.status_code == 200, response.text
    ids = [item["task_id"] for item in response.json()["placed"]]
    assert all(item["occurrence_id"] is None for item in response.json()["placed"])
    tops = sorted((t for t in client.get("/api/tasks").json()["tasks"] if t["parent"] == 0), key=lambda t: t["sortorder"])
    assert [t["id"] for t in tops] == [*ids, a["id"]]
