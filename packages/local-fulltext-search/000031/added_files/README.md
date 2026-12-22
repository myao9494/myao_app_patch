# local-fulltext-search

ローカルPCおよび必要に応じて Tailscale VPN 経由で私的利用する、全文検索専用の Web アプリです。

## 目的

- **ファイル内容の全文検索**を中心にする
- 画像など本文抽出しないファイルは、補助的にファイル名検索で拾えるようにする
- Google のようなシンプルな検索UIで使えるようにする
- 主にローカル利用を前提としつつ、必要に応じて Tailscale 経由でアクセスできるようにする

## 前提

- インターネット公開はしない
- 一般公開向けの認証・認可は対象外
- 公開サービスにはしない。ただし接続元（この PC と Tailscale だけ）・Host・Origin は確かめ、CORS は許可リスト（下の「ほかの PC から使う」）
- 開発は macOS で行う
- Windows でも動作確認・デバッグする
- パス差異に注意し、内部では正規化して扱う

## 想定技術

- Backend: Python + FastAPI
- Frontend: React + Vite
- 配布形態: Vite でビルドした PWA フロントエンドを FastAPI から同一オリジン配信
- Full-text search: SQLite FTS5

## 対応ファイル

### 本文抽出あり
- `.md`
- `.json`
- `.txt`
- `.xml`
- `.excalidraw`
- `.dio`
- `.excalidraw.md`
- `.dio.svg`
- `.pdf`
- `.docx`
- `.xlsx`
- `.xlsm`
- `.pptx`
- `.msg`
- `.eml`

### ファイル名のみ検索対象
- `.png`
- `.jpg`
- `.jpeg`
- `.gif`
- `.webp`
- `.heic`
- `.svg`
- `.bmp`
- `.tif`
- `.tiff`
- `.mp3`
- `.m4a`
- `.aac`
- `.wav`
- `.flac`
- `.aif`
- `.aiff`
- `.alac`
- `.m4p`

### 設定から追加可能
- 本文抽出対象として任意のテキスト拡張子を追加できる
- ファイル名のみ検索対象として任意の拡張子を追加できる

## 仕様書

- 開発時の入口（守ること・ドキュメント索引）: `claude.md`
- コア仕様の要約と開発ルール: `AGENTS.md`
- モジュール構成と責務: `docs/architecture.md`
- テストの実行方法: `docs/testing.md`
- 機能別の詳細仕様: `docs/`（索引は `claude.md`）
- 配布・起動手順: `docs/runtime_and_distribution.md`
- 初期の全体仕様と実装範囲（経緯の確認用）: `spec/product_spec.md`、`spec/phase1.md`

## 開発方針

- まずは最小構成で動くものを作る
- 全文検索アプリとして独立させる
- 既存のファイル名検索ツールとは分離する
- 将来の拡張を見越して責務分離する
  - `api/`
  - `services/`
  - `extractors/`
  - `db/`
  - `models/`

## メモ

- Tailscale 経由でアクセスする場合も、公開インターネットには出さない
- API にログインは無い。`start_windows.bat` と `start_dev.sh` の既定はどちらも `127.0.0.1`（自端末のみ）。他の端末から使うときだけ `BACKEND_HOST=0.0.0.0 ./start_dev.sh` のように明示する。
  `0.0.0.0` で待ち受けても、使える接続元は既定でこの PC と Tailscale だけ（`access.local.json`。下の「ほかの PC から使う」）。
  ファイルの削除は、さらに起動ごとのトークン（`GET /api/session`、`X-Session-Token`。同じオリジンの画面だけが受け取れる）が要る
- Outlook・OneNote の抜粋は HTML エスケープして返す（メール本文の HTML を画面で動かさない）

### ほかの PC から使う（接続元の制限）

待ち受けはほかの PC にも開いていますが、使える相手を絞っています（`access_control.py`。gantt・excalidraw・file_manager・Local-fulltext-search で同じ書き方）。

- 既定で使えるのは、この PC（`127.0.0.1`・`::1`）と Tailscale（`100.64.0.0/10`・`fd7a:115c:a1e0::/48`）からだけです。家の LAN の IP（`192.168.…`）などからは 403 になります。この PC 自身の IP（自分の PC から自分の LAN の IP で開いたとき）は設定にかかわらず使えます。
- ブラウザの URL のホスト名は、`localhost`・IP アドレス・`*.ts.net`（Tailscale の MagicDNS）・この PC のホスト名が使えます
- 変えるときは、リポジトリの直下の `access.example.json` を `access.local.json` という名前でコピーして書き換えます（Git に入れません。書き換えると次のリクエストから効き、再起動は要りません。書き方を間違えると既定に戻り、ログに理由が出ます）

```json
{
  "allowedClients": ["127.0.0.1", "::1", "100.64.0.0/10", "fd7a:115c:a1e0::/48", "192.168.1.0/24"],
  "extraHosts": ["mac-mini"],
  "extraOrigins": []
}
```

- `allowedClients`: 使ってよい接続元の IP・範囲（書いたもので既定を置き換えます。空にはできません）
- `extraHosts`: ブラウザの URL に使うほかのホスト名（例: Tailscale の短い名前が PC のホスト名と違うとき）
- `extraOrigins`: ほかの画面から書き込みさせるときのオリジン（例: `app://obsidian.md`）

- ファイル操作系はサーバが動いているマシン側で実行される前提

## 今回の実装範囲

現時点では、以下を実装しています。

- 対象ファイルは上記「対応ファイル」の既定拡張子一式
- 画像・音声ファイルはファイル名のみ検索対象にできる
- FastAPI バックエンド
- React + Vite フロントエンド
- SQLite FTS5 による全文検索
- 日本語など空白で区切られない連続文字列は、補助 bi-gram インデックスで部分一致検索できる
- 検索時に指定した `フルパス + 階層数 + 対象拡張子` を対象にしたオンデマンドインデックス更新
- `mtime + size` ベースの差分更新
- 本文抽出の並列実行によるインデックス高速化
- 同一の `フルパス + 階層数 + 対象拡張子 + 除外キーワード` に対して、一定時間以内なら再走査を省略するキャッシュ
- Google 風の最小 UI

今回は以下を実装していません。

- OCR
- 追加拡張子向けの専用抽出器拡充
- インターネット公開向けの認証・防御

## ディレクトリ構成

```text
backend/
  app/
    api/          HTTP エンドポイント
    db/           全文検索DBの接続とスキーマ
    extractors/   ファイル種別ごとのテキスト抽出
    models/       API の入出力モデル
    services/     全文インデックス・検索・設定・変更追跡・スケジューラー
    vector/       Embedding・ベクトルDB・ベクトル検索・AIインプットのエクスポート
  data/           検索DB・ベクトルDB・設定ファイル（Git 管理外）
  tests/
  requirements.txt
  run.py
frontend/
  src/            React ソース（api/ components/ styles/）
  dist/           ビルド済み成果物（バックエンドが配信）
launcher/
  src/launcher_app/   Python ランチャー（macOS Cocoa 専用）
  windows/            Windows WPF ランチャーと発行済み成果物
models/           ベクトルモデルの配置先（Git 管理外）
docs/             機能別の仕様書
spec/             初期の仕様書
```

各モジュールの責務は `docs/architecture.md` を参照。

## テスト

```bash
cd backend && .venv/bin/python -m pytest
cd frontend && npm test && npm run typecheck
cd launcher && PYTHONPATH=src ../backend/.venv/bin/python -m pytest tests
```

バックエンドのテストは、データ保存先をテストごとの一時フォルダへ隔離して実行する（稼働中の `backend/data` には触れない）。詳細は `docs/testing.md`。

## 起動手順

起動方法は 2 通りあります。

- 開発用の一括起動: `start_dev.sh`
- 配布先向けの直接起動: `backend/run.py`

最小の起動方法:

```bash
cd /path/to/Local-fulltext-search
./start_dev.sh
```

このスクリプトの既定値:

- Backend bind: `127.0.0.1:8079`（自端末のみ。他の端末から使う場合は `BACKEND_HOST=0.0.0.0` を指定）
- Frontend build: `frontend/dist` を生成
- Web/Search API URL: `http://127.0.0.1:8079/`
- 外部Openハブ（別アプリ）: `http://127.0.0.1:8001/`
- 起動前に管理対象の`8079`だけを停止してから起動。8001には触れない

この方法は開発用です。  
`start_dev.sh` は `npm install` / `npm run build` を使うため、Node.js / npm が必要です。ランチャー自動起動に必要な Python 依存も `backend/.venv` にインストールします。

必要なら環境変数で上書きできます。次の例は、同じネットワーク上の他の端末からも接続できるようにする場合です（API に認証は無いため、信頼できるネットワークでのみ使用してください）。

```bash
BACKEND_HOST=0.0.0.0 BACKEND_PORT=8079 ./start_dev.sh
```

検索画面・検索・設定・click・保存場所表示は8079が担当します。検索結果を開く8001は別の必要アプリが提供する既存Openハブであり、このリポジトリは起動・停止・再実装しません。ランチャーとWebは従来の`/api/fullpath?path=...`と`/?path=...`へ送るだけです。詳細は[`docs/open_hub.md`](docs/open_hub.md)を参照してください。

## 配布運用

会社PCなどでフロントエンドのビルド環境を用意できない運用を想定し、`frontend/dist/` はリポジトリに含めて配布します。  
そのため、配布先で Node.js / npm がなくても、Python 環境があればバックエンド起動だけで画面を開けます。

配布先で必要な前提:

- Python 3.14 系が入っていること（Mac・Win11 とも 3.14.9 で動作確認。`pydantic` 2.11 以前は 3.14 用のビルド済みパッケージが無いため `requirements.txt` で 2.12.5 に固定している）
- `setup_windows.bat`（GPU は `setup_windows_cuda.bat`）が 1 回実行できること。`backend\.venv` を作り、版固定の `backend/requirements-lock.txt` を pip で入れる（uv は不要）
- `frontend/dist/` が clone / pull した内容に含まれていること
- デスクトップランチャー依存も `backend/requirements.txt` に含まれていること
- Windows でランチャーを使う場合は、発行済み WPF 版（`launcher/windows/publish/`）が含まれていること

配布先で不要なもの:

- Node.js
- npm
- フロントエンドの再ビルド
- 仮想環境

### 1. バックエンド

```bash
cd backend
pip install -r requirements.txt
python run.py
```

Windows の場合:

```powershell
cd backend
python -m pip install -r requirements.txt
python run.py
```

Windows でパスや起動ディレクトリの差異を避けたい場合は、リポジトリ直下の `start_windows.bat` をダブルクリックします。既定ポート `8079` が使用中なら、その待ち受けプロセスを停止してから `backend/run.py` を起動します。

`python run.py` の既定値:

- API: `http://127.0.0.1:8079`
- Health check: `http://127.0.0.1:8079/api/health`
- デスクトップランチャー: `SEARCH_APP_LAUNCHER_AUTOSTART=1` が既定で、起動時に子プロセスとして開始する

バインドアドレスを変更する場合:

```bash
SEARCH_APP_HOST=0.0.0.0 SEARCH_APP_PORT=8079 python run.py
```

Windows PowerShell:

```powershell
$env:SEARCH_APP_HOST="0.0.0.0"
$env:SEARCH_APP_PORT="8079"
python run.py
```

### 1-0. Windows で NVIDIA GPU（CUDA）を使う場合

pip だけで構築できる（uv・Node.js は不要）。Python 3.14 と、PyPI・download.pytorch.org への接続が必要。

1. `nvidia-smi` を実行し、`CUDA Version: 12.6` 以上（ドライバ 560 以上が目安）と表示されることを確認する。表示されない・古い場合は、NVIDIA 公式サイトから GPU 用ドライバを入れて再起動する。
2. `setup_windows_cuda.bat` を実行する（`backend\.venv` の作成、CUDA 12.6 版 torch 約 2GB と固定版の依存の導入、GPU 認識の確認まで行う）。
3. 最後に `CUDA Available : True` と GPU 名が表示されれば成功。`False` のときはドライバを更新して 2 を再実行する（CPU でも動作はする）。
4. `start_windows.bat` で起動する。

- 必要なのは NVIDIA ドライバだけ。CUDA Toolkit・cuDNN・環境変数の設定は不要（torch に同梱）。
- GPU を使わない場合は `setup_windows.bat`（CPU 版）を使う。

### 1-1. 配布先での最短起動手順

フロントエンドのビルド環境がない端末では、`frontend/dist/` をそのまま使って FastAPI から配信します。

初回のみ:

```powershell
cd backend
python -m pip install -r requirements.txt
```

起動コマンド:

```powershell
cd backend
$env:SEARCH_APP_HOST="127.0.0.1"
$env:SEARCH_APP_PORT="8079"
python run.py
```

別PCから同一ネットワーク経由で開きたい場合:

```powershell
cd backend
$env:SEARCH_APP_HOST="0.0.0.0"
$env:SEARCH_APP_PORT="8079"
.venv\Scripts\python.exe run.py
```

起動後のアクセス先:

- ローカルPCで使う場合: `http://127.0.0.1:8079/`
- 別端末から使う場合: `http://<このPCのIPアドレス>:8079/`

### 2. フロントエンドのビルド

```bash
cd frontend
npm install
npm run build
```

Windows でも同じです。

生成物:

- `frontend/dist/`

通常はこの生成物を FastAPI がそのまま配布します。  
配布先で Node.js / npm がない場合は、この手順は不要です。  
開発中に API 接続先だけ変えたい場合は、ビルド時に次のように指定できます。

```bash
VITE_API_BASE_URL=http://mac-mini:8079 npm run build
```

指定しない場合、フロントエンドは同一オリジンの `/api/...` を参照します。

注意:

- `start_dev.sh` の既定 bind は `127.0.0.1:8079`
- `python run.py` の既定 bind は `127.0.0.1:8079`
- どちらも既定ポートは `8079`

### 3. 使い方

1. 検索語を入力する
2. 検索対象フォルダのフルパスを入力する
3. 階層数を入力する
4. 必要なら `検索対象に追加` でフォルダまたは Web URL を登録する
5. 必要ならハンバーガーメニューから `インデックス更新間隔(分)` を変更する
6. 必要ならハンバーガーメニューから `対象拡張子` を選ぶ
7. `Search` を実行する

検索時の動作:

- 指定した `フルパス + 階層数` の組み合わせに対応するインデックスがなければ作成する
- 検索対象フォルダが登録済みなら、フォルダ未指定検索では有効な検索対象フォルダを順次対象にする
- 既存インデックスがあり、前回更新から設定時間以内なら再走査しない
- 設定時間を超えていれば差分更新してから検索する

`階層数` の意味:

- `0`: 指定フォルダ直下のファイルを対象
- `1`: 指定フォルダ直下 + 1階層下までを対象
- `2`: 指定フォルダ直下 + 2階層下までを対象

`フォルダ選択` について:

- フロントから `フォルダ選択` を押すと、サーバを動かしているマシン側でネイティブのフォルダ選択ダイアログを開く
- macOS と Windows を対象にしている
- GUI が使えない環境では、フルパスを直接コピペする

`対象拡張子` について:

- 既定で選択できるのは `.md`, `.json`, `.txt`, `.xml`, `.excalidraw`, `.dio`, `.excalidraw.md`, `.dio.svg`, `.pdf`, `.docx`, `.xlsx`, `.xlsm`, `.pptx`, `.msg`, `.eml` と画像・音声系拡張子
- デフォルトはすべて選択（選択を保存した後に加わった拡張子は、選ばれていない。例: `.eml`）
- ハンバーガーメニュー内で変更できる
- 本文抽出対象 / ファイル名のみ対象の追加拡張子も保存できる
- 検索バー右側の拡張子入力は検索結果の絞り込み用で、インデックス対象設定とは別

## 他端末での復旧

このリポジトリだけで、新しい端末にアプリ本体を復旧できます。  
ただし、検索対象の実ファイル群そのものは別途その端末または到達可能な共有先に存在している必要があります。

復旧時の前提:

- Python 3.14 系が入っていること（3.14.9 で動作確認）
- 検索対象のフォルダに、その端末から実際にアクセスできること
- 初回起動時はネットワーク越しに Python 依存取得ができること
- `frontend/dist/` がリポジトリに含まれていること

復旧手順:

1. リポジトリを clone する
2. `setup_windows.bat`（GPU は `setup_windows_cuda.bat`）を実行する。`backend\.venv` を Python 3.14 で作り、`backend/requirements-lock.txt` を入れる
3. 必要なら `SEARCH_APP_HOST` / `SEARCH_APP_PORT` を設定して `start_windows.bat` で起動する（`backend\.venv\Scripts\python.exe run.py` と同じ）
4. 画面を開いて、検索対象フォルダのフルパスと階層数を入力して `Search` を 1 回実行する
5. その検索時に DB が作成され、対象ファイルのインデックスが順次作られる

DB について:

- DB ファイルは配布していない
- バックエンド起動時に `data` ディレクトリが自動作成される
- スキーマはアプリ起動時に自動作成される
- 既定の DB パスは、起動ディレクトリに依存せず常に `backend/data/search.db`
- 同じ `backend/data/` 配下に `exclude_keywords.txt`, `web_exclude_keywords.txt`, `hidden_indexed_targets.txt`, `synonym_groups.txt`, `obsidian_sidebar_explorer_data_path.txt`, `python_venv_path.txt`, `index_selected_extensions.txt`, `custom_content_extensions.txt`, `custom_filename_extensions.txt` も保存される
- 検索対象フォルダは `search_target_folders.txt` ではなく SQLite の `targets` テーブルに保存される
- 保存先を変えたい場合は `SEARCH_APP_DATA_DIR` と `SEARCH_APP_DB_NAME` で上書きできる

例:

```bash
cd backend
SEARCH_APP_DATA_DIR=/path/to/app-data SEARCH_APP_DB_NAME=search.db python run.py
```

復旧できるもの:

- アプリ本体のコード
- 空の DB とスキーマ
- 対象ファイルを再走査して作る検索インデックス

復旧できないもの:

- 以前の DB にだけ入っていた検索キャッシュ
- 元ファイルが存在しない検索データ
- その端末から到達できない共有パスの内容

## DB の保守（空き領域の回収）

検索対象フォルダの削除や大量の再インデックスを繰り返すと、SQLite は削除済みの領域をファイルに残すため、
`backend/data/search.db` が実データよりはるかに大きくなることがあります（数十倍になる場合もあります）。
このアプリが新しく作った全文検索DBは、インデックス済みフォルダの削除とインデックスの初期化のあとに、空いた領域を自動で返します。
以前の版で作った DB と、FTS 索引に残る削除済みデータ、ベクトルDBは自動では縮みません。
アプリを停止した状態で次を実行すると、全文検索DBとベクトルDBの空き領域をまとめて回収します。

```bash
cd backend && .venv/bin/python compact_db.py
```

- 検索結果・クリック履歴・設定は変わりません。
- 処理中は一時的に DB と同程度の空きディスクを使います。
- アプリが稼働中の場合は何もせず終了します。

## API 概要

検索

- `GET /api/search` / `POST /api/search`: 検索（`search_type`: `hybrid` 既定 / `vector` / `keyword`）
- `POST /api/search/indexed`: 既存インデックスだけを使う検索（インデックス更新を行わない）
- `POST /api/search/click`: 検索結果を開いた回数の記録
- `GET /api/index`: Everything 互換のファイル名・フォルダ名検索
- `POST /api/gantt/tasks/{task_id}/open-input`: gantt タスク入力画面を開く
- `GET /api/search-sources` ほか: 追加の検索対象（Outlook・OneNote・Everything）の一覧・検索・開く（`docs/search_sources_spec.md`。PC ごとの設定は `backend/data/search_sources.json`）

インデックスと設定

- `GET /api/index/status` / `POST /api/index/cancel` / `POST /api/index/reset`
- `GET /api/index/settings` / `PUT /api/index/settings` / `GET /api/index/synonyms`
- `PUT /api/index/settings/launcher-memo`: ランチャーの常時保持メモだけを保存する（共有設定の一括保存はメモを書き戻さない）
- `GET` / `PUT /api/index/settings/launcher-slash-commands`: ランチャーの OpenCode ペインで使う独自スラッシュコマンド（/pass など）の一覧を読む・丸ごと保存する（`backend/data/launcher_slash_commands.json`）
- `GET /api/index/failed-files`
- `GET /api/index/skipped-links`: 走査でたどらなかったフォルダのリンク（ジャンクション・シンボリックリンク）のうち、未確認のもの
- `POST /api/index/skipped-links/acknowledge`: 案内したリンクを確認済みにする
- `GET /api/index/missing-targets`: フォルダが見つからない（移動・削除・未接続のドライブ）有効な検索対象のうち、未確認のもの
- `POST /api/index/missing-targets/acknowledge`: 案内した見つからない検索対象を確認済みにする
- `GET /api/index/targets` / `DELETE /api/index/targets`
- `GET` / `PUT` / `POST` / `DELETE /api/index/search-targets`
- `GET /api/index/search-targets/coverage` / `POST /api/index/search-targets/reindex`
- `GET /api/index/scheduler` / `POST /api/index/scheduler/start`

ベクトル検索の管理

- `POST /api/vector/model/load` / `GET /api/vector/model/status`
- `POST /api/vector/index/start` / `POST /api/vector/index/cancel` / `GET /api/vector/index/progress` / `GET /api/vector/index/stats`
- `POST /api/vector/index/pending-deletions`: 差分更新で削除対象になるファイルの事前確認
- `POST /api/vector/index/update-file`: 単一ファイルの差分更新
- `POST /api/vector/benchmark/text`: 渡した本文のチャンク化・推論時間の測定（何も保存しない）
- `GET /api/vector/dictionary/status`

AIインプット（エクスポート）

- `POST /api/export/ai-html` / `POST /api/export/ai-html/download` / `POST /api/export/ai-html/save` / `POST /api/export/ai-html/save-parts`（社内AIの上限 20 万文字・4.5MB に合わせて分割した HTML の保存）
- `POST /api/export/ai-bundle/generate` / `POST /api/export/ai-bundle/save`: 統合マークダウン + 図面PDF（1 ページ 1 図。最大サイズ既定 10MB を超えたら分割）
- `POST /api/export/resolve-links`: ノート間リンクの展開結果
- `GET /api/export/config` / `POST /api/export/config` / `POST /api/export/open-folder`

ファイル・フォルダ・ランチャー

- `DELETE /api/files/{file_id}?expected_path=...`: ファイルの物理削除。`expected_path` は必須で、`file_id` の指すファイルのパスと一致するときだけ削除する（不一致は 409）。`X-Session-Token`（`GET /api/session`）が要る（無い・違うときは 403）
- `GET /api/session`: ファイルの削除のトークン `{token}`（起動ごとに変わる。同じオリジンの画面と Origin の無いリクエストにだけ返す）
- `POST /api/files/open-location`
- `POST /api/folders/pick`
- `GET /api/launcher/status` / `POST /api/launcher/start` / `POST /api/launcher/stop` / `POST /api/launcher/restart`
- `GET /api/health`

### `GET /api/search`

必須:

- `q`
- `index_depth`

任意:

- `full_path`
  - 絶対パス、または Windows の UNC パスを指定する
  - 空文字なら既存 DB 全体を対象に検索する
- `search_all_enabled`
  - UI の「全データベース」状態を渡すためのフラグ
  - `full_path` も同時に渡した場合は、そのパス条件を保持したままオンデマンド再インデックスだけ抑止する
- `skip_refresh`
  - `true` の場合、検索前の再インデックスを抑止して既存 DB だけを検索する
- `source_type`
  - `local`、`web`、または両方を対象にする `local_web`。省略時は `local`
- `refresh_window_minutes`
- `regex_enabled`
- `search_target`
  - `all`, `body`, `filename`, `folder`, `filename_and_folder`
- `include_path_in_filename`
  - 既定 `true`。ファイル名検索で、登録した対象フォルダからの相対パス（フォルダ名）も対象にする。`false` でファイル名だけを対象にする
  - 全語がフォルダ名だけで一致するファイルは、個別には返さない（フォルダ結果として返る）。少なくとも 1 語はファイル名・本文などで一致する必要がある
  - `POST /api/search/indexed` も同名の項目を受け付ける
- `index_types`
  - 検索前のオンデマンド再インデックス対象拡張子
- `types`
  - 検索結果を絞り込む拡張子
- `exclude_keywords`
- `date_field`
- `sort_by`
- `sort_order`
- `created_from`
- `created_to`
- `limit`
- `offset`
- `include_snippets`
  - `false` の場合、スニペット生成を省いて軽量に返す

### `POST /api/search`

- 外部アプリ連携では、こちらを推奨
- JSON body で受けるので、Windows の UNC パスや日本語パスを扱いやすい
- パラメータは `GET /api/search` と同じ
- 指定フォルダのインデックスが古い場合は、必要に応じて再インデックスしてから検索する

例:

```json
{
  "q": "見積",
  "full_path": "\\\\vss45\\一行課\\資料",
  "index_depth": 2,
  "refresh_window_minutes": 60,
  "regex_enabled": false,
  "types": ".md,.json,.txt,.pdf,.docx,.xlsx,.pptx,.msg,.mp3,.m4a",
  "exclude_keywords": "node_modules\n.git",
  "limit": 20,
  "offset": 0
}
```

### `POST /api/search/indexed`

- 既存 DB だけを使って検索する
- 入力は `q` と `folder_path`
- `folder_path` 配下を深さ無制限で検索する
- 再インデックスは行わない
- 既に作成済みの DB を使った高速な絞り込み用途に向いている

例:

```json
{
  "q": "見積",
  "folder_path": "\\\\vss45\\一行課\\資料"
}
```

### `POST /api/folders/pick`

- サーバ側でネイティブのフォルダ選択ダイアログを開く
- 返り値は `full_path`

## 実装メモ

- パス処理は `pathlib` を使用
- 検索対象の `full_path` は相対パスを受け付けず、絶対パス / UNC パスのみ扱う
- 保存時は正規化したパスを `as_posix()` で保持
- 差分更新は `mtime` と `size` で判定
- 削除ファイルは DB から自動削除
- DB にはフォルダ登録設定ではなく、`フルパス + 階層数 + 対象拡張子 + 除外キーワード` 単位の内部ターゲットキャッシュを保存
- FTS5 は `file_segments` と連動するトリガで更新

## 外部アプリ連携

他アプリから本アプリを呼び出す場合は、UI 用 URL を開くより、バックエンド API を直接呼ぶ方が扱いやすいです。

- 最新化しながら検索したい: `POST /api/search`
- 既存 DB だけで検索したい: `POST /api/search/indexed`
- ブラウザや手動確認向け: `GET /api/search`

理由:

- `full_path` に Windows の UNC パスをそのまま載せやすい
- クエリ文字列の組み立てやエスケープを気にしなくてよい
- 将来、呼び出し元が増えても仕様を固定しやすい

### UI をフォルダ指定付きで開く

画面を開くだけでよい場合は、次のクエリ文字列で初期値を渡せます。

- `q`
- `full_path`
- `index_depth` 省略時は `1`
- `search_all`
  - `1`, `true`, `yes`, `on` のいずれかで有効

`q` と `full_path` の両方がある場合、または `q` と `search_all` がある場合は、初回表示時に自動で検索を実行します。

例:

```text
http://127.0.0.1:8079/?q=見積&full_path=%2FUsers%2Fname%2FDocuments&index_depth=2
```

Windows で UNC パスを渡す場合も、URL に入れるときは必ず URL エンコードしてください。

### Windows の UNC パスについて

たとえば次のようなパスを渡せます。

```text
\\vss45\一行課\資料
```

ただし成立条件は次の通りです。

- バックエンドが動いているマシンから、その共有パスに実際にアクセスできること
- Windows の共有を使うなら、通常はバックエンドも Windows 側で動かすこと
- 呼び出し元では URL を手書き連結せず、HTTP クライアントの JSON 送信機能を使うこと

macOS や Linux でバックエンドを動かしている場合、`\\server\share\...` をそのまま解決できるとは限りません。  
その場合は、OS 側で共有をマウントしたローカルパスを渡してください。

### 連携例

JavaScript / TypeScript:

```ts
await fetch("http://127.0.0.1:8079/api/search", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    q: "見積",
    full_path: String.raw`\\vss45\一行課\資料`,
    index_depth: 2,
    refresh_window_minutes: 60,
    regex_enabled: false,
    types: ".md,.json,.txt,.pdf,.docx,.xlsx,.pptx,.msg,.mp3,.m4a",
    exclude_keywords: "node_modules\n.git",
    limit: 20,
    offset: 0,
  }),
});
```

PowerShell:

```powershell
$body = @{
  q = "見積"
  full_path = "\\vss45\一行課\資料"
  index_depth = 2
  refresh_window_minutes = 60
  regex_enabled = $false
  types = ".md,.json,.txt,.pdf,.docx,.xlsx,.pptx,.msg,.mp3,.m4a"
  exclude_keywords = "node_modules`n.git"
  limit = 20
  offset = 0
} | ConvertTo-Json

Invoke-RestMethod `
  -Uri "http://127.0.0.1:8079/api/search" `
  -Method Post `
  -ContentType "application/json; charset=utf-8" `
  -Body $body
```

## 注意

- 現在のドキュメントはコードを正として更新しています
- 以前の「フォルダ登録ベース」の記述は現行実装とは一致しません
- VPN 経由で Vite 開発サーバを使う場合は、`frontend/vite.config.ts` の `allowedHosts` と `VITE_API_BASE_URL` を環境に合わせて調整してください
