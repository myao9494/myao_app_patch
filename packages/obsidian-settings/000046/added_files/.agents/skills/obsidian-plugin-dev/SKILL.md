---
name: obsidian-plugin-dev
description: Vault の自作プラグイン・Templater のコマンド・CSS スニペットを直す・調べるときに使う。ノートの作成・編集には使わない
---

# obsidian-plugin-dev

## 始める前に読むもの
- 仕様書の索引: `docs/README.md`。テストの場所・実行方法・書き方: `docs/testing.md`。
- カスタムコマンドの全機能の一覧: `docs/custom_commands_reference.md`。
- 機能ごとの仕様（実装ファイルとテストの場所つき）: 下の表の `references/`。直す機能の節だけを読む。

| 機能 | 参照 |
|---|---|
| CAD Viewer（`dagnetz-cad-viewer`） | [references/cad-viewer.md](references/cad-viewer.md) |
| Find & TOC（`dagnetz-find-toc`） | [references/find-toc.md](references/find-toc.md) |
| Review（`dagnetz-review`。レビューのコメントと左の欄） | [references/review.md](references/review.md) |
| 画像・Excalidraw・PDF・iframe の埋め込みの大きさ、Excalidraw のダブルクリック | [references/embed-resize.md](references/embed-resize.md) |
| Image Converter との共存、画像の容量縮小、R でリネーム | [references/images.md](references/images.md) |
| メール（MSG・RTF・TNEF、表の変換、サマリー） | [references/mail.md](references/mail.md) |
| Sidebar Explorer、画像一覧（Excalidraw Cards） | [references/sidebar-explorer.md](references/sidebar-explorer.md) |
| `file:///` のリンク、ファイルマネージャーからのドロップ、添付の削除、エディタのメニュー | [references/links-and-files.md](references/links-and-files.md) |
| HTML・PDF 出力 | [references/export.md](references/export.md) |
| MarkMind、サイドバーの開閉、表、番号付きリスト、`modified`、draw.io の変換 | [references/editor.md](references/editor.md) |
| 設定の同期（`copy_settings.py`）、ノートの整理 | [references/vault-maintenance.md](references/vault-maintenance.md) |

## 決まり
1. 仕様書と実装が食い違っていたら、実装を正として仕様書（`docs/` と `references/`）を直す。
2. `00_templates/RegisterCustomCommands.md` は読み込み役。処理の本体は `80_script/register_custom_commands/NN_*.js`。仕様書で実装対象が `RegisterCustomCommands.md` とある箇所は、このフォルダのファイルを指す（どのファイルかは読み込み役の冒頭の一覧か、関数名の `grep` で探す）。ファイルを追加・改名したら、読み込み役の `CUSTOM_COMMAND_SCRIPT_FILES` も直す。
3. プラグインのソース（`.ts`）を変えたら、そのプラグインのフォルダで `npm test` と `npm run build` を実行する。`main.js` は Git で管理している（ビルドで作り直し、手で編集しない）。会社の PC では `npm install` をしない（取得が禁止）。`node_modules` が無くて `npm test`・`npm run build` が動かなければ、`main.js` は変わらないので、プラグインの修正は自宅の PC で行うと伝えて止まる。
4. カスタムコマンド・CSS スニペットのテストは `scratch/test_*.js`（`node --test`。要る部品は Git に入っているので、`npm install` は要らない）。直す機能のテストを、直す前に足す。
5. `*.excalidraw.md` に仕様のコメントを書くときは、frontmatter の直後に書く（前に書くと Obsidian が図として開けない）。
6. 機能を足したら、`references/` の該当ファイルと `docs/` の仕様書の両方に反映する。新しい機能の節は、既存の節と同じ形（概要・仕様詳細・実装対象・テスト）で書く。
7. 他のプラグイン本体（`.obsidian/plugins/` の自作以外。例: `obsidian-markmind/main.js`）は変更しない。挙動を変えるときはカスタムコマンド側でパッチする。

## 手順
1. 上の表で該当の `references/` を読み、実装対象のファイルとテストを確かめる。
2. 実装を読んで、仕様書との食い違いを確かめる。
3. **先に失敗するテストを書き**（不具合なら症状を再現するテスト）、実行して失敗の理由を確かめる（`npm test` / `node --test scratch/test_….js`）。
4. テストを変えずに、通るまで実装を直す。全部のテストを通し、プラグインなら `npm run build`。
5. 仕様書（`docs/` と `references/`）を直す。
6. Obsidian の中での確認（実機確認）が要る変更は、確かめる操作を依頼者に伝える。
