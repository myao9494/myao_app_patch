# ファイルのリンク・ドロップ・添付の削除・エディタのメニュー

元は保管庫の CLAUDE.md にあった仕様（そのまま移した）。仕様と実装が食い違うときは実装を正とし、ここを直す。

## 仕様書: ファイルのリンクにパスを入れる（file:///）

### 概要
From Clipboard とファイルマネージャーからのドロップで作るファイル・フォルダのリンクは、リンク先にパスを `file:///` の URL として入れる（Claudian などの AI がリンクからパスを読めるように）。クリックすると、今までどおりファイルマネージャー（`http://localhost:8001/api/open-path?path=…`）で開く。詳細は [docs/file_path_links_spec.md](../../../../docs/file_path_links_spec.md)。

### 仕様詳細
1. **リンクの形**: `[資料.pdf](file:///Users/mine/資料.pdf)`、`file:///C:/work/a.xlsx`、UNC は `file:////ghi1111.aaa.co.jp@80/PA_Doc/…`（スラッシュ2本だと `@80` のため URL として読めず開けない）。エンコードは空白・半角括弧・`<>#?%` だけで、日本語は残す（`localPathToFileUrl`）。絶対パスでないものは従来どおりファイルマネージャーの URL。
2. **クリック**: `file:` のリンクの左クリックを、Obsidian より先に document のキャプチャで受け取る（`handleFileLinkClick`。Obsidian は開く前に `new URL()` で確かめ、Windows では `file:////host@80/…` のような `@` を含むホスト名がそこで止まるため）。中クリックなどは `window.open` の差し替えで受け取る（`installFileUrlOpenPatch`）。ファイルマネージャーの `GET /api/path-info` でファイルかフォルダとして見つかればファイルマネージャーで開き、見つからない・起動していない・応答しないときは既定の方法（ファイルは関連付けのアプリ、フォルダは Explorer。`shell.openPath`）で開く。それでも開けなければパスと理由を通知する（`openFileLinkPath`）。Mac では `/Users/<ユーザー名>` を今のユーザーに置き換える。
   - Vault の中の、Obsidian で表示できないファイル（`.msg`、`.xls`、`.doc`、`.zip` など）をリンクから開くとき、Obsidian 1.15 の「Open file in another app?」の確認を出さない（`app.openWithDefaultApp` を差し替え、メニューの「既定のアプリで開く」と同じく確認を省く。`installOpenWithDefaultAppPatch`）。実行ファイルの確認は残る。
3. **既存のリンク**: `node 80_script/convert_open_path_links.js`（確認だけ）/ `--write`（書き換える）で、以前の形のリンクを `file:///` に一括変換する。Node が無ければ同じ内容の `python3 80_script/convert_open_path_links.py`。コード内、絶対パスでないもの、Excalidraw の図のデータは変えない。
4. **実装対象**:
   - [80_script/register_custom_commands/11_from_clipboard.js](file:///Users/mine/000_work/obsidian-dagnetz/80_script/register_custom_commands/11_from_clipboard.js) と [00_templates/From Clipboard.md](file:///Users/mine/000_work/obsidian-dagnetz/00_templates/From%20Clipboard.md)（同じ実装が2か所）
   - [80_script/register_custom_commands/18_file_manager_and_editor_menu.js](file:///Users/mine/000_work/obsidian-dagnetz/80_script/register_custom_commands/18_file_manager_and_editor_menu.js)、[25_tag_menu_top_notes_drop.js](file:///Users/mine/000_work/obsidian-dagnetz/80_script/register_custom_commands/25_tag_menu_top_notes_drop.js)
   - [80_script/convert_open_path_links.js](file:///Users/mine/000_work/obsidian-dagnetz/80_script/convert_open_path_links.js) と [convert_open_path_links.py](file:///Users/mine/000_work/obsidian-dagnetz/80_script/convert_open_path_links.py)（Python 版）
5. **テスト**: [scratch/test_from_clipboard.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_from_clipboard.js)、[scratch/test_file_manager_links.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_file_manager_links.js)（確認を出さずに開く処理も）、[scratch/test_convert_open_path_links.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_convert_open_path_links.js)、[test_convert_open_path_links.py](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_convert_open_path_links.py)

---

## 仕様書: ファイルマネージャーからのドラッグ＆ドロップ連携と同一フォルダー保存

### 概要
ファイルマネージャーのウェブアプリからObsidianエディタへドラッグ＆ドロップされた際に、パスをリンク先に入れたMarkdownリンク（`[名前](file:///…)`）を自動生成する。リンクをクリックすると `http://localhost:8001/api/open-path?path=...` で開く（詳細は [docs/file_path_links_spec.md](../../../../docs/file_path_links_spec.md)）。
さらに、作成されたリンクに対する右クリックメニュー「コピーして同一フォルダーに保存」を提供し、リンク先のファイルを現在開いているMarkdownファイルと同じフォルダーにコピーし、リンクをObsidianリンク（画像は埋め込み形式 `![[...]]`、通常ファイルは拡張子付き `[[...]]`）に自動変換する。

### 仕様詳細
1. **ドラッグ＆ドロップ時のリンク自動生成**:
   - **トリガー**: ファイルマネージャーWebアプリからエディタへのドラッグ＆ドロップ。
   - **判定**: `e.dataTransfer.getData("text/plain")` が `[{ name, path, ... }]` または `{ name, path, ... }` のJSON形式であること。
   - **動作**: ドロップ時のデフォルト挿入をキャンセルし、パスの `file:///` のリンクを挿入（UNC は `file:////host/…`）。
     - 単一ファイル: `[ファイル名](URL)`
     - 複数ファイル: `- [ファイル名](URL)` の箇条書きリスト形式
     - 入力ダイアログは表示せず即座に挿入。
2. **右クリックメニュー「コピーして同一フォルダーに保存」**:
   - **対象**: 編集モード（`editor-menu`）および閲覧モード（`contextmenu`）。
   - **条件**: カーソル位置または対象リンクがファイルのリンク（`file:///…`、以前の形の `http://localhost:8001/api/open-path`）の場合。
   - **動作フロー**:
     1. リンクURLからローカルファイルパスを取得し、ファイルの存在を確認（存在しない場合はNotice通知）。
     2. 現在開いているノートと同じフォルダー（`activeFile.parent`）に保存先を特定。
     3. **関連ファイル（画像・添付ファイル・相対リンク先）の自動抽出**:
        - 対象がMarkdownファイル（`.md`）の場合、本文中のWikilink（`![[...]]`, `[[...]]`）およびMarkdownリンク（`![...](...)`, `[...](...)`）を解析。
        - コピー元ディレクトリ内に実在する画像、PDF、添付ファイル、相対リンク先ファイルをすべて抽出。
     4. 保存先に同名ファイル（メインファイルまたは関連ファイル）が存在する場合、確認ダイアログ（`window.confirm`）を表示（キャンセル時は中断）。
     5. ファイルコピー:
        - メインファイルを `fs.copyFileSync` でコピー。
        - 抽出された関連ファイルも、相対フォルダー構造を維持して同一フォルダーへ一括コピー（ディレクトリ自動生成）。
     6. 拡張子に応じてObsidianリンクを生成:
        - 画像ファイル（`.png`, `.jpg`, `.jpeg`, `.gif`, `.bmp`, `.svg`, `.webp`, `.avif`）: `![[ファイル名]]`
        - その他のファイル（`.md`, `.pdf`, `.txt` 等）: `[[ファイル名]]`
     7. エディタ内またはファイル本文内の元のリンク表記を生成したObsidianリンクへ自動置換。
3. **実装対象**:
   - [RegisterCustomCommands.md](file:///Users/mine/000_work/obsidian-dagnetz/00_templates/RegisterCustomCommands.md)
4. **ドキュメント・テスト**:
   - 仕様書: [file_manager_dnd_and_copy_spec.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/file_manager_dnd_and_copy_spec.md)
   - 構成図: [file_manager_dnd_and_copy_diagram.excalidraw.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/file_manager_dnd_and_copy_diagram.excalidraw.md)
   - テスト: [test_file_manager_dnd_and_copy.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_file_manager_dnd_and_copy.js)

---

## 仕様書: 添付ファイル削除時のノート内リンク自動クリーンアップ

### 概要
「コピーして同一フォルダーに保存」などでノート内に生成されたObsidianリンク（`[[aaa.md]]`、`[[test.pdf]]`、`![[image.png]]` 等）に対して、「添付ファイルを削除」（または画像の「削除」）を実行した際、ファイル実体をゴミ箱へ移動すると同時に、ノート内の該当リンク（通常リンク、埋め込み、Markdownリンク）をすべて自動削除してリンク残存による不具合やフォーマット崩れを防止する。

### 仕様詳細
1. **全リンク記法に対応（`cleanAttachmentLinksInText`）**:
   - 埋め込みWikilink: `![[linkpath]]`、`![[linkpath|size]]`、`![[linkpath#heading]]`
   - 通常Wikilink: `[[linkpath]]`、`[[linkpath|alias]]`、`[[linkpath#heading]]`
   - 拡張子省略Wikilink: `[[basename]]`
   - 標準Markdownリンク: `[text](linkpath)`、`![alt](linkpath)`
2. **フォーマット崩れの防止（行・リスト項目のクリーンアップ）**:
   - リスト項目（`- [[link]]`、`* [[link]]`、`1. [[link]]` 等）や単独行リンクは、記号や改行を含めて行ごとクリーンに消去し、不要な空行や記号の残留を防ぐ。行ごと消した場所の前後に空行が続いた場合は、その場所の空行を1つにまとめる（離れた場所の空行は変えない）。
   - 文章中のインラインリンクは、該当リンク部分のみを削除し周囲の文章を保護する。
3. **ファイルエクスプローラー等からの削除時の一括自動削除**:
   - `sourceFile` が指定されない場合（ファイルツリー等からの削除）、現在のアクティブノート（`app.workspace.getActiveFile()`）およびバックリンク元ノート（`getBacklinks(file)`）を自動検出し、該当ファイルへのリンクをすべてのノートから一括削除・保存する。
   - 開かれているタブの表示を自動更新（`refreshAttachmentSourceFile`）。
4. **エディタおよび閲覧画面からの通常リンク右クリックメニュー**:
   - Reading View および Live Preview において、通常の内部リンク要素（`a.internal-link` 等）の右クリックメニューにも「添付ファイルを削除」を追加。
   - エディタ右クリックメニュー（`editor-menu`）において、カーソル位置が内部リンク上にある場合、最上部に「添付ファイルを削除」を追加。
5. **実装対象**:
   - [RegisterCustomCommands.md](file:///Users/mine/000_work/obsidian-dagnetz/00_templates/RegisterCustomCommands.md)
6. **ドキュメント・テスト**:
   - 仕様書: [attachment_delete_link_cleanup_spec.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/attachment_delete_link_cleanup_spec.md)
   - 構成図: [attachment_delete_link_cleanup_flow.excalidraw.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/attachment_delete_link_cleanup_flow.excalidraw.md)
   - テスト: [test_attachment_delete_link_removal.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_attachment_delete_link_removal.js)

---

## 仕様書: マークダウン編集時右クリックメニューへの「フォルダを開く」「VS Codeで開く」追加

### 概要
Markdown編集時にエディタ内で右クリックした際のコンテキストメニュー（`editor-menu`）に、「フォルダを開く」および「VS Codeで開く」を追加する。タブまでカーソルを移動させずに、編集中のファイルが存在するフォルダをOSのファイルマネージャー（Finder / Explorer）で開いたり、ファイルを直接VS Codeで開いて外部編集できるようにする。

### 仕様詳細
1. **メニュー項目**:
   - 1つ目: 「フォルダを開く」（アイコン: `folder`）
   - 2つ目: 「VS Codeで開く」（アイコン: `code`）
2. **対象**:
   - Markdownファイル（`.md`。非Excalidraw）。
   - マークダウンエディタメニュー（`editor-menu`）およびファイルメニュー（`file-menu`）。
   - コマンドパレット: `custom:open-containing-folder`, `custom:open-in-vscode`
3. **フォルダオープン動作 (`openContainingFolder`)**:
   - 対象ファイルの親フォルダの絶対パスを特定。
   - Electron `shell.openPath`、OS別コマンド（Mac: `open`、Win: `explorer`、Linux: `xdg-open`）、Obsidian標準 `app.showInFolder` の優先度でフォルダを開く。
4. **VS Code起動動作 (`openInVsCode`)**:
   - 対象ファイルの絶対パスを特定。
   - Sidebar Explorer設定のVS Code実行ファイルパス（`vscodeExecutablePath`）を優先起動。
   - OS別起動（Mac: `open -a "Visual Studio Code"` / `com.microsoft.VSCode` / CLI、Win: 定番パス / `code`、Linux: `code`）。
   - フォールバック: `vscode://file/<エンコードパス>` カスタムURLスキーム。
5. **メニュー配置順**:
   - 並べ替え（`reorderMenuItemsLater`）により、「フォルダを開く」が1つ目、「VS Codeで開く」が2つ目に配置される。
   - macOS のネイティブメニューでは DOM の並べ替えが反映されないため、メニュー項目の配列とセクションを表示前に書き換える（`reorderNativeMenuItems`）。DOM で描画されるメニュー（Windows など）は従来どおり描画後に DOM を並べ替える。どちらでも同じ並びになる。
6. **実装対象**:
   - [RegisterCustomCommands.md](file:///Users/mine/000_work/obsidian-dagnetz/00_templates/RegisterCustomCommands.md)
7. **ドキュメント・テスト**:
   - 仕様書: [open_folder_and_vscode_menu_spec.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/open_folder_and_vscode_menu_spec.md)
   - 構成図: [open_folder_and_vscode_menu_diagram.excalidraw.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/open_folder_and_vscode_menu_diagram.excalidraw.md)
   - テスト: [test_open_folder_and_vscode_menu.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_open_folder_and_vscode_menu.js)
