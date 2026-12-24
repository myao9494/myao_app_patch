# File Manager

React + FastAPI による軽量ファイルマネージャーです。3ペイン構成で、左右のファイル一覧と検索ペインを並べて操作できます。検索ペイン下部にはサーバーターミナルも埋め込めます。

## 概要

- フロントエンド: React + TypeScript + Vite
- バックエンド: FastAPI
- 検索:
  - `Live`: file_manager 内部 API によるディレクトリ走査
  - `Index(L)` / `Index(R)`: 外部の Local-fulltext-search (`http://localhost:8079`) を利用
  - `Index(ALL)`: 外部の file_index_service (`http://localhost:8080`) を利用
  - `Fulltext(ALL)`: 外部の Local-fulltext-search (`http://localhost:8079`) を利用
- Git の差分: ファイル・フォルダの右クリック「差分を表示」と、余白の右クリック「このフォルダの差分を表示」で、外部の差分アプリ visual-diff-tool (`http://127.0.0.1:8078/?git_path=...`) の Git差分（HEAD と作業ツリー）を新しいタブで開く。Git 管理下が前提（[docs/pane_context_menu.md](docs/pane_context_menu.md)）
- 配信モード:
  - 開発モード: Vite (`5173`) + FastAPI (`8001`)
  - PWA 配信モード: FastAPI (`8001`) が `frontend/dist/` を配信

## セットアップ

### バックエンド

Python は 3.14.9 を使います（`backend/.python-version`）。
macOS の `./start.sh` / `./start_dev.sh` は `backend/.venv` を自動で用意し、その Python で起動します（`./backend/ensure_venv.sh` で venv だけ用意することもできます。詳細は `docs/startup_scripts.md`）。
Windows は `setup_windows.bat` で `backend\.venv` を作ります（uv 不要。pip で `backend\requirements-lock.txt` を入れる）。

手動で用意する場合:

```bash
cd backend

python -m venv .venv
source .venv/bin/activate  # Windows: .venv\Scripts\activate
pip install -r requirements.txt   # uv を使う場合は `uv sync`

pytest -q
PYTHONPATH=. python -m uvicorn app.main:app --reload --port 8001
```

Windows 注:
- 初回は `setup_windows.bat` を実行して `backend\.venv` を作ります（Python 3.14 が必要。起動スクリプトからも自動で呼ばれます）
- `requirements.txt` は下限だけなので、手で pip install するときも `requirements-lock.txt`（`uv.lock` と同じ版）を使います
- Server Terminal を安定して使うには、仮想環境へ `pywinpty` が入っていることを推奨します
- `pywinpty` は管理者権限不要で、通常の `pip install -r requirements.txt` で導入できます
- Windows の既定は `cmd.exe` + パイプ実装です
- `cmd.exe /Q` で起動し、Windows のロケールに応じた文字コードで入出力します
- `pywinpty` を試す場合だけ `FILE_MANAGER_WINDOWS_TERMINAL_BACKEND=winpty` を設定します
- ドライブ文字のないネットワークフォルダ（`\\server\share\...`）は `cmd.exe` がカレントにできないため、そこだけ自動で PowerShell で開きます
- ほかの場所でも PowerShell を使いたい場合だけ `FILE_MANAGER_WINDOWS_TERMINAL_SHELL=powershell` を設定します

### フロントエンド

```bash
cd frontend

npm install
npm run dev
npm run build

npm test        # vitest
npx tsc -b      # 型チェック
npm run lint    # ESLint
```

## 起動方法

### 開発モード

```bash
./start_dev.sh
```

- フロントエンド: `http://localhost:5173`
- バックエンド API: `http://localhost:8001/api`

### PWA 配信モード

```bash
./start.sh
```

- アプリ本体: `http://localhost:8001`
- バックエンド API: `http://localhost:8001/api`
- 実行時に `frontend/dist/` を最新化するため、フロントエンドをビルドします

### Windows

- 開発モード: `start.bat`
- 本番相当の配信: `start_windows_prod.bat`

注:
- `start_windows_prod.bat` も `http://localhost:8001` の単一ポート配信です
- `frontend/dist/` が必要です
- 初回は `setup_windows.bat` で `backend\.venv` を作ります。起動は常に `backend\.venv` の Python を使います

## 環境変数

`backend/.env.example` を `backend/.env` にコピーして使用します。

主な設定:

- `FILE_MANAGER_BASE_DIR`: デフォルトのベースディレクトリ
- `FILE_MANAGER_START_DIR`: 起動時に表示するディレクトリ（省略時はベースディレクトリ）
- `FILE_MANAGER_OBSIDIAN_BASE_DIR`: Obsidian デイリーフォルダのベースディレクトリ
- `FILE_MANAGER_FILE_IO_WORKERS`: ファイルI/O専用ワーカー数（既定16、4〜64に制限）
- `FILE_MANAGER_ALLOWED_ORIGINS` / `FILE_MANAGER_ALLOWED_HOSTS`: 別ホストの画面からの操作や社内DNS名でのアクセスを許可する（`access.local.json` の `extraOrigins`・`extraHosts` と同じ。[docs/security.md](docs/security.md)）
- 接続元（既定はこの PC と Tailscale だけ）: リポジトリの直下の `access.local.json`（例: `access.example.json`。[docs/security.md](docs/security.md) の 0.）

ハンバーガーメニューの設定は `backend/settings.local.json`（PC ごとの設定。変わった内容はコミットしない）に保存されます。
初回は既存の `backend/settings.json` の内容を引き継ぎます。

## URL パラメータ

起動時に特定のパスを開けます。

```text
http://localhost:5173/?path=/Users/username/Documents
```

UNC パスも指定可能です。

```text
http://localhost:5173/?path=\\server\share\folder
```

挙動:

- フォルダパス: そのフォルダを開く
- ファイルパス: 親フォルダへ移動
- 存在しないパス: エラー表示後、デフォルトパスへ戻る

## 主な機能

- 3ペインレイアウト（左 / 中央 / 検索）
- ファイル一覧表示
  - 左・中央ペインでは、フォルダ行を選択（またはカーソルを合わせて）`d` を押すと、配下を含む最新更新日時を Date 列に表示
  - 共有フォルダへの負荷を抑えるため、通常の一覧取得では再帰走査せず、集計はハンバーガーメニューの「Folder Date Max Items」（初期値20,000項目）とAPIタイムアウト内に制限
  - 左・中央ペインでは、`G` を押すとペイン内の全フォルダを並列にGit確認。Git列は作業ツリー変更を`G`、未Pushを`Push`、未Pullを`Pull`、両方を`C`、Git管理外または差分なしを`-`で表示し、ホバーで件数・変更ファイルを確認可能。`G` はVS Codeを開き、`Push`・`Pull`・`C` は対象フォルダへのcdを含むGitコマンドをクリップボードへコピー
  - 左・中央ペインでは、`O` を押すと現在のフォルダをFinder／Explorerで開く
  - `T` のテキストファイル作成ではファイル名と拡張子を個別に指定可能。既定拡張子はハンバーガーメニューの「Default Text Extension」で保存・変更できる
  - `N` はアクティブカーソル行をリネームし、ファイル名と拡張子を個別に指定可能。`R` は一覧を再読み込み
- 戻る / 進む / 上の階層へ移動
- ドラッグ&ドロップ
- 一括コピー / 一括移動 / 一括削除（ファイルが勝手に消えない安全設計: [docs/file_safety.md](docs/file_safety.md)）
  - 削除はゴミ箱へ（フォルダは階層ごと）。ゴミ箱に入れられない場合は完全削除せずエラー
  - 同名の項目がある場合は上書き確認を出し、確認するまで何も変更しない。上書きされた既存ファイルはゴミ箱へ
  - 同一ドライブ内の移動は即時（リネーム）、別ドライブはコピー → 検証 → 移動元を削除
- Markdown エディタモーダル
  - Obsidianライクなプレビュー表示と `Cmd/Ctrl+L` によるチェックリスト切り替え
- テキスト / コード用ファイルエディタモーダル
  - 最上部1行集約ヘッダー、コード編集領域の最大化
  - VS Code Dark+ 準拠の配色（Pythonの `def`, `class`, 組み込み型/関数, docstring, デコレータ等）、行番号表示、シンタックスハイライト付きで `.py` / `.ts` / `.json` / `.txt` などを編集
  - エディタ内全文検索（`Cmd/Ctrl+F`、`Enter`/`Shift+Enter`、循環、構文ハイライト共存）
- Obsidian / VSCode / Jupyter / Excalidraw / Finder or Explorer 連携
- Obsidian 今日のフォルダを開く機能
- 検索ペイン
  - `Live`
  - `Index(L)` / `Index(R)`
  - `Index(ALL)`
  - `Fulltext(ALL)`
  - タイプフィルタ
  - 深さ指定
  - ファイル名フィルタ
  - 正規表現モード
- サーバーターミナル
  - 右ペイン下部に常駐
  - WebSocket + PTY 経由でローカルシェルに接続
  - 予期しない切断時は0.5〜5秒のバックオフで自動再接続
  - Windows では `cmd.exe` を既定シェルとして使用
  - Windows では既定でパイプ実装を使い、必要時のみ `pywinpty` を明示有効化
  - Windows の `cmd.exe` では入力はフロント側で行バッファ管理し、Enter 時にまとめて実行
  - Tab で現在行のパス補完が可能
  - `Open Left` / `Open Center` は同じパスでも明示的に再接続可能

## API

全エンドポイントの一覧とレスポンス形式は [docs/architecture.md](docs/architecture.md) の「API設計」を参照してください。

## ドキュメント

- [アーキテクチャ設計書](docs/architecture.md)
- [ファイル操作の安全設計](docs/file_safety.md)
- [セキュリティ設計](docs/security.md)
- [APIタイムアウトとフリーズ防止](docs/api_timeout.md)
- [Quick アプリ](docs/quick_app_guide.md)
- [開発仕様書 (claude.md)](docs/claude.md)
- [テキスト / コードエディタ仕様書](docs/code_editor.md)
- [Markdownビューワ / エディタ仕様書](docs/markdown_viewer.md)
- [PWA デプロイメントガイド](docs/pwa_deployment.md)
- [起動スクリプト仕様書](docs/startup_scripts.md)
- [Obsidian 今日のフォルダ連携](docs/obsidian_daily.md)
- [Everything 連携マニュアル](docs/everything_manual.md)
