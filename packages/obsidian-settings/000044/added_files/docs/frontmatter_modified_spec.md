<!--
/**
 * 仕様: フロントマターの modified（ノートの最終編集日時）を、開いたときに補完し、編集したときに更新する
 *
 * 1. 書式（JST の YYYY-MM-DD HH:mm:ss）と、書き込む位置
 * 2. ノートを開いたとき: modified が無ければファイルの最終更新日時で足す。取得できなければ推測せず通知する
 * 3. ノートを編集したとき: 最後の入力から1秒後に今の日時へ書き換える
 * 4. 対象のノート（01_data の下だけ）、新規ノート（テンプレート）、実装とテスト
 **/
-->
# フロントマターの modified（最終編集日時）

`01_data` フォルダの下のノートのフロントマターに `modified`（ノートの最終編集日時）を持たせる。新しく作ったノートだけでなく、既存のノートも開いたときに確かめて、無ければ足す。

```yaml
---
created: 2026-11-04 05:24:40
modified: 2026-11-28 03:40:00
title: PrusaSlicer ユーザーマニュアル
tags:
  - PrusaSlicer
  - 3Dプリンタ
  - マニュアル
---
```

図: [frontmatter_modified_flow.excalidraw.md](frontmatter_modified_flow.excalidraw.md)

## 1. 書式と書き込む位置

- 日時は日本時間（JST, UTC+9）の `YYYY-MM-DD HH:mm:ss`。端末のタイムゾーンに関係なく JST で書く（`formatJstDateTime`）。
- 書き換えるのは `modified:` の行だけで、他の行の書式（引用符、配列の書き方、コメント）は変えない（`findFrontmatterModifiedEdit`）。
  - フロントマターが無ければ、ノートの先頭に作る（BOM があれば BOM の後ろ）。
  - `modified` が無ければ、`created:` の次の行に足す。`created` が無ければ、閉じる `---` の前に足す。
  - 数えるのはインデントの無い `modified:` だけ（入れ子のキーや本文の文字は数えない）。
  - ノートの改行コード（CRLF / LF）に合わせる。
- Obsidian の `processFrontMatter` は使わない（YAML 全体を書き直し、他のプロパティの書き方が変わるため）。

## 2. ノートを開いたとき（`file-open`）

開いてから 300ms 後（エディタへの読み込みを待つ）に `ensureModifiedOnOpen` が確かめる。

| 状態 | 動作 |
| :--- | :--- |
| `modified` に値がある | 何もしない |
| `modified` が無い・値が空 | ファイルの最終更新日時（`file.stat.mtime`）を JST にして書く |
| フロントマターが無い | フロントマターを作り、`modified` を書く |
| 最終更新日時を取得できない | 推測した日時は書かず、「modified を追加できません: <パス> の最終更新日時を取得できないため、日時を推測せずに空けています」と通知する（同じノートの通知は起動中に1回） |
| 作られて10秒以内の空のノート | 書かない（Templater がテンプレートを当てる前に書くと、テンプレートが当たらなくなるため。テンプレートに `modified` がある） |
| エディタの内容がファイルと違う（読み込み中・未保存） | 開いたときの補完はせず、編集したときの更新に任せる |

- 最終更新日時は、ファイルシステムが記録しているファイルの更新日時。Git で取得し直したファイルなどは、取得した日時になる。

## 3. ノートを編集したとき（`editor-change`）

- 最後の入力から1秒後（`MODIFIED_EDIT_DELAY_MS`。Obsidian の自動保存の約2秒より前）に、`modified` を今の日時（JST）に書き換える（`handleModifiedEditorChange`）。`modified` もフロントマターも無ければ作る。
- 入力し始めたときのファイルの内容を読んでおき、書き換える前に今の内容と比べる。`modified` の行と改行コードの違いのほかに変わっていなければ書き換えない（ノートの読み込みなどで起きた `editor-change` で、開いただけのノートの日時を変えないため）。
- 自分の書き換えで起きた `editor-change` は数えない（書き換え中の印 `modifiedTrackerState.applying`、ファイルを直接書き換えた後の 1.5 秒間 `MODIFIED_SELF_EDIT_GRACE_MS`）。数えると、書き換えるたびに次の書き換えが起きて止まらない。

## 4. 書き換えの方法

- 編集モード（ソース・ライブプレビュー）で開いているノートは、エディタ（CodeMirror）を書き換える。この書き換えは Undo の履歴に入れない（`Ctrl+Z` で自分の入力より先に `modified` が戻らないように。`getHistorylessAnnotation`）。
- 閲覧モードのノート、閉じたノートは、ファイルを直接書き換える（`app.vault.process`）。

## 5. 対象のノート

`isModifiedTrackedNote` が判定する。

- 対象は `01_data` フォルダの下（`01_data/2026/11/28/…` のような深い階層も含む）の Markdown のノートだけ。
- `01_data` の外（保管庫の直下、`00_templates`、`docs`、`03_Dataview`、`11_common_prompt` など）は、開いても編集しても書き換えない。テンプレートに日時を書くと、そのテンプレートから作るノートすべてに同じ日時が入ることにもなる。
- `01_data` の下でも、次のものは対象外。
  - Markdown 以外のファイル（PDF、Canvas など）
  - Excalidraw の図（`*.excalidraw.md`、フロントマターに `excalidraw-plugin`）
  - MarkMind のノート（フロントマターに `mindmap-plugin`）。MarkMind のビューがファイル全体を書き直すため

## 6. 新しく作るノート

テンプレート [00_templates/01_note.md](../00_templates/01_note.md)（フォルダテンプレート）と [00_templates/02_literature.md](../00_templates/02_literature.md) に、`created` の次の行として `modified` を入れてある（`moment().utcOffset(9 * 60)` で JST の今の日時）。

`01_note.md` の `tags` は、値なし（`tags:`）ではなく空のリスト（`tags: []`）で書く。本文が空のノート（`02_literature.md` や「現在のタグで新しいノート」で作った直後）には Templater（2.25 以降）が `01_note.md` を重ねて適用し、frontmatter を合わせるため、値なしだと空のタグ（`  - `）が付く（テスト: [scratch/test_vault_scripts.js](../scratch/test_vault_scripts.js)）。

## 7. 実装とテスト

- 実装: [80_script/register_custom_commands/28_frontmatter_modified.js](../80_script/register_custom_commands/28_frontmatter_modified.js)
- テスト: [scratch/test_frontmatter_modified.js](../scratch/test_frontmatter_modified.js)（書式、書き込む位置、対象のノート、開いたとき、編集したとき）
