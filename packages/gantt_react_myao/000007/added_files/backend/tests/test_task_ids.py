"""
タスクIDを使い回さないことのテスト（models.py の id_counters と before_insert）。
削除したタスクの番号を新しいタスクに使うと、【id】 で結び付く Obsidian ノートが別のタスクにつながってしまうため。
"""
from models import Task as TaskModel


def test_deleted_max_id_is_not_reused(client, create_task):
    first = create_task("A")
    last = create_task("B")
    assert client.delete(f"/api/tasks/{last['id']}").status_code == 200

    created = create_task("C")

    assert created["id"] > last["id"]
    assert created["id"] != first["id"]


def test_ids_stay_unique_when_several_tasks_are_inserted_in_one_flush(db):
    tasks = [TaskModel(text=f"T{i}", start_date="2026-11-24 00:00:00", end_date="2026-11-25 00:00:00") for i in range(3)]
    db.add_all(tasks)
    db.commit()

    ids = [task.id for task in tasks]
    assert len(set(ids)) == 3


def test_explicit_ids_raise_the_counter(db, create_task):
    # CSV の読み込みのように ID を指定して入れたら、その番号までは使ったことにする
    db.add(TaskModel(id=500, text="読み込み", start_date="2026-11-24 00:00:00", end_date="2026-11-25 00:00:00"))
    db.commit()
    db.query(TaskModel).filter(TaskModel.id == 500).delete()
    db.commit()

    created = create_task("新しいタスク")

    assert created["id"] > 500
