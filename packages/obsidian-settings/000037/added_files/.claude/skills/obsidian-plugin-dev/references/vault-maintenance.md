# 保管庫の保守（設定の同期・ノートの整理）

元は保管庫の CLAUDE.md にあった仕様（そのまま移した）。仕様と実装が食い違うときは実装を正とし、ここを直す。

## 仕様書: 設定同期スクリプト（copy_settings.py）の完全ミラー同期化

### 概要
Obsidianの設定やリソース（`.obsidian`、テンプレート、スクリプト等）をバックアップ用リポジトリ（`obsidian_setting_myao`）へ同期する際、コピー元で削除したプラグインやファイルがコピー先に残ってしまう問題（ゾンビファイル問題）を解消するため、コピー先フォルダをクリーンアップしてからコピーする完全ミラー同期（Mirror Sync）方式に改善する。

### 課題
- 従来の `shutil.copytree(source, dest, dirs_exist_ok=True)` は新規追加・上書きしか行わず、コピー元でアンインストールしたプラグインや削除したスニペット・ファイルがコピー先ディレクトリに残存していた。

### 仕様詳細
1. **対象ファイル**: [copy_settings.py](file:///Users/mine/000_work/obsidian-dagnetz/80_script/copy_settings.py)
2. **ミラー同期ロジック**:
   - 同期対象ディレクトリリスト（`TARGET_DIRS`）に基づき処理。
   - コピー先の隣の一時フォルダ（`<フォルダ名>.sync_tmp`）へ `shutil.copytree` でクリーンコピーする。
   - コピーが完了してから既存のコピー先を `shutil.rmtree` で削除し、一時フォルダをコピー先の名前へリネームする（コピーが途中で失敗しても既存のバックアップを失わない）。
   - コピー元フォルダが存在しない場合は警告を出してスキップする。
3. **同期対象フォルダ**:
   - `.obsidian` (設定・プラグイン・テーマ・スニペット)
   - `00_templates` (テンプレート)
   - `80_script/register_custom_commands` (起動時テンプレートが読み込む、カスタムコマンドのスクリプト本体)
   - `02_view` (ビュー。現在の保管庫には存在しないためスキップされる)
   - `90_batch` (バッチスクリプト)
   - `01_data/common_image` (共通画像)
   - `03_Dataview` (Dataviewスクリプト)
   - `04_pptx` (プレゼン資料)
   - `Excalidraw` (作図データ)
   - `docs` (仕様ドキュメント)

---

## 仕様書: メモの改行クリーンアップ・可読性向上およびタグ最適化

### 概要
作成途中で発生した多重フロントマター、連続する不要な空行、行末の余分な空白、リスト項目間の不自然な改行を除去し、可読性と一覧性を最大化するとともに、Vaultの規則に沿ったフラットでシンプルなタグを再設定する。

### 対象ファイル
- [01_data/2026/10/01/マネジメントの強みと弱み.md](../../../../01_data/2026/10/01/マネジメントの強みと弱み.md)（旧 `無題のファイル 1 1.md`）

### 仕様詳細
1. **Frontmatterの正規化**:
   - 重複しているフロントマターブロックを統合し、単一の有効なYAMLフロントマターに集約。
   - `title`: "マネジメントの強みと弱み"
   - `created`, `date`: 既存の日付情報を維持
   - `tags`: シンプルかつフラットな形式（`マネジメント`, `キャリア`, `SkyDrive`, `面談`）
2. **変な改行・余分な空行の除去**:
   - 行末の余計な半角スペース（`  \n`）を除去。
   - 3行以上の連続空行を排除し、段落間・見出し間を1空行に統一。
   - リスト項目（`- `）間に挟まった余計な空行を解消し、まとまりのあるリスト構造に整理。
   - コードブロック内の不要な連続空行を解消し、フローチャートやテキスト構造を明瞭に表示。
3. **可読性・論理構成の向上**:
   - 見出し（H1〜H3）の階層構造を維持し、重要セクション（面談での基本スタンス、強み、弱み/注意点、面談で伝えたい一言、面談で確認したいこと）の可読性を最大化。
   - 検討・面談のコアメッセージが最上部（または導入）から明確に把握できるレイアウトへ最適化。
4. **ドキュメント・テスト**:
   - 仕様書: [docs/management_note_cleanup_spec.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/management_note_cleanup_spec.md)
   - 構成図: [docs/management_note_cleanup_diagram.excalidraw.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/management_note_cleanup_diagram.excalidraw.md)
   - テスト: [scratch/test_cleanup_management_note.py](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_cleanup_management_note.py)
