"""
追加の検索対象（プラグイン）を検証する。

【仕様】(docs/search_sources_spec.md)
- 検索対象は 1 つずつ部品（SearchSource）にする。部品は「この PC で使えるか（status）」「検索する（search）」「結果を開く（open）」だけを持つ。
- 対象の一覧とチェックの既定は、PC ごとの設定ファイル data_dir/search_sources.json。無ければ組み込みの部品を全部並べた既定で作る。
- 使えない対象（AI_DB の DB が無い・Everything に届かない）は available=False と理由を返し、checked は常に False（灰色で選べない）。
- 最後に選んだチェック（last_checked）を覚える。覚えていなければ default_checked。
- web.visible=False の PC では、Web の切り替えを出さない（会社の PC）。
- Outlook・OneNote は、各スキルの DB の窓口（ビュー search_documents）を読み取り専用で開き、語をすべて含むものを新しい順に返す。
- Everything は索引に入れず、検索のたびに HTTP サーバーへ問い合わせる。結果はファイルのパス。
"""

from __future__ import annotations

import json
import sqlite3
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.main import create_app
from app.search_sources import registry
from app.search_sources.base import SearchSource, SourceHit, SourceOpenResult, SourceSearchResult, SourceStatus
from app.services.app_settings_store import AppSettingsStore

VIEW_COLUMNS = "doc_id, kind, alias, title, place, updated_at, detail, body, link, content_kind, search_text"


def make_ai_db(path: Path, rows: list[dict[str, str]]) -> None:
    """スキルの DB の窓口（search_documents）と同じ列の表を持つ DB を作る。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(str(path))
    con.execute("CREATE TABLE docs (doc_id TEXT, kind TEXT, alias TEXT, title TEXT, place TEXT, updated_at TEXT, detail TEXT,"
                " body TEXT, link TEXT, content_kind TEXT, search_text TEXT)")
    con.execute(f"CREATE VIEW search_documents AS SELECT {VIEW_COLUMNS} FROM docs")
    for row in rows:
        values = {"alias": "", "detail": "", "link": "", "content_kind": "text", **row}
        values.setdefault("search_text", (values["title"] + "\n" + values["body"]).lower())
        con.execute(f"INSERT INTO docs ({VIEW_COLUMNS}) VALUES ({', '.join('?' * 11)})", [values[c.strip()] for c in VIEW_COLUMNS.split(",")])
    con.commit()
    con.close()


class FakeEverything:
    """Everything の HTTP サーバー（JSON）の偽物。受けた問い合わせを記録する。"""

    def __init__(self) -> None:
        self.queries: list[dict[str, list[str]]] = []
        self.headers: list[str | None] = []
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:  # noqa: N802
                params = parse_qs(urlparse(self.path).query)
                fake.queries.append(params)
                fake.headers.append(self.headers.get("Authorization"))
                results = [
                    {"type": "file", "name": "配管仕様書.xlsx", "path": "C:\\共有\\設計", "date_modified": "134094816000000000", "size": "2048"},
                    {"type": "folder", "name": "配管", "path": "C:\\共有", "date_modified": "134094816000000000"},
                ]
                body = json.dumps({"totalResults": len(results), "results": results}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args: object) -> None:
                pass

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture()
def ai_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    folder = tmp_path / "AI_DB"
    monkeypatch.setattr(settings, "ai_db_dir", folder)
    return folder


@pytest.fixture()
def everything() -> FakeEverything:
    fake = FakeEverything()
    yield fake
    fake.close()


@pytest.fixture()
def client() -> TestClient:
    return TestClient(create_app())


def write_config(config: dict) -> None:
    settings.search_sources_path.parent.mkdir(parents=True, exist_ok=True)
    settings.search_sources_path.write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")


def mail_rows() -> list[dict[str, str]]:
    return [
        {"doc_id": "E1", "kind": "mail", "alias": "m111111", "title": "見積のご連絡", "place": "受信 受信トレイ", "updated_at": "2026-11-06 09:00:00",
         "detail": "差出人: 山田 <yamada@example.co.jp>", "body": "見積を送ります。配管の金額は 120 万円です。"},
        {"doc_id": "E2", "kind": "mail", "alias": "m222222", "title": "RE: 見積のご連絡", "place": "送信 送信済みアイテム", "updated_at": "2026-11-08 10:00:00",
         "detail": "差出人: 自分", "body": "配管の見積を受け取りました。"},
        {"doc_id": "E3", "kind": "mail", "alias": "m333333", "title": "会議", "place": "受信 受信トレイ", "updated_at": "2026-11-09 10:00:00",
         "detail": "", "body": "ＡＢＣ会議室で。"},
    ]


def onenote_rows() -> list[dict[str, str]]:
    return [
        {"doc_id": "{P1}", "kind": "onenote", "alias": "p1a2b3c", "title": "定例会議 12月", "place": "業務 / 設計/会議", "updated_at": "2026-12-01T01:00:00.000Z",
         "body": "決定事項\n  - 配管の見直し", "link": "onenote:https://example/会議.one#定例"},
        {"doc_id": "{P2}", "kind": "onenote", "alias": "p4d5e6f", "title": "ホワイトボード", "place": "業務 / 設計/会議", "updated_at": "2026-12-02T01:00:00.000Z",
         "detail": "本文なし(画像だけのページ。画像 2 枚)", "body": "\n\n[画像の文字(OCR)]\n配管の工程表", "content_kind": "image_only"},
    ]


# ---------------------------------------------------------------------------
# 設定（PC ごと）と、使えるかどうか
# ---------------------------------------------------------------------------

def test_設定が無ければ_組み込みの対象を全部並べた既定を作る(ai_db: Path, client: TestClient) -> None:
    body = client.get("/api/search-sources").json()
    assert body["web_visible"] is True
    assert [s["id"] for s in body["sources"]] == ["everything", "outlook", "onenote"]
    saved = json.loads(settings.search_sources_path.read_text(encoding="utf-8"))
    assert [s["id"] for s in saved["sources"]] == ["everything", "outlook", "onenote"]
    assert all(s["default_checked"] for s in saved["sources"])


def test_DBが無い対象は_理由つきで使えず_チェックも外れる(ai_db: Path, client: TestClient) -> None:
    make_ai_db(ai_db / "outlook-mail-cache.sqlite3", mail_rows())
    write_config({"sources": [{"id": "outlook", "default_checked": True}, {"id": "onenote", "default_checked": True}]})
    sources = {s["id"]: s for s in client.get("/api/search-sources").json()["sources"]}
    assert (sources["outlook"]["available"], sources["outlook"]["checked"]) == (True, True)
    assert (sources["onenote"]["available"], sources["onenote"]["checked"]) == (False, False)
    assert "onenote-cache.sqlite3" in sources["onenote"]["reason"]
    assert sources["outlook"]["label"] == "Outlook"


def test_窓口の無い古いDBは_使えない理由を出す(ai_db: Path, client: TestClient) -> None:
    ai_db.mkdir(parents=True)
    sqlite3.connect(str(ai_db / "outlook-mail-cache.sqlite3")).close()
    write_config({"sources": [{"id": "outlook"}]})
    source = client.get("/api/search-sources").json()["sources"][0]
    assert source["available"] is False
    assert "search_documents" in source["reason"]


def test_最後に選んだチェックを覚える(ai_db: Path, client: TestClient) -> None:
    make_ai_db(ai_db / "outlook-mail-cache.sqlite3", mail_rows())
    make_ai_db(ai_db / "onenote-cache.sqlite3", onenote_rows())
    write_config({"sources": [{"id": "outlook", "default_checked": True}, {"id": "onenote", "default_checked": True}]})
    response = client.put("/api/search-sources/selection", json={"checked": ["onenote"]})
    assert response.status_code == 200
    sources = {s["id"]: s["checked"] for s in client.get("/api/search-sources").json()["sources"]}
    assert sources == {"outlook": False, "onenote": True}


def test_既定のチェックは設定のdefault_checked(ai_db: Path, client: TestClient) -> None:
    make_ai_db(ai_db / "outlook-mail-cache.sqlite3", mail_rows())
    write_config({"sources": [{"id": "outlook", "default_checked": False}]})
    assert client.get("/api/search-sources").json()["sources"][0]["checked"] is False


def test_設定から外した対象は出さず_Webを隠せる(ai_db: Path, client: TestClient) -> None:
    # 会社の PC: Web は見られないので出さない。Mac: 組み込みの Windows の対象を一覧から外す
    write_config({"web": {"visible": False}, "sources": [{"id": "outlook"}]})
    body = client.get("/api/search-sources").json()
    assert body["web_visible"] is False
    assert [s["id"] for s in body["sources"]] == ["outlook"]


def test_知らない対象や壊れた設定は_無視して既定で動く(ai_db: Path, client: TestClient) -> None:
    write_config({"sources": [{"id": "no-such-source"}, {"id": "outlook"}, "壊れた行"]})
    assert [s["id"] for s in client.get("/api/search-sources").json()["sources"]] == ["outlook"]
    settings.search_sources_path.write_text("{ 壊れた JSON", encoding="utf-8")
    assert [s["id"] for s in client.get("/api/search-sources").json()["sources"]] == ["everything", "outlook", "onenote"]


def test_設定の読み書きはAppSettingsStore経由(ai_db: Path) -> None:
    store = AppSettingsStore()
    config = store.read_search_sources_config()
    config["last_checked"] = ["outlook"]
    store.write_search_sources_config(config)
    assert store.read_search_sources_config()["last_checked"] == ["outlook"]


# ---------------------------------------------------------------------------
# Outlook・OneNote（AI_DB）
# ---------------------------------------------------------------------------

def test_Outlookは語をすべて含むメールを新しい順に返す(ai_db: Path, client: TestClient) -> None:
    make_ai_db(ai_db / "outlook-mail-cache.sqlite3", mail_rows())
    write_config({"sources": [{"id": "outlook"}]})
    body = client.get("/api/search-sources/outlook/search", params={"q": "配管 見積"}).json()
    assert [item["ref"] for item in body["items"]] == ["E2", "E1"]
    first = body["items"][1]
    assert first["title"] == "見積のご連絡"
    assert first["place"] == "受信 受信トレイ"
    assert first["updated_at"] == "2026-11-06 09:00"
    assert "配管の金額" in first["snippet"]


def test_抜粋はHTMLをエスケープして返す(ai_db: Path, client: TestClient) -> None:
    """メールや OneNote の本文に HTML があっても、画面（dangerouslySetInnerHTML）で動かないようにする"""
    from app.search_sources.ai_db_source import make_snippet

    snippet = make_snippet('見積 <img src=x onerror="alert(1)"> & <b>太字</b>', "", ["見積"])
    assert "<img" not in snippet and "<b>" not in snippet
    assert "&lt;img" in snippet and "&amp;" in snippet
    assert "<script>" not in make_snippet("", "<script>alert(1)</script>", ["x"])


def test_全角半角と大文字小文字をそろえて探す(ai_db: Path, client: TestClient) -> None:
    make_ai_db(ai_db / "outlook-mail-cache.sqlite3", [{**mail_rows()[2], "search_text": "会議\nabc会議室で。"}])
    write_config({"sources": [{"id": "outlook"}]})
    body = client.get("/api/search-sources/outlook/search", params={"q": "ＡＢＣ"}).json()
    assert [item["ref"] for item in body["items"]] == ["E3"]


def test_件数の上限を超えたら_続きがあると返す(ai_db: Path, client: TestClient) -> None:
    make_ai_db(ai_db / "outlook-mail-cache.sqlite3", mail_rows())
    write_config({"sources": [{"id": "outlook"}]})
    body = client.get("/api/search-sources/outlook/search", params={"q": "見積", "limit": 1}).json()
    assert len(body["items"]) == 1
    assert body["has_more"] is True


def test_DBは読むだけで_書き換えない(ai_db: Path, client: TestClient) -> None:
    path = ai_db / "outlook-mail-cache.sqlite3"
    make_ai_db(path, mail_rows())
    write_config({"sources": [{"id": "outlook"}]})
    before = (path.stat().st_mtime_ns, path.stat().st_size)
    client.get("/api/search-sources/outlook/search", params={"q": "見積"})
    client.get("/api/search-sources/outlook/open", params={"ref": "E1"})
    assert (path.stat().st_mtime_ns, path.stat().st_size) == before


def test_Outlookのメールを開くと_本文と差出人を返す(ai_db: Path, client: TestClient) -> None:
    make_ai_db(ai_db / "outlook-mail-cache.sqlite3", mail_rows())
    write_config({"sources": [{"id": "outlook"}]})
    body = client.get("/api/search-sources/outlook/open", params={"ref": "E1"}).json()
    assert body["kind"] == "text"
    assert body["title"] == "見積のご連絡"
    assert "差出人: 山田" in body["detail"]
    assert "120 万円" in body["body"]
    assert "m111111" in body["detail"]  # ハーネスの outlook-mail で読む ID


def test_OneNoteは本文なしのページに印を付け_開くとリンクを返す(ai_db: Path, client: TestClient) -> None:
    make_ai_db(ai_db / "onenote-cache.sqlite3", onenote_rows())
    write_config({"sources": [{"id": "onenote"}]})
    items = client.get("/api/search-sources/onenote/search", params={"q": "配管"}).json()["items"]
    assert [item["ref"] for item in items] == ["{P2}", "{P1}"]
    assert items[0]["badge"] == "画像だけ"
    assert items[1]["badge"] == ""
    opened = client.get("/api/search-sources/onenote/open", params={"ref": "{P1}"}).json()
    assert (opened["kind"], opened["url"]) == ("text", "onenote:https://example/会議.one#定例")
    assert "配管の見直し" in opened["body"]


def test_使えない対象や知らない対象の検索はエラー(ai_db: Path, client: TestClient) -> None:
    write_config({"sources": [{"id": "outlook"}]})
    response = client.get("/api/search-sources/outlook/search", params={"q": "見積"})
    assert response.status_code == 409
    assert "outlook-mail-cache.sqlite3" in response.json()["detail"]
    assert client.get("/api/search-sources/nothing/search", params={"q": "x"}).status_code == 404


def test_無いものを開くと404(ai_db: Path, client: TestClient) -> None:
    make_ai_db(ai_db / "outlook-mail-cache.sqlite3", mail_rows())
    write_config({"sources": [{"id": "outlook"}]})
    assert client.get("/api/search-sources/outlook/open", params={"ref": "nothing"}).status_code == 404


def test_空の検索語は422(ai_db: Path, client: TestClient) -> None:
    make_ai_db(ai_db / "outlook-mail-cache.sqlite3", mail_rows())
    write_config({"sources": [{"id": "outlook"}]})
    assert client.get("/api/search-sources/outlook/search", params={"q": "  "}).status_code == 422


# ---------------------------------------------------------------------------
# Everything（索引に入れず、検索のたびに問い合わせる）
# ---------------------------------------------------------------------------

def test_Everythingは届けば使え_ファイル名で見つかったものを返す(ai_db: Path, everything: FakeEverything, client: TestClient) -> None:
    write_config({"sources": [{"id": "everything", "options": {"url": everything.url}}]})
    source = client.get("/api/search-sources").json()["sources"][0]
    assert (source["available"], source["checked"]) == (True, True)
    body = client.get("/api/search-sources/everything/search", params={"q": "配管 仕様"}).json()
    items = body["items"]
    assert items[0]["ref"] == "C:\\共有\\設計\\配管仕様書.xlsx"
    assert items[0]["title"] == "配管仕様書.xlsx"
    assert items[0]["place"] == "C:\\共有\\設計"
    assert items[0]["updated_at"].startswith("2025-")
    assert items[1]["badge"] == "フォルダ"
    sent = everything.queries[-1]
    assert sent["search"] == ["配管 仕様"]
    assert sent["json"] == ["1"]
    assert sent["sort"] == ["date_modified"]


def test_Everythingの結果を開くとパスを返す(ai_db: Path, everything: FakeEverything, client: TestClient) -> None:
    write_config({"sources": [{"id": "everything", "options": {"url": everything.url}}]})
    opened = client.get("/api/search-sources/everything/open", params={"ref": "C:\\共有\\設計\\配管仕様書.xlsx"}).json()
    assert (opened["kind"], opened["path"]) == ("path", "C:\\共有\\設計\\配管仕様書.xlsx")


def test_Everythingのパスワードは環境変数から送る(ai_db: Path, everything: FakeEverything, client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TEST_EVERYTHING_PASSWORD", "secret")
    write_config({"sources": [{"id": "everything", "options": {"url": everything.url, "user": "me", "password_env": "TEST_EVERYTHING_PASSWORD"}}]})
    client.get("/api/search-sources/everything/search", params={"q": "配管"})
    assert everything.headers[-1] == "Basic bWU6c2VjcmV0"


def test_Everythingに届かなければ使えない(ai_db: Path, client: TestClient) -> None:
    write_config({"sources": [{"id": "everything", "options": {"url": "http://127.0.0.1:9"}}]})
    source = client.get("/api/search-sources").json()["sources"][0]
    assert (source["available"], source["checked"]) == (False, False)
    assert "Everything" in source["reason"]


def test_Everythingのcontent検索は使わない(ai_db: Path, everything: FakeEverything, client: TestClient) -> None:
    write_config({"sources": [{"id": "everything", "options": {"url": everything.url}}]})
    response = client.get("/api/search-sources/everything/search", params={"q": "content:配管"})
    assert response.status_code == 422


# ---------------------------------------------------------------------------
# 部品の足し方（雛形どおりに作れば、設定に書くだけで出る）
# ---------------------------------------------------------------------------

class MemoSource(SearchSource):
    """テスト用の部品。docs/search_sources_spec.md の雛形と同じ形。"""

    id = "memo"
    label = "メモ"
    result_title = "メモで見つかったもの"

    def status(self) -> SourceStatus:
        return SourceStatus(available=True)

    def search(self, words: list[str], limit: int) -> SourceSearchResult:
        hits = [SourceHit(ref="1", title="配管メモ", place="メモ帳", updated_at="2026-12-01 10:00", snippet="配管")]
        return SourceSearchResult(items=hits[:limit], has_more=False)

    def open(self, ref: str) -> SourceOpenResult:
        return SourceOpenResult(kind="text", title="配管メモ", body="本文")


def test_部品を登録して設定に書けば出る(ai_db: Path, client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(registry.SOURCE_TYPES, "memo", MemoSource)
    write_config({"sources": [{"id": "memo"}]})
    source = client.get("/api/search-sources").json()["sources"][0]
    assert (source["id"], source["label"], source["result_title"], source["available"]) == ("memo", "メモ", "メモで見つかったもの", True)
    assert client.get("/api/search-sources/memo/search", params={"q": "配管"}).json()["items"][0]["title"] == "配管メモ"
    assert client.get("/api/search-sources/memo/open", params={"ref": "1"}).json()["body"] == "本文"


def test_一覧は_開き方を返す(ai_db: Path, everything: FakeEverything, client: TestClient) -> None:
    # 画面は、ファイルとして開く対象（Everything）を、開く前から「開く」の仕組みのリンクにする
    make_ai_db(ai_db / "outlook-mail-cache.sqlite3", mail_rows())
    write_config({"sources": [{"id": "everything", "options": {"url": everything.url}}, {"id": "outlook"}]})
    opens = {s["id"]: s["opens"] for s in client.get("/api/search-sources").json()["sources"]}
    assert opens == {"everything": "path", "outlook": "text"}


def test_使えない対象のチェックは_選択を保存しても前のまま残す(ai_db: Path, client: TestClient) -> None:
    # 既定は全部チェック。DB が一時的に無い対象（画面では灰色）を、保存で「外した」ことにしない
    make_ai_db(ai_db / "outlook-mail-cache.sqlite3", mail_rows())
    write_config({"sources": [{"id": "outlook"}, {"id": "onenote"}]})
    response = client.put("/api/search-sources/selection", json={"checked": [], "unchecked": ["outlook"]})
    assert response.status_code == 200
    make_ai_db(ai_db / "onenote-cache.sqlite3", onenote_rows())
    sources = {s["id"]: s["checked"] for s in client.get("/api/search-sources").json()["sources"]}
    assert sources == {"outlook": False, "onenote": True}
    client.put("/api/search-sources/selection", json={"checked": ["outlook"], "unchecked": []})
    sources = {s["id"]: s["checked"] for s in client.get("/api/search-sources").json()["sources"]}
    assert sources == {"outlook": True, "onenote": True}
