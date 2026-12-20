# バックエンド API 仕様

FastAPI（`backend/main.py`）が提供する API。本番は port 3001 で dist/ と同じオリジン、
開発時は port 8008 で起動し、Vite（port 3001）が `/api` と `/save-library` を proxy する。

パスはすべて **サーバーが動いている PC のローカルパス**。クエリパラメーターの `filepath` は
URL エンコードして渡す（サーバー側で二重にデコードしない）。

## 図面ファイル

### パスの読み替え（ほかのマシンのパス・`~`）

`load-file`・`file-info`・`save-file`・`archive-file`・`save-svg` の `filepath` は、`backend/portable_path.py` の
`resolve_portable_path` で、このマシンで開けるパスに読み替えてから使う。Mac と Windows で同じ Vault を使い、
ノートに図を作ったマシンの絶対パスのリンクが残っていても開けるようにするため。

1. 前後の空白・引用符を除き、`~` と環境変数を展開する（`~/000_work/…` はマシンに依存しないリンクの書き方）
2. そのパスが存在すれば、そのまま使う
3. ほかのマシンのホームの下（`/Users/<名前>/…`、`/home/<名前>/…`、`<ドライブ>:\Users\<名前>\…`）を指していて、
   このマシンのホームの下の同じ場所にファイル（新しく作るときはフォルダ）があれば、そちらを使う
4. どれにも当たらなければ元のまま（読み込みは 404）

`load-file` の `resolvedPath` は読み替えた後のパスを返すので、フロントエンドは以後このマシンのパスで保存する。

### `GET /api/load-file?filepath=...`

図面を読み込む。

| 対象 | 動作 |
| --- | --- |
| `.excalidraw` | JSON として読み込む |
| `.excalidraw.md` / Front Matter に `excalidraw-plugin: parsed` を持つ `.md` | Obsidian 形式として `## Drawing` の JSON（LZString 圧縮）を取り出す。Embedded Files の画像を `files` に補完する |
| `.excalidraw` で、同名の `.excalidraw.md` がある | 移行済みとみなし `.excalidraw.md` を読む（`resolvedPath` で通知） |
| 空ファイル（空白のみを含む） | 要素なしの空の図面を返す |

レスポンス（200）:

```json
{
  "data": { "type": "excalidraw", "version": 2, "elements": [], "appState": {}, "files": {} },
  "modified": 1791597203.70,
  "revision": "3f2a9c...",
  "resolvedPath": "/path/to/file.excalidraw",
  "shouldMigrateToMarkdown": false,
  "embeddedFilePaths": { "fileId": "/path/to/image.png" },
  "embeddedMarkdownCandidates": ["/path/to/note.md"]
}
```

- `modified`: ファイルの更新日時（UNIX 秒）。フロントエンドの外部更新検知の基準になる
- `revision`: 保存のたびに変わる値（`.excalidraw-sync/<名前>.rev` の中身）。このアプリで保存したことがなければ空文字。
  Windows の SMB クライアントは更新日時を最大 10 秒ほどキャッシュするため、同時編集の外部更新検知はこちらを主に使う
- `shouldMigrateToMarkdown`: Obsidian Vault 内（祖先に `.obsidian/` がある）またはパスに `obsidian` を含む `.excalidraw` のとき `true`。フロントエンドが `.excalidraw.md` に変換する
- `embeddedFilePaths` / `embeddedMarkdownCandidates`: Obsidian 形式のときだけ。埋め込みノートの表示に使う（[obsidian.md](obsidian.md)）

エラー:

| ステータス | 内容 |
| --- | --- |
| 404 | ファイルが存在しない |
| 400 | JSON が不正。`detail` に `error_type`（`json_syntax` / `validation` / `schema`）、`message`、行・列・前後の行（`context`）、検証エラーの詳細（最大5件）を含む |
| 500 | その他のエラー |

検証内容: JSON 構文、ルートがオブジェクトで `elements` を持つこと、`line` / `draw` / `freedraw` 要素の `points` が `[x, y]` の配列であること。

### `GET /api/file-info?filepath=...`

```json
{ "modified": 1791597203.70, "revision": "3f2a9c...", "exists": true, "isExcalidraw": false }
```

外部更新の検知（画面を表示している間は 3 秒ごと、保存前は毎回）に使うため、図面の中身は読まない軽量な処理
（読むのは数十バイトのリビジョンファイルだけ）。
`isExcalidraw` は Excalidraw Markdown（`.excalidraw.md` または parsed な `.md`）なら `true`。
ファイルがない・エラー時は `{ "modified": 0, "exists": false }`。

### `POST /api/save-file`

```json
{ "filepath": "/path/to/file.excalidraw", "data": { ...Excalidraw JSON... }, "force_backup": false }
```

- **同時編集**（[features.md](features.md#3-同時編集ほかの人別タブobsidian-による更新)）: 次の順で保存する。実装は `backend/scene_sync.py`
  1. `.excalidraw-sync/<名前>.lock` を作成専用（`O_CREAT | O_EXCL`）で作って PC をまたいで排他する。
     ほかの人が保存中なら 0.1 秒間隔で最大 10 秒待ち、取れなければ **423**。30 秒より古いロックは落ちた人の残骸として消す
  2. ディスク上の最新を読み、要素を id ごとにマージする（`version` が大きい方、同じなら `versionNonce` が小さい方。
     Excalidraw 本家の共同編集と同じ規則）。送られてこなかった要素は「知らない」扱いで残すので、削除は
     `isDeleted: true` の印として送る。`updated` が 2 週間より古い削除済みの印は掃除する。`files` はディスクと送られてきたものの和
  3. バックアップ（下記）→ 書き込み → `.excalidraw-sync/<名前>.rev` を新しい値に更新 → ロック解除
- 内容を一時ファイルに書いてから置き換える（保存途中の中断・容量不足でも既存ファイルを壊さない）。
  既存ファイルの権限と拡張属性（Finder タグなど）は引き継ぐ
- ファイルがロックされている場合は 0.2 秒間隔で最大10回リトライする
- `data` の未知のトップレベル項目もそのまま保存する

| 保存先 | 形式 | バックアップ |
| --- | --- | --- |
| `.md`（`.excalidraw.md`、または既存の parsed ノート） | Obsidian 形式。本文・Front Matter は維持し、Drawing・Text Elements・Embedded Files だけを更新。画像は外部ファイルに書き出す | `.backup/` に作る（Obsidian から見えない） |
| それ以外（Vault 内の `.excalidraw` を含む） | 整形した JSON | `backup/` に作る |

バックアップ（`backup/` または `.backup/` の `<名前>_backup_YYYYMMDD_HHMMSS[_連番]<拡張子>`、図面と同じフォルダ）:

- ロックの内側で作るので、中身はマージ前のディスクの状態になる
- `force_backup: false`（自動保存）: 直近10分以内にバックアップがあれば作らない（フォルダを共有する全員で共通）
- `force_backup: true`（手動保存）: 必ず作る
- 2週間より古いものは削除し、今日以外の日はその日の最新1件だけを残す
- バックアップに失敗しても保存は続ける

レスポンス: `{ "success": true, "message": "...", "modified": 1791597300.12, "revision": "...", "mergedRemoteChanges": false }`

- `mergedRemoteChanges`: 送り手の画面に無いほかの人の変更（新しい要素・新しい版・削除）をマージしたとき `true`。
  フロントエンドは読み込み直して画面に取り込む

エラー: 423（ほかの人が保存中でロックを取れなかった。フロントエンドは 10 秒後に保存し直す） / 500

### `POST /api/archive-file`

`{ "filepath": "..." }` のファイルを `backup/<名前>_YYYYMMDD_HHMMSS<拡張子>` に移動する。
`.excalidraw` → `.excalidraw.md` 変換後の元ファイルの退避に使う。
レスポンス: `{ "success": true, "archivedPath": "...", "message": "..." }`（失敗時は `success: false, error`）

### `POST /api/save-svg`

`{ "filepath": "...", "svg_content": "<svg ...>" }` を保存する。

### `POST /save-library`

`{ "file_path": "public/excalidraw_lib/my_lib.excalidrawlib", "data": {...} }`。
共有ライブラリファイル以外のパスは 403。

### `POST /api/list-directory`

`{ "path": "/dir", "show_hidden": false }` のサブフォルダと図面ファイル（`.excalidraw`、`.excalidraw.md`、parsed な `.md`）を、
フォルダ優先・名前順で返す。現在のフロントエンドからは使っていない。

## ドラッグ&ドロップ

保存先は図面と同じフォルダの `uploads/<種類>/`（localStorage モードではプロジェクト直下の `upload_local/<種類>/`）。
ファイル名は `<元の名前>_<UNIX時刻><拡張子>`。同じ名前が既にあれば `_1`, `_2` … を付ける。
返すパスは図面ファイルのフォルダからの相対パス（`/` 区切り。別ドライブなど相対にできない場合は絶対パス）。

| API | 入力 | 保存先 |
| --- | --- | --- |
| `POST /api/upload-files` | multipart: `files`, `current_path`, `file_type`（`general` / `email`） | `uploads/files/` / `uploads/emails/` |
| `POST /api/create-folder-shortcut` | form: `folder_path`, `current_path` | `uploads/folders/<フォルダ名>_<時刻>.txt`（パスを書いたテキスト） |
| `POST /api/save-email` | JSON: `emailData`, `subject`, `currentPath` | `uploads/emails/<件名>_<時刻>.eml` |
| `GET /api/file/{uploads or upload_local}/...` | — | プロジェクト直下の `uploads/`・`upload_local/` のファイルを配信（それ以外は 403） |

## エコシステム API

ハーネス（opencode）の LLM や、ほかの自作アプリが使う共通の入口。共通の形は、ハーネスの `docs/apps.md` の「エコシステム API 1」。実装は `backend/ecosystem.py`。

### `GET /api/ecosystem`

```json
{ "ecosystem": 1, "app": "draw", "title": "Excalidraw（図の編集）", "version": "1.0.0",
  "base_url": "http://localhost:3001",
  "links": { "home": "/", "open": "/?filepath={path}" },
  "operations": [ { "id": "file_info", "method": "GET", "path": "/api/file-info", "effect": "read" } ] }
```

- `version` は `package.json` の値。`links.open` は、人がブラウザで図を開く URL のひな形（`{path}` は呼ぶ側が URL エンコードする）
- `operations` には、外の LLM に使わせてよい読み取りの操作だけを載せる。コマンドの実行（`run-command`）・保存・移動・OS のアプリ起動は載せない。図の中身は、ハーネスのスキル `diagram-reader` がファイルを直接読む

## OS 連携

| API | 動作 |
| --- | --- |
| `GET /api/session` | 下の操作に付けるトークン `{token}`（起動ごとに変わる）。同じオリジンの画面と、Origin の無いリクエストにだけ返す（ほかのページからは 403） |
| `POST /api/open-file` `{ "filepath" }` | ファイル・フォルダを OS の既定アプリで開く（前後のクォート除去、`~`・環境変数を展開）。なければ 404。トークンが要る |
| `GET /api/open-file?filepath=` | **開かない**。「開く」ボタンのある確かめるページを返し、押したらトークンを受け取って `POST /api/open-file` で開き、タブを閉じる |
| `POST /api/open-url` `{ "url" }` | URL を OS の既定ハンドラーで開く。許可スキーム: `http` `https` `mailto` `obsidian`（それ以外は 400）。トークンが要る（GET では開かない） |
| `POST /api/open-folder` `{ "path" }` | フォルダをファイルマネージャーで開く（ファイルならその親）。トークンが要る |
| `POST /api/open-in-editor` `{ "path" }` | フォルダを VS Code（`code` コマンド、macOS は標準のアプリ配置も探す）で開く。なければファイルマネージャーで開き `fallbackUsed: true`。トークンが要る |
| `POST /api/run-command` `{ "command", "working_directory" }` | シェルでコマンドを起動する（終了を待たない）。先頭の `cmd ` を除去し、HTML エンティティ・全角ダブルクォートを戻し、Windows では円記号を `\` にする。作業フォルダがなければ 400。Windows は新しいコンソール、macOS/Linux は `$SHELL`（既定 zsh / bash）。トークンが要る（画面は、図形リンクをクリックしたらコマンドと作業フォルダを見せて確かめてから送る） |

トークンは `X-Session-Token` ヘッダーで送る（無い・違うときは 403。画面はサーバーを起動し直してトークンが変わったら、取り直して1回だけ送り直す）。

> ⚠️ ログインは無い。サーバーは `0.0.0.0` で待ち受けるが、使える相手は接続元の制限で絞る
> （[external_dependencies.md](external_dependencies.md) の「接続元の制限」）。

## フロントエンド配信（PWA）

- API 以外のパスは `dist/` の静的ファイルを返す（`/` は `dist/index.html`）
- キャッシュヘッダー: `index.html`・`sw.js`・`manifest.json` は `no-cache`、
  ハッシュ付きアセット（`*-xxxxxx.js/css/mjs`）は1年 `immutable`、その他は1時間
- `sw.js` には `Service-Worker-Allowed: /` を付ける
- CORS: 全許可はしない。同じオリジンか、ホストが localhost・`allowedClients` の中の IP（既定はこの PC と Tailscale）・`*.ts.net`・この PC のホスト名のページ（ポートは問わない）と、`access.local.json` の `extraOrigins` だけ（`backend/access_control.py`）
