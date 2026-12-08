# Sidebar Explorer と画像一覧

元は保管庫の CLAUDE.md にあった仕様（そのまま移した）。仕様と実装が食い違うときは実装を正とし、ここを直す。

## 仕様書: Sidebar Explorer フォルダヘッダーの右クリックメニュー（web アプリで開く、codeで開く）

### 概要
Sidebar Explorer の各フォルダセクション（「今日のフォルダ」「開いているファイルのフォルダ」「データビュー」「common prompt」）のヘッダータイトル（左クリックでFinder/Explorer起動する箇所）に右クリックメニューを追加する。
メニューからWebアプリ（`http://localhost:8001/`）や VS Code で直接対象フォルダを開くことができる。

### 仕様詳細
1. **対象セクション**:
   - 今日のフォルダ (`01_data/YYYY/MM/DD`)
   - 開いているファイルのフォルダ (現在開いているファイルの親フォルダ)
   - データビュー (`03_Dataview`)
   - common prompt (`11_common_prompt`)
2. **メニュー項目と動作**:
   - **「web アプリで開く」** (アイコン: `globe`):
     - `http://localhost:8001/?path={エンコードされたフォルダ絶対パス}` をデフォルトブラウザで開く。
   - **「codeで開く」** (アイコン: `code`):
     - プラグイン設定のVS CodeパスまたはOS既定のコマンド（macOS: `open -a "Visual Studio Code"`, Windows: `Code.exe`/`code`）により、対象フォルダをVS Codeで開く。
3. **エラーハンドリング**:
   - フォルダが未作成またはファイル未選択の場合は Notice でユーザーに通知する。
4. **実装対象**:
   - [.obsidian/plugins/obsidian-sidebar-explorer/view.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer/view.ts)
   - [.obsidian/plugins/obsidian-sidebar-explorer/utils.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer/utils.ts)
   - [.obsidian/plugins/obsidian-sidebar-explorer/utils.test.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer/utils.test.ts)

---

## 仕様書: Sidebar Explorer ファイルの右クリック「右タブで開く」

### 概要
関連するファイルを左右に並べて見るため、Sidebar Explorer のファイルの右クリックメニューの先頭に「右タブで開く」を追加する。詳細は [docs/Sidebar_Explorer.md](../../../../docs/Sidebar_Explorer.md)。

### 仕様詳細
1. **右のペインがある場合**: 左右に並んだタブグループのうち一番右（`findRightTabGroup`）の、表示中のタブの中身を差し替える。
2. **右のペインが無い場合**（タブグループが1つ、または上下に並べただけ）: いま使っているタブを左右に分割して右に開く。
3. **すでに開いているファイル**: 開いているタブを表示するだけにする（Mononote と同じく、同じファイルを2つ開かない）。
4. **実装対象**:
   - [.obsidian/plugins/obsidian-sidebar-explorer/utils.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer/utils.ts)（`openFileInRightTab`）
   - [.obsidian/plugins/obsidian-sidebar-explorer/view.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer/view.ts)（`createFileItem` のメニュー）
   - [.obsidian/plugins/obsidian-sidebar-explorer/utils.test.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer/utils.test.ts)

---

## 仕様書: Sidebar Explorer 開いているファイルのフォルダ表示と重要度TOP8の非表示

### 概要
Sidebar Explorerにおいて、現在開いているノートやファイルが属する親フォルダ直下のすべてのファイルを表示する「開いているファイルのフォルダ」セクションを追加する。
セクションタイトルをクリックすることで、OSの標準ファイルマネージャー（macOS: Finder / Windows: Explorer）で該当フォルダを開く。また、画面領域の有効活用のため「重要度TOP8」セクションは非表示にする。

### 仕様詳細
1. **セクション配置**:
   - 「開いている関連ファイル」の直下に「開いているファイルのフォルダ」セクションを配置。
   - 並び順: 今日のフォルダ → 開いている関連ファイル → **開いているファイルのフォルダ** → データビュー → common prompt → 最近開いたファイル
   - 「重要度TOP8」セクションはサイドバーから除外（非表示）。
2. **「開いているファイルのフォルダ」の機能**:
   - **タイトル**: `開いているファイルのフォルダ`（アイコン: `📁`）
   - **OS連携**: タイトルをクリックすると、アクティブファイルの親フォルダをFinder（macOS: `open`）またはExplorer（Windows: `explorer.exe`）で開く。
   - **ファイル一覧**: 親フォルダ直下のすべてのファイル（Markdown、画像、PDF、Canvas等の全拡張子）を更新日時（mtime）降順で一覧表示。
   - **ファイル名の表示**: ノート（`.md`）は拡張子なし、それ以外（画像・PDF など）は拡張子付きで表示する（`getFileDisplayName`。全セクション共通）。
   - **検索絞り込み**: ヘッダー右側の検索ボックスからキーワード（半角・全角スペース区切りのAND検索）によるリアルタイム絞り込みが可能。
   - **自動更新**: タブ切り替え（`active-leaf-change`）や該当フォルダ内のファイル作成・削除・リネーム時に自動更新。表示する内容（フォルダ、絞り込み、ファイルの並び・名前・更新日時）が前回と同じなら作り直さない（`buildFileListSignature`）。
3. **重要度のデータと保存**:
   - 重要度（`fileMetrics` / `importanceScores` / `backlinkCounts`）は外部のアプリが `data.json` から読むため、セクションを表示していなくても計算と保存を続ける（描画の処理は持たない）。
   - ファイルの移動・改名・削除に合わせた記録の付け替えは、保存を約3秒後にまとめて1回にする（`scheduleSettingsSave`）。
4. **実装対象**:
   - [.obsidian/plugins/obsidian-sidebar-explorer/view.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer/view.ts)
   - [.obsidian/plugins/obsidian-sidebar-explorer/main.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer/main.ts)
   - [.obsidian/plugins/obsidian-sidebar-explorer/utils.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer/utils.ts)
   - [.obsidian/plugins/obsidian-sidebar-explorer/utils.test.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer/utils.test.ts)

---

## 仕様書: 画像一覧のファイル削除最適化と視認性改善

### 概要
画像一覧（`obsidian-excalidraw-cards`）において、ファイル削除時に全体再読み込み（全カード再生成・キャッシュ検証）が走る問題を解消し、削除されたカードのみを即座にDOMから除外する。また、タブ切り替えボタンの視認性（黄色座布団＋黒文字）を改善する。

### 仕様詳細
1. **ファイル削除時の即時反映**:
   - 画像一覧のカードファイル削除時、`vault.on("delete")` により `handleVaultFileDelete` を実行。
   - 全体再読み込み（`renderCards`）を呼び出さず、内部ファイルリスト（`allFiles`）から該当ファイルを除外し、DOM上の該当カード要素（`[data-path="..."]`）のみを即座に削除（`cardEl.remove()`）。
   - 表示カードが0件になった場合は空メッセージ（「該当するファイルが見つかりません。」）を表示。
2. **タブボタンスタイルの視認性改善**:
   - アクティブなタブボタン（`.excalidraw-tab-button.is-active`）: 背景色 `var(--interactive-accent)`（黄色）、文字色 `#111111`（黒文字）、太字（`font-weight: 600`）を強制適用。
   - 非アクティブなタブボタン（`.excalidraw-tab-button`）: 背景色 `transparent`、文字色 `var(--text-muted)`、ホバー時に `var(--background-modifier-hover)`。
3. **実装対象**:
   - [.obsidian/plugins/obsidian-excalidraw-cards/excalidrawView.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-excalidraw-cards/excalidrawView.ts)
   - [.obsidian/plugins/obsidian-excalidraw-cards/utils.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-excalidraw-cards/utils.ts)
   - [.obsidian/plugins/obsidian-excalidraw-cards/styles.css](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-excalidraw-cards/styles.css)
   - [.obsidian/snippets/button-accent-style.css](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/snippets/button-accent-style.css)
