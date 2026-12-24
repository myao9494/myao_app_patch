# HTML・PDF 出力

元は保管庫の CLAUDE.md にあった仕様（そのまま移した）。仕様と実装が食い違うときは実装を正とし、ここを直す。

## 仕様書: HTML人間用をベースとした右クリックからのPDF出力

### 概要
`りんご.md` などのExcalidraw埋め込み（`![[りんご|75]]`）や画像を含むMarkdownファイルにおいて、右クリックメニューから直接高品質なPDFを出力できるようにする。
既に綺麗にレンダリングできている「HTMLで出力(人間用)」のHTML生成処理をベースとし、それをPDFへ変換して保存ダイアログを表示、パスをクリップボードにコピーする。

### 仕様詳細
1. **メニュー項目**:
   - ファイル右クリックメニュー（`file-menu`）およびエディタ右クリックメニュー（`editor-menu`）に「PDFで出力(人間用)」（アイコン: `file-text`）を追加。
2. **PDF出力フロー**:
   - 見出し番号等の設定プロンプト（`askHtmlExportOptions`）を表示。
   - `generateExportHtml(file, "human", options)` により、Excalidraw PNG置換・画像Base64インライン化・印刷用CSS（`@page { size: A4; margin: 15mm; }`）が適用された人間用HTMLを生成。
   - `convertHtmlToPdf(fullHtml, savePath)` により、以下の優先順位でPDFファイルを生成（白紙化防止・高品質保証）：
     1. Google Chrome / Chromium / Edge ヘッドレス コマンド実行（最優先・白紙化防止）
     2. Electron `BrowserWindow.webContents.printToPDF`（ロード完了・フォント/画像完了待機ガード付きフォールバック）
     3. 出力ファイルサイズ検証ガード（1,000 bytes 以下の空・白紙出力を検知した場合は安全にフォールバック）
     ブラウザは専用のプロファイルで起動して一時ファイルへ出力し、確認してから保存先へ置き換える（120秒で打ち切り）。詳細は [docs/pdf_export_from_html.md](../../../../docs/pdf_export_from_html.md)。
   - リンク（人間用 HTML・PDF・印刷）: 同じノートの見出しへのリンクは見出しへ飛ぶリンクにし、他のノート・ファイル（`file:` やファイルマネージャーのリンク）・タグへのリンクは外して文字だけ残す。URL はそのまま（`adjustHtmlExportLinks`。テストは [scratch/test_html_export_links.js](../../../../scratch/test_html_export_links.js)）。
   - 出力する # 見出しの範囲（人間用 HTML・PDF・印刷。既定は開始・終了とも 0 で全部）: 出力前のポップアップで開始 S・終了 E を入れると、S 個目の「# 見出し」（見出し1）から E 個目の「# 」の部分までを出力する（例: 2〜3）。開始 0・1 は先頭から（1つ目の「# 」より前の文章も出す）、終了 0 は最後まで。フロントマター・コードブロックの中の「# 」、「## 」以下は数えない。開始の「# 」が無い・開始が終了より大きいときは出力せず通知する（`selectMarkdownTopHeadingRange`。テストは [scratch/test_html_export_heading_limit.js](../../../../scratch/test_html_export_heading_limit.js)）。
   - 画像を分けて保存（人間用 HTML。既定はオフ）: 出力前のポップアップでオンにすると、画像を HTML の隣の `images` フォルダへファイルとして書き出し、HTML からそのファイルを読む（図は図の名前のファイル。`splitHtmlExportImages`。テストは [scratch/test_html_export_separate_images.js](../../../../scratch/test_html_export_separate_images.js)）。
   - 目次と検索窓（人間用 HTML）: 左に見出しの目次、右上にそのページの中を探す検索窓を置く。検索は単語に分けず文字の並びをそのまま探し、全角と半角・大文字と小文字・ひらがなとカタカナをそろえる。PDF と印刷では出さない（`buildHtmlExportTocHtml` / `setupHtmlExportSearch`。テストは [scratch/test_html_export_toc_search.js](../../../../scratch/test_html_export_toc_search.js)）。
   - Excalidraw の図: 画像一覧のキャッシュがあればそれを使い、無ければフォントを埋め込んだ SVG（`ea.createSVG`）を経由して PNG にする（`createPNG` は SVG を作れないときだけ。会社の Windows で `createPNG` の図の日本語が化けたため）。図の名前（`.custom-figure-caption`）は図の真ん中に置く（テストは [scratch/test_html_export_excalidraw_svg.js](../../../../scratch/test_html_export_excalidraw_svg.js)）。
   - コールアウトの色（人間用 HTML・PDF・印刷）: 種類ごとに MkDocs Material と同じ配色で色を分ける（note は青、warning はオレンジ、danger は赤など。別名も同じ色。テストは [scratch/test_html_export_callout_colors.js](../../../../scratch/test_html_export_callout_colors.js)）。
   - 保存ダイアログを表示（デフォルトは `temp/[タイトル].pdf`）。
   - 保存完了後、絶対パスをクリップボードに自動コピーし、Notice通知を表示。
3. **実装対象**:
   - [RegisterCustomCommands.md](../../../../00_templates/RegisterCustomCommands.md)

## 仕様書: 「差分を表示」「印刷」のコマンドとキー

### 概要
右クリックメニューの「差分を表示」と「印刷」を、ホットキーに割り当てられるコマンドとしても使えるようにする。

### 仕様詳細
1. `custom:open-markdown-diff`（差分を表示）は `openMarkdownDiff`、`custom:print`（印刷）は `printHtml` を、開いているノートに対して実行する。
2. 対象は右クリックメニューと同じ Markdown（`.excalidraw.md` を除く）。それ以外やファイルが無いときは通知だけを出す（`runWithActiveMarkdownNote`）。
3. ホットキー（`.obsidian/hotkeys.json`）: 差分を表示は `Alt+Shift+D`、印刷は `Alt+Shift+P`（Alt は Mac の Option）。絶対パスのコピーは Obsidian 標準の `workspace:copy-full-path`（`Alt+Shift+C`）があるので作らない。
4. 右クリックメニューが出ている間は、`D`（差分を表示）・`P`（印刷）でも実行できる（`assignMenuItemKey`。修飾キーなし）。Obsidian が描くメニューは `menu.scope`、Mac の標準メニューは項目の `accelerator` を使う。修飾キーなしの D・P は `hotkeys.json` には入れない（本文に d・p を打てなくなる）。詳細は [docs/custom_commands_reference.md](../../../../docs/custom_commands_reference.md) 6章。

### 実装対象
- [13_commands.js](../../../../80_script/register_custom_commands/13_commands.js)
- [01_common_helpers.js](../../../../80_script/register_custom_commands/01_common_helpers.js)（`assignMenuItemKey`）、[17_file_menu.js](../../../../80_script/register_custom_commands/17_file_menu.js)

### テスト
- [scratch/test_diff_print_commands.js](../../../../scratch/test_diff_print_commands.js)
- [scratch/test_menu_item_keys.js](../../../../scratch/test_menu_item_keys.js)
