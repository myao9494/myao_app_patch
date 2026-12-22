# gantt_react_myao 開発ガイド

React（自作のガントチャート）+ Univer（フロントエンド）と FastAPI + SQLite（バックエンド）で作った、個人用のガントチャートアプリ。

- **仕様**（画面の動き・API・データ形式）: [docs/SPECIFICATION.md](docs/SPECIFICATION.md)
- **このファイル**: 開発するときのルールと、コードの場所
- **自作ガントチャート版への切り替え**（DB の自動移行・退避・戻し方）: [docs/SWITCHING_TO_CUSTOM_GANTT.md](docs/SWITCHING_TO_CUSTOM_GANTT.md)

機能を追加・変更したら、同じ変更の中で `docs/SPECIFICATION.md` も直すこと（コードが正）。

## 起動

| スクリプト | 内容 |
| --- | --- |
| `./start_app.sh` | フロントエンドをビルドし、バックエンド（ポート8000）がそれを配信する。普段使い用 |
| `./start_dev.sh` | 開発用。Vite（ポート5172）とバックエンド（ポート8000）を同時に起動する |
| `start_app.bat` / `start_dev.bat` | Windows用。`start_app.bat` はビルドをせず、コミット済みの `frontend/dist` を配信する。サーバーは起動した窓の中で動かす（別の窓は開かない。止めるときは窓を閉じるか Ctrl+C） |
| `setup_windows.bat` | Windows用の環境の用意。`backend\.venv` を作り、`backend\requirements-lock.txt` を pip で入れる（uv 不要） |

### Python 実行環境（backend/.venv）

- Python は 3.14（`backend/.python-version` = 3.14.9。会社の Windows 端末と同じ）。サーバーは Mac・Windows とも必ず `backend/.venv` の Python で起動する（`uv run` やシステムの `python` は使わない）。
- **会社の Windows 端末には uv が無い**。`setup_windows.bat` が Python 3.14 を `py -3.14` → `python` の順に探し、`backend\.venv` を作って（壊れている・3.14 でないときは作り直す）`backend\requirements-lock.txt` を pip で入れる。`start_app.bat` / `start_dev.bat` は `backend\.venv` が無ければこれを `/nopause` 付きで呼ぶ。社内プロキシが必要なら先に pip の設定を済ませておく。
- Mac の `start_app.sh` / `start_dev.sh` は `backend/ensure_venv.sh` で venv を用意する。uv があれば毎回 `uv sync --frozen --inexact` で `uv.lock` どおりに揃え、無ければ Windows と同じく `requirements-lock.txt` を pip で入れる。
- 依存の版は `backend/uv.lock` が正。`requirements-lock.txt` はそこから `uv export` で書き出す（コマンドはファイル冒頭）。`uv.lock` を変えたら書き出し直すこと（`tests/test_python_env.py` が一致を確かめる）。全パッケージに Python 3.14 / win_amd64 のビルド済み wheel がある版にしておく（会社PCではビルドできない）。
- バッチファイルは CRLF 改行で、ASCII だけで書く（`.gitattributes`）。LF や UTF-8 の日本語だと cmd が行を読み違える（日本語の説明はこのファイルや docs に書く。`tests/test_python_env.py` が確かめる）。

- Windows では pull するだけで動かせるよう、`frontend/dist` をコミットしている。フロントエンドを変更したら `npm run build` して `dist` も一緒にコミットすること。
- 普段使いの `start_app` は `--reload` を付けない。付けると `.venv` を含む `backend/` の `.py` を見張り続け、何もしていなくても CPU を 1 コアの約 2 割使うため。`backend/` を変えたら（パッチの適用・pull を含む）、アプリを起動し直して反映する。
- 開発用の `start_dev` は `--reload` 付きで起動するので、稼働中に `backend/` のファイルを書き換えると再読み込みされる。稼働中のアプリに影響させたくない作業は、git worktree など別の作業コピーで行う。

## テストとチェック

```bash
# バックエンド（backend ディレクトリで。Windows は .venv\Scripts\python）
.venv/bin/python -m pytest
.venv/bin/python -m pytest --cov=. --cov-report=term-missing   # カバレッジ

# フロントエンド（frontend ディレクトリで）
npx vitest run     # テスト
npx tsc -b         # 型チェック
npx eslint .       # lint
npm run coverage   # カバレッジ
npm run build      # 本番ビルド（型チェック込み）

# Obsidian のプラグイン（リポジトリのルートで）
node --test obsidian/gantt-sync/main.test.cjs
```

- バックエンドのテストは、`tests/conftest.py` が接続先を一時DBへ差し替えるので、本番DB（`backend/gantt.db`）には触れない。新しいテストでも `conftest.py` の `client` / `db` フィクスチャを使い、DBファイルやデータファイルのパスを直接書かないこと。
- フロントエンドのガントチャートのテストは、`CustomGantt` を jsdom 上で描き、ポインター・キーボードのイベントを送って確かめる（`components/CustomGantt/__tests__/`）。保存は `actions` をモックにして、呼ばれた引数を見る。
- フロントエンドのフック・コンポーネントのテストは、APIモジュール（`services/api`）を `vi.mock` で差し替えて書く。タイマーを使うものは `vi.useFakeTimers()` を使う。
- 画面の動作確認を稼働中のアプリと分けたいときは、環境変数で別のDB・別のポートを使う:
  - バックエンド: `GANTT_DATABASE_URL=sqlite:////tmp/verify.db .venv/bin/python -m uvicorn main:app --port 8010`
  - フロントエンド: `GANTT_DEV_PORT=5180 GANTT_API_TARGET=http://localhost:8010 npm run dev`
- **Redmine 連携を本物の Redmine で確かめるとき**は、手元のテスト用 Redmine（`/Users/mine/000_work/app/redmine_test`、http://127.0.0.1:3000）を使う。
  動いていなければ `/Users/mine/000_work/app/redmine_test/start_redmine.sh` で立ち上げる（止めるのは `stop_redmine.sh`。終わっても止めなくてよい）。
  ログイン・API キー・中身は同じフォルダの `README.md`、API の使い方は `API_GUIDE.md`。アプリの設定は taro の API キーで、上の別の DB・別のポートのアプリに入れる（本番DB には入れない）。
  見本のプロジェクト `demo` は自由に使ってよい。`alpha`・`beta` のチケットはほかのアプリの試験でも使うので、消さない。

## 本番データの保護（最重要）

`backend/gantt.db` は実際に使っているデータ。次のスクリプトは**本番DBを直接書き換える**ので、実行前に必ず `backend/gantt.db` を別名でコピーして退避し、終わったら書き戻すこと。

| スクリプト | 動作 |
| --- | --- |
| `backend/generate_load_test_data.py` | 負荷テスト用に、プロジェクト10件を含む3000件のタスクを**追加**する（既存データは消さない） |
| `backend/sample_data.py` | 既存のタスク・リンクを**全削除**してサンプルデータを入れる |
| `backend/restore_from_csv.py [obsidian_home]` | Obsidian Vault の `70_gantt_csv/` にあるCSVで、タスク・リンクを**丸ごと置き換える**（退避ファイルから戻せないときの最終手段） |

別のDBで試す場合は、`GANTT_DATABASE_URL` を指定して実行する。

## コードの場所

```
backend/
├── main.py              アプリの組み立て（ルーター登録、フロントエンドの静的配信）
├── config.py            パスと環境変数
├── database.py          SQLite接続。DBは backend/gantt.db（GANTT_DATABASE_URL で変更可）
├── models.py            テーブル定義（tasks, links, grid_tasks, grid_links, grid_occurrences, task_occurrences, owners,
│                        task_templates, id_counters, trash_entries, app_settings, redmine_issues）。タスクの ID は使い回さない（before_insert で id_counters から振る）
├── schemas.py           APIの入出力の型
├── routers/             APIのエンドポイント
│   ├── tasks.py           タスクのCRUD・複製・並び替え・Obsidianノート
│   ├── open_input.py      外部からの入力画面オープン要求
│   ├── links.py           リンク
│   ├── occurrences.py     親子の関係（別の親にも追加・番号とメモ・この親から外す）
│   ├── process_rows.py    工程行の操作（工程の移動・期間変更、工程行の移動、工程の挿入・削除）
│   ├── grid.py            グリッド編集のステージング
│   ├── calendar.py        休日・出張
│   ├── owners.py          オーナー（担当）
│   ├── templates.py       工程行のテンプレート（テンプレートからの作成、工程行からの保存）
│   ├── trash.py           ゴミ箱（一覧・戻す・完全に削除・空にする）
│   ├── csv_io.py          CSVエクスポート/インポート、VaultへのCSV保存
│   ├── obsidian_steps.py  工程と Obsidian のタスクリストの同期（プラグインからの知らせ・画面を開いたときの同期）
│   ├── redmine.py         Redmine 連携（設定・接続の確認・登録・つなぐ / 外す・同期・自分のチケットの取り込み）
│   └── synonyms.py        同義語（外部APIの中継）
├── services/            ルーターから使う処理
│   ├── update_sequence.py  自動更新用の更新シーケンス
│   ├── task_text.py        タスク名の整形、期間計算
│   ├── occurrences.py      親子の関係（主のオカレンスと tasks.parent の同期、削除・循環の判定）
│   ├── csv_io.py           CSVの生成・パース・テーブル置き換え
│   ├── obsidian_export.py  VaultへのCSV保存と差分サマリ
│   ├── obsidian_steps.py   工程行のノートの同期の範囲（Tasks の書式）の読み書き
│   ├── redmine.py          Redmine の REST API の呼び出し、登録、項目ごとの比較と同期（前回そろえた値との比較）
│   ├── redmine_notes.py    Obsidian ノートのプロパティ redmine（チケットのリンク）の読み書きと取り込み
│   ├── note_paths.py       ノートのパスの扱い（NFC/NFD の違いを同じとみなす）
│   ├── calendar_files.py   休日・出張ファイルの読み書き
│   ├── owners.py           既定のオーナーと表示名
│   ├── workdays.py         稼働日の計算（「土日も稼働日にする」の設定は端末ごとの DB の app_settings）
│   ├── process_rows.py     工程行の今の担当と完了の判定
│   ├── process_schedule.py 工程行の日程の調整（後ろの工程のずらし、工程行の期間合わせ）
│   ├── trash.py            ゴミ箱（削除の前の控えと、同じ ID での復元）
│   └── browser_window.py   ブラウザを前面に出す処理
├── data/                休日・出張のテキストファイル
└── tests/

frontend/src/
├── App.tsx              画面の組み立てとルーティング
├── hooks/               データ取得・保存
│   ├── useGanttData.ts       タスク・リンクの取得、自動更新、保存
│   ├── useGridStaging.ts     グリッドの差分管理
│   ├── useOpenInputRequests.ts  外部からの入力画面オープン要求
│   ├── useAppSettings.ts     休日・出張・オーナー・同義語・VaultへのCSV保存・工程のノートの同期
│   └── useRedmineAutoCheck.ts  Redmine の変更の自動の確認（件数を数えてお知らせ）
├── components/
│   ├── CustomGantt/         ガントチャート（自作。下記）
│   ├── UniverSheet/         グリッド（UniverSheet.tsx が Univer の初期化、gridRows.ts が場所（親子の関係）ごとの行、
│   │                        gridCells.ts がセル値の生成と編集値の変換、列定義、タスク名の装飾）
│   ├── GridDiffPanel/       グリッドの差分パネル
│   ├── DiffViewer/          過去のエクスポートとの差分比較
│   ├── Header/              ツールバー（Header.tsx、DayRangeInput、OptionButtonGroup、矢印キー移動の toolbarNavigation）、ハンバーガーメニュー、休日・出張の追加・オーナーの設定・テンプレートの管理のモーダル、差分サマリ
│   ├── ApiGuide/            APIガイド画面
│   └── DialogHost/          画面の中の確認・入力ダイアログと右下のお知らせ（呼び出しは utils/dialogs.ts）
├── services/api.ts      バックエンドAPIの呼び出し
├── utils/               フィルター、スケジュール、差分（diffUtils、diffActions）、日数入力（numberInput）、アイコン、
│                        工程行の判定（processRows）、稼働日（workdays）、オーナーの一覧（ownerStore）、
│                        Redmine の設定とチケットのつながり（redmineStore）などの処理
├── constants/gantt.ts   種別・色・ズームの定義（オーナーは owners テーブルにあり、utils/ownerStore.ts に持つ）
└── types/               型定義

obsidian/gantt-sync/     Obsidian のプラグイン「Gantt Sync」（工程行のノートのチェックや、プロパティ redmine が変わったらアプリに知らせる。
                         ビルド不要。Vault の .obsidian/plugins/gantt-sync/ に main.js と manifest.json を置く）
```

`components/CustomGantt/`（ガントチャート）の役割分担:

| ファイル | 役割 |
| --- | --- |
| `CustomGantt.tsx` | 描画（目盛り・タスクリスト・タイムライン・バー・📌）、選択、スクロール（掴みスクロール・印刷モード）、外部からの入力画面オープン要求 |
| `rowModel.ts` | 行の組み立て（場所＝親子の関係ごとの行、工程行の段、絞り込み、開閉、主の親の道筋） |
| `useOpenState.ts` / `useColumnWidths.ts` | 行の開け閉め（全展開・全折りたたみ、ブラウザーに覚える）と、タスクリストの列の幅（見出しのドラッグ） |
| `timeScale.ts` | 目盛りとズーム、日付⇔横位置、`TimeScale` の型と行の高さ |
| `useGanttEditing.tsx` | ドラッグでの編集（バー・工程・工程行・進捗・リンクを引く・📌） |
| `useGanttMenus.tsx` | 右クリックメニュー（項目は `contextMenuItems.ts` で作る）とモーダル（編集画面・期間設定・スケジュール・別の親・工程の追加・テンプレート） |
| `ganttCommands.ts` / `useUndoStack.ts` | 保存を元に戻せる形で行うコマンドと、元に戻す / やり直しの履歴 |
| `useRowDrag.ts` | タスクリストの行のドラッグ（並べ替え・親の付け替え） |
| `SearchPanel.tsx` / `taskSearch.ts` / `useSearchDrop.ts` | 右側の検索パネル（F キー）と検索、結果のドラッグでの配置（コピー / リレーション） |
| `useCustomGanttKeyboard.ts` | キーボードショートカット |
| `LinkLayer.tsx` / `linkGeometry.ts` | リンクの矢印 |
| `useTaskHyperlinks.ts` | Obsidianノートの作成と、ハイパーリンクを開く処理（URLの作り方は `utils/hyperlinks.ts`） |
| `ContextMenu.tsx` / `CustomGanttModals.tsx` / `DateSettingModal.tsx` / `ScheduleAddModal.tsx` / `TemplateInstantiateModal.tsx` | メニューとモーダルの部品 |

## 実装上の注意

- **ガントチャートの保存は `ganttCommands.ts` のコマンドを通す**。直接 `actions` を呼ぶと、元に戻す / やり直しの履歴に残らない。タスク・工程の削除はゴミ箱に入れ（`trashTask` / `trashProcessStep`）、元に戻すときはゴミ箱から同じ ID で戻す（`restoreTrash`）。元に戻す操作の中で、作ったばかりのものを消すときは、ゴミ箱に入れない `deleteTask` / `deleteProcessStep` を使う。
- **一度だけ登録するリスナー**（window のキー・ポインター）から最新の props やコールバックを使いたいときは、`useLatestRef` 経由で参照する。`useLocalStorage` の `setValue` は参照が変わらないよう関数型更新で実装してある。
- **ドラッグは離したときに1回だけ保存する**。ドラッグ中は `preview` で見た目だけ動かす。
- **更新シーケンスの扱い**: バックエンドは全API応答に `X-Update-Sequence` ヘッダーを付ける。`useGanttData` は、自分の変更でちょうど1つ進んだときだけ再取得を省く。変更系APIが1回の操作で更新シーケンスを2つ以上進める作りにすると、この省略が効かなくなる（再取得が増えるだけで、データは壊れない）。
- **タスク名などは React の要素として描く**（`dangerouslySetInnerHTML` を使わない。HTML文字列を組み立てない）。
- **タスク名の整形**（先頭のインデント・アイコンの除去）は、保存のときにバックエンドの `services/task_text.py` で行う。グリッドのタスク名の装飾（インデント・アイコン）は `UniverSheet/gridTaskName.ts` で付け外しする。
- **工程行の判定と稼働日の計算**も、フロントエンド（`utils/processRows.ts`・`utils/workdays.ts`）とバックエンド（`services/process_rows.py`・`services/workdays.py`）に1か所ずつ。変えるときは両方を合わせる。土日を休みにするかは、バックエンドは `load_holiday_set(db)` が返す `HolidaySet` の `weekends_off`、フロントエンドは `setWeekendsOff` で入れた値で決まる（バックエンドで稼働日を数えるときは、`db` を渡して休日を読む）。
- **親子の関係はオカレンス（`task_occurrences`）が正**。CSV・エコシステムAPIとの互換のために `tasks.parent` / `sortorder` を「主の親」として残しているので、バックエンドでこれらを書き換えたら、同じトランザクションで `services/occurrences.py` の `sync_task`（1件）か `sync_all`（まとめて）を呼ぶ。新しく子を探す処理は `tasks.parent` ではなくオカレンスをたどる。
- **Redmine** との通信はバックエンド（`services/redmine.py`）だけが行う。テストは `services.redmine.set_transport` で偽の Redmine（`tests/test_redmine.py` の `FakeRedmine`）に差し替える。フロントエンドのチケットのつながりは `utils/redmineStore.ts` に持ち、登録・つなぐ・外すをしたらその場で書き換える（自分の変更では全データを取り直さないため）。
- **オーナーの表示名**は `utils/ownerStore.ts` から引く（`getOwnerLabel` / `useOwners`）。オーナーは画面から増やせるので、ID や名前を直接書かない。
- **Enter を受けるとき**は `utils/ime.ts` の `isPlainEnter`（または `isImeComposing`）を通す。日本語入力の変換を確定する Enter で、保存・送信・追加をしないため（`event.isComposing` だけでは Safari で漏れる）。`<form>` は Enter で送信されるので、確定の Enter では `preventDefault` する。
- **確認・入力・お知らせ**は `utils/dialogs.ts` の `showConfirm` / `showPrompt` / `notify` を使う（`window.confirm` / `prompt` / `alert` は使わない）。`showConfirm` / `showPrompt` は Promise を返すので、答えを待ってから続ける。部品だけのテストでは DialogHost がないので、標準のダイアログ（`vi.spyOn(window, 'confirm')` など）で代わりに答えられる。
- **日付文字列**（`YYYY-MM-DD HH:mm:ss`）を `Date` にするときは、空白を `T` に置き換える（Safari対策）。（`CustomGantt/dateShift.ts` の `parseDateTime` など）。
- **CSVをファイルに書くとき**は `newline=""` を指定する（Windowsで改行が二重に変換されるのを防ぐ）。
- Python のパッケージ管理は `uv`（版は `uv.lock`。uv の無い会社 PC では `requirements-lock.txt` を pip で入れる）、フロントエンドは `npm`。`backend/.venv/bin/` の実行ファイルは、プロジェクトを移動した場合に古いパスを指すことがある。その場合は `.venv` を消して `./backend/ensure_venv.sh`（Windows は `setup_windows.bat`）で作り直す。
