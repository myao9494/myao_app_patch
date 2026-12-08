# 画像（Image Converter・容量縮小・R でリネーム）

元は保管庫の CLAUDE.md にあった仕様（そのまま移した）。仕様と実装が食い違うときは実装を正とし、ここを直す。

## 仕様書: Image Converter（WebP 75）との共存

### 概要
Image Converter プラグインは、貼り付け・ドロップした画像を WebP（品質 75、`ノート名-タイムスタンプ.webp`）へ変換する。自作の機能が WebP でも動き、右クリックメニューやサイズ変更が競合しないようにする。詳細は [docs/image_converter_compat_spec.md](../../../../docs/image_converter_compat_spec.md)。

### 仕様詳細
1. **右クリックメニュー**: Image Converter が扱う画像では自作のメニューを別に開かず、そのメニューへ自作の項目を足して1つにする（`patchImageConverterContextMenu`）。無効時や画像ビュー、Excalidraw の図は従来どおり自作のメニューを開く。
   - メニューの「Name / Folder」の欄で名前を変えられるようにする（`setupImageConverterRenameBox`）。欄の中の矢印キー・Enter は Obsidian のメニューに渡さず（以前は Enter でメニューが名前を変えずに閉じていた）、Enter（変換の確定は除く）か ✓ で名前とフォルダだけを変える。✓ は自作の処理に差し替え（Image Converter の ✓ はサイズも書き換えるため）、サイズの行は消す。テストは [scratch/test_image_converter_rename_box.js](../../../../scratch/test_image_converter_rename_box.js)。
2. **画像比較**: 比較アプリへは WebP を PNG にして送る。
3. **HTML 出力**: AI用（pandoc 向け）は WebP を PNG にする（`convertWebpImagesToPng`）。人間用と PDF は WebP のまま。
4. **draw.io の図**: Image Converter の `neverProcessFilenames` に `*.drawio.png, *.drawio.svg, *.dio.png, *.dio.svg` を登録し、WebP へ変換しない。
   - 画像の整列: 中央揃え・右揃えが効くよう、`excalidraw-embed-width.css` で整列中の画像だけ `display: flex` にする。
5. **実装対象**:
   - [80_script/register_custom_commands/14_embed_click_actions.js](file:///Users/mine/000_work/obsidian-dagnetz/80_script/register_custom_commands/14_embed_click_actions.js)
   - [80_script/register_custom_commands/04_clipboard_image_compare.js](file:///Users/mine/000_work/obsidian-dagnetz/80_script/register_custom_commands/04_clipboard_image_compare.js)
   - [80_script/register_custom_commands/24_html_pdf_export.js](file:///Users/mine/000_work/obsidian-dagnetz/80_script/register_custom_commands/24_html_pdf_export.js)
6. **テスト**: [scratch/test_image_converter_compat.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_image_converter_compat.js)

---

## 仕様書: 画像右クリックメニュー「画像の容量を縮小」

### 概要
マークダウン内またはファイルメニューで画像を右クリックした際に「画像の容量を縮小」を選択できるようにする。
ユーザーが指定した目標容量（KB）になるよう画像を縮小（解像度・品質）し、モーダル上で縮小後のプレビュー画像と容量・削減率を確認した上で、元の画像ファイルを安全に置き換える。

### 仕様詳細
1. **メニュー項目**:
   - 右クリックメニューに「画像の容量を縮小」（アイコン: `minimize-2`）を追加。
   - マークダウン内の画像（`handleMarkdownImageContextMenu`）およびファイルメニュー（`handleFileMenu`）の双方で利用可能。
2. **目標容量の指定 & プレビュー確認**:
   - モーダル上に「元の容量」「目標容量入力（KB）」「プリセットボタン（100KB, 200KB, 300KB, 500KB, 1MB）」を配置。
   - 目標容量の変更に伴い、バックグラウンドで二分探索による最適な縮小パラメータを計算。
   - 「縮小後容量」「縮小後解像度」「削減率（%）」をリアルタイム表示。
3. **モーダルサイズ拡大（全画面の3/4）＆比較表示機能**:
   - 画質の違いを目視でしっかり判別できるよう、モーダルサイズを全画面の約3/4（幅75vw, 高さ75vh）に拡大。プレビュー領域も画面いっぱいに大きく表示。
   - プレビュー上部に表示切替ボタン（「縮小後プレビュー」「元画像」「左右並べて比較」）を設置。
   - 「左右並べて比較」では、左側に元画像、右側に縮小後画像を並列表示し、画質の劣化や変化を一目で判別可能。
4. **安全な置き換え & 画面同期**:
   - 「置き換える」ボタン押下時、元画像ファイルをバイナリ上書き（`app.vault.modifyBinary`）し、エディタ・プレビュー内の表示を即時更新（`refreshImageDisplays`）。
   - 元の拡張子とリンク構造を維持。対象は PNG / JPEG / WebP だけ（SVG / GIF / BMP は書き出すと PNG になりファイルが壊れるため、メニューに出さない。`.drawio.svg` / `.drawio.png` も対象外）。
5. **ドラッグ移動モーダル**:
   - タイトルバーをマウスで掴んでドラッグ移動可能。背後のノートや画像と見比べながら操作可能。
6. **実装対象**:
   - [00_templates/RegisterCustomCommands.md](file:///Users/mine/000_work/obsidian-dagnetz/00_templates/RegisterCustomCommands.md)

---

## 仕様書: 画像選択時のショートカットRによるリネーム & モーダルドラッグ移動

### 概要
Markdownノート内で画像を選択して `R` キー（または `r`）を押すことで、画像リネーム用モーダルを起動可能とする。また、モーダルが画像の上に重なって視界を遮らないよう、タイトルバーをマウスで掴んで画面内の任意の位置へドラッグ移動できるようにする。

### 課題と根本原因
1. **rキーのタイピング誤判定**:
   Obsidian Live Preview のエディタ全体（`.cm-content`）が `contenteditable="true"` であるため、画像をクリックした際、`isTypingTarget(document.activeElement)` がタイピング中と判定されてショートカットがブロックされていた。
2. **モーダルの中央固定配置**:
   リネームモーダルが画面中央に固定されていたため、背後の画像が隠れてしまい、画像を確認しながら名前を変更することができなかった。
3. **IME全選択時の末尾追加問題 & ショートカット余波誤爆**:
   - Macの日本語IME等において、全選択状態の `<input>` に文字を入力すると、選択範囲が自動削除されずに既存文字列の右側（末尾）に新規文字列が追加されてしまい、既存文字を毎回Deleteする必要があった。
   - また、ショートカットキー `r` の打鍵余波（keydown/beforeinput/keypress）がモーダルの `<input>` に流れ込むと、元の名前（例: `IMG_0710`）が消去されて `r` だけになってしまう問題があった。

### 仕様詳細
1. **画像選択優先のrキー判定**:
   - マークダウン上で画像が選択状態（`window._selectedMarkdownImageFilePath` が存在）の場合、エディタ（`contentEditable`）フォーカス時であってもリネームモーダルの起動を優先する（`INPUT` / `TEXTAREA` のみスキップ）。
   - 画像クリック時に画像要素へフォーカス（`tabindex="-1"`）を付与し、選択枠線を視覚的に表示（`.custom-selected-markdown-image`）。
   - クエリパラメータ付きURI（`?17...`）やキャプションクリック時からも画像を正確に特定。
   - 日本語入力がオン（`key` が `"Process"`）でも、物理キー（`code === "KeyR"`）で受け付ける。変換中は対象外（`isRenameShortcutKey`）。
   - 選んだ画像の要素がリネーム後のリンクの書き換えや再描画で入れ替わっても、表示中のノートから同じ画像を探して選び直す（`findDisplayedImageElement`。以前は何もせず R が効かなかった）。
   - 画像の拡大表示（Obsidian 1.15 の `.lightbox`）が開いているときは、拡大表示に出ている画像をリネームし、拡大表示のフォーカスを外さない。
   - 拡大表示は Esc を自分の要素でしか受け取らず、フォーカスが外れると閉じられなかったため、`window` のキャプチャ段階で Esc を受け取り、フォーカスの位置に関係なく閉じる（`handleImageLightboxEscape`。上にモーダル・メニューがあるときはそちらへ渡す）。詳細は [docs/image_rename_spec.md](../../../../docs/image_rename_spec.md)、テストは [scratch/test_image_lightbox_escape_and_rename_key.js](../../../../scratch/test_image_lightbox_escape_and_rename_key.js)。
2. **ショートカット起動キー（r）余波の確実なブロック ＆ 安全なkeyup遅延起動**:
   - ショートカット起動時（`keydown`）にイベントを完全消費（`preventDefault()`, `stopPropagation()`, `stopImmediatePropagation()`）。
   - **エディタ本文へのr文字挿入防止**: キー押下と同時にエディタ（`.cm-content`）のフォーカスを即座に解除（`activeEl.blur()`）し、選択範囲をクリア。さらにエディタ宛の `beforeinput` イベントも capture フェーズで完全にブロックすることで、マークダウン本文（画像の左上等）に `r` が打ち込まれる不具合を根本防止。
   - `keydown` 中に同期的にモーダルを開かず、キーが完全に離された瞬間（`keyup`）または遅延タイマー（120ms）で安全にモーダルを開くことで、打鍵中のキーストロークが `<input>` に吸い込まれるのを物理的に完全遮断。
   - モーダル側の `<input>` にて、起動キー（`r`）自身の余波入力（`keydown`, `beforeinput`, `keypress`）を確実にブロックし、モーダル表示時に元のファイル名（例: `IMG_0710`）が表示され全選択された状態を100%維持。
   - 万が一起動直後の打鍵余波で値が `r` や空文字に化けた場合も、`input` リスナーで検知して即座に元のファイル名（`this.baseName`）へ自動復元するセーフティネット（持続ガード）を装備。
   - モーダルタイトルをタブからのリネームと統一（`ファイル名`）。
3. **モーダルのドラッグ移動機能**:
   - `ImageRenameModal` のタイトルバー（`h2`）をドラッグハンドル化（ホバー時 `cursor: grab`、ドラッグ中 `cursor: grabbing`）。
   - マウスドラッグでモーダルの位置（`left`, `top`）を滑らかに移動可能とし、画面外への飛び出し防止クランプを適用。
   - モーダル背景（`.modal-bg`）の透過度を調整し、後ろの画像が見えるように改善。
4. **元のファイル名のデフォルト表示とそのままの利用**:
   - モーダル表示直後に入力欄へ元のファイル名（ベース名、例: `IMG_0710`）を確実にデフォルト値として設定。
   - 勝手に既存の名前を消去（クリア）せず、ユーザーがファイル名をそのまま利用して末尾に文字列を追加したり一部を変更したりできる。
   - ダイアログ表示時および初回クリック時に入力テキストを全選択（`select()` ＆ `setSelectionRange()`）。矢印キーでカーソル移動して既存文字列をそのまま再利用可能。
5. **実装対象**:
   - [00_templates/RegisterCustomCommands.md](file:///Users/mine/000_work/obsidian-dagnetz/00_templates/RegisterCustomCommands.md)
   - [.obsidian/snippets/excalidraw-embed-width.css](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/snippets/excalidraw-embed-width.css)
