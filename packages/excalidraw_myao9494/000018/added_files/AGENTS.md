# 仕様書（AI エージェント向け）

ローカルファイルを直接読み書きする Excalidraw PWA。詳細仕様は `docs/` にあり、**コードが正**。
動作を変えたら、該当する `docs/` の文書とこのファイルも同じコミットで更新すること。

## 開発ルール

- 不具合修正・機能追加は **テストを先に書く（TDD）**。保存同期は `hooks/useFileSync.test.ts`、
  Obsidian 形式は `tests/test_api_integration.py`（実ノートの往復）にならう
- コミット前に `npm test`・`npm run typecheck`・`python -m pytest tests backend` がすべて通ること
- 保存・同期（`useFileSync`・`sceneMerge`・`scene_sync.py`）を変えたら `npm run test:e2e` も通すこと（約 2 分）。
  FastAPI を 3 つ（3201〜3203）起動して「各自の PC の localhost × 共有フォルダ」を再現し、実際のブラウザで
  同時編集を試す（`e2e/`、Playwright、インストール済みの Google Chrome を使う。詳細: docs/architecture.md）
- **`dist/` は git 管理する**（ビルドできない社内 PC で使うため）。フロントエンドを変えたら
  `npm run build` で作り直し、`dist/` も一緒にコミットする。`node_modules/` は管理しない
- コメント・ドキュメント・UI 文言は日本語

## 構成（詳細: docs/architecture.md）

- フロントエンド: React 19 + `@excalidraw/excalidraw` 0.18 + Vite 5。`components/App.tsx` が画面を組み立て、
  読み込み・保存・外部更新は `hooks/useFileSync.ts`、API 呼び出しは `utils/backendApi.ts`
- バックエンド: FastAPI（`backend/main.py` はルーティングのみ。`storage.py`・`obsidian_markdown.py`・
  `obsidian_files.py`・`system_open.py`・`scene_sync.py`（同時編集）・`portable_path.py`（ほかのマシンのパスの読み替え）・`models.py`）。Python 3.14（3.14.9）。サーバーは常に `backend/.venv` の Python で動かし、
  依存は `backend/requirements-lock.txt`（版固定）を pip で入れる（会社の Windows には uv が無い。Windows は `setup_windows.bat`、Mac は `backend/ensure_venv.sh`）
- 本番: FastAPI（port 3001）が `dist/` と API を同一オリジンで配信。開発: Vite 3001 + FastAPI 8008（proxy）
- API は常に相対パス（`API_BASE_URL = ''`）

## 起動

- **本番**: `./start_servers.sh`（Windows: `start_servers.bat`。`.bat` は ASCII だけで書く。cmd が日本語を読み違えるため。テストで確かめる）。npm と node_modules があればビルドし、
  なければ git 管理の `dist/` を使う。Windows は `.dist_build/` にビルドして成功時だけ robocopy で `dist/` へ反映し、
  失敗時は既存の `dist/` で起動（エラー時は pause で止まる）。port 3001 の既存待受を終了してから FastAPI を起動し、HTTP 応答後に起動完了を表示
- **開発**: `./start_dev.sh`（Vite 3001 + FastAPI 8008。起動時に既存プロセスを終了してポートを解放）

## ファイルの読み込み（`GET /api/load-file`、詳細: docs/api.md）

- 対応: `.excalidraw`、`.excalidraw.md`、Front Matter に `excalidraw-plugin: parsed` を持つ `.md`
- 空ファイル（空白のみ含む）は要素なしの空の図面を返す
- `filepath` は `backend/portable_path.py` で読み替える（`~` の展開と、ほかのマシンのホーム `/Users/<名前>/…`・`C:\Users\<名前>\…` を
  このマシンのホームの同じ場所へ。読み込み・情報・保存・移動・SVG 保存で共通。詳細: docs/api.md）。`resolvedPath` は読み替えた後のパス
- エラー: ファイルなし 404 / JSON 不正 400（行・列・前後の行・検証詳細付き） / その他 500
- `modified`（更新日時）と `revision`（保存のたびに変わる値。未保存なら空文字）を必ず返す。外部更新検知の基準になる
- Obsidian 互換（詳細: docs/obsidian.md）
  - `.excalidraw.md` は `## Drawing` の JSON ブロック（LZString 圧縮）を取り出して返す
  - 埋め込み画像は `.obsidian/plugins/obsidian-sidebar-explorer/image_paths.json` → 同じフォルダ → 添付用サブフォルダ →
    Vault ルート → 1つ上のフォルダの順に探して `files` に含める。フォルダを Vault 外へ移動しても、
    同じフォルダ・サブフォルダの画像は URL デコード・拡張子補完・大文字小文字の違いを吸収して解決する
  - Vault 内（またはパスに `obsidian` を含む）`.excalidraw` は `shouldMigrateToMarkdown: true` を返し、
    フロントエンドが `.excalidraw.md` に変換して元ファイルを `backup/` へ移す

## 保存（`POST /api/save-file`）

- **同時編集**（ファイルサーバー上の 1 ファイルを複数人が各自の localhost から編集する。詳細: docs/features.md「同時編集」）:
  `.excalidraw-sync/<名前>.lock` を作成専用で作って PC をまたいで排他（最大 10 秒待って取れなければ 423、30 秒より古いロックは消す）→
  ディスク上の最新と要素単位でマージ（`version` が大きい方、同じなら `versionNonce` が小さい方。送られなかった要素は残す。
  削除は `isDeleted` の印、2 週間で掃除）→ バックアップ → 書き込み → `.excalidraw-sync/<名前>.rev` を更新。
  応答の `mergedRemoteChanges` が true ならほかの人の変更を含めた。実装は `backend/scene_sync.py`
- 一時ファイルに書いてから置換（原子的）。ロック時は 0.2 秒間隔で最大 10 回リトライ
- `.md` は Obsidian 形式（本文・Front Matter を維持して図面・Text Elements・Embedded Files だけ更新、画像は外部ファイル、
  バックアップは `.backup/`）。新しい画像は `{図面名}-{タイムスタンプ}.webp` に変換して保存（Pillow、品質 75、30KB 以上小さくならない・
  GIF/SVG/WebP/tif/heic/`*.drawio.*`/`*.excalidraw.*` は元の形式のまま。詳細: docs/obsidian.md）。それ以外は JSON（Vault 内の `.excalidraw` も JSON のまま）
- バックアップ: `backup/<名前>_backup_YYYYMMDD_HHMMSS.ext`（`.md` は `.backup/`）。ロックの内側で作る（マージ前の状態）。自動保存は 10 分間隔、手動保存は必ず作る。
  2 週間より古いものは削除、今日以外は各日の最新 1 件だけ残す

## 自動保存と外部更新（フロントエンド、詳細: docs/features.md）

- 要素が変わってから 10 秒後に、内容が保存済みと違えば保存（10 秒以内の変更はまとめる。要素の `customData` だけの変更も「違う」に入る）。タブが非表示になったら即時保存
- `Cmd/Ctrl + S`・保存ボタンは内容が同じでもバックアップ付きで保存
- 画面表示中は 3 秒ごと・保存前は毎回 `GET /api/file-info` でリビジョンと更新日時を確認し、変わっていれば最新を読み込んで
  画面と要素単位でマージする（`utils/sceneMerge.ts`。画面は置き換えず、未保存の編集・入力中の図形は残す。Undo 履歴に入れず通知も出さない。
  `.excalidraw`・`.excalidraw.md` 共通）
- 保存は削除済みの要素（`isDeleted`）も送る。423（ほかの人が保存中）なら 10 秒後に保存し直す
- 読み込めなかったファイルは、空の図面で上書きしないよう保存しない
- `filepath` がなければ localStorage に保存

## キーボードショートカット（入力欄にフォーカスがあるときは無効）

- `.`: ショートカット一覧ヘルプの表示 / 非表示（カテゴリ切り替え・キーワード検索付き）
- `,`: マーカーとアンダーラインの設定パネル（色・透明度・太さ。localStorage に保存）
- `M`: テキスト選択時はテキスト下半分にマーカー（矩形、既定 `#fef08a`・透明度 50%）を背面に生成してグループ化（再押下で解除）。
  未選択時はマーカー用スタイルで矩形ツールを起動し、描いた矩形が文字に重なれば文字の背面に置いてグループ化。描画後に元のスタイルへ戻す
- `U`: テキスト選択時は下端に下線（直線、既定 `#e03131`・2px）を生成してグループ化（再押下で解除）。
  未選択時は下線用スタイルで直線ツールを起動し、文字に近接すればグループ化。描画後に元のスタイルへ戻す
- `C`: 矢印なしの直線（矢印ツールで描いた矢印の矢じりを消す）
- `N`: マウス位置に基本付箋 / `W`: クリップボードのパス・URL からリンク付箋（`.py` は `cmd python`、`.sh`/`.bat` は `cmd`）
- `Option/Alt + C`: チェックモードのオン / オフ（ヘッダー左端のボタンでも切替。保存せず起動時はオフ）。
  オンの間は `M` / `U` が Esc かチェックモードをオフにするまで連続で引け（ツールを固定）、`C` は図面をクリックした位置に
  チェックマーク（✓）を連続で置く。連続描画中のダブルクリックは直前のクリックで生まれた要素を取り消して連続描画を終え、テキスト編集を優先。
  オンにした時点で描画色（文字・線）を赤に強制し、その後の変更はそのまま、オフで黒に戻す（既存要素・付箋は変えない）
- `Tab`: 選択図形を 四角形 → ひし形 → 円
- `Cmd/Ctrl + S`: 手動保存 / `Cmd/Ctrl + M`: 最前面 / `Cmd/Ctrl + B`: 最背面
- `C`/`M`/`U` の後、描かずに別ツールへ切り替えたら後処理を取り消し、スタイルも戻す

## ヘッダー（左上）

チェックモード / `+` 新規作成（テンプレート `shoki.excalidraw` から） / マーカー・下線の設定 / ショートカット一覧 /
フォルダを開く / VS Code で開く / 手動保存 / SVG で保存

画面の幅が 1240px 未満ではツールバーと重なるため、画面の下（「元に戻す」の右）に置く。Excalidraw がスマホ用の配置になる大きさでは、
ツールバーのすぐ下に置く。どちらも、メニュー・パネル・ダイアログが開いているあいだは隠す（`components/App.scss`、確認は `e2e/header-layout.spec.ts`）

## 図形リンク

`cmd ...` はコマンドと作業フォルダを見せて確かめてから、サーバーでコマンド実行（作業フォルダ = 図面のフォルダ） / `obsidian://` は OS で開く / http(s) は新しいタブ /
`.excalidraw(.md)` はこのアプリの新しいタブ / その他は port 8001 のリダイレクトサービス、なければ OS の既定アプリ。
相対パスは図面のフォルダ基準

## ドラッグ&ドロップ（詳細: docs/features.md）

画像は図面に貼る / ファイル・`.eml`・フォルダ・Outlook のメールは `uploads/` に保存してリンク付き付箋 /
**Web ページのリンク（http・https）は保存せず、URL をそのままリンクにした付箋**（クリックで新しいタブ）

## PWA

- `manifest.json`: アプリ名・テーマカラー・表示モード
- `sw.js`: `/api/*` とライブラリはネットワークのみ、ハッシュ付きアセットはキャッシュファースト、その他はネットワークファースト
- 共有ライブラリ `public/excalidraw_lib/my_lib.excalidrawlib` は FastAPI が public/ から直接配信・保存する

## エコシステム API（詳細: docs/api.md）

- `GET /api/ecosystem`: ハーネス（opencode）やほかの自作アプリ向けの名乗り（`app: "draw"`、版、`links.open` = `/?filepath={path}`、外から使ってよい読み取りの操作 `operations`）。`run-command`・保存・移動・OS のアプリ起動は載せない。実装は `backend/ecosystem.py`

## 追加機能（プラグイン）

- フロントエンドは `plugins/<名前>/index.tsx` の default（`{ id, Component }`）を `components/PluginHost.tsx` が自動で読み込み、
  `Component` に `excalidrawAPI`・`currentFilePath`・`openLink`・`setMenuItems`・`requestSave`（10 秒の自動保存を待たずにすぐ保存）・`subscribeSave`（図面を書く直前の知らせ。失敗しても保存は止めない）を渡す。`setMenuItems` で足した項目は
  `components/PluginMainMenu.tsx` がハンバーガーメニュー（Excalidraw の公式の `MainMenu`。既定の項目を同じ並びで組み立て直す）に出す。
  メニューは項目の有無にかかわらず常にこちらで組み立てる（後から `MainMenu` が加わるとボタンが 2 つ並ぶため）。バックエンドは `backend/plugins/<名前>/router.py` の `router` を
  `backend/plugin_loader.py` が自動で登録する。1 つのプラグインが壊れても本体とほかのプラグインは動く
- プラグインのパネルを画面の上に固定するときは `top: var(--app-panel-top, 64px)` にする（スマホの配置では、ヘッダーのボタンの下になる）
- 本体はプラグインの名前を含めない（各プラグインの境界テストが確かめる）。プラグインは本体のコードを import しない。
  外すときはフォルダを消して `npm run build` するだけ
- プラグインの単体テスト・E2E・説明書（README.md）はプラグインのフォルダに置く。E2E の FastAPI に渡したい環境変数は
  `plugins/<名前>/e2e/server-env.json` に書く（`playwright.config.ts` が集める）
- 今あるプラグインとその説明は、`plugins/` の各フォルダの README.md を見る

## セキュリティ（詳細: docs/external_dependencies.md）

ログインは無く、任意パスの読み書き・コマンド実行ができる。待ち受けは `0.0.0.0` のまま、相手を絞る（`backend/access_control.py`。
gantt・file_manager・Local-fulltext-search と同じファイル。直すときは全部同じに直す）:

- 接続元の IP は既定でこの PC（`127.0.0.1`・`::1`）と Tailscale（`100.64.0.0/10`・`fd7a:115c:a1e0::/48`）だけ。PC ごとにリポジトリ直下の
  `access.local.json`（Git に入れない。例は `access.example.json`）で変える。Host・Origin も確かめ、CORS は許可リスト。この PC 自身の IP（LAN の IP など）からの接続は常に許可
- コマンドの実行・OS のアプリでの起動（`run-command`・`open-file`・`open-url`・`open-folder`・`open-in-editor`）はトークン（`GET /api/session`、
  `X-Session-Token`）が要る。`GET /api/open-file` は開かずに確かめるページを返す。`cmd` リンクはクリック時にコマンドを見せて確かめる
- WIP ボードは、共有の `.wip.json` の Redmine の URL がこの PC の `REDMINE_URL` と違えば API キーを送らない（plugins/wip-board/README.md）

## 主要な依存ライブラリ

- フロントエンド: `@excalidraw/excalidraw` 0.18.1、`react`/`react-dom` ^19.2.7、`vite` ^5.4.14、`vitest` ^1.6.1
- バックエンド: `fastapi` >=0.115.0、`uvicorn` >=0.30.0、`pydantic` >=2.8.0、`lzstring`、`python-multipart`、`Pillow`（WebP 変換）、
  `requests-negotiate-sspi`（Windows だけ。WIP ボードが社内 Redmine の Windows 認証（NTLM）に使う。Mac では入れず urllib で通信。詳細: plugins/wip-board/README.md）
