# Find & TOC

元は保管庫の CLAUDE.md にあった仕様（そのまま移した）。仕様と実装が食い違うときは実装を正とし、ここを直す。

## 仕様書: Find & TOC（Ctrl/Cmd+F の目次と検索・置換）

### 概要
Ctrl+F（Mac は Cmd+F）で、ノートの画面の右側に目次と検索・置換の欄を出す自作プラグイン **Dagnetz Find & TOC**（ID: `dagnetz-find-toc`）。欄はノートごとで、本文を狭めて横に並べる。右サイドバーは使わない。検索・置換は VS Code のエディタ内検索に合わせる。対象は開いている Markdown ノート（編集モード）だけ。詳細は [docs/find_toc_spec.md](../../../../docs/find_toc_spec.md)。

### 仕様詳細
1. **キー**: Ctrl/Cmd+F で開いて検索欄へ、Ctrl+H（Mac: Cmd+Option+F）で置換欄へ。開いていればもう一度押すと閉じる。Esc（検索欄・本文）でも閉じる。Obsidian 標準の検索バーは出さない（`hotkeys.json` の `editor:open-search-replace` / `editor:open-search` は空）。Markdown 以外のビューではキーを横取りしない。
2. **検索**: 大文字小文字の区別（Aa）、単語単位（ab。VS Code の区切り文字で判定、日本語の文の途中は一致しない）、正規表現（.*。`gmu`、複数行、空の一致）、選択範囲内、件数（`3 / 12`、`? / 12`、19,999 件まで）、入力しながら検索、折り返し、↑↓の履歴、開いたときに選択・カーソル位置の単語を入れる。
3. **置換**: 置換（選択が一致なら置換して次へ）とすべて置換（Undo 1回）。正規表現では `$0` `$&` `$1`〜`$99` `$$` `\n` `\t` と `\u` `\l` `\U` `\L`。大文字小文字の保持（AB）は VS Code の `buildReplaceStringWithCasePreserved` と同じ規則。
4. **検索欄のキー**: Enter / Shift+Enter、F3（Mac は Cmd+G も）、Alt+C/W/R/P/L（Mac は Cmd+Option+…）、Ctrl/Cmd+Shift+1、Ctrl+Alt+Enter（Mac は Cmd+Option+Enter）、Ctrl+Enter で改行。物理キーで判定し、日本語の変換中は何もしない。
5. **目次**: 見出しの一覧（フロントマター・コードブロックの中は除く）、クリックでジャンプ、今いる見出しの強調、見出しごとの一致の数。
6. **貼り付けた Excalidraw の図の中**（検索だけ）: 図のファイルの「## Text Elements」を検索し（折り返しの改行は全角どうしなら除き、それ以外は空白に）、「図の中: N 件」の一覧に出す。クリックで図へスクロールして点滅、一致のある図に枠。図の中の文字だけに色は付けられず、置換もしない（`src/drawing/`）。
7. **保存先**: `data.json` に最後に使った検索語・置換文字列・トグル・履歴・置換欄の開閉。
8. **見出しの手書きの番号を消す**: 件数の行のボタンで、見出しの `1.` `1.2` `1)` などの番号をまとめて消す（本文の番号付きリスト、`2026 年度` のような数字は変えない。Undo 1回で戻る。`src/toc/headingNumbers.ts`）。

### 実装対象
- [.obsidian/plugins/dagnetz-find-toc/src/main.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-find-toc/src/main.ts)
- [.obsidian/plugins/dagnetz-find-toc/src/FindSession.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-find-toc/src/FindSession.ts)
- [.obsidian/plugins/dagnetz-find-toc/src/panel/FindTocPanel.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-find-toc/src/panel/FindTocPanel.ts)
- [.obsidian/plugins/dagnetz-find-toc/src/editor/findHighlight.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-find-toc/src/editor/findHighlight.ts)
- `.obsidian/plugins/dagnetz-find-toc/src/find/`（`searchQuery.ts`、`replace.ts`、`navigation.ts`、`scope.ts`、`keys.ts`、`history.ts`）、`src/toc/headings.ts`、`src/toc/headingNumbers.ts`
- [.obsidian/plugins/dagnetz-find-toc/styles.css](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-find-toc/styles.css)
- [.obsidian/hotkeys.json](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/hotkeys.json)

### テスト
- `.obsidian/plugins/dagnetz-find-toc` で `npm test`（`src/**/*.test.ts`、全84件）
