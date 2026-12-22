# アーキテクチャ

## 全体構成

```mermaid
graph LR
    subgraph Browser["ブラウザ（PWA）"]
        UI["React + Excalidraw<br/>components/App.tsx"]
        SW["Service Worker<br/>public/sw.js"]
    end
    subgraph Server["サーバー PC"]
        API["FastAPI<br/>backend/main.py"]
        FS[("ローカルファイル<br/>.excalidraw / .excalidraw.md<br/>backup/ uploads/")]
        OS["OS の既定アプリ<br/>VS Code / Obsidian / シェル"]
    end
    R8001["任意: port 8001<br/>リダイレクトサービス"]

    UI -- "/api/*（同一オリジン）" --> API
    UI -.静的ファイル.-> SW
    API --> FS
    API --> OS
    UI -. "ファイルを開く（あれば優先）" .-> R8001
```

- **本番**: FastAPI（port 3001）が `dist/`（ビルド済みフロントエンド）と API を同じオリジンで配信する
- **開発**: Vite（port 3001, HMR）が `/api`・`/save-library` を FastAPI（port 8008）へ proxy する
- フロントエンドは常に相対パスで API を呼ぶ（`utils/backendApi.ts` の `API_BASE_URL = ''`）
- ファイル操作・「OS で開く」は、ブラウザではなく **FastAPI を動かしている PC** で行われる

## フロントエンド

```
index.tsx                     エントリポイント（<App /> を描画）
components/
  App.tsx                     画面の組み立て。各フックとヘッダー・モーダルをつなぐ
  HeaderToolbar.tsx           左上のボタン群（チェックモード・新規作成など）
  EmbeddedNoteContextMenu.tsx 埋め込みノート画像の右クリックメニュー（フック + 表示）
  AnnotationSettingsModal.tsx マーカー・アンダーライン設定（, キー）
  ShortcutHelpModal.tsx       ショートカット一覧（. キー）
  App.scss                    スタイル
hooks/
  useFileSync.ts              読み込み・自動保存・同時編集の取り込み（下記）
  useKeyboardShortcuts.ts     独自ショートカット（チェックモードの連続描画を含む）
  useCheckModeStrokeColor.ts  チェックモードのオン / オフで描画色を赤 / 黒に切り替える
  useDragAndDrop.ts           ファイル・フォルダ・メールのドロップ
  useMousePosition.ts         マウス位置（ref で保持し再描画しない）
  useNotification.ts          右上の通知
utils/
  backendApi.ts               バックエンド API 呼び出しと型
  pathUtils.ts                パス・URL の純粋関数
  linkHandler.ts              図形リンクのクリック処理、OS で開く（8001 → FastAPI）
  embeddedMarkdown.ts         埋め込み Obsidian ノートの SVG 化
  svgExport.ts                SVG 書き出し
  sceneSummary.ts             自動保存の変更判定、保存する appState
  sceneMerge.ts               同時編集で、ファイルの最新と画面の要素をマージする（backend/scene_sync.py と同じ規則）
  libraryItems.ts             共有ライブラリの読み込み・ID 振り直し・同期判定
  drawWatcher.ts              C/M/U キーの「次に描いた要素」の後処理（チェックモードの連続描画・チェックマークのクリック検知を含む）
  checkMarkUtils.ts           チェックモードのチェックマーク（✓）要素
  stickyNoteUtils.ts          付箋（N / W キー）
  dragDropUtils.ts            ドロップ用の付箋・画像要素、メール件名
  markerUtils.ts / underlineUtils.ts / annotationSettings.ts  マーカー・下線
  shortcutList.ts             ショートカット一覧のデータ
  localStorage.ts             localStorage モードの保存
  titleUtils.ts               タブタイトル
  PluginHost.tsx              追加機能（plugins/<名前>/index.tsx）を自動で読み込んで表示する（壊れても本体は止めない）
  pluginRegistry.ts           プラグインの形を確かめて並べる（本体とプラグインの約束: excalidrawAPI・currentFilePath・openLink・setMenuItems・requestSave）
  PluginMainMenu.tsx          ハンバーガーメニュー（Excalidraw の MainMenu）。既定の項目を同じ並びで組み立て、プラグインの項目を足す
plugins/                      追加機能（プラグイン）。外すときはフォルダを消してビルドし直すだけ。説明は各フォルダの README.md
  resolvablePromise.ts        Excalidraw の initialData 用
```

### 読み込みと保存（`hooks/useFileSync.ts`）

```mermaid
sequenceDiagram
    participant E as Excalidraw
    participant S as useFileSync
    participant B as FastAPI
    Note over S: ページ表示時に1回
    S->>B: GET /api/load-file
    B-->>S: data, modified, revision, shouldMigrateToMarkdown
    S->>E: initialData（Promise を resolve）
    loop 画面表示中は3秒ごと
        S->>B: GET /api/file-info
        opt リビジョンか更新日時が変わった（ほかの人の保存）
            S->>B: GET /api/load-file
            S->>E: updateScene（要素単位でマージ、履歴に入れない）
        end
    end
    Note over E,S: 編集
    E->>S: onChange（スクロール等でも頻繁に呼ばれる）
    S->>S: 要素のバージョンキーが同じなら何もしない
    S->>S: 10秒タイマー開始（既にあればまとめる）
    Note over S: 10秒後（タブ非表示時は即時）
    S->>B: GET /api/file-info（変わっていれば先に取り込む）
    opt 内容の要約が保存済みと違う
        S->>B: POST /api/save-file（削除済みの要素も送る）
        Note over B: ロック → ディスクの最新とマージ → バックアップ → 書き込み → リビジョン更新
        B-->>S: revision, mergedRemoteChanges（true なら読み込み直して取り込む）
    end
```

- 保存と外部更新の確認は1つのキューで直列に実行する（自分の保存を外部更新と誤検知しない）
- 同時編集の仕組みは [features.md](features.md#3-同時編集ほかの人別タブobsidian-による更新)。
  マージ規則（`version` が大きい方、同じなら `versionNonce` が小さい方）はフロント・バックエンドで揃える
- 「変わったか」の判定は2段階: `onChange` ごとには要素の version/versionNonce から作る軽量キーだけを比べ、
  保存直前に内容の要約（位置・サイズ・スタイル・テキスト・頂点・リンク・グループ・重なり順・`customData` など）を比べる。
  `customData` を含めるのは、プラグインが要素に持たせる情報（タスクの同期時点の値など）だけが変わったときも保存して、ほかの人に伝えるため
- 読み込みに失敗したファイル（JSON 不正など）は、空の図面で上書きしないよう保存を止める
- `filepath` がない場合は localStorage に保存する（外部更新の確認はしない）

## バックエンド

```
backend/
  main.py              ルーティング（API 一覧は docs/api.md）
  plugin_loader.py     plugins/<名前>/router.py の router を自動で登録する（本体はプラグインの名前を知らない）
  plugins/             追加機能（プラグイン）のバックエンド
  models.py            リクエスト・レスポンスのモデル
  storage.py           原子的な書き込み・バックアップ・JSON 検証・アップロード先
  scene_sync.py        同時編集（要素単位のマージ・ロックファイル・リビジョン）
  obsidian_markdown.py .excalidraw.md の解析・生成（LZString 圧縮、Text Elements など）
  obsidian_files.py    Embedded Files の画像の解決（読み込み時）・書き出し（保存時）
  image_convert.py     画像の WebP 変換・新しい画像のファイル名（Pillow）
  system_open.py       OS の既定アプリで開く・VS Code・コマンド実行
```

- ファイル I/O を行う API は同期関数（FastAPI のスレッドプールで実行され、イベントループを止めない）
- `backend/` から `uvicorn main:app`、プロジェクトルートから `uvicorn backend.main:app` のどちらでも起動できる
  （各モジュールは相対 import → 失敗時に同じフォルダからの import にフォールバックする）

## テスト

| コマンド | 対象 |
| --- | --- |
| `npm test` | フロントエンドの単体テスト（vitest、jsdom）。`*.test.ts` |
| `python -m pytest tests backend` | バックエンド（FastAPI の TestClient、実ファイルの読み書き）。`backend/tests/` と各プラグインの `backend/plugins/<名前>/tests/` も含む |
| `npm run test:e2e` | E2E テスト（Playwright）。同時編集（`e2e/concurrent-edit.spec.ts`）、いろいろな画面の大きさでのヘッダーボタンの位置（`e2e/header-layout.spec.ts`）、各プラグイン（`plugins/<名前>/e2e/`）。ビルドしてから実行する |

E2E テストは、FastAPI を 3 つ（3201〜3203、`backend/.venv` の Python）起動し、テストごとの一時フォルダを
ファイルサーバーの共有フォルダに見立てる。ブラウザのコンテキスト 1 つが 1 人で、それぞれ別ポートにつなぐので、
「各自の PC の localhost で動くこのアプリが同じ図面を読み書きする」状態になる。ブラウザはインストール済みの
Google Chrome を使う（`channel: 'chrome'`）。自動保存 10 秒・確認 3 秒の実際の間隔で動かすので約 2 分かかる。

- 図面の中身は、URL に `?e2e=1` があるときだけ `components/App.tsx` が公開する `window.__EXCALIDRAW_API__` から読む
- 確認している内容: 別々の図形の同時描画（2 人・3 人）、同じ図形の同時移動、削除の反映と非復活、テキスト入力中の取り込み、
  画像の貼り付け、Undo、ロックの待ち合わせと残骸の無視、手動保存のバックアップ、タブの表示 / 非表示。
  主なものは `.excalidraw`・`.excalidraw.md` の両方で試す
- 実際のファイルサーバー（SMB）と Windows は対象外。会社の環境では手で試す

## PWA（`public/sw.js`, `public/manifest.json`）

| リクエスト | 戦略 |
| --- | --- |
| `/api/*`・`*.excalidrawlib` | ネットワークのみ（キャッシュしない） |
| ハッシュ付きアセット（`/assets/*-xxxxxx.js/css/mjs`） | キャッシュファースト |
| その他（HTML など） | ネットワークファースト。ページ遷移は `/` としてキャッシュし、オフライン時に返す |

キャッシュ名（`excalidraw-pwa-v5` など）を変えると古いキャッシュは削除される。

ビルドし直すと部品のファイル名が変わるため、前の版を開いたままのタブでは、後から読み込む部品（図の変換など）が見つからないことがある。
このときは理由を示して、画面を読み込み直すか確かめる（`utils/staleTab.ts`。描きかけの内容が消えないよう、自動では読み込み直さない）。

## 起動スクリプト

| スクリプト | 内容 |
| --- | --- |
| `start_servers.sh` / `start_servers.bat` | 本番。npm と node_modules があればビルドし、port 3001 の既存プロセスを止めて FastAPI を起動。HTTP 応答を確認してから完了を表示。npm / node_modules がない環境（ビルドできない社内 PC など）では、git 管理されている `dist/` をそのまま使う。Windows 版は `.dist_build/` にビルドして成功時だけ `dist/` へ反映（Vite は出力先を先に空にするため、ロック中のファイルで途中失敗すると `dist/` が欠ける）、ビルド失敗時は既存の `dist/` で起動する。Windows 版はサーバーを起動した窓の中で動かし（別の窓は開かない。止めるときは窓を閉じるか Ctrl+C）、HTTP 応答の確認は同じ窓の裏の PowerShell が行う |
| `start_dev.sh` | 開発。port 3001 / 8008 を解放して Vite と FastAPI を起動 |
| `backend/start_server.sh` | FastAPI だけを開発用（port 8008, --reload）で起動 |

| `setup_windows.bat` | Windows の環境の用意。Python 3.14 を `py -3.14` → `python` の順に探し、`backend\.venv` を作って `backend\requirements-lock.txt` を pip で入れる（uv 不要）。既存の venv が壊れている・3.14 でないときは作り直す。`start_servers.bat` は `backend\.venv` が無ければ `/nopause` 付きで呼ぶ |
| `backend/ensure_venv.sh` | macOS / Linux の環境の用意。`.venv` が動かない・3.14 でないときは `python3 -m venv --clear` で作り直し、`requirements-lock.txt` が前回入れたときより新しければ pip で入れ直す。上の 3 つの sh が起動前に実行する |

Python は 3.14（`backend/.python-version` = 3.14.9。会社の Windows 端末と同じ）で、サーバーは常に `backend/.venv` の Python で起動する（システムの `python` や `backend/venv` は使わない）。
依存の版は `backend/requirements-lock.txt` で固定する（`requirements.txt` / `requirements-dev.txt` から `uv pip compile --universal` で書き出す。手順はファイル冒頭）。
バッチファイルは CRLF 改行で保存する（`.gitattributes`）。LF だと cmd が行を読み違える。
