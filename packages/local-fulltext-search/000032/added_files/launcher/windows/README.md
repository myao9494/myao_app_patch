# Windows WPF ランチャー

Windows標準APIと.NET標準機能だけで動く、Windows x64向けランチャーです。

- グローバルショートカット: 設定に応じて `Shift` を400ms以内に素早く2回押して離す、または `Windows + Alt`
- 同じショートカットまたは `Esc`: 非表示
- 別ウィンドウをアクティブにしても、ランチャーは最前面に表示したまま
- 表示するたびにWPFウィンドウを作り直すため、ショートカットを押した現在の仮想デスクトップへ表示
- ウィンドウ再生成時も検索文字列を保持し、再表示時に全選択
- ウィンドウ上部の「Local Search」領域をドラッグして表示位置を移動可能
- 多重起動防止

WPF版はmacOSネイティブ版の操作仕様に合わせ、検索欄右側の拡張子フィルタ、gantt検索、タスク名・メモ・送信・キャンセル、共有parent取得、パスコピー、保存場所、フォルダ、ganttリンク、GUIボタン、上下キー循環選択を提供します。表示直後に検索欄へフォーカスし、検索結果の先頭が選択されていれば矢印操作なしの `Return` / `Enter` で開きます。縦画面モニターでも収まる幅（1040×940）に4ペイン（左上: 検索、右上: OpenCode CLI、左下: 常時保持メモ、右下: ganttメモ）を統合し、`Tab` / `Shift + Tab` は「検索欄 → 拡張子欄 → OpenCode入力 → OpenCode送信 → 常時保持メモ → タスク名 → メモ → gantt送信 → 検索欄」を循環します。OpenCode入力欄およびgantt入力欄では `Ctrl + Enter` で即時送信できます。opencode の会話と常時保持メモはアプリ側が持つため、Esc でウィンドウを閉じても実行中の opencode とメモの保存は止まらず、再表示すると途中経過から表示します（仕様は `docs/gantt_launcher_ui.md`）。`.py`、`.bat`、`.exe`、`.lnk` は8001のOpenハブを経由せず、親フォルダをcurrent directoryとして直接起動します。`.py` はスクリプトと同じ階層の `.venv` → Web 設定ドロワーの「Python 実行環境（.venv）」（絶対パス）→ システムの `python` の順に選んだ Python で、新しいコンソールに実行します。使った Python のパスはコンソールの題名に出ます。`.venv` があるのに `Scripts\python.exe` が無いときは、別の Python で代わりに動かさず理由を出します。設定した venv が見つからないなど実行できないときは理由をポップアップで出し、実行したスクリプトが例外や 0 以外の終了コードで終わったときは、埋め込んだ起動用ラッパー（`launcher/src/launcher_app/python_run_wrapper.py`）がトレースバックの末尾をポップアップで出します。ポップアップの［はい］でエラー内容の全文と実行環境（Python・OS・引数）をクリップボードへコピーできます（仕様は `launcher/docs/spec.md`）。検索結果領域は横スクロールを使わず、長いパス・抜粋・操作ボタンを折り返します。Windowsの検索性能仕様に従い、通常時（「更新」チェックOFF）は既存DB専用API（`/api/search/indexed`）を使用してベクトルのインデックス作成を待たず既存DBだけで即座に高速検索し、「更新」チェックON時は最新のインデックス作成・更新を待ってから検索します。gantt選択時は `skip_refresh=true` の `/api/search` を使用し、いずれもローカルファイルとWebページの両方を既存DBから横断検索します。

検索欄の下のチェックに、**追加の検索対象（Everything・Outlook・OneNote）**を並べます（検索アプリの設定 `backend/data/search_sources.json` にある対象だけ。既定は全部チェックで、必要に応じて外す。チェックは Web 画面と共通で覚える）。使えない対象（DB が無い・Everything に届かない）は灰色で、マウスを載せると理由が出ます。検索のたびに通常の検索と同時に問い合わせ、通常の結果（「ローカル・Web」）のあとに対象ごとの段で並べます（↑↓・Enter でそのままたどれる。件数は対象ごとに `LAUNCHER_SOURCE_LIMIT`、既定 5）。Everything の結果はファイルと同じ操作（開く・パスをコピー・保存場所・フォルダ）、Outlook・OneNote は Enter か「本文を開く」で本文の画面を出し（ランチャーは隠れる。Esc で閉じる。OneNote は「OneNote で開く」）、状態欄に対象ごとの件数か失敗の理由を添えます（仕様は `docs/search_sources_spec.md`）。

右上の OpenCode ペインは Obsidian の Claudian 風チャットです（吹き出し・思考/ツールの折りたたみ・コピー・使用量、Enter で送信 / Shift+Enter で改行 / ↑↓ で過去の指示、履歴からの再開・モデル・Plan・自動承認、実行中の送信は待ち行列で送信ボタンは「停止」、「/ コマンド」で登録したスラッシュコマンドを `/` の候補・Tab 補完で実行、左上の ☰ メニューで opencode 実行フォルダを選ぶ／既定に戻す）。詳細は `docs/opencode_chat_pane_spec.md`。

検索APIとgantt APIのタイムアウトは `LAUNCHER_REQUEST_TIMEOUT`（秒、既定15）で変更できます。検索がタイムアウトしたときは「検索中…」のまま残さず、状態欄に `検索がタイムアウトしました（15秒）` と表示します。新しい入力で置き換えられた検索の取り消しと失敗は表示しません。

WPF初期版の背景は半透明ネイビーパネルとドロップシャドウです。Windows DWM/Acrylicによる背景ブラーは未実装です。

## 発行

開発用Windows PCでは、最初に.NET 8 SDKをユーザー領域へ導入します。管理者権限とVisual Studioは不要です。

```powershell
.\launcher\windows\setup-dotnet.ps1
```

新しいPowerShellを開き、次を実行します。

```powershell
.\launcher\windows\publish.ps1
```

発行中は起動中の `LocalSearchLauncher.exe` を終了してください。起動中のまま実行するとエラーで止まります（`-StopRunningLauncher` を付けると、ランチャーを終了してから発行します）。発行スクリプトは古い成果物の混入を防ぐため、対象の出力フォルダを削除してから作り直し、削除・発行・置き換えのどれかに失敗したらエラーで終わります（古い成果物を残したまま成功扱いにしません）。

`publish/folder` が会社PC向けの第一候補、`publish/single-file` が携帯版です。会社PC側にSDKや.NETランタイムは不要です。

### Gitでの配布

会社PCでビルドを行わずに起動できるよう、`launcher/windows/publish/folder` と `launcher/windows/publish/single-file` の発行成果物は Git の追跡対象です。ランチャーの C# コード・プロジェクト設定・同梱アセットを変更したら、開発PCで `publish.ps1` を実行し、両方の発行先をソース変更と同じコミットで push してください。

`bin/`・`obj/`、Python の仮想環境、依存関係キャッシュはビルド中間物またはローカル依存のため、Gitには含めません。会社PCではリポジトリを取得後に `start_windows.bat` を実行し、追跡済みの `publish/folder/LocalSearchLauncher.exe` を使用します。

発行スクリプトは各出力フォルダを作り直すため、以前のPDBやDLLが配布物へ混入しません。single-file版はEXE 1個、通常版は.NETランタイムを含む複数ファイルになります。single-file版は実行時にネイティブライブラリを一時ディレクトリへ展開するため、社内EDRとの相性では通常版を優先してください。

`start_windows.bat` はバックエンドを起動し、バックエンドのランチャー管理機能が `launcher\windows\publish\folder\LocalSearchLauncher.exe` を優先して子プロセスとして起動します。なければsingle-file版を起動し、どちらもなければ起動せずに理由をランチャー状態とログへ残します（Python / Flet 版は廃止）。この経路に統一することで、Web画面/APIから状態確認・停止・再起動できます。

EXEを別フォルダへ配置する場合は、`SEARCH_APP_WPF_LAUNCHER_PATH` に絶対パスを指定します。この指定は標準の発行先より優先されます。

通常の大文字入力で誤発火しないよう、1回目と2回目の間にShift以外のキーを押すと判定をリセットします。キー入力自体は遮断しません。`RegisterHotKey` は使用しないため、他アプリのグローバルショートカット登録とは競合しません。

バッチを再実行すると、強制終了された旧バックエンドから残った `LocalSearchLauncher` プロセスを先に終了してから、新しいバックエンド配下で起動し直します。これにより多重起動防止Mutexだけが残り、管理APIが誤って停止状態を示すことを避けます。

## 検索が「検索中…」のまま止まらないことの確認

サーバーを起動してインデックスを作った状態で `python backend/launcher_load_check.py` を実行する。
素早い打鍵（検索の送信と取り消しの連打）の直後でも、検索が 15 秒以内に返れば合格（終了コード 0）。詳細は `docs/performance.md` 参照。
