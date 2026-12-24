# ローカル全文検索 - ランチャーアプリ仕様書

## 1. 概要
本アプリケーションは、ローカル全文検索システムのバックエンドを利用し、デスクトップ上でいつでも呼び出し可能な高速検索インターフェース（ランチャー）を提供します。MacのSpotlightやRaycastのような操作感を目指します。

## 2. コア機能
- **グローバルホットキー**: ランチャータブで `Command + Option`（Windowsでは `Windows + Alt`）または `Shift` の2回押下を選択し、ランチャー再起動後に表示/非表示へ反映する。
- **SpotlightスタイルUI**: 画面中央にフローティング表示される、枠のないスタイリッシュな検索バー。
- **リアルタイム検索**: 入力と同時にバックエンドへ問い合わせを行い、結果を動的に表示。
- **結果アクション（全ネイティブランチャー）**:
    - 検索結果タイトル相当のクリック: `LAUNCHER_WEB_BASE_URL` を基準に、ファイルは `/api/fullpath?path=...`、フォルダは `/?path=...` を開く。
    - `Finderで開く`: Web アプリと同じ `/api/files/open-location` を使い、ファイルの場合は親フォルダ、フォルダの場合はそのフォルダを開く。
    - `フォルダを開く`: `LAUNCHER_WEB_BASE_URL` を基準に `/?path=...` を開く。
- **検索欄・gantt メモ・ファイル起動（PyObjC/WPF版）**:
    - 検索欄の右側に拡張子フィルタを置く。カンマまたは空白区切りで入力し、空欄なら全拡張子を対象にする。
    - **1ページ4ペイン統合構成（縦画面向けスリム幅: WPF `1040×940` / macOS `1170×780`）**: 従来の画面切り替えを廃止し、1画面の2×2グリッドに「検索（左上）」「OpenCode CLI（右上）」「常時保持メモ（左下）」「ganttメモ（右下）」の4ペインを同時表示する。
    - `Tab` / `Shift + Tab` は「検索欄 → 拡張子欄 → OpenCode入力 → OpenCode送信 → 常時保持メモ → ganttのタスク名 → ganttメモ → gantt送信 → 検索欄」の順を循環する。
    - 常時保持メモ（Scratchpad）は入力が止まってから 0.6 秒後とランチャー非表示前に、メモ専用 API `PUT /api/index/settings/launcher-memo` へ保存し、ランチャーやPCを再起動しても人間が消すまで消えない。保存中の追記は次の保存で必ず送り、失敗時は未保存のまま「保存失敗」を表示する。
    - OpenCode CLI ペインは `opencode 実行フォルダ`（`opencode_working_dir`。空欄なら設定 `SEARCH_APP_OPENCODE_DEFAULT_WORKING_DIR` の既定値。Web 設定ドロワーのほか、ペイン左上の ☰ メニューの「実行フォルダを選ぶ…」「実行フォルダを既定に戻す」でも変更でき、`PUT /api/index/settings` へこのキーだけを送って保存する。OpenCode の実行中は変更できず、保存に失敗したら今のフォルダのまま）で `opencode run --format json --thinking ... -- <指示>` を実行し、Claudian 風のチャット（吹き出し・思考/ツールの折りたたみ・コピー・使用量）で表示する。指示欄は Enter で送信・Shift+Enter で改行・↑↓で過去の指示。1 回目の出力の `sessionID` で会話を続け、履歴から過去の会話を再開できる。「/ コマンド」で登録したスラッシュコマンド（`/pass gmail` など）は送信時にプロンプトへ展開し、`/` で候補・Tab 補完できる（Obsidian と同じ操作）。モデル・Plan・自動承認を選べる。作業フォルダが無いときは起動しない。実行は UI の外で、同時実行 1 つ（実行中の送信は待ち行列）・15 分タイムアウト・送信ボタンは実行中「停止」。詳細は `docs/opencode_chat_pane_spec.md` と `docs/gantt_launcher_ui.md`。
    - `.py`、`.bat`、`.exe`、`.lnk` の検索結果を開くときは、8001 のOpenハブを経由せず直接起動する（`.bat`・`.exe`・`.lnk` はOSの既定の関連付け）。起動時の current directory は対象ファイルの親フォルダとする。
    - `.py` は Python で実行する。使う Python は、スクリプトと同じ階層（親フォルダの直下。さらに上は見ない）の `.venv` → Web 設定ドロワーの「Python 実行環境（.venv）」（共有設定 `python_venv_path`、`backend/data/python_venv_path.txt`。絶対パスで venv フォルダか python 実行ファイルを指定）→ システムの Python（PATH 上の `python`。macOS は `python3`）の順に選ぶ。設定は**実行する直前に**サーバーから読み直す（開いた直後や、設定を変えた直後でも、今の設定で動かす。同じ階層に `.venv` があれば読まない）。読めなければ前に読めた値を使い、一度も読めていなければ「空欄」とみなさず、システムの Python で動かさずに理由を出す。同じ階層に `.venv` フォルダがあるのに中の Python（Windows は `.venv\Scripts\python.exe`）が見つからないときも、設定の venv やシステムの Python で代わりに動かさず、探した場所を添えて理由を出す。設定した venv が見つからない・絶対パスでないとき、Python やターミナルを起動できないときは実行せず、理由をポップアップ（とステータス）で出す（別の Python で代わりに動かさない）。Windows は新しいコンソール、macOS はターミナルの新しいウインドウで、起動用ラッパー `launcher_app/python_run_wrapper.py`（WPF 版は同じファイルを埋め込み、`%TEMP%\LocalSearchLauncher` へ取り出す）を挟んで実行する。Windows ではコンソールの題名を「スクリプト名 - 動かしている Python のパス」にし、どの venv で動いているか分かるようにする。ラッパーはスクリプトを `python script.py` と同じ条件（`__main__`・`sys.argv`・`sys.path[0]`）で動かし、例外で止まったときと 0 以外の終了コードで終わったときに、トレースバックの末尾（最大 1500 文字）をポップアップで出す（コンソールの表示は通常どおり。正常終了と Ctrl+C では出さない）。ポップアップからはエラー内容の全文（スクリプトのパスと省略しないトレースバックに、AI チャットへ貼って相談できるよう実行環境＝Python のバージョンと実行ファイル・OS・引数を足したもの。実行環境はポップアップには出さない）をクリップボードへコピーできる（macOS は「コピー」ボタン、Windows は MessageBox のボタン名を変えられないため「はい」でコピー・「いいえ」で閉じる。どちらも既定ボタンは閉じる側）。判定は Python 版 `launcher_app/python_env.py`、WPF 版 `PythonEnv.cs` で同じ約束にそろえる。
    - メモ画面では 1 行目を `text`、2 行目以降を `memo` として `LAUNCHER_GANTT_API_BASE_URL/tasks` へ POST する。
    - `start_date` は当日 00:00:00、`end_date` は翌日 00:00:00、`progress` は `0.1`、`kind_task` は `1` とする。
    - 名前欄とメモ欄の`Enter`は入力を継続し、送信しない。送信は、送信ボタンのクリック、送信ボタンへフォーカスした状態の`Enter`、入力欄での`Ctrl+Enter`（macOS では`Cmd+Enter`も可）で行う。
    - 送信成功後は入力をクリアして名前欄へ戻り、ランチャーを表示したまま連続登録できる。`Escape`は、ほかのペインと同じくランチャーを隠す。
    - `parent` ID は Web アプリの設定ドロワーにある `gantt parent` で保存した共有設定を、送信直前に読み込んで使用する。
- **オートハイド**:
    - 実行完了（ファイル起動）時に自動的に非表示。
    - ウィンドウ外をクリック（フォーカス喪失）した際に自動的に非表示。

- **追加の検索対象（Everything・Outlook・OneNote。PyObjC/WPF版）**: 検索アプリの `GET /api/search-sources` の一覧（Web 画面と共通の設定・最後の選択）を読み、検索欄の下のチェックの並びにチェックボックスを足す。既定は全部チェックで、必要に応じて外す。使えない対象は灰色で選べず、理由をツールチップに出す。チェックを変えると、使える対象の入れた・外しただけを保存する（使えない対象は前のまま）。検索のたびに通常の検索とあわせて問い合わせ、通常の結果のあとに対象の結果を並べる（WPF は段の見出し、macOS は題名の `[対象名]`）。Everything はファイルの結果と同じ操作、Outlook・OneNote は本文の画面で開く（OneNote はリンクで開ける）。部品は WPF `SearchSources.cs`・macOS `launcher_app/search_sources.py`。詳細は `docs/search_sources_spec.md`。

## 3. デザイン仕様 (`AGENTS.md` 準拠)
- **テーマ**: ダークモード (`#0f172a` ベース)
- **視覚効果**: 
    - **Glassmorphism**: 背景に強いブラー (`backdrop-filter: blur(20px)`) をかけ、背後のウィンドウが透ける高級感を演出。
    - **カードデザイン**: WebアプリのUIを踏襲し、スニペット（本文の抜粋）やメタデータを含むリッチな結果表示。
- **ファイル種別アイコン**: 各検索結果のタイトルの左側に Catppuccin スタイルの種別アイコンを表示。`.msg`（および `.eml`）には専用のメールアイコン（`email.svg` / `email.png`）を表示する。
- **配置**: macOS 版はマウスカーソルが存在するディスプレイの中央に表示。WPF 版は画面中央に表示する。

## 4. 技術スタック
- **GUIフレームワーク**: macOS では PyObjC / Cocoa `NSPanel`。Windowsでは発行済みWPF版だけを使う（Python / Flet 版は廃止。Python 版ランチャーは macOS 専用で、他 OS で起動すると終了コード 1 で終了する）。
- **バックエンド連携**: 既存の FastAPI サーバーに HTTP で接続。macOS 検索は `/api/search`、その他 OS の高速検索は `/api/search/indexed` を使い、アクセス数更新に `/api/search/click`、保存場所表示に `/api/files/open-location` を利用する。
- **グローバルキー監視**: macOS では `CGEventTap` の HID レベル監視を優先して modifier flags を監視し、作成できない場合は session レベルへフォールバックする。補助的に Cocoa `NSEvent` の monitor と `CGEventSourceFlagsState` の watchdog polling も使い、`Command + Option` を検出する。Windows WPF版はWin32低レベルキーボードフックでShiftの押下・解放だけを監視し、Flet版とLinux版は `pynput` を利用する。
- **スリープ復帰対応**: macOS では `NSWorkspaceWillSleepNotification` / `NSWorkspaceDidWakeNotification` を監視し、復帰時に `CGEventTap` と `NSEvent` monitor を再登録してホットキーを復旧する。
- **仮想デスクトップ復帰**: パネル表示直前に Space 関連の `NSWindowCollectionBehavior`、window level、非アクティブ時の非表示設定を張り直し、長時間放置による App Nap を抑止する。
- **常駐形態**: バックエンドサーバー配下の子プロセスとして起動し、Web フロントの「ランチャー」ページから状態確認・起動・停止・再起動・ログ確認を行う。システムトレイ常駐は未実装。

## 5. フォルダ構成
既存のWebアプリ（React）と分離するため、独立したディレクトリで管理します。
```text
launcher/
├── docs/             # ランチャー専用ドキュメント
│   └── spec.md       # 本仕様書
├── src/              # ソースコード (Python)
│   └── launcher_app/
│       ├── main.py       # エントリーポイント
│       ├── ui/           # Cocoa UI と、AppKit に依存しない配置・キー操作・チャット表示の計算
│       ├── api/          # バックエンド連携ロジック
│       └── services/     # OS連携・ホットキー監視
├── tests/            # ランチャー専用テスト
├── windows/          # Windows WPF版、環境構築・発行スクリプト
└── assets/           # アイコン等の静的ファイル
```

## 6. 現在の実装
- `launcher_app.main` から OS に応じたランチャーを起動する。macOS では仮想デスクトップ対応の Cocoa `NSPanel` を使う。
- `backend/run.py` または `start_dev.sh` でバックエンドを起動すると、`SEARCH_APP_LAUNCHER_AUTOSTART=1` によりランチャーも子プロセスとして自動起動する。
- Web フロントの「ランチャー」ページから、起動・停止・再起動・状態確認・ログ確認を行える。
- **検索のプラットフォーム別挙動**:
    - **macOS**: `/api/search` を使い、登録済みフォルダを検索時に順次更新する (`skip_refresh=false`, `search_all_enabled=false`)。
    - **その他 OS**: `/api/search/indexed` を使い、更新チェックをスキップして既存インデックスのみから高速に検索する（選択中の `search_type` を連携）。
- 検索結果タイトル相当のクリックは `LAUNCHER_WEB_BASE_URL` を基準に、ファイルでは `/api/fullpath?path=...`、フォルダでは `/?path=...` を既定ブラウザで開く。
- `GUI`ボタンは外部8001ではなく、`LAUNCHER_API_BASE_URL`を基準に8079の検索Web画面を開く。
- ファイル結果を開いた場合は Web アプリと同じく `/api/search/click` でアクセス数を更新する。
- `Finderで開く` / `保存場所` は Web アプリと同じく `/api/files/open-location` を呼ぶ。フォルダ、パスコピー、ganttリンク、ganttメモ関連UIはPyObjC/WPF版で提供する。
- macOS では `NSWindowCollectionBehaviorCanJoinAllSpaces` により、アクティブな仮想デスクトップ上へ表示する。
- macOS ではスリープ直前にホットキー押下状態をクリアし、復帰後に `CGEventTap`、watchdog polling、Cocoa のグローバル/ローカルイベント monitor を張り直す。
- macOS では表示のたびに `CanJoinAllSpaces` / `FullScreenAuxiliary` / `Stationary` / `Transient` と `NSStatusWindowLevel` を再適用し、現在の Space 上で前面表示する。
- **単一インスタンス（Single Instance）保証**: ランチャー起動時に OS 排他ロック（macOS/Linux: `fcntl.flock`, Windows: `msvcrt.locking`）を取得。二重起動を検知した場合は安全に即時終了（`sys.exit(0)`）し、バックエンド再起動時のプロセス累積やホットキーの多重奪い合いを防止する。また `start_dev.sh` においても古いランチャープロセスを確実に強制終了する。
- **Escapeキー全域捕捉 & トグル状態同期**: `LauncherPanel.keyDown_` にてフォーカス位置に関わらず Escape キー（keyCode 53）を捕捉し、どのペインからでも即時非表示とする。非表示時には `hotkey_activated = False` を明示的にリセットし、ホットキートグル動作の不整合を排除する。


## 7. OS 別パーミッション・注意事項

### macOS
- **アクセシビリティ許可**: グローバルホットキーを有効にするため、起動元のターミナル/アプリに「システム設定 > プライバシーとセキュリティ > アクセシビリティ」の許可が必要。
- **入力監視許可**: `CGEventTap` による安定した検出のため、必要に応じて起動元のターミナル/アプリに「システム設定 > プライバシーとセキュリティ > 入力監視」の許可を追加する。
- **管理者権限**: 不要。

### Windows
- **管理者権限**: 不要。WPF版はWin32のユーザーレベルフック (`SetWindowsHookEx`) を使用する。WPF版はイベントを遮断せずShiftの2回押下だけを判定する。
- **UAC 昇格ウィンドウ**: WPF版の低レベルキーボードフックは、Windowsのセキュリティ境界を越える入力監視を保証しない。
- **ウイルス対策ソフト**: single-file版の自己展開が検知対象になる場合がある。会社環境ではWPF通常版とコード署名を優先する。
- **ファイアウォール**: バックエンドが localhost 以外のマシンにある場合は、受信規則の追加が必要。

## 8. 起動方法
```bash
cd launcher
python -m pip install -r requirements.txt
PYTHONPATH=src python -m launcher_app.main
```

`backend/run.py` から自動起動する場合は、ランチャー依存関係も含む `backend/requirements.txt` をバックエンド実行に使う Python 環境へ入れておく。

```bash
cd backend
python -m pip install -r requirements.txt
python run.py
```

環境変数:
- `LAUNCHER_API_BASE_URL`: 接続先 API。既定値は `http://127.0.0.1:8079`。
- `LAUNCHER_WEB_BASE_URL`: primary openに使う外部アプリの既存OpenハブURL。既定値は `http://127.0.0.1:8001`。このリポジトリは8001を起動・停止・再実装しない。
- `LAUNCHER_GANTT_API_BASE_URL`: メモ画面からタスクを作成する gantt API。既定値は `http://localhost:8000/api`。
- `LAUNCHER_GANTT_PARENT`: Web 共有設定の取得に失敗した場合だけ使う gantt parent ID のフォールバック。既定値は `0`。
- `LAUNCHER_SEARCH_LIMIT`: ランチャーに表示する検索結果数。既定値は `8`。
- `LAUNCHER_REQUEST_TIMEOUT`: API タイムアウト秒数。既定値は `15.0`（Python ランチャー・WPF ランチャー共通）。
- `SEARCH_APP_LAUNCHER_AUTOSTART`: バックエンド起動時にランチャーも起動するか。`backend/run.py` と `start_dev.sh` では既定で `1`。
- `SEARCH_APP_WPF_LAUNCHER_PATH`: Windows WPF版EXEを標準の発行先以外へ配置する場合の絶対パス。指定された実在ファイルを最優先する。
- `SEARCH_APP_LAUNCHER_LOG_NAME`: ランチャーログファイル名。既定値は `launcher.log`。

通信・ログ:
- ランチャーから `LAUNCHER_API_BASE_URL` へのローカル HTTP 通信では、会社環境の `HTTP_PROXY` / `HTTPS_PROXY` による誤転送を避けるためプロキシを使用しない。
- 起動設定、API リクエスト先、HTTP エラー、検索失敗の詳細は `backend/launcher.log` に出力する。バックエンド側に届いた API は `backend/backend.log` にも出力される。

関連する Web オープン先:
- ファイル: `${LAUNCHER_WEB_BASE_URL}/api/fullpath?path=<encoded full_path>`
- フォルダ: `${LAUNCHER_WEB_BASE_URL}/?path=<encoded folder_path>`

## 9. 今後の課題（プロトタイプ後に検討）
- ネオン調のグロー効果などの装飾。
- 検索履歴の保持。
- コマンド実行機能。
- システムトレイ常駐とバックエンド同時起動。
## 10. Windows WPF版

Windowsでは `launcher/windows/` のWPF版を優先する。ホットキーはShiftを400ms以内に2回押して離す操作とし、間に別キーが入った場合は判定をリセットする。入力イベントは遮断せず、競合する可能性がある `RegisterHotKey` は使用しない。検索ウィンドウは
非表示のたびに破棄し、次回表示時に再生成する。これにより仮想デスクトップを
切り替えた後も、ホットキーを押した側のデスクトップにウィンドウを生成する。

配布物はself-containedフォルダ版を標準、single-file版を携帯版とする。発行方法は
`launcher/windows/README.md` を参照する。

WPF版はmacOSネイティブ版の操作仕様に合わせ、拡張子フィルタ、gantt検索、名前・メモ・送信・クリア、共有parent取得、結果のパスコピー・保存場所・フォルダ・ganttリンク、GUIボタン、上下キー循環選択を提供する。表示直後は検索欄へフォーカスし、検索結果の先頭が選択済みなら矢印操作なしの `Return` / `Enter` で選択結果を開く。`Tab` / `Shift + Tab` は「検索欄 → 拡張子欄 → OpenCode入力 → OpenCode送信 → 常時保持メモ → ganttタスク名 → ganttメモ本文 → gantt送信 → 検索欄」の順で4ペインを循環する。`.py`、`.bat`、`.exe`、`.lnk` は8001を経由せず、親フォルダを current directory として直接起動する（`.py` の Python の選び方は macOS 版と同じ）。検索結果は横スクロールを使わず、長いパス・抜粋・操作ボタンを折り返す。Windowsの性能仕様に従い、通常時（「更新」チェックOFF）は `/api/search/indexed` を使用してインデックス作成を待たず既存DBだけで高速に検索し、「更新」チェックON時は `/api/search`（`search_all_enabled=false`, `skip_refresh=false`）により登録済みフォルダのインデックス作成・更新（ベクトルインデックス同期含む）を待ってから検索する。gantt選択時は `skip_refresh=true` の `/api/search` を使用し、いずれも既存DB内の `local` と `web` を横断する。

検索UIのHWNDは表示する仮想デスクトップに合わせて再生成するが、検索文字列はアプリプロセス側に退避して復元し、再表示時に全選択する。WPF版はフォーカスを失っても自動非表示にせず、別ウィンドウをアクティブにした状態でも `Topmost` で最前面表示を維持する。非表示にするのは `Escape`、設定済みの表示切り替えホットキー、または結果の `Return` / `Enter` 実行など明示的な終了操作に限る。WPF初期版の背景は半透明パネルであり、Windows DWM/Acrylicによる背景ブラーは未実装とする。

`start_windows.bat` はWPFを直接起動せず、`SEARCH_APP_LAUNCHER_AUTOSTART=1` でバックエンドへ起動を委ねる。バックエンドは通常版、single-file版の順に選んで子プロセスを管理する。どちらも無ければ起動せず、理由を状態（`last_error`）とログへ残す。
