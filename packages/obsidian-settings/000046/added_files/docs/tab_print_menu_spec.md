# ノートのタブの右クリックメニュー「印刷」仕様書

## 概要
ノートのタブを右クリックして「印刷」を選ぶと、人間用HTMLを作って temp フォルダへ保存し、既定のブラウザで開く。印刷そのものは、開いたブラウザの印刷画面（Cmd/Ctrl+P）でユーザーが行う。

## 仕様詳細
1. **メニュー**: ファイルメニュー（`file-menu`）のうち `source === "tab-header"`（タブの右クリック）のときだけ、Markdown（非 `.excalidraw.md`）に「印刷」（アイコン `printer`）を追加する。ファイルエクスプローラーなど他のメニューには出さない（`handleFileMenu`）。
2. **HTMLの作成**: 「HTMLで出力(人間用)」と同じ設定画面（見出し番号）と `generateExportHtml(file, "human", …)` を使う。設定画面をキャンセルしたら何もしない。
   - **プレーンテキスト**（2026-12-15）: 印刷の設定画面にだけ、トグル「プレーンテキスト」（既定: オフ。毎回オフから始め、前回の選択は覚えない）を出す。HTML・PDF の出力の設定画面には出さない。
     - オフ: 上のとおり、Markdown を描画した人間用HTMLを印刷する（今までと同じ）。
     - オン: Markdown として描画せず、ファイルの中身（フロントマターも含む）をそのまま等幅の文字で印刷する（`buildPlainTextPrintHtml`）。git diff のように Markdown にすると形が崩れるものに使う。`<` `>` `&` は文字として出し、空白・タブ・改行はそのまま（長い行は折り返す）。CRLF は LF にそろえる。そのほかの制御文字（ESC など）は消えないよう記号（`␛` など。U+2400〜、DEL は `␡`）にして見えるようにする。オンの間は、見出し番号と「# 見出し」の範囲の設定は押せなくなる（使わない）。
3. **保存先**: 保存ダイアログは出さず、`temp/[ノート名].html` へ上書き保存する（`temp` が無ければ作る）。
4. **ブラウザで開く** (`openHtmlFileInDefaultBrowser`): Electron `shell.openExternal`（`file://` URL）→ `shell.openPath` → OS のコマンド（`open` / `cmd /c start` / `xdg-open`）の順に試す。開けなかった場合は、保存先のパスを Notice で知らせる。
5. 並び順は「PDFで出力(人間用)」の次（`reorderMenuItemsLater` の `afterRename` に「印刷」を追加）。

6. CAD Viewer のコードブロックは画像にして出力する（[cad_viewer_spec.md](cad_viewer_spec.md) の 2.19）。
7. **コマンド**: ホットキーに割り当てられるように、同じ処理をコマンド「印刷」（`custom:print`）として登録する。キーは `Alt+Shift+P`（Mac は `Option+Shift+P`）。対象は開いている Markdown（非 `.excalidraw.md`）で、それ以外は通知だけを出す。
8. **メニューのキー**: 右クリックメニューが出ている間は、`P`（修飾キーなし）でも実行できる（[custom_commands_reference.md](custom_commands_reference.md) 6章「メニューが出ている間だけ効くキー」）。

## 実装対象
- [80_script/register_custom_commands/13_commands.js](../80_script/register_custom_commands/13_commands.js)（コマンド。`runWithActiveMarkdownNote`）
- [80_script/register_custom_commands/24_html_pdf_export.js](../80_script/register_custom_commands/24_html_pdf_export.js)（`printHtml`、`openHtmlFileInDefaultBrowser`、`buildPlainTextPrintHtml`、設定画面 `HtmlExportOptionsModal`）
- [80_script/register_custom_commands/17_file_menu.js](../80_script/register_custom_commands/17_file_menu.js)（メニュー項目）

## テスト
- [scratch/test_print_html_tab_menu.js](../scratch/test_print_html_tab_menu.js)
- [scratch/test_diff_print_commands.js](../scratch/test_diff_print_commands.js)（コマンド）
- [scratch/test_menu_item_keys.js](../scratch/test_menu_item_keys.js)（メニューのキー）
- [scratch/test_print_plain_text.js](../scratch/test_print_plain_text.js)（プレーンテキスト）
