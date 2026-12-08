# エディタの補助（MarkMind・サイドバー・表・番号付きリスト・modified・draw.io 変換）

元は保管庫の CLAUDE.md にあった仕様（そのまま移した）。仕様と実装が食い違うときは実装を正とし、ここを直す。

## 仕様書: MarkMind プラグイン機能拡張・不具合解消（非侵襲実装）

### 概要
MarkMind プラグイン本体はアップデート時に上書きされるため一切改修せず、`RegisterCustomCommands.md` 内に集約してモンキーパッチ・イベントリスナー・コマンド登録を行い、Option+Mによる有効化・切り替え、Deleteキー誤動作防止、ホイール中ボタンドラッグ移動（パン）、Excalidraw埋め込み時の表示競合解消を実現する。

### 仕様詳細
1. **Option(Alt) + M による有効化とトグル切り替え**:
   - `custom:toggle-mindmap-basic` コマンドおよびグローバル `keydown` リスナー（`_customMindmapShortcutListener`）を追加（Mac: `Option+M`、Win/Linux: `Alt+M` を確実に検知）。
   - Markdown画面で実行時: フロントマターに `mindmap-plugin` がなければ `mindmap-plugin: basic` を自動付与し、マインドマップ画面へ切り替える。
   - マインドマップ画面で実行時: Markdown画面に戻す（トグル動作）。
2. **マインドマップアクティブ時のDeleteキー制御**:
   - `RegisterCustomCommands.md` に `isMarkMindActive()` 判定を追加。
   - マインドマップ画面がアクティブな場合、グローバルDeleteリスナー（`handleDeleteKey`）によるノート削除（`custom:delete-active-file`）を抑止し、MarkMind側のノード削除処理へ渡す。
3. **ホイール中ボタンによる掴んで移動（パン操作）**:
   - グローバルマウスリスナー（`_customMiddleButtonPanListener`）を追加。
   - マウスホイールの中ボタン（中央ボタン、`button === 1`）を押し込みながらドラッグすることで、キャンバス全体を掴んで移動（パン操作）可能にする（Basicモード・Richモード両対応）。
4. **Excalidraw埋め込み時の表示競合解消**:
   - `MarkdownPreviewRenderer.postProcessors` に登録されている MarkMind のポストプロセッサをモンキーパッチ（`patchMarkMindPostProcessor`）。
   - 埋め込み対象ノートに `excalidraw-plugin` が含まれる、または `.excalidraw.md` である場合、MarkMind側のマインドマップ変換処理をスキップし、Excalidrawのみを正常に表示する。
5. **Excalidrawデータのマインドマップ非表示（描画時フィルタリング）と保存時保護**:
   - Excalidrawデータを持つノート（例: `りんご.md`）をマインドマップ表示した際、内部データ（`# Excalidraw Data`、`## Drawing`、圧縮文字列など）がノードとして展開されてしまうのを防止。
   - `stripExcalidrawSection` により、マインドマップ描画パーサー（`getMdText`）へ渡すテキストから Excalidraw データセクションを除外。
   - ファイル読み込み時（`setViewData`）に Excalidraw データをメモリ退避し、マインドマップ編集・保存時（`mindMapChange`）に元の Excalidraw データを末尾に自動復元してデータ損失を防止。
6. **実装対象**:
   - [RegisterCustomCommands.md](file:///Users/mine/000_work/obsidian-dagnetz/00_templates/RegisterCustomCommands.md)
   - ※プラグイン本体（`.obsidian/plugins/obsidian-markmind/main.js`）は一切変更しない。
7. **ドキュメント・テスト**:
   - 仕様書: [markmind_features_spec.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/markmind_features_spec.md)
   - 設計図: [markmind_features_diagram.excalidraw.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/markmind_features_diagram.excalidraw.md)
   - テスト: [test_shortcut_and_markmind_behavior.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_shortcut_and_markmind_behavior.js)（切り替え、Excalidraw データの除外・復元）、[test_markmind_features.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_markmind_features.js)（中ボタンのパン操作）

---

## 仕様書: 左右両サイドバーの表示非表示トグル（Option + B）

### 概要
マインドマップの描画や作図、ノート執筆時に画面領域を最大限に確保するため、`Option + B`（Win/Linux: `Alt + B`）キーによって左右両方のサイドバーを一括で開閉（トグル）できるようにする。エディタ等の太字装飾（`Cmd + B`）と衝突せず、エディタ・サイドバー・マインドマップなどどの要素がアクティブであっても確実に動作する。

### 仕様詳細
1. **トリガー**:
   - ショートカットキー: `Option + B`（Mac） / `Alt + B`（Win/Linux）
   - Macの特殊文字入力（`∫`）や `e.code === "KeyB"` に完全対応。
   - コマンドID: `custom:toggle-both-sidebars`（名前:「左右両方のサイドバー表示/非表示を切り替え」）
2. **トグル判定ロジック**:
   - Workspace API（`app.workspace.leftSplit` / `rightSplit` の `collapsed` プロパティ）および表示幅（`offsetWidth > 0`）の双方で開閉状態を確実に判定（クラス名判定による誤判定を完全排除）。
   - 左右のサイドバーのうち、**いずれか一方でも開いている場合**: 両方のサイドバーを閉じる（折りたたむ）。画面を即座に最大作業領域にする。
   - **両方のサイドバーが閉じている場合**: 両方のサイドバーを開く（展開する）。元の作業状態に復元する。
3. **キーボードハンドリング**:
   - `window._customToggleSidebarsShortcutListener` による `keydown` キャプチャ（キャプチャフェーズ）。
   - `e.altKey && !e.metaKey && !e.ctrlKey` で検知し、エディタ組み込みのキー処理を奪うことなく、どこがアクティブでも確実にイベントを捕捉。
   - `e.preventDefault()`, `e.stopPropagation()`, `e.stopImmediatePropagation()` により不要なブラウザ・エディタ動作をブロックして確実にトグルを実行。
4. **実装対象**:
   - [RegisterCustomCommands.md](file:///Users/mine/000_work/obsidian-dagnetz/00_templates/RegisterCustomCommands.md)
5. **ドキュメント・テスト**:
   - 仕様書: [toggle_both_sidebars_spec.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/toggle_both_sidebars_spec.md)
   - 構成図: [toggle_both_sidebars_diagram.excalidraw.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/toggle_both_sidebars_diagram.excalidraw.md)
   - テスト: [test_shortcut_and_markmind_behavior.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_shortcut_and_markmind_behavior.js)

---

## 仕様書: リスト配下インデント表のサイズ・罫線最適化

### 概要
リスト項目配下にインデントされた表（`Nested Markdown Renderer` プラグインで描画）が表示された際、親要素の幅100%まで引き伸ばされてセルの罫線や全体の幅が不自然に広がってしまう問題を解消し、通常の表と同様にセルの内容に応じた自然なサイズに統一する。また、編集時は一時的にインデントを解除して公式GUIエディタを活用する運用とする。

### 仕様詳細
1. **幅および罫線長さの自動フィット**:
   - `table-header-style.css` に `.nmr-table-widget`（`width: auto !important; display: inline-block !important;`）および `.nmr-table-widget > table`（`width: auto !important; min-width: unset !important;`）を追加。
   - 不要な全幅引き伸ばしを抑止し、セルの文字長さに合わせたコンパクトなテーブル幅および罫線長さに統一。
2. **編集運用仕様**:
   - リスト配下の表をGUIテーブルエディタ（右側の列追加・行追加ボタン等）で編集したい場合は、表を選択して `Shift + Tab` でインデントを解除してGUI編集し、編集完了後に `Tab` で再インデントする。
3. **実装対象**:
   - [table-header-style.css](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/snippets/table-header-style.css)
4. **ドキュメント**:
   - 仕様書: [table_header_style.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/table_header_style.md)
   - 構成図: [table_indent_style_diagram.excalidraw.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/table_indent_style_diagram.excalidraw.md)

---

## 仕様書: draw.io の図を Excalidraw の図へ変換

### 概要
draw.io プラグインの図（`.drawio` / `.drawio.svg` / `.dio.svg` / `.drawio.png`）を、Excalidraw で図形ごとに編集できる `.excalidraw.md` に作り直し、元の図の下に埋め込む。詳細は [docs/drawio_to_excalidraw_spec.md](../../../../docs/drawio_to_excalidraw_spec.md)。

### 仕様詳細
1. **方式**: SVG の取り込み（`ea.importSVG`）は draw.io の文字（`foreignObject`）を変換できないため使わず、元データ（mxGraphModel の XML）を読んで Excalidraw Automate で図形・文字・矢印を作り直す。
2. **呼び出し**: 右クリックメニュー「Excalidrawに変換」（ファイルエクスプローラー、ノート内の埋め込み）、コマンド `custom:convert-drawio-to-excalidraw`。
3. **対応**: 四角・楕円・ひし形・文字・人型・処理、スイムレーン（見出しの帯、`horizontal=0` の縦書きの見出し）、フローチャートの図形（`mxgraph.flowchart.*`）と多角形・曲線の図形（書類・円柱・六角形など。輪郭の線＋ラベルと矢印を結び付ける透明な四角）。その他の図形は四角で代用し通知する。ラベルは図形に結び付けた文字（収まらない場合は draw.io と同じ折り返しで図形とグループ）、矢印は図形に結び付け（`exitX/entryX` を fixedPoint に）、直交の矢印は SVG に描かれた経路で折れ線矢印にする。スイムレーン・フローチャートは draw.io で書き出した図と Excalidraw の描画を見比べて確認済み（docs の 6章）。
4. **出力**: 元のファイルと同じフォルダの `<名前>.excalidraw.md`（同名があれば `_1` …）を作り、ノート内の元の図の埋め込みの次の行に `![[<名前>.excalidraw|サイズ]]` を追加する（重複しない。埋め込むノートが無い場合は新しいタブで開く）。元の draw.io ファイルと元の図の埋め込みは変更しない。
5. **実装対象**:
   - [80_script/register_custom_commands/27_drawio_to_excalidraw.js](file:///Users/mine/000_work/obsidian-dagnetz/80_script/register_custom_commands/27_drawio_to_excalidraw.js)
   - [80_script/register_custom_commands/07_image_copy_menu.js](file:///Users/mine/000_work/obsidian-dagnetz/80_script/register_custom_commands/07_image_copy_menu.js)（メニュー）、`13_commands.js`（コマンド）
6. **テスト**: [scratch/test_drawio_to_excalidraw.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_drawio_to_excalidraw.js)

---

## 仕様書: フロントマターの modified（最終編集日時）

### 概要
`01_data` フォルダの下のノートのフロントマターに `modified`（最終編集日時、JST の `YYYY-MM-DD HH:mm:ss`）を持たせる。既存のノートも開いたときに確かめて補完し、編集したら更新する。詳細は [docs/frontmatter_modified_spec.md](../../../../docs/frontmatter_modified_spec.md)、図は [docs/frontmatter_modified_flow.excalidraw.md](../../../../docs/frontmatter_modified_flow.excalidraw.md)。

### 仕様詳細
1. **書き込み**: `modified:` の行だけを足す・書き換える（`processFrontMatter` は使わず、他の行の書式を変えない）。フロントマターが無ければ作る。`created:` の次の行、無ければ閉じる `---` の前に足す。改行コード・BOM を保つ（`findFrontmatterModifiedEdit`）。
2. **開いたとき**（`file-open`）: `modified` が無い・空なら、ファイルの最終更新日時（`stat.mtime`）を JST にして書く。取得できなければ推測せず書かずに通知する。作られて10秒以内の空のノートは Templater がテンプレートを当てる前のため書かない（`ensureModifiedOnOpen`）。
3. **編集したとき**（`editor-change`）: 最後の入力から1秒後に今の日時へ書き換える。入力し始めたときのファイルの内容から `modified` の行のほかに変わっていなければ書かない（読み込みで起きた `editor-change` を数えない）。自分の書き換えで起きた `editor-change` は数えない（`handleModifiedEditorChange`）。
4. **書き換え方**: 編集モードはエディタを Undo の履歴に入れずに書き換え、閲覧モード・閉じたノートはファイルを書き換える。
5. **対象**: `01_data` フォルダの下（深い階層も含む）の Markdown のノートだけ。`01_data` の外（`00_templates`、`docs` など）は書き換えない。`01_data` の下でも Excalidraw の図、MarkMind のノートは対象外（`isModifiedTrackedNote`）。
6. **新規ノート**: `00_templates/01_note.md` と `02_literature.md` に `modified`（`moment().utcOffset(9 * 60)`）を入れてある。
7. **実装対象**: [80_script/register_custom_commands/28_frontmatter_modified.js](../../../../80_script/register_custom_commands/28_frontmatter_modified.js)
8. **テスト**: [scratch/test_frontmatter_modified.js](../../../../scratch/test_frontmatter_modified.js)

---

## 仕様書: 番号付きリストの番号を、下の階層を挟んでも続ける

### 概要
`1.` `2.` `3.` の後に字下げしたリストを入れても、その後を `4.` `5.` と続ける。Obsidian 1.15 は編集のたびに番号付きリストを振り直すが、字下げの幅を tabSize（4）で割った数を段とみなすため、コピペで入る空白1〜3個の下の階層を同じ段と数えて番号を 1 からやり直す。また、箇条書きの下の階層から戻ると `-` になる。詳細は [docs/ordered_list_numbering_spec.md](../../../../docs/ordered_list_numbering_spec.md)。

### 仕様詳細
1. **段の判断**: 直前の項目より字下げが深ければ1段下（空白2〜3個でも）。下の階層を挟んでも同じ段の番号は続き、同じ段の箇条書きで切れる。並びの最初の番号は残す（`analyzeMarkdownLists` / `computeListRenumberEdits`）。
2. **Shift+Tab・空の項目での Enter**: 親が番号付きなら、戻った行を `-` ではなく親の次の番号にし、後ろの番号も振り直す（`computeOrderedListOutdentEdit`）。
3. **字下げの自動修正**: 空白1〜3個の下の階層を含むリストだけ、字下げをタブにそろえて番号を振り直す。本文を書き換えるキーを押したとき（Obsidian の振り直しより先）と、文章だけ（HTML なし）の貼り付けのとき（`computeListIndentFixEdits` / `handleOrderedListPaste`）。
4. **コマンド**: `custom:renumber-ordered-lists`「番号付きリストの番号を振り直す」。ノート全体（選択範囲があればその行だけ）を直す。
5. **実装対象**: [80_script/register_custom_commands/29_ordered_list_numbering.js](../../../../80_script/register_custom_commands/29_ordered_list_numbering.js)、`13_commands.js`（コマンド）
6. **テスト**: [scratch/test_ordered_list_numbering.js](../../../../scratch/test_ordered_list_numbering.js)
