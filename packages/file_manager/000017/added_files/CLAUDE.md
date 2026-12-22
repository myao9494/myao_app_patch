# CLAUDE.md - File Manager プロジェクト

## プロジェクト概要

React + FastAPIによる軽量ファイルマネージャー。
`/Users/username/projects/file_viewer`（Flask版）を参考に、モダンな技術スタックで再構築。

## 開発方針

### TDD（テスト駆動開発）

1. テストを先に書く
2. テスト失敗を確認
3. 実装してテストを通す
4. リファクタリング

### コード規約

- 各ファイル冒頭に日本語コメントで仕様を記述
- TypeScript: 厳密な型定義を使用（`any` は使わない。catch 節は `unknown` + `utils/errorMessage.ts`）
- Python: 型ヒントを使用
- ルーター（`backend/app/routers/`）は入力の受け取りとレスポンスだけを担当し、処理本体は `backend/app/services/` に置く
- ファイルI/Oを伴う処理はスレッドプールで実行する（読み取り系は `run_with_timeout`、書き込み系は `run_in_io_thread`）
- 画面の操作（キー操作・クリック・ドラッグ&ドロップ）を変えるときは、先に画面操作テスト（`frontend/src/components/FileList.ui.test.tsx` など。jsdom と偽バックエンド `src/test/fakeBackend.ts` を使う）を追加する
- `FileList.tsx` に機能を足すときは `components/fileList/` の部品・フックに分けて置く（構成は `docs/architecture.md`）
- 変更後は `pytest` / `npm test` / `npx tsc -b` / `npm run lint` がすべて通ること

### ファイル操作の安全ルール（最重要）

**ファイルが勝手に消えないこと**を最優先にする。詳細は `docs/file_safety.md`。

- 削除はゴミ箱へ。ゴミ箱への移動に失敗しても完全削除へフォールバックしない（完全削除はゴミ箱のない本当のネットワークドライブのみ）
- 移動先・コピー先に同名の項目があれば、利用者が上書きを確認するまで何も変更しない
- 別ドライブへの移動は「全件コピー → 検証 → 移動元が全件コピー済みか再確認」してから移動元を削除する。途中で失敗したら移動元を残す
- 上書きで置き換える既存ファイルはゴミ箱へ退避する。フォルダ同士は統合し、移動先にしかないファイルは残す
- ファイル保存はアトミック書き込み、アップロード・新規作成・リネームは既存ファイルを上書きしない
- Undo 履歴には実際に成功した項目だけを記録する
- これらを変える変更には `backend/tests/test_file_safety.py` のテストを先に追加する

## プロジェクト構造

```
file_manager/
├── backend/                 # FastAPI バックエンド (Port 8001)
│   ├── app/
│   │   ├── main.py          # エントリーポイント（ルーター登録・設定API・/ と /quick の静的配信）
│   │   ├── config.py        # 環境変数設定・UI設定ファイル（settings.local.json）
│   │   ├── security.py      # Host / Origin 検証（docs/security.md）
│   │   ├── schemas.py       # 共有スキーマ
│   │   ├── task_manager.py  # 非同期タスクの進捗・キャンセル
│   │   ├── routers/         # API入口: files / operations / viewer / launcher / everything / fulltext / history / clipboard / terminal
│   │   └── services/        # 処理本体: paths / trash / deletion / transfer / fileio / obsidian
│   └── tests/               # pytest テスト
├── frontend/                # React フロントエンド (PC向けファイルマネージャー本体)
│   └── src/                 # api / components / contexts / hooks / types / utils（純粋関数はテスト付き）
├── frontend-quick/          # React フロントエンド (スマホ特化クイック検索・編集アプリ)
│   └── src/
│       ├── api/             # APIクライアント
│       ├── components/      # UIコンポーネント (検索、閲覧、編集、設定)
│       └── utils/           # 設定管理、電話番号抽出
├── docs/                    # ドキュメント
├── CLAUDE.md                # このファイル
└── AGENTS.md                # 他のAIエージェント向け（CLAUDE.md を参照）
```

詳細な構成は `docs/architecture.md` を参照。

## Quick アプリ（スマホ特化クイック検索・編集）

スマートフォンからの端末内データアクセス・検索・連絡先取得・簡易編集に特化した独立フロントエンド。
本体に影響を与えない疎結合設計で、バックエンドの `/quick/` パスから配信されます。

- **URL**: `http://<ホスト>:8001/quick/` （Tailscale: `http://mineomacbook-air.taild3cb7c.ts.net:8001/quick/`）
- **検索**: `/Users/mine/000_work` を対象に、全文検索（Local-fulltext-search: 8079番、深さ20階層再帰）とファイル名検索をハイブリッド実行。キーワード一致箇所（`<mark>`）をカード内にハイライト表示
- **連絡先クイックアクション**: 本文内の電話番号を自動抽出し、ワンタップで電話発信（`tel:`）やコピーが可能
- **対応形式**: Markdown (`.md`), テキスト (`.txt`), Excalidraw (`.excalidraw`, `.excalidraw.md`), DrawIO/SVG (`.drawio.svg`, `.svg`)
- **レンダリング表示**: 見出し、チェックボックス、コードブロック、コールアウト、GFMテーブル（アライメント、インライン装飾、スマホ横スクロール対応）、URL自動リンク化（同一タブ遷移でブラウザの戻るボタンが利用可能）、Mermaidダイアグラム（```mermaid をSVGで動的レンダリング）、Obsidian画像構文（`![[image.png]]`、Vault内自動探索、相対パス）やExcalidraw図面埋め込み（`![[図.excalidraw|1475]]`）を含むフルレンダリング表示
- **Obsidian・Excalidrawスマート図面描画**:
  - Obsidian Vault ルート（`.obsidian`）の動的探索と Vault 相対パス（`01_data/...`）の自動解決
  - `![[図.excalidraw]]` 埋め込み時、Obsidian Excalidraw Cards と互換性のある FNV-1a ハッシュにより `.excalidraw-cache` のプレビューPNG/SVGを自動検出してインライン描画
  - `.excalidraw.md` ファイル直接オープン時、図面プレビュー画像表示 ＋ Excalidraw起動ボタン（Port 3001）を提供
- **履歴・ルーティング同期**: ファイル閲覧時にURLクエリパラメータ（`?file=...`）とHistory APIを同期。外部リンクからブラウザの「戻る」ボタンで戻った際、トップ画面に戻らず開いていたファイル画面が自動復元される
- **編集機能**: 閲覧画面からワンタップで編集モードへ切り替え、端末内ファイルを即時更新
- **ホスト設定**: UIの設定モーダル（⚙️）からTailscaleドメインやホスト名、ポートを柔軟に変更・保存可能

## 開発サーバー

| サービス | ポート | コマンド |
|----------|--------|----------|
| Backend | 8001 | `PYTHONPATH=. python -m uvicorn app.main:app --reload --port 8001` |
| Frontend | 5173 | `npm run dev` |

### 起動スクリプト
一括起動・ポート解放機能付きのスクリプトを使用できます：
- **本番モード（PWA配信）**: `./start.sh`
- **開発モード**: `./start_dev.sh`
- **Windows**: `start.bat` (開発), `start_windows_prod.bat` (本番)。`.bat` は ASCII だけで書く（cmd が日本語を読み違えるため）。ポートを使っている**このアプリのプロセスだけ**を止める（`scripts/stop_own_server.ps1`）

詳細は `docs/startup_scripts.md` および `docs/server_setup.md` を参照。

### PWA配信モード

本番モード（`./start.sh`）では、バックエンドがフロントエンドのビルド済みファイル（`frontend/dist/`）を配信します。

- **単一ポート(8001)**でアプリ全体が動作
- PWAとしてインストール可能（ホーム画面に追加）
- フロントエンドのAPI URLは相対パス（`config.ts`の`API_BASE_URL = ""`）
- 開発時はViteのプロキシ設定で`/api`をバックエンドに転送

詳細は `docs/pwa_deployment.md` を参照。

## 環境変数設定

デフォルトのベースディレクトリは環境変数で設定します。これにより、異なる環境（自宅macOS / 会社Windows）でも`.env`ファイルを変更するだけで動作します。

### 設定方法

1. `backend/.env.example` を `backend/.env` にコピー
2. `FILE_MANAGER_BASE_DIR` を環境に合わせて設定

### 設定例

**macOS/Linux:**
```env
FILE_MANAGER_BASE_DIR=/Users/username/Documents
FILE_MANAGER_OBSIDIAN_BASE_DIR=/Users/mine/000_work/obsidian-dagnetz/01_data
```

**Windows:**
```env
FILE_MANAGER_BASE_DIR=C:\Users\username\Documents
```

**Windowsネットワークフォルダ:**
```env
FILE_MANAGER_BASE_DIR=\\server\share\folder
```

**その他の主な設定**（すべて `backend/.env.example` に記載）:

| 変数 | 説明 |
|------|------|
| `FILE_MANAGER_START_DIR` | 起動時に表示するフォルダ（省略時はベースディレクトリ） |
| `FILE_MANAGER_OBSIDIAN_BASE_DIR` | Obsidian 今日のフォルダの作成先 |
| `FILE_MANAGER_FILE_IO_WORKERS` | ファイルI/O専用スレッド数（既定16、4〜64） |
| `FILE_MANAGER_PREFERENCES_FILE` | UI設定ファイルの場所（既定 `backend/settings.local.json`） |
| `FILE_MANAGER_ALLOWED_ORIGINS` | 書き込み操作を追加で許可するオリジン（docs/security.md） |
| `FILE_MANAGER_ALLOWED_HOSTS` | 追加で許可するホスト名（`access.local.json` の `extraHosts` と同じ。`*` は使えない） |
| `FILE_MANAGER_PORT` | バックエンドのポート（既定 8001。Windows の起動スクリプトと開発用 Vite のプロキシも従う。同じ PC で 8001 を別アプリが使うときに変える） |

### UI設定ファイル

ハンバーガーメニューの設定（エディタ設定・APIタイムアウト・リンク置換など）は `backend/settings.local.json` に保存される。
このファイルは `.gitignore` に書いてあるが、今はリポジトリにも 1 つ入っている。変わった内容をコミットすると、パッチで会社の PC の設定まで上書きするので、コミットしない。
Git から外すときも、パッチの適用で会社の PC のファイルが消えるので、先に myao-patch-bridge 側の用意をする。
まだ作成されていない場合は、以前の `backend/settings.json` の内容を初期値として読み込む。

### 動作の仕組み

1. バックエンド起動時に `.env` から `FILE_MANAGER_BASE_DIR` を読み込み
2. フロントエンドは起動時に `/api/config` から設定を取得
3. フロントエンドはビルド済み（dist）でも動作（バックエンドから動的に取得するため）

## サーバーセットアップ

1. **バックエンドの依存関係インストール**
   - Windows: `setup_windows.bat` を実行する（`backend\.venv` を作り、`requirements-lock.txt` を pip で入れる。uv 不要）
   - macOS: `./backend/ensure_venv.sh`（`start.sh` / `start_dev.sh` からも自動で呼ばれる）
   - 依存の版は `backend/uv.lock` を正とし、`requirements-lock.txt` はそこから書き出す（`docs/startup_scripts.md`）
2. **フロントエンドの依存関係インストール**
   ```powershell
   cd frontend
   npm install
   ```
3. **開発サーバーの起動 (両方)**
   ```powershell
   .\start.bat
   ```

## URLパラメータ

フロントエンドは起動時にURLクエリパラメータからパスを読み取ります。

### 基本的な使用方法

```
http://localhost:5173/?path=/Users/username/Documents
```

### Windowsネットワークフォルダ（UNCパス）

```
http://localhost:5173/?path=\\server\share\folder
```

URLエンコードが必要な場合：
```
http://localhost:5173/?path=%5C%5Cserver%5Cshare%5Cfolder
```

### ファイルパスの自動処理

ファイルパスがURLで指定された場合、自動的に親フォルダにリダイレクトされます：

```
http://localhost:5173/?path=/Users/username/Documents/file.txt
↓ 自動リダイレクト
http://localhost:5173/?path=/Users/username/Documents
```

この機能により、ファイルパスを直接URLに貼り付けても、そのファイルが入っているフォルダが表示されます。

### エラー処理

存在しないパスが指定された場合、以下の動作をします：

**URLパラメータで存在しないパスを指定した場合:**
- エラートースト通知を表示
- URLパラメータを削除
- デフォルトパス（バックエンドの開始ディレクトリ: `FILE_MANAGER_START_DIR` / `FILE_MANAGER_BASE_DIR`）に移動

**パス入力フィールドで存在しないパスを入力した場合:**
- エラートースト通知を表示
- 入力フィールドを元のパスに戻す
- 現在のパスを維持

トースト通知は自動的に5秒後に消えますが、×ボタンで手動で閉じることもできます。

### 注意事項

- **クロスプラットフォーム**: バックエンドが動作しているOSのパス形式を使用してください
  - macOS/Linux: `/Users/name/folder`
  - Windows: `C:\Users\name\folder` または `\\server\share\folder`
- **パス形式**: 絶対パスを推奨（相対パスはベースディレクトリからの相対パスとして扱われます）
- **セキュリティ**: 相対パスで `..` を使ってベースディレクトリの外へ出るものは拒否されます（絶対パスはそのまま扱います）
- **ファイル指定**: ファイルパスを指定すると親フォルダに自動リダイレクトされます

## 参照プロジェクト

- **file_viewer**: `/Users/username/projects/file_viewer`
  - `app.py`: メインFlaskアプリ
  - `templates/base.html`: ツールバーアイコンの参照元

## 主要コンポーネント

### App.tsx

メインレイアウトおよびグローバル設定。以下の機能を管理：

- ヘッダーメニュー（ハンバーガーメニュー）
  - テーマ切り替え（Light/Dark）
  - Text Files オープン設定（Web App Editor / Visual Studio Code）
  - Markdown オープン設定（Web App Editor / Obsidian or Web App Editor / Obsidian or Visual Studio Code）
  - APIタイムアウト設定（設定値はバックエンド settings.local.json に保存、デフォルト10秒）
  - リンク置換設定（パスマッピング編集モーダル、入力フォーム/JSONハイブリッド、新サーバー接続確認テスト機能付き）
  - ストレージリセット（localStorage初期化）

### FileList.tsx

メインのファイル一覧コンポーネント。以下の機能を含む：

- ツールバー（base.html準拠のアイコン）
- 検索バー
- フィルタバー（ラベル簡略化、1行表示、ファイル・フォルダ切替対応）
- **Obsidian 今日のフォルダ**: 年月日（YYYY/MM/DD）のフォルダを自動作成して開く
- ファイル/フォルダテーブル（パスコピー用アイコン付き）
- ドラッグ&ドロップ
  - **Shift+ドラッグ**: テーブル行上でも範囲選択開始可能（ホバー効果を無視）
- **同一ペイン内移動の確認**:
  - 同一ペイン内でのファイル/フォルダ移動時のみ確認ポップアップを表示（誤操作防止）
  - 異なるペイン間移動は確認なし
- **ファイルダブルクリック処理**（バックエンドの`/api/open/smart`で判定）:
  - `.excalidraw*` → Excalidraw (localhost:3001)
  - `.ipynb` → JupyterLab (localhost:8888/lab/tree)
  - `.md`（obsidianあり） → Obsidian URI
  - `.md`（obsidianなし） → アプリ内Markdownエディタ
  - `.pdf` → **Mac**: ブラウザの別タブで開く / **Windows**: OSデフォルトアプリ
  - `.lnk`（Windowsショートカット） → 参照先がフォルダならそのペインで参照先へ移動（参照先がなければエラー表示、ファイル等は従来どおりOSで開く）
  - その他 → OSデフォルトアプリ（Preview、Excel等）
- 右クリックメニュー
  - HTMLファイル（.html, .htm）: **HTMLプレビューを開く**（ブラウザの新規タブでレンダリング表示）
  - プログラムコードファイル: コードで開く（VS Code）、エディターで開く（内蔵エディタ）、実行
  - Zipファイル: Zip解凍
  - 共通: 名前を変更、削除、コピー、切り取り、貼り付け
- **ペイン背景・テーブルヘッダー右クリックメニュー（PaneContextMenu）**
  - 余白部分やテーブルヘッダー（Name, Size, Date, Git等）の右クリックで表示
  - **リスト取得(check_box)**: 一覧をMarkdownチェックボックス形式（`- [ ] {name}`、フォルダも末尾スラッシュなし）でクリップボードにコピー
  - **リスト取得(箇条書き)**: 一覧をMarkdown箇条書き形式（`- {name}`、フォルダも末尾スラッシュなし）でクリップボードにコピー
  - **リスト取得(リンク付)**: 一覧をObsidian貼り付け用のフルパスリンク付きMarkdown形式（`- [{name}]({fileUri})`）でクリップボードにコピー（スペース等を含む場合は `<file:///...>` 記法）
  - **隣のペインで開く**: 現在のフォルダを隣のペイン（左ペインなら中央ペイン、中央ペインなら左ペイン）で開く（操作ペインのフォーカスは維持）
- Markdownエディタモーダル（新規作成・編集）
- **戻る/進むボタン**: カーソル位置と選択状態も履歴と一緒に保存・復元
- **キーボードショートカット**: Ctrl+Left(戻る), Ctrl+Right(進む), Ctrl+Up(上の階層へ), a(フォルダ追加、左/中ペインのみ), r(再読み込み/更新、左/中ペインのみ), n(リネーム、左/中ペインのみ)

### FileSearch.tsx

ファイル検索コンポーネント（Everything風）。以下の機能を含む：

- **検索モード**（検索ペイン上部のボタン。L は左ペイン、R は右ペインのフォルダ以下）:
  - **OFF**: 検索しない ★デフォルト
  - **Live(L)** / **Live(R)**: その場でフォルダを調べる
  - **Index(L)** / **Index(R)**: 全文検索のインデックスで調べる（階層指定対応）
  - **Index(ALL)**: 全ての監視パスをファイル名で調べる（Everything風）
  - **Fulltext(ALL)**: 登録したすべてのフォルダを本文で調べる
- リアルタイム検索（デバウンス800ms、IME入力中は保留・確定時に即時実行）
- タイプフィルタボタン（全、F、D）でファイル/フォルダを絞り込み
- 検索階層の指定（+/-ボタンで調整、初期値1、0=無制限）
- 除外パターンの設定（node_modules, .git等、カンマ区切り）
- 各結果のパスコピー用アイコンボタンを追加
- **リンクボタン**: 各検索結果にリンクコピーボタン（🔗アイコン）を追加
- **右クリックメニュー**: 「リンクを開く」オプションでパスをブラウザで開く
- フォルダ/ファイルの分離表示
- コンパクトなUI設計（検索ペインはウィンドウ幅の30%）
- 監視パス管理（追加/削除、スキャン状態表示）
- **日本語部分一致検索対応**（例: 「申告」→「確定申告.pdf」）

### 検索インデックス（外部サービス連携）

Index(L/R)・Fulltext(ALL) は **Local-fulltext-search**、Index(ALL) は **File Index Service** に接続します。

**File Index Service のリポジトリ**: `/Users/username/projects/file_index_service`

| 検索モード | 接続先 | 説明 |
|-----------|--------|------|
| Live(L) / Live(R) | file_manager内部API | リアルタイムファイル検索 |
| Index(L) / Index(R) | Local-fulltext-search (port 8079) | 指定パス以下のインデックス検索 |
| Fulltext(ALL) | Local-fulltext-search (port 8079) | 登録したすべてのフォルダの本文検索 |
| Index(ALL) | File Index Service (port 8080) | 全監視パスの検索 |

**接続設定（File Index Service）:**
- サービスURL: `http://localhost:8080`（デフォルト）
- 設定場所: 検索ペインの設定ボタン（⚙️）→「インデックスサービスURL」
- 設定はlocalStorageに保存されます

**ステータス表示:**
- ● 準備完了 (ファイル数): サービス接続済み、インデックス準備完了
- ○ 準備中...: サービス接続済み、インデックス構築中
- ✕ 接続エラー: サービスに接続できない

**Windows環境での使用:**
- Windows版Everythingを使用する場合は、EverythingのHTTPサーバーを有効化
- ポート8080で起動し、このfile_managerから接続可能

**インデックス技術仕様:**
SQLite FTS5を使用した高速検索システム。クエリ長に応じて最適なインデックスを自動選択：

| クエリ長 | インデックス | 速度 | 説明 |
|---------|-------------|------|------|
| 3文字以上 | FTS5 trigram | ~0.03秒 | 日本語含む部分一致 |
| 2文字 | bigramテーブル | ~0.06秒 | 2文字ペア完全一致 |
| 1文字 | LIKE検索 | 遅い | フォールバック |

**関連ファイル（フロントエンド）:**
- `frontend/src/api/indexService.ts`: 外部サービスAPIクライアント
- `frontend/src/hooks/useFiles.ts`: 外部サービス用フック（useExternalIndexSearch等）
- `frontend/src/components/FileSearch.tsx`: 検索コンポーネント（モード切替対応）

### API エンドポイント

全エンドポイントの一覧とレスポンス形式は `docs/architecture.md` の「API設計」を参照。主なもの:

#### ファイル操作

| メソッド | パス | 説明 |
|----------|------|------|
| GET | /api/files | ファイル一覧取得 |
| GET | /api/path-info | パス種別判定（ファイル/ディレクトリ） |
| GET | /api/shortcut-target | Windows ショートカット（.lnk）の参照先と種別 |
| GET | /api/search | ファイル名のライブ検索 |
| DELETE | /api/delete | ゴミ箱に移動（JSONボディで `path` を指定。ロック時は 409 + `locked_by`） |
| POST | /api/delete/batch | 一括でゴミ箱に移動 |
| POST | /api/create-folder | フォルダ作成（既存があれば 400） |
| POST | /api/create-file | ファイル作成（既存があれば 400） |
| POST | /api/update-file | ファイル更新（アトミック書き込み） |
| POST | /api/rename | リネーム（既存があれば 400） |
| POST | /api/move | 1件移動（Undo/Redo用、同名があれば 409） |
| POST | /api/move/batch | 一括移動（同名衝突時は `overwrite=true` のときだけ置き換え） |
| POST | /api/copy/batch | 一括コピー（同上） |
| GET | /api/tasks/{id}/progress | 非同期タスクの進捗 |
| POST | /api/tasks/{id}/cancel | 非同期タスクのキャンセル |
| POST | /api/unzip | ZIP解凍 |
| POST | /api/clipboard/copy | クリップボードにコピー (Windows) |
| POST | /api/upload | ファイルアップロード（同名は別名で保存） |
| GET | /api/download | ダウンロード |
| GET | /api/view-pdf | PDFインライン表示 |
| GET | /api/view-html | HTMLインラインプレビュー表示 |
| GET | /api/view-image | 画像インライン表示 |
| GET | /api/folder-images | フォルダ内画像一覧取得（階層指定対応） |
| GET | /api/obsidian/daily-path | Obsidian今日のフォルダ取得・作成 |
| POST | /api/open/smart | 拡張子・設定に応じて開く |
| GET | /api/fullpath | フルパスでファイルを開く（外部連携。OS のアプリを起動するものは、知らないサイトからのリンクだけ確かめるページ） |
| POST | /api/fullpath/open | 確かめるページの「開く」（トークンが要る） |
| GET | /api/session | 危険な操作のトークン（同じオリジンだけ） |
| GET | /api/config | 設定の取得（apiTimeout含む） |
| POST | /api/config/preferences | 設定の保存（apiTimeout含む） |
| WS | /api/terminal/ws | サーバーターミナル（`?token=` が要る） |

#### インデックス管理（外部サービス）

インデックス管理APIは外部サービス（file_index_service）に移行しました。

| メソッド | パス | 説明 |
|----------|------|------|
| GET | http://localhost:8080/status | インデックス状態取得 |
| POST | http://localhost:8080/rebuild | インデックス再構築 |
| GET | http://localhost:8080/paths | 監視パス一覧 |
| POST | http://localhost:8080/paths | 監視パス追加 |
| DELETE | http://localhost:8080/paths?path=... | 監視パス削除 |

詳細は `/Users/username/projects/file_index_service/README.md` を参照。

## テスト実行

```bash
# バックエンド
cd backend
source .venv/bin/activate
pytest -q                    # pyproject.toml で testpaths / pythonpath を設定済み
ruff check app tests         # 任意（pip install ruff）

# フロントエンド
cd frontend
npm test                     # vitest（純粋関数のテストと、jsdom 上の画面操作テスト *.ui.test.tsx）
npx tsc -b                   # 型チェック
npm run lint                 # ESLint

# Quick アプリ
cd frontend-quick
npm test
```

## セキュリティ考慮事項

詳細は `docs/security.md`。

- 接続元の IP は既定でこの PC と Tailscale だけ（`access.local.json`、例は `access.example.json`。`backend/app/access_control.py` は gantt・excalidraw・Local-fulltext-search と同じファイル）
- 外部サイトからの書き込み操作・ターミナル接続を Origin 検証で拒否（同一オリジン・localhost・Tailscale・自ホスト名・`extraOrigins`・`FILE_MANAGER_ALLOWED_ORIGINS`）
- DNSリバインディング対策として Host 検証（localhost・IP・`*.ts.net`・自ホスト名・`extraHosts`・`FILE_MANAGER_ALLOWED_HOSTS`）
- CORS は上の Origin 検証で許可したオリジンのみ
- ターミナル・実行・OS での起動はトークン（`GET /api/session`、`X-Session-Token`、WebSocket は `?token=`）が要る。`GET /api/fullpath`・`GET /api/open-path` は、自分のアプリ・ブックマーク・ほかのアプリからのリンク（`Sec-Fetch-Site` が none・same-origin・same-site か、`Referer` が許可リストの中）ならそのまま OS のアプリで開き、知らないサイトからなら確かめるページを返す（`app/security.py` の `opened_from_trusted_page`）
- 相対パスはベースディレクトリ外を拒否。静的配信・ZIP解凍・アップロードは対象フォルダの外へ書き込まない
- 認証はないため、信頼できるネットワーク（自宅・Tailscale・VPN）で使うこと

## 実装済み機能（更新）
 
 1. バックエンドAPI: 
    - ファイル操作: get, delete, create-folder, create-file, update-file, rename
    - **安全な移動**: 同一ドライブ内は os.rename で即時移動。別ドライブは コピー → 検証 → 移動元が全件コピー済みか再確認 → 削除。失敗時は移動元を残す（docs/file_safety.md）
    - **一括操作**: move/batch, copy/batch (並列処理、非同期モードでは進捗表示とキャンセルに対応)
 2. ドラッグ&ドロップのバックエンド連携 (ドラッグによる移動)
 4. **ファイルアップロード/ダウンロード**:
    - ダウンロード: ネイティブ実装、ブラウザ経由
    - アップロード: **Explorer / Finderからのファイル・フォルダドラッグ＆ドロップ対応** (OSからのファイルおよびフォルダドロップに対応。`webkitGetAsEntry` APIによる再帰スキャンでサブフォルダ・ファイル・空フォルダの階層構造を保持してアップロード、バックエンド側での親階層自動作成・パストラバーサル防止を完備。同名ファイルは上書きせず「name (1).ext」で保存)
 5. **OS連携 (Windows/macOS)**:
    - **クリップボード連携**: アプリ内のコピー (Ctrl+C) をOSクリップボード (Explorer) に同期。
    - **差分アプリ連携**: ファイル・フォルダの右クリック「差分を表示」と、余白の右クリック「このフォルダの差分を表示」で、visual-diff-tool（`127.0.0.1:8078/?git_path=...`）の Git差分を新しいタブで開く（`docs/pane_context_menu.md`）。右クリックメニューは、描画した大きさで画面の内側に収める（`utils/menuPosition.ts`）
    - **外部アプリ**: VSCode, Explorer, Antigravity（macOSにおいて `Antigravity.app` / `Antigravity IDE.app` の両インストールパスを自動検出し、存在するほうを優先的に起動するように拡張）, Jupyter, Excalidraw, Obsidian, ゴミ箱, Test Folder
    - **ファイル削除**: ゴミ箱へ移動（Windows は SHFileOperationW、それ以外は send2trash）。フォルダは階層を保ったまま移動。ゴミ箱に入れられない場合はエラーにし、完全削除しない（本当のネットワークドライブのみ完全削除）。
    - **削除失敗時の自動回復機能**: ファイルが他のプロセス（Excelなど）によりロックされて削除できない場合、`Rstrtmgr.dll` (Restart Manager API) を使用してロックしているプロセス(PIDおよびプロセス名)を自動検知します。ユーザーの同意ダイアログをフロントエンドで表示し、承認を得たうえでプロセスを強制終了 (TerminateProcess / SIGTERM) させてから削除をリトライする機能を有しています。
 6. **フォルダ履歴検索**:
    - `Ctrl + R` で起動し、過去に移動したフォルダ履歴をインクリメンタル検索可能なモーダルを追加。
    - 独立したUIコンポーネント (`FolderHistoryModal`) を使用し、フルテキスト検索と類似のUXを実現。
 7. **フィルタ機能の拡張**:
    - ファイル一覧の「常用」拡張子フィルタ（デフォルト設定含む）に `.bat` および `.sh` を追加。
 8. **APIリクエスト タイムアウト制御とフリーズ防止**:
    - ネットワークドライブ遅延対策として、APIリクエストにデフォルト10秒のタイムアウトを適用。
    - バックエンドの `normalize_path` のファイルシステムアクセス（I/O）を排除し、文字列正規化に変更することでパス解決時のハングを防止。
    - ファイルI/Oを伴うAPIはすべてスレッドプールで実行し、読み取り系は設定した `apiTimeout` の秒数で `asyncio.wait_for` によるタイムアウト制限を適用。
    - ハンバーガーメニューから設定変更でき、値はバックエンドの `settings.local.json` に保存される。
    - アップロード・移動・コピー・削除・保存・解凍は、途中で通信だけ切れて「失敗」と誤表示されないようタイムアウトの対象外。
 9. **リンク置換（URL・パスマッピング）によるリンク切れ防止**:
    - DNSがない社内ネットワークでのサーバーIP・ホスト名変更（5年周期など）に対応するため、古いリンク（UNCパスやWeb URLなど）を自動で最新の有効なリンクに変換する機能を実装。
    - 設定は `{ "新サーバーのベースアドレス": "旧サーバーアドレス1,旧サーバーアドレス2" }` 形式で保持し、バックエンドで自動展開して適用。
    - ハンバーガーメニュー内の「リンク置換設定の編集...」ボタンから、入力フォーム（簡易UI）とバリデーション機能付きのJSON直接編集（詳細UI）のハイブリッド形式で編集可能。右上の「新サーバーの接続確認」ボタンから、入力された新サーバーの接続テスト（ローディング、成功✅、失敗⚠️とツールチップによるエラー詳細表示）を実行できる。
 10. **リッチ画像ビューワー (Rich Image Viewer)**:
    - バックエンド API `GET /api/view-image?path=...` による高速配信（PNG, JPG, GIF, SVG, WEBP, BMP, ICO, AVIF等）。
    - フロントエンドの大画面プレビューモーダル (`ImagePreviewModal`) を大幅強化：
      - **複数画像グリッド表示 (Grid View)**: フォルダ内の全画像ファイルをサムネイルカードでタイル状に一覧表示（小・中・大サイズ切替対応）。サムネイルクリックで単一プレビューへ展開。ツールバーの「グリッド表示」ボタン（`LayoutGrid`）またはショートカットキー `G` で単一プレビューと相互にシームレス切り替え。
      - **上キー（ArrowUp）でのグリッド表示復帰**: 単一プレビュー（拡大プレビュー）表示中に上矢印キー（`↑` / `ArrowUp`）を押すと、即座にフォルダ内ファイルのグリッド表示に戻る（今見ていた画像の選択状態とスクロール位置を維持）。
      - **階層指定（depth）によるサブフォルダ画像一覧表示**:
        - グリッドヘッダーのステッパー（`[-] 階層: X [+]`）で探索する階層深さ（0〜5、初期値0）を指定可能。
        - 階層数を増やすと、バックエンド `GET /api/folder-images` が指定階層数だけ下のサブフォルダ内画像を高速再帰収集（`.git` や `node_modules` は除外）。
        - サブフォルダ内の画像カードには相対パス（例: `subfolder/image.png`）が表示され、単一プレビュー時の前後ナビゲーションにも全階層の画像がシームレスに反映される。
      - **右クリックメニュー起動**: ペイン余白・ヘッダー（`PaneContextMenu`）およびアイテム行（`ContextMenu`）に「画像を表示」を追加。現在フォルダ内の画像を即座にプレビュー（画像がない場合はトーストで通知）。
      - **マウスホイールズーム**: マウスカーソル位置を中心にスムーズに拡大・縮小（0.1倍〜30倍、トラックパッドピンチ対応）。
      - **ドラッグによるパン移動**: Pointer Events API により拡大した画像を滑らかに掴んで移動。背景クリック判定と分離し誤終了を防止。
      - **ダブルクリック操作**: 画面フィット ⇔ 拡大表示を瞬時にトグル。
      - **実寸 (1:1) / 画面フィット / プリセット**: 自然解像度での100%等倍表示、画面フィット、ズームプリセットメニュー。
      - **回転・反転**: 90°回転（時計/反時計回り）、水平反転（左右）、垂直反転（上下）。
      - **ピクセル補間 (Pixelated)**: ドット絵や微細アイコン、PNGスクリーンショットをくっきり表示する補間切替。
      - **ナビゲーションミニマップ**: 拡大時に右下に画像全体と現在枠を表示し、クリック/ドラッグで視点移動。
      - **ダークモード対応＆アイコン視認性保護**: `data-theme` に完全連動。SVGアイコンの `fill: none` および `stroke: currentColor`、文字色を厳格に保護し、黒塗りつぶし・文字消失を防止。
      - **高解像度レンダリング（文字ボケ防止）**: PNG, JPG, SVG, WebP, AVIF等のテキストや線画画像において文字がぼやける問題を解消。自然解像度（`naturalSize`）に基づき最適な基準フィットサイズ（`baseFitSize`）を算出して適用。静止時に高精細再サンプリングを許可し、`image-rendering: -webkit-optimize-contrast; high-quality` により100%等倍・拡大時も文字の輪郭がくっきり鮮明に描画される。
      - **グリッド2次元選択 & Enter展開 & プレビュー維持ナビゲーション**:
        - グリッド表示時、上下左右矢印キー（`↑` / `↓` / `←` / `→`）で動的列数計算に連動してサムネイルカードを自由に選択移動可能。グリッド移動時は親コンポーネント（FileList）の再描画を遮断し、`scrollIntoView({ behavior: "auto" })` により遅延ゼロの即時スクロール追従と高コントラストな青枠ハイライトを実現。
        - 選択状態で `Enter` / `Return` キーまたはクリックにより、即座に該当画像を単一画像プレビュー（拡大プレビュー）として展開。
        - 展開後、前後の画像をバックグラウンドで事前読み込み（Image preloading）し、拡大プレビュー画面の状態を維持したまま矢印キー（`←` / `→` / `↑` / `↓`）で0msで次々と連続画像切り替えが可能（バックエンドにも `Cache-Control` ヘッダーを付与）。
      - **フォーカス自動制御とキー連打安定化（キーボード即時反応保証・1回即移動）**:
        - モーダル展開時に背後のパス入力欄や検索欄のフォーカスを解除（`blur()`）し、オーバーレイ要素（`tabIndex={-1}`）へ `requestAnimationFrame` で確実にフォーカスを確保。背後要素フォーカス残存によるキーイベント無視を完全根絶。
        - **1回キー押下での確実移動 & リバウンド防止**: `selectedGridIndexRef.current` を即時インクリメント/デクリメントし、1回の矢印キー押下で確実に1画像移動。親コンポーネントの古いpropsや再レンダリングによる状態巻き戻し（リバウンド）を根絶。
        - モーダルが処理したキーイベントに `e.stopPropagation()` を適用し、背後コンポーネントへのイベント漏れを遮断。
        - `FileList.tsx` 側でも `currentFolderImages` を `useMemo` でキャッシュ化し、不要な配列再生成と再レンダリングを遮断。
      - **操作中の誤クローズ防止**: 画像領域の操作で勝手に閉じず、Escキー、×ボタン、モーダル外直接クリックでのみ閉じる安全設計。
      - **クリップボードに保存**: ツールバーのコピーボタンまたは `Ctrl+C` / `Cmd+C` で画像をクリップボードにコピー（PNG Blobとして直接書き込み、他アプリへ即ペースト可能）。
      - **メタデータ表示**: ファイル名、解像度、アスペクト比、ファイルサイズ、前後送り（`←` / `→`）、フルスクリーン（`F`）、ダウンロード、別タブ表示。
 11. **左右ペイン同期移動 (Synchronized Browsing)**:
    - ヘッダー内の「同期移動」トグルボタンおよびショートカットキー `Alt + S` で有効化/解除可能（設定は localStorage に保存）。
    - 片方のペインでフォルダ移動（子フォルダへ進む、親フォルダへ戻る等）した際、もう一方のペインも連動して対応するフォルダへ移動。
    - 同一パス同期および相対サブフォルダ・親フォルダ同期をサポートし、無限ループ防止ガードを搭載。
    - 右ペインを左ペインのパスに瞬時に一致させる「左右パス同期」ボタンも提供。
 12. **検索ボックスの強化**:
    - `Ctrl/Cmd + F` または `/` キーでペイン内のファイル名検索ボックスに即座にフォーカス。
    - `Enter` で次のヒットへ移動、`Shift + Enter` で前のヒットへ戻る（循環ラップアラウンド、フォーカス維持で連続移動可能）。
    - リアルタイム件数・位置表示バッジ（検索中は `現在位置 / ヒット数`、未検索時は `全件 / 全件`）。
    - 入力中のクリアボタン（`×`）、正規表現トグル（`.*`）を実装。
    - `Escape` キーで検索クエリを全消去し、ファイル一覧テーブルへフォーカスを復帰。
 13. **Markdownビューワ／エディタの検索ボックス (Markdown Search)**:
    - `MarkdownEditorModal` に専用の検索バーを新設。
    - `Cmd/Ctrl + F` またはヘッダーの検索入力欄で即時フォーカス＆テキスト全選択。
    - `Enter` で次のマッチへ、`Shift + Enter` で前のマッチへ循環移動（`▲` / `▼` ボタンも完備）。
    - リアルタイム位置・件数表示バッジ（`現在位置 / 総件数`）、正規表現トグル（`.*`）、ワンクリッククリア（`×`）。
    - エディタペイン（Textarea）の選択範囲・スクロール追従と、プレビューペイン（HTML）の安全な `<mark>` ハイライト＆自動スクロールが完全連動。
    - `Escape` キーでクエリをクリアしエディタに復帰（モーダルは閉じない）。
 13-2. **Markdownプレビューの markdown-it 化・左右スクロール同期・リンクの移動** (docs/markdown_viewer.md):
    - プレビューを `markdown-it` で描画（GFMの表、番号付きリスト、`<URL>`・本文中URLの自動リンク、見出しの階層と id、YAMLフロントマター）。Obsidian の埋め込み・wikilink・コールアウト・`==ハイライト==`・タスクリストも維持。
    - Split 表示で左右のスクロールを元の行番号（`data-source-line`）ごとに双方向で同期。ヘッダーの「同期」ボタンで切り替え（localStorage `markdownEditor.scrollSync`）。
    - プレビューの相対パスのリンク（`[API_GUIDE.md](API_GUIDE.md)`）は同じエディタで開き（未保存なら確認）、「←」で元のファイルに戻る。
    - ライトテーマで蛍光グリーンの見出しが読めなかったのを、白地・濃い緑の見出しの配色に変更。
    - ```` ```mermaid ```` を図にする（図があるときだけ mermaid を読み込む）。検索ペインから開いたエディタでもリンク・相対パスの画像が使える。
    - 上に重なった画像プレビューなどで押した Esc では、エディタ（と共通の Modal）は閉じない（`utils/overlayKeyTarget.ts`）。
    - 編集欄に行番号と Markdown の色分け（透明なテキストエリアの後ろに色分けした文字を重ねる。`components/markdownEditor/MarkdownSourceEditor.tsx`・`utils/markdownSourceHighlight.ts`）。検索の該当箇所も編集欄に出す。
    - 左に目次（見出しが2つ以上のとき。押すとその見出しへ移動し、今読んでいる所の見出しを示す。ヘッダーの「目次」で切り替え、localStorage `markdownEditor.outline`）。
    - `Cmd/Ctrl+S` は保存して編集を続ける。ボタンは「保存して閉じる」。Enter のリスト継続・Tab・Cmd+B などの書式操作も `Cmd/Ctrl+Z` で戻せる（`utils/textReplacement.ts`）。
    - Enter のリスト継続は `*`・`+`・`1)` の形と番号付きタスク（`1. [ ]`）もそのまま続ける。
 14. **Markdownビューワ／エディタの1行集約ヘッダー＆作業領域最大化**:
    - モーダル上部に散在していた複数段（タイトル、装飾ツールバー、検索バー、ショートカット説明）および下部フッター・ステータスバーを完全撤廃。
    - 最上部のタイトル行（横1行）に「タイトル」「スリム検索バー」「表示モード切替（Edit/Split/Preview）」「ステータス（行数・未保存/保存済）」「キャンセル・保存ボタン」をコンパクトに集約。
    - 不要な装飾アイコンや説明文を排除し、モーダル内余白を最小化（8px〜12px）することで、テキスト編集領域およびMarkdownプレビュー領域を上下左右いっぱいに最大化。
    - `Cmd/Ctrl + S`（保存）、`Cmd/Ctrl + B`（太字）、`Cmd/Ctrl + F`（検索）などのキーボードショートカットはすべてそのまま動作。
 15. **Markdownプレビュー内の画像表示（相対パス・絶対パス・Obsidian構文対応）**:
    - `![alt](image.png)` などのローカル相対パスをMarkdownファイルのディレクトリ基準で自動解決。
    - バックエンド `GET /api/view-image?path=...` を経由してプレビュー内にインライン画像を安全に描画。
    - Obsidian画像埋め込み構文（`![[image.png]]`、幅指定 `![[image.png|300]]`、幅・高さ指定 `![[image.png|300x200]]`）に完全対応。
    - 外部Web画像（HTTP/HTTPS）や Data URI 画像も表示。画像の最大幅100%制限によるレスポンシブ表示。
 16. **メールファイルアイコン (.msg, .eml) のCatppuccinメールアイコン対応**:
    - Outlookメッセージファイル（`.msg`）および電子メールメッセージファイル（`.eml`）に対して、封筒デザインのメールアイコン（`/icons/catppuccin/mail.svg`）を割り当て。
    - ファイル一覧（`FileList`）およびファイル検索（`FileSearch`）で直感的なメールアイコンが表示される。
 17. **ファイル一覧テーブルのセル垂直揃え・下線浮き上がり防止 (Table Alignment Fix)**:
    - `FileSearch.css` の `.name-cell` セレクタを `.results-table .name-cell` にスコープ化し、`FileList` へのスタイル汚染を防止。
    - `FileList.css` に `.file-table td.name-cell` の `display: table-cell; vertical-align: middle;` を明示保護。
    - 日付折り返しなどで行の高さが拡張された場合でも、チェックボックス、Name、Size、Dateの全列で垂直中央揃えおよび下線（`border-bottom`）が完全に行の最下端に美しく揃うよう改善。
 18. **Obsidian Vault図面描画・Excalidrawプレビュー・Mermaid描画（Quickアプリ）**:
    - **Obsidian Vault 内図面・画像解決**: Vault ルート（`.obsidian`）の動的探索と、Vault相対パス（`01_data/...`）の自動解決をバックエンド `/api/view-image` に実装。ファイル名のみ（`Pasted image ...png`）の指定でもVault内を再帰スキャンして即時配信。
    - **Excalidraw キャッシュ連携**: Obsidian Excalidraw Cards プラグイン互換の FNV-1a ハッシュアルゴリズムにより、`.excalidraw-cache/index.json` および `[hash]_[mtime]_preview.png` を自動特定してインライン表示。
    - **Excalidraw ファイル閲覧**: `.excalidraw.md` ファイルを開いた際、生JSONではなく図面プレビュー画像と「Excalidrawで開く（Port 3001）」リンクを表示（生テキスト表示との切替可能）。
    - **Mermaid ダイアグラム**: Markdown内の ```mermaid ブロックをクライアント側でSVGダイアグラムとして動的レンダリング。ダークテーマにも自動対応。

## ドキュメント更新

変更時は以下を更新すること：

- `docs/architecture.md`: アーキテクチャ・API変更時
- `docs/file_safety.md`: 削除・移動・コピー・上書き・保存の挙動を変えたとき
- `docs/security.md`: Origin/Host 検証・パス制限を変えたとき
- `README.md`: 機能追加・セットアップ変更時
- `CLAUDE.md`: 開発方針変更時
- `docs/startup_scripts.md`: 起動スクリプトの仕様変更時
- `docs/table_alignment_fix.md`: テーブルアライメント・CSSスコープ改善仕様
- `docs/obsidian_diagram_rendering.md`: Obsidian図面描画・Excalidraw連携・Mermaid対応仕様

