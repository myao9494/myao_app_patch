# 埋め込みの大きさの変更（画像・Excalidraw・PDF・iframe）

元は保管庫の CLAUDE.md にあった仕様（そのまま移した）。仕様と実装が食い違うときは実装を正とし、ここを直す。

## 仕様書: 画像およびExcalidraw埋め込み図の右下ドラッグによる拡大縮小（リサイズハンドル）

### 概要
Markdownノート内（Live Preview / 読込画面）に埋め込まれた画像（PNG/JPEG等）およびExcalidraw埋め込み図（`![[diagram.excalidraw]]` や拡張子省略記法 `![[diagram|350]]`）の右下にリサイズハンドルを表示し、マウスドラッグによる直感的なサイズ変更、およびノート本文のリンクサイズ（`![[名前|サイズ]]`）の自動更新・保存を可能にする。

### 課題と根本原因
- Obsidian標準にはMarkdown画像・図埋め込みに対するドラッグリサイズ機能が存在せず、マウスホイール（`mousewheel-image-zoom`）またはパイプ手入力のみに依存していた。
- 前回の改修で親要素の強制幅固定を解除したものの、ドラッグハンドルのUIがエディタ上になく、右下をドラッグして拡大縮小することができなかった。
- Excalidraw埋め込みにおいて以下の原因によりドラッグリサイズが機能していなかった：
  1. `applyFigureEmbedDisplayNames` 内で `data-figure-kind === "image"` に限定されており、Excalidrawコンテナにリサイズハンドルが付与されていなかった。
  2. CSS（`excalidraw-embed-width.css`）でExcalidrawコンテナに対する `position: relative` やハンドルのホバー表示セレクタが不足していた。
  3. Excalidrawではノート本文中に拡張子を省略した記法（例: `![[自分用のobsidianに関して|1125]]`）が多用されるが、ファイル名の完全一致（`.md` や `.excalidraw.md`）のみを検索していたため、本文リンクの置換に失敗していた。
  4. SVG要素の幅変更時にアスペクト比が歪まないよう、`width: 100%; height: auto;` を明示する必要があった。

### 仕様詳細
1. **リサイズハンドルの常時/ホバー表示 (`.custom-image-resizer-handle`)**:
   - 画像コンテナ（`.image-embed, .media-embed`）およびExcalidraw埋め込みコンテナ（`.media-embed[data-figure-kind="excalidraw"]`, `.internal-embed[data-figure-kind="excalidraw"]`, `.excalidraw-svg[data-figure-name]`）の右下にリサイズハンドルを自動付与。
   - 要素ホバー時または選択時にアクセントカラーのハンドルを表示。
   - カーソル形状は `cursor: nwse-resize`。
2. **マウスドラッグによる直感的リサイズ**:
   - ハンドルのドラッグ（`mousedown` -> `mousemove` -> `mouseup`）により、要素の表示幅をリアルタイムに伸縮（最小50px）。
   - ドラッグ中は現在のピクセル幅を示すHUDツールチップ（例: `350px`）をマウス追従表示。
   - キャプション幅（`--figure-width`）や内部SVG/canvas要素の幅・高さ（アスペクト比維持）も自動追従。
3. **ノート本文へのサイズ自動保存 (`saveNewImageWidth` / `findMarkdownImageSizeEdit` / `updateMarkdownImageSize`)**:
   - ドラッグ完了時（`mouseup`）、リサイズした画像を実際に表示しているMarkdownビューのノート本文を更新（アクティブなペインとは限らない。どのビューにも属さない場合はアクティブビュー）。
   - 完全一致ファイル名だけでなく、拡張子を除去した省略名（`nameCandidates`）も検索パターンに含め、`![[名前]]` または `![[名前|古いサイズ]]` を `![[名前|新サイズ]]` へ自動置換して保存。
   - 標準Markdown記法（`![alt](path)`）は、リンク先パスを保ったまま `![alt|サイズ](path)` へ更新（パーセントエンコードされたパス、クエリ文字列付きのパスにも対応）。
   - 同じ画像を複数回埋め込んでいる場合は、操作した埋め込みの本文中の位置（編集ビューは `posAtDOM`、閲覧ビューはセクションの開始オフセット `section.start.offset`）にあるリンクだけを更新。
   - 本文全体は置き換えず、該当リンクの範囲だけを `editor.replaceRange` で書き換える（カーソル・スクロール位置・Undoの粒度を保つ）。
   - 閲覧モードでは非表示のエディタを書き換えても保存されないため、`app.vault.process` でファイルを直接書き換える。
4. **ダブルクリックによるサイズリセット**:
   - ハンドルをダブルクリックした際、サイズ指定を解除（`![[名前]]` に戻す）して元のサイズに復元。
5. **イベント遮断ガードの最適化 (`blockExcalidrawPointerDown`)**:
   - Excalidrawの描画・操作イベント処理において、リサイズハンドル上のクリック・ドラッグ操作時はイベントの伝播停止（`stopImmediatePropagation`）をバイパスし、正常なドラッグ操作を保証。
6. **実装対象**:
   - [.obsidian/snippets/excalidraw-embed-width.css](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/snippets/excalidraw-embed-width.css)
   - [00_templates/RegisterCustomCommands.md](file:///Users/mine/000_work/obsidian-dagnetz/00_templates/RegisterCustomCommands.md)
   - [scratch/test_image_drag_resize_handle.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_image_drag_resize_handle.js)
   - [scratch/test_excalidraw_drag_resize.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_excalidraw_drag_resize.js)
   - [scratch/test_figure_embed_observer.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_figure_embed_observer.js)

---

## 仕様書: PDF埋め込みの端ドラッグによる拡大縮小

### 概要
PDF埋め込み（`![[資料.pdf]]`）は Obsidian 標準では「幅100%・高さ1ページ分」で表示されて大きすぎるため、右端（幅）・下端（高さ）・右下隅（幅と高さ）のハンドルをドラッグして大きさを変え、ノートのリンクへ保存する。詳細は [docs/pdf_embed_resize_spec.md](../../../../docs/pdf_embed_resize_spec.md)。

### 仕様詳細
1. **保存形式**: 画像と同じ `![[資料.pdf|600]]`（幅）、`![[資料.pdf|600x400]]`（幅と、ツールバーを含む枠全体の高さ）。`page=` などの他の指定と表示名の別名は残す（`findPdfEmbedSizeEdit`）。Obsidian 標準の `#height=` は使わない（`#` 以降を変えると Obsidian が埋め込みを作り直して PDF を読み込み直すため）。以前の版が書いた `#height=` は、高さを変えるときに取り除く。
2. **大きさの反映**: Obsidian は `|600x400` を表示に使わず埋め込み要素の `width` / `height` 属性にするだけのため、`applyPdfEmbedSizes` がその値を表示の大きさとして当てる（高さは `min-height` / `max-height` でも固定）。幅は `style.width` に書かず、CSS 変数 `--pdf-embed-width` と `!important` の CSS で当てる（`heading-level-indent` が文字入力のたびに `style.width` を上書きし、張り合うと打鍵のたびに幅が行き来してちらつくため）。高さの指定が無い場合、高さは Obsidian が幅に合わせて1ページ分へ自動で合わせる。
3. **制限とリセット**: 最小は幅200px・高さ200px。本文の幅いっぱいまで広げると幅の指定を取り除く。ダブルクリックで幅・高さの指定を取り除く。
4. **保存先**: 画像のリサイズと同じく、PDFを表示しているノートの該当リンクだけを書き換える（`rewriteEmbedLinkInNote`。閲覧モードはファイルを直接書き換える）。
5. **表示位置を変えない**: 大きさを変えても、ノートのスクロール位置と PDF の画面上の位置を変えない。編集モードはスクロール指定の無い `cm.dispatch` で書き換え、書き換えた位置を今と同じ画面位置に保つよう CodeMirror に頼む（`editor.replaceRange` はカーソル位置へスクロールし、見積もり直した高さで PDF が画面外扱いになって消えるため）。閲覧モードの再描画中とドラッグ中は、元のスクロール位置へ戻し続ける（`keepViewScrollPosition`）。画像のリサイズにも同じ対策が効く。
6. **実装対象**:
   - [80_script/register_custom_commands/03_figure_embeds.js](file:///Users/mine/000_work/obsidian-dagnetz/80_script/register_custom_commands/03_figure_embeds.js)
   - [.obsidian/snippets/excalidraw-embed-width.css](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/snippets/excalidraw-embed-width.css)
7. **テスト**: [scratch/test_pdf_embed_resize.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_pdf_embed_resize.js)、[scratch/test_figure_embed_observer.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_figure_embed_observer.js)（表示位置の保持）

---

## 仕様書: iframe の埋め込みの拡大縮小

### 概要
ノートに書いた `<iframe>` の枠を右下のハンドルで変え、Option + ホイールで拡大縮小して、`<iframe>` タグへ保存する。詳細は [docs/iframe_embed_resize_spec.md](../../../../docs/iframe_embed_resize_spec.md)。貼り付け（スラッシュコマンド）は [docs/iframe_from_clipboard.md](../../../../docs/iframe_from_clipboard.md)。

### 仕様詳細
1. **枠の大きさ**: 右下のハンドルを自由にドラッグ（Shift で縦横比を保つ）。最小は幅200px・高さ100px。親の幅いっぱいなら `width="100%"` として保存する。ダブルクリックで初期状態（`width="100%"` / `height="600"`）へ戻す。
2. **Option + ホイール**: `src` が画像（png / jpg など）の iframe は、枠ではなく画像を拡大縮小する（`data-zoom` 属性へ保存。画像だけを置いた `srcdoc` の文書に差し替えて、その中でホイールを受け取る）。それ以外（地図など）は、枠を縦横比を保ったまま拡大縮小する。ホイールが止まって 0.6 秒後にまとめて保存する。
3. **操作の受け取り**: iframe の中の操作はノートへ届かないため、Option を押している間とドラッグ中だけ、iframe のマウス操作を無効にして外側で受け取る（`custom-iframe-alt-held` / `custom-iframe-dragging`）。ウィンドウがフォーカスを失ったら解除する。
4. **保存先**: `src` が一致する `<iframe>` タグの `width` / `height` / `data-zoom` 属性だけを書き換える（`findIframeSizeEdit`。同じ `src` が複数あれば、操作したものに最も近いタグ）。
5. **対象外**: 別のノートの埋め込みの中、ホバープレビュー、Canvas、CAD Viewer、Excalidraw の描画画面の iframe。
6. **実装対象**:
   - [80_script/register_custom_commands/03_figure_embeds.js](file:///Users/mine/000_work/obsidian-dagnetz/80_script/register_custom_commands/03_figure_embeds.js)
   - [80_script/register_custom_commands/15_image_rename_compress_move.js](file:///Users/mine/000_work/obsidian-dagnetz/80_script/register_custom_commands/15_image_rename_compress_move.js)（リスナーの登録）
   - [.obsidian/snippets/excalidraw-embed-width.css](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/snippets/excalidraw-embed-width.css)
7. **テスト**: [scratch/test_iframe_embed_resize.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_iframe_embed_resize.js)

---

## 仕様書: 画像埋め込みのドラッグリサイズおよびホイール拡大の最適化

### 概要
Markdownノート内の画像埋め込み（`![[...|サイズ]]`）において、画像のドラッグリサイズおよびマウスホイールズーム（`mousewheel-image-zoom` プラグイン等の Option+ホイール操作）による拡大・縮小を正常に動作させる。

### 課題と根本原因
- スニペット（`excalidraw-embed-width.css`）内で、画像埋め込み親要素（`.media-embed` 等）に `width: var(--figure-width, fit-content) !important;` が指定されていた。
- これにより、親要素の幅が初期レンダリング時のサイズ（例: 200px）にインライン固定され、内部の `img` にかかる `max-width: 100%` と衝突。親要素の幅を超える拡大（ドラッグやホイール拡大）が一切できなくなっていた（親要素幅以下への縮小のみが機能していた）。

### 仕様詳細
1. **親要素の幅固定解除**:
   - `excalidraw-embed-width.css` 内の `.media-embed[data-figure-name]:not([data-figure-kind="excalidraw"])` 等から `width: var(--figure-width, fit-content) !important;` を削除。
   - Excalidraw側と同様に親要素の幅を固定せず、内部の画像の本来のサイズに応じて自然に伸縮可能とする。
2. **キャプションの追従**:
   - キャプション（`.custom-figure-caption`）は画像の幅に合わせて自然にフィット（`width: 100%; max-width: 100%;`）し、長いテキストによる親要素の横広がりを抑止する。
3. **幅追従および属性変更の検知**:
   - `RegisterCustomCommands.md` の `updateFigureEmbedWidth` において、`getBoundingClientRect().width` に加え `getAttribute("width")` などの指定幅もフォールバックとして考慮。
   - `MutationObserver` の `attributeFilter` に `"width"`, `"alt"`, `"style"` を追加し、リサイズによる画像属性変更を即座に検知して追従。
   - 監視対象は `document.body` 全体のため、図の表示に関係するDOM変更だけを図の見直しの対象にする（`isFigureRelevantMutation`）。図以外の要素の `style` 変更、サイドバー等の無関係な領域、自前のキャプション・ハンドル、CAD Viewer の埋め込み内部では見直さない。
   - 見直しは2通りに振り分ける（`handleFigureEmbedMutations`）。図そのものの変更（図の追加・削除・差し替え、属性の変更。`isFigureStructuralMutation`）は全体を再走査し、本文の編集だけなら、編集のあったビューの図の後ろの余白だけを見直す（文字入力のたびに全ノートを走査しない）。
4. **実装対象**:
   - [.obsidian/snippets/excalidraw-embed-width.css](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/snippets/excalidraw-embed-width.css)
   - [00_templates/RegisterCustomCommands.md](file:///Users/mine/000_work/obsidian-dagnetz/00_templates/RegisterCustomCommands.md)

---

## 仕様書: Excalidraw埋め込みダブルクリック時のExcalidrawビュー切り替え

### 概要
Markdownノート内に埋め込まれたノート自身と同名のExcalidraw埋め込み（例: `りんご.md` 内の `![[りんご|75]]`）をダブルクリックした際、現在のタブを Excalidraw ビューに切り替える。

### 仕様詳細
1. **対象条件**:
   - 開いている Markdown ファイル自身（`activeFile`）と同名の埋め込みファイルであること（`file.path === activeFile.path` または `file.basename === activeFile.basename`）。
   - ファイルのフロントマターに `excalidraw-plugin: parsed` が設定されていること。
2. **動作**:
   - ダブルクリック時・マウスダウン時・クリック時のイベント伝播とデフォルトのリンク遷移動作をブロック。
   - 既に Excalidraw ビューになっている場合はトグル（Markdownへの戻り）を実行せず維持。
   - Markdown ビューの場合のみ、保存（`save()`）および `leaf.setViewState({ type: "excalidraw" })` を実行し、確実に Excalidraw ビューへ切り替える。
3. **実装対象**:
   - [RegisterCustomCommands.md](file:///Users/mine/000_work/obsidian-dagnetz/00_templates/RegisterCustomCommands.md)
