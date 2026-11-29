# 仕様書: 画像のショートカットRによるリネーム

## 概要
Obsidianで画像ファイルを開いているとき、あるいはマークダウンプレビューで画像を選択しているときに、キーボードショートカット `R` を押すことで、拡張子を表示せずに現在のファイル名を全選択した状態で画像リネーム用のカスタムダイアログを開き、即座にリネームを行えるようにする。

## トリガー条件
- **対象ファイル**: 画像ファイル（拡張子: `png`, `jpg`, `jpeg`, `gif`, `bmp`, `svg`, `webp`, `tif`, `tiff`）
- **ショートカットキー**: 修飾キー（Ctrl, Cmd, Shift, Alt）なしの単体の `R` または `r` キー押下
  - 日本語入力がオンのときは `keydown` の `key` が `"Process"` になるため、物理キー（`code === "KeyR"`）で判定する。変換中（`isComposing`）は対象外（`isRenameShortcutKey`）。
- **状態**:
  - 画像の拡大表示（Obsidian 1.15 以降、閲覧モードで画像をクリックすると開く `.lightbox`）が開いている。このときは拡大表示に出ている画像（矢印キーで移った先を含む）をリネームする。
  - 画像ファイルそのものをアクティブビューとして開いている。
  - もしくは、マークダウンプレビューで画像をクリックして選択（`window._selectedMarkdownImageFilePath` に画像パスが保持されている）している。
  - フォーカスがインプット要素（INPUT, TEXTAREA）にないこと（※画像選択中であれば、エディタの contentEditable 内であってもリネーム起動を優先）。
  - すでにモーダルやプロンプト（`.modal, .prompt`）が開いていないこと。
  - **Excalidraw編集中（アクティブファイルが `.excalidraw.md` であるか、アクティブビューのタイプが `excalidraw`）でないこと。**

## 動作フロー

```mermaid
graph TD
    A[R キー押下] --> B{INPUT/TEXTAREA入力中 または モーダル表示中か?}
    B -- Yes --> C[何もしない]
    B -- No --> B2{Excalidraw編集画面か?}
    B2 -- Yes --> C
    B2 -- No --> LB{画像の拡大表示が開いているか?}
    LB -- Yes --> E
    LB -- No --> D{アクティブファイルが画像か?}
    D -- Yes --> E[画像ファイルを取得]
    D -- No --> F{マークダウン上の画像を選択中か?}
    F -- Yes --> E
    F -- No --> C
    E --> G[ImageRenameModal を起動]
    G --> H[拡張子を除いたファイル名をデフォルト入力値として設定]
    G --> I[入力フィールドをフォーカス & テキストを全選択]
    G --> J[タイトルバーを掴んで自由にドラッグ移動可能化（背景透過）]
    J --> K{ユーザー操作}
    K -- Enter / 保存ボタン押下 --> L[元の拡張子を結合してリネーム実行]
    K -- Esc / キャンセルボタン押下 --> M[モーダルを閉じる]
    L --> N{マークダウン選択画像パスがある場合}
    N -- Yes --> O[選択中画像パスを新規パスに更新]
    N -- No --> P[完了通知を表示して閉じる]
    O --> P
```

## 技術的要件

1. **イベントリスナーの拡張**:
   - `00_templates/RegisterCustomCommands.md` の `handleMarkdownImageRenameKey` イベントハンドラにおいて、アクティブファイルを `app.workspace.getActiveFile()` から取得し、画像であればそれをリネーム対象とする判定を追加。
   - マークダウン上で画像が選択中（`window._selectedMarkdownImageFilePath` が保持されている状態）であれば、エディタ（`.cm-content`）の `contentEditable` フォーカス時であっても文字入力を防ぎリネームモーダルを起動。
   - 選んだ画像（`window._selectedMarkdownImageEl`）は、リネーム後のリンクの書き換えやエディタの再描画で別の要素に入れ替わる。要素が画面から外れていたら、表示中のノートから同じ画像を探して選び直す（`findDisplayedImageElement`）。以前は選び直さずに何もしなかったため、1回リネームした後や再描画の後に R が効かなくなっていた。
   - 同じ画像が画面のどこにも無い場合と、その画像のノート以外（マインドマップのノード、サイドバーの入力欄など）で入力している場合は、選択が残っていても起動せず、`r` をそのまま入力させる（画像の選択は別の画面へ移っても残るため）。
   - アクティブファイル名が `.excalidraw.md` で終わる場合、またはアクティブなビュータイプが `excalidraw` である場合は、リネーム処理を起動せず早期リターン（`return`）する。
    - `e.preventDefault()`, `e.stopPropagation()`, `e.stopImmediatePropagation()` を呼び出し、ショートカットキー自身のイベントを完全消費。
    - **エディタ本文への文字r挿入防止（blur & beforeinput遮断）**:
      - キー押下時に `activeEl.blur()` を即座に実行し、エディタ（CodeMirror 6）の入力受け付けとキャレット選択を解除。ただし拡大表示にフォーカスがあるときは外さない（外すと、モーダルを閉じた後に Esc で拡大表示を閉じられなくなる）。
      - `beforeinput` イベントも capture フェーズで完全にブロック（`preventDefault`）し、エディタ本文（画像の左上等）に `r` が打ち込まれるのを物理的に完全防止。
    - **keyup 契機による安全な遅延起動**:
      - `keydown` 中に同期的にモーダルを開くのをやめ、キーストローク完了（`keyup`）イベントを検知して安全にモーダルを開く（最大120msのフォールバックタイマー併用）。
      - これにより、ユーザーがキーを押している最中の打鍵余波（Text Event / IME）がモーダルの `<input>` に流れ込む可能性を物理的に100%遮断する。

2. **画像専用リネームモーダル (`ImageRenameModal`)**:
   - 既存の `RenameModal` クラスを参考に、画像専用の `ImageRenameModal` を構築。タイトルをタブからのリネームと統一（`ファイル名`）。
   - 拡張子抜き（`baseName`）のみを入力テキストボックスの値として設定。
   - レンダリング後およびクリック時に入力フィールドを確実に全選択（`select()` ＆ `setSelectionRange()`）。
   - **ショートカット起動キー余波のブロック ＆ 自動復元セーフティネット**:
     - モーダル表示直後に、起動ショートカットキー（`r`）自身の余波（`keydown`, `beforeinput`, `keypress`）が `<input>` に届いて元のファイル名（例: `IMG_0710`）が置換・消去されてしまわないよう、余波ガードにより余波入力を完全にブロック。他のキーイベントで途中で解除されない持続ガード（600ms）を適用。
     - 打鍵完了後にフォーカス処理を行うよう遅延実行（80ms/180ms）を適用。
     - 万が一起動直後の打鍵余波で値が `r` や空文字に化けた場合も、`input` リスナーで検知して即座に元のファイル名（`this.baseName`）へ自動復元するセーフティネットを装備。
     - これにより、タブから名前変更した際と同様、ショートカットRで開いた際も元のファイル名が表示され、かつ全選択ハイライトされた正しい状態を100%維持。
   - **ファイル名のデフォルト表示維持とそのままの利用**:
     - モーダル起動時に入力欄へ元のファイル名（ベース名、例: `IMG_0710`）を確実にデフォルト値として設定。
     - 勝手に既存の名前を消去（クリア）せず、ユーザーがそのファイル名をそのまま利用して末尾に文字列を追加したり一部を変更したりできるようにする。
     - 矢印キー（`ArrowLeft`, `ArrowRight`等）でカーソル移動した際も元のファイル名を維持。
   - **ドラッグ移動機能 (`setupDraggableModal`)**:
     - モーダルタイトル（`h2`）をドラッグハンドルとし、マウス操作で画面内を自由にドラッグ移動可能にする。
     - モーダル背景（`.modal-bg`）の透過度を調整（`opacity: 0.2`）し、背後の画像を確認しながら名前を入力できるようにする。
   - `renameFile` メソッドにて、`app.fileManager.renameFile(file, newPath)` を呼び出す際、ファイルパスの末尾に元の拡張子を自動的に再結合する。
   - リネーム成功後、`window._selectedMarkdownImageFilePath` がリネーム前のパスであった場合、新しいパスへと更新する。

3. **画像の拡大表示を Esc で確実に閉じる (`handleImageLightboxEscape`)**:
   - Obsidian 1.15 の拡大表示（`.lightbox`）は、Esc を自分の要素（`containerEl`）の `keydown` でしか受け取らない。開いた直後は拡大表示にフォーカスがあるが、R キーでリネームのモーダルを開いて閉じた後などでフォーカスが外れると、Esc を押しても閉じなくなっていた。
   - `window` のキャプチャ段階で Esc を受け取り、拡大表示が開いていれば、フォーカスの位置に関係なく閉じるボタン（`.lightbox .modal-close-button`）を押して閉じる。他のプラグインが `document` で Esc を止めても届く。
   - 拡大表示の上にモーダル（`.modal-container`）やメニュー（`.menu`）が開いているときは、そちらに Esc を渡す。日本語入力の変換中の Esc は対象外。
   - 登録は `window._customImageLightboxEscapeListener`（テンプレートを読み直しても二重に登録しない）。

4. **テスト**: [scratch/test_image_rename_select_replace.js](../scratch/test_image_rename_select_replace.js)、[scratch/test_image_lightbox_escape_and_rename_key.js](../scratch/test_image_lightbox_escape_and_rename_key.js)（拡大表示の Esc、日本語入力中の R、選び直し、拡大表示中の R）
