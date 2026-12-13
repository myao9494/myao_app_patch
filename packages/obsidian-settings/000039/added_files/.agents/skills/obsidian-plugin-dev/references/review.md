# Review

仕様と実装が食い違うときは実装を正とし、ここを直す。

## 仕様書: Review（レビューのコメント）

### 概要
ノートの文字列や図にレビューのコメントを付け、ノートの画面の左側の欄に一覧で出す自作プラグイン **Dagnetz Review**（ID: `dagnetz-review`）。コメントはノートを変えず、`.handoff/reviews/<ノートのパス>.review.md` に人も AI もそのまま読める Markdown で保存し、AI には「このレビューファイルを元に直して」と頼む。詳細は [docs/review_comments_spec.md](../../../../docs/review_comments_spec.md)。

### 仕様詳細
1. **キー**: 文字列を選んで Control+R（Windows は Alt+R）でコメントを付ける（欄が閉じていれば開く）。何も選ばずに押すと欄を開く／閉じる。Cmd+R（ファイル名の変更）などと重ならないようにしてある。本文の右クリック「レビューのコメントを付ける」もある。
2. **図**: 欄を開いた状態で図（`.internal-embed`）にマウスを乗せると左上に「コメント」と「範囲」が出る。「コメント」は埋め込みのリンク `![[…]]` 全体に付け、図に枠。「範囲」は図の上をドラッグで四角、クリックでピンを付け、範囲を割合（％）で持つ。範囲は図の上に番号付きの枠で出す。画像の容量が変わったら札に注意。
2a. **AI に渡す画像**: 保存のたびと🤖のときに `.handoff/reviews/<ノート>.review-images/` へ、番号付きの枠を描き込んだ画像全体（`<名前>_印.png`）と、範囲の切り出し（`<id>.png`）を書き出す。Excalidraw のような画像ファイルでない図は、範囲を付けたときに画面から写し取って `<名前>_元.png` に残す。レビューファイルに「範囲」「画像」「印付きの画像」「切り出した画像」をフルパスで書く。🤖の依頼文にも、未対応の範囲のコメントがあれば「画像を開いてから直す」の一文と、開いてほしい画像のフルパスを並べる（全文つきのコピーでは、画像を添付するよう知らせて画像のフォルダを開く）。
3. **欄**: 札を本文の順に並べる（行・状態・対象・コメント・AI の返答・日時）。札を押すと本文の対象までスクロールして選び、札の中でコメントを直せる（Ctrl/Cmd+Enter で保存、Esc でやめる。キーは入力欄にフォーカスがあるあいだだけ Scope を足して受ける。描き直しでも書きかけは残す）。新しいコメントの窓はタイトルか引用をつかんで動かせ、後ろは暗くせず本文を触れる（位置は Obsidian を閉じるまで覚える）。状態は未対応・対応済み・見送り。⏷で未対応だけ。🤖で AI への依頼文をコピー。
4. **レビューファイル**: ノートとレビューファイルのパスはフルパスで書く（依頼文・パスのコピーも）。対象とコメントはコードブロックに入れて中身を変えない。冒頭に AI への依頼（未対応だけを扱う、直したら状態を書き換えて「AIの返答」に書く、`.excalidraw.md` を文章として編集しない、id と `## ` の区切りを消さない）を書き出す。0件になっても消さない。ノートの名前を変えたら付いて行く。
5. **探し直し**: 位置ではなく対象の文字列で探し、同じ文字列が複数あれば前の行に近いもの。見つからなければ札に「見つからない」。
6. **外からの書き換え**: 欄を開いているあいだは2秒ごとにファイルの更新日時を見て読み直す。保存の直前にも読み直してから変える。

### 実装対象
- [.obsidian/plugins/dagnetz-review/src/main.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-review/src/main.ts)
- [.obsidian/plugins/dagnetz-review/src/panel/ReviewPanel.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-review/src/panel/ReviewPanel.ts)
- `.obsidian/plugins/dagnetz-review/src/review/`（`model.ts`、`reviewFile.ts`、`anchor.ts`、`prompt.ts`、`region.ts`、`imageExport.ts`、`ReviewStore.ts`）、`src/editor/reviewHighlight.ts`、`src/ui/CommentModal.ts`、`src/ui/clampPosition.ts`
- [.obsidian/plugins/dagnetz-review/styles.css](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-review/styles.css)

### テスト
- `.obsidian/plugins/dagnetz-review` で `npm test`（`src/**/*.test.ts`、全21件）
