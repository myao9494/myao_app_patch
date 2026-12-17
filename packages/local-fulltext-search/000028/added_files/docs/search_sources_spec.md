# 追加の検索対象（Outlook・OneNote・Everything など）

通常の全文検索（索引 `search.db`）とは別に、検索のたびに外の情報源へ問い合わせ、**対象ごとの段**に結果を出す仕組み。
対象は 1 つずつ「部品」になっていて、部品を書いて登録し、PC ごとの設定ファイルに並べるだけで増やせる。外すのは設定から消すだけ。

図: [`search_sources.excalidraw`](search_sources.excalidraw)

## 組み込みの対象

| id | 画面の名前 | 中身 | 開き方 | 使えるかの判断 |
|---|---|---|---|---|
| `everything` | Everything | ファイル名・フォルダ名（voidtools Everything の HTTP サーバー） | `path`: 既存の「開く」の仕組み（open hub）のリンク | 接続先に 1.5 秒で届くか |
| `outlook` | Outlook | メール（ハーネスのスキル `outlook-mail` のキャッシュ） | `text`: 本文・差出人を画面に出す | `AI_DB\outlook-mail-cache.sqlite3` と窓口 `search_documents` があるか |
| `onenote` | OneNote | ページ（ハーネスのスキル `onenote-cache` のキャッシュ） | `text`: 本文と OCR を出し、「OneNote で開く」リンク | `AI_DB\onenote-cache.sqlite3` と窓口 `search_documents` があるか |

- 使えるかは **OS ではなく、DB やサーバーがあるかで決める**。Mac には DB も Everything も無いので、自然に灰色になる（設定で一覧から外してもよい）。
- Web 検索は従来どおり「ローカル / Web」の切り替え。設定の `web.visible` が `false` の PC では切り替えを出さない（会社の PC）。

## 設定ファイル（PC ごと）: `backend/data/search_sources.json`

Git 管理外。無ければ、組み込みの対象を全部並べ、すべてチェックした既定で作る。読み書きは `AppSettingsStore.read_search_sources_config` / `write_search_sources_config`、正規化は `app/search_sources/registry.normalize_config`。

```json
{
  "web": { "visible": true },
  "sources": [
    { "id": "everything", "default_checked": true, "options": { "url": "http://127.0.0.1:8080", "user": "", "password_env": "EVERYTHING_PASSWORD" } },
    { "id": "outlook", "default_checked": true, "options": {} },
    { "id": "onenote", "default_checked": true, "options": {} }
  ],
  "last_checked": null
}
```

| 項目 | 意味 |
|---|---|
| `web.visible` | `false` で「ローカル / Web」の切り替えを出さない。前に Web を選んでいても、ローカルで探す |
| `sources` | 画面に出す対象と、その順。知らない id・形の壊れた行は無視する（ファイルは消さない） |
| `default_checked` | 最後の選択が無いときのチェック |
| `options` | 部品ごとの設定（下の表）。無い値は部品が既定で補う |
| `last_checked` | 最後にチェックした対象（画面が保存する）。`null` なら `default_checked` に従う |

JSON が壊れていれば既定で動く（ファイルは直さずに残すので、人が直せる）。

### PC ごとの例

| PC | 設定 |
|---|---|
| 自宅の Windows | 既定のまま（Web・Everything・Outlook・OneNote。Web は「ローカル / Web」の切り替え） |
| 会社の Windows | `"web": {"visible": false}`。sources は everything・outlook・onenote を `default_checked: true` |
| Mac | `"sources": []`（Windows の対象を出さない）。Web は切り替えで、既定はローカル |

### 部品ごとの options

| 部品 | 項目 | 既定 |
|---|---|---|
| everything | `url` | `http://127.0.0.1:8080` |
| everything | `user` / `password_env` | 空 / `EVERYTHING_PASSWORD`（パスワードは環境変数にだけ置く。設定ファイルに書かない） |
| everything | `timeout_seconds` | 1.5（使えるかの確認の待ち時間） |
| outlook / onenote | `db_path` | `settings.ai_db_dir`（環境変数 `SEARCH_APP_AI_DB_DIR`、既定 `%USERPROFILE%\AI_DB`）/ 既定のファイル名 |

## API

| 経路 | 内容 |
|---|---|
| `GET /api/search-sources` | `{web_visible, sources:[{id,label,result_title,opens,available,reason,checked}]}`。使えない対象は `checked=false` |
| `PUT /api/search-sources/selection` | `{"checked": [id...], "unchecked": [id...]}`。画面に出ている（使える）対象の入れた・外したを、前の選択に重ねて `last_checked` に保存する。送らなかった対象（使えなくて灰色の対象）は前のまま残るので、DB が戻ったとき外れたままにならない。`unchecked` を送らなければ `checked` をそのまま保存する |
| `GET /api/search-sources/{id}/search?q=&limit=` | `{items:[{ref,title,place,updated_at,snippet,badge}], has_more}`。語は空白区切りの AND、新しい順 |
| `GET /api/search-sources/{id}/open?ref=` | `{kind,title,detail,body,url,path}` |

エラー: 設定に無い対象 404、使えない対象 409（理由つき）、空の語・使えない語（Everything の `content:`）422、無い ref 404。

## AI_DB の窓口（スキル側との約束）

検索アプリは各スキルの DB の**ビュー `search_documents` だけ**を、読み取り専用（`mode=ro`）で読む。中の表は読まない（スキルが表を変えても壊れない）。

| 列 | 意味 |
|---|---|
| `doc_id` | 開くときの ref（メールの EntryID、ページの ID） |
| `kind` / `alias` | 種類と、ハーネスのスキルで読むときの短い ID |
| `title` / `place` / `updated_at` | 題名・場所（フォルダ、ノートブック / セクション）・更新日時（ISO 8601。末尾 Z は UTC、無ければ PC の時刻） |
| `detail` / `body` | 差出人・添付などの詳しい情報 / 本文 |
| `link` | 外のアプリで開くリンク（OneNote）。無ければ空 |
| `content_kind` | `text`、`image_only`（画像だけ）、`other_only`、`empty` |
| `search_text` | 検索用にそろえた文字（NFKC + casefold）。検索アプリは語を同じくそろえて `LIKE` で探す |

ビューの定義はスキル側（`outlook_cache.py`・`onenote_cache_cli.py`）にあり、版（meta `search_view`）が変わると作り直す。

## 対象の足し方（雛形）

1. `backend/app/search_sources/` に部品を書く。

```python
"""（日本語で仕様: 何を探すか・使えるかの判断・開き方）"""
from app.search_sources.base import SearchSource, SourceHit, SourceOpenResult, SourceSearchResult, SourceStatus

class MemoSource(SearchSource):
    id = "memo"                       # 設定ファイルの id
    label = "メモ"                    # チェックボックスの文字
    result_title = "メモで見つかったもの"  # 結果の段の見出し
    opens = "text"                    # text（本文を画面に出す）か path（ファイルとして開く）

    def status(self) -> SourceStatus:                 # この PC で使えるか（OS ではなく、ある・届くで決める）
        return SourceStatus(available=True)

    def search(self, words: list[str], limit: int) -> SourceSearchResult:   # 語をすべて含むものを新しい順に
        hits = [SourceHit(ref="1", title="配管メモ", place="メモ帳", updated_at="2026-12-01 10:00", snippet="配管")]
        return SourceSearchResult(items=hits[:limit], has_more=False)

    def open(self, ref: str) -> SourceOpenResult:     # 見つからなければ SourceNotFoundError
        return SourceOpenResult(kind="text", title="配管メモ", body="本文")
```

2. `registry.SOURCE_TYPES` に `"memo": MemoSource` を 1 行足す（並び順が、設定ファイルが無いときの既定の並び）。
3. 各 PC の `search_sources.json` の `sources` に `{"id": "memo"}` を足す。
4. テストは `backend/tests/test_search_sources.py` の `MemoSource` と同じ形で書く。画面は変えなくてよい（一覧・段・本文の表示は共通）。

## 画面（Web UI）

- 検索バーの gantt の隣に、対象のチェックボックス（`SearchSourceToggles`）。使えない対象は灰色で選べず、理由はマウスを載せると出る。
- 通常の検索が始まるたびに、チェックした対象へ同時に問い合わせ、通常の結果の上に対象ごとの段（`SourceResultSections`）を出す。1 つが失敗しても他の段は出す。段は 20 件まで（続きがあれば「語を足して絞って」と出す）。
- 状態は `hooks/useSearchSources.ts`。本文は `SourceDocumentDialog`。

## ランチャー

- **WPF（Windows）:** 検索欄の下のチェックの並びに、対象のチェックボックスを足す（Web 画面と同じ一覧・同じ最後の選択）。検索のたびに同時に問い合わせ、通常の結果のあとに対象ごとの段（ListBox のグループ）で並べる。件数は対象ごとに `LAUNCHER_SOURCE_LIMIT`（既定 5）。Everything はファイルの結果と同じ操作、Outlook・OneNote は本文の画面（`SourceDocumentWindow`）。部品は `SearchSources.cs`。
- **macOS（Python 版）:** WPF と同じ。部品は `launcher_app/search_sources.py`。Mac には AI_DB も Everything も無いので、設定で `"sources": []` にすれば何も出ない（置いたままなら灰色で出る）。

## まだ対応していないもの

- ハーネスの file-finder スキルは、これまでどおり Everything を直接使う（この API は使わない）。
- 索引への取り込み（FTS5 の順位付け・ベクトル検索）はしない。AI_DB はその都度読む。
