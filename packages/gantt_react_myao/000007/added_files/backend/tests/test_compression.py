"""
応答の gzip 圧縮のテスト。大きい応答だけを、ブラウザーが受け付けるときに圧縮する。
"""


def test_large_api_response_is_gzipped_and_keeps_update_sequence(client):
    for index in range(40):
        client.post(
            "/api/tasks",
            json={"text": f"タスク{index}", "start_date": "2024-01-02 00:00:00", "end_date": "2024-01-04 00:00:00"},
        )

    response = client.get("/api/tasks", headers={"Accept-Encoding": "gzip"})

    assert response.status_code == 200
    assert response.headers["content-encoding"] == "gzip"
    assert "x-update-sequence" in response.headers
    assert len(response.json()["tasks"]) == 40  # 受け取る側（TestClient）は展開して読める


def test_small_response_and_clients_without_gzip_are_not_compressed(client):
    small = client.get("/api/health", headers={"Accept-Encoding": "gzip"})
    assert "content-encoding" not in small.headers

    plain = client.get("/api/tasks", headers={"Accept-Encoding": "identity"})
    assert "content-encoding" not in plain.headers
