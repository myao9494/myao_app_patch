"""
オーナー（担当）APIのテスト。
- 既定の4つ（自分・待・サイン取・他）が、以前からの owner_id と同じIDで入っている
- 追加・名前と色の変更・並べ替え・削除
- 「自分」と、タスクやテンプレートで使われているオーナーは削除できない
"""
from sqlalchemy import create_engine

import database


def labels(client) -> list[str]:
    return [owner["label"] for owner in client.get("/api/owners").json()]


def test_default_owners_keep_the_old_ids(client):
    owners = client.get("/api/owners").json()
    assert [(owner["id"], owner["label"]) for owner in owners] == [
        (0, "自分"), (10, "待"), (20, "サイン取"), (30, "他"),
    ]
    assert all(owner["color"] is None for owner in owners)


def test_init_db_seeds_default_owners_only_once(tmp_path, monkeypatch, client):
    engine = create_engine(f"sqlite:///{(tmp_path / 'fresh.db').as_posix()}")
    monkeypatch.setattr(database, "engine", engine)

    database.init_db()
    database.init_db()

    with engine.connect() as connection:
        rows = connection.exec_driver_sql("SELECT id, label FROM owners ORDER BY sortorder").all()
    assert rows == [(0, "自分"), (10, "待"), (20, "サイン取"), (30, "他")]
    engine.dispose()


def test_create_owner_appends_with_next_id(client):
    response = client.post("/api/owners", json={"label": " 設計課 ", "color": "#B0C4DE70"})

    assert response.status_code == 200, response.text
    assert response.json() == {"id": 40, "label": "設計課", "color": "#B0C4DE70", "sortorder": 4}
    assert labels(client)[-1] == "設計課"


def test_owner_label_must_be_present_and_unique(client):
    assert client.post("/api/owners", json={"label": "  "}).status_code == 400
    assert client.post("/api/owners", json={"label": "待"}).status_code == 409
    assert client.put("/api/owners/10", json={"label": "サイン取"}).status_code == 409


def test_update_owner_label_and_color(client):
    response = client.put("/api/owners/20", json={"label": "上司", "color": "#FFA50070"})
    assert response.json() == {"id": 20, "label": "上司", "color": "#FFA50070", "sortorder": 2}

    # 送られてきた項目だけを変える。空の色は「色なし」
    response = client.put("/api/owners/20", json={"color": ""})
    assert response.json()["label"] == "上司"
    assert response.json()["color"] is None

    assert client.put("/api/owners/999", json={"label": "x"}).status_code == 404


def test_reorder_owners(client):
    response = client.put("/api/owners/order", json={"ids": [30, 0, 20, 10]})

    assert response.status_code == 200, response.text
    assert [owner["label"] for owner in response.json()] == ["他", "自分", "サイン取", "待"]
    assert labels(client) == ["他", "自分", "サイン取", "待"]


def test_reorder_owners_needs_every_id_once(client):
    assert client.put("/api/owners/order", json={"ids": [0, 10, 20]}).status_code == 400
    assert client.put("/api/owners/order", json={"ids": [0, 10, 20, 20]}).status_code == 400
    assert client.put("/api/owners/order", json={"ids": [0, 10, 20, 30, 99]}).status_code == 400


def test_delete_unused_owner(client):
    created = client.post("/api/owners", json={"label": "外注"}).json()

    response = client.delete(f"/api/owners/{created['id']}")

    assert response.status_code == 200
    assert "外注" not in labels(client)
    assert client.delete(f"/api/owners/{created['id']}").status_code == 404


def test_cannot_delete_default_owner(client):
    assert client.delete("/api/owners/0").status_code == 409


def test_cannot_delete_owner_used_by_task(client, create_task):
    create_task("サイン待ち", owner_id=20)

    response = client.delete("/api/owners/20")

    assert response.status_code == 409
    assert "タスク" in response.json()["detail"]


def test_cannot_delete_owner_used_by_template(client):
    client.post("/api/templates", json={"name": "依頼", "steps": [{"text": "回答待ち", "owner_id": 10}]})

    response = client.delete("/api/owners/10")

    assert response.status_code == 409
    assert "テンプレート" in response.json()["detail"]


def test_owner_changes_do_not_advance_update_sequence(client):
    before = client.get("/api/tasks/update-sequence").json()["sequence"]
    client.post("/api/owners", json={"label": "外注"})
    assert client.get("/api/tasks/update-sequence").json()["sequence"] == before
