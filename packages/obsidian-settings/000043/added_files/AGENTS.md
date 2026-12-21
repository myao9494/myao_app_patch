# Vault のルール

この Vault は、第二の脳として育てている Obsidian のノート集（Markdown）。Claude Code・Codex・Gemini CLI・OpenCode のどれでも、このファイルに従う。ノートの構成・タグ・文体・関連ノートの探し方は、OpenCode のハーネスのスキル（`vault-notes` など）よりも、このファイルを優先する。
スキル・スクリプト・テストはすべて `.agents/` にある。スキルは `.agents/skills/<名前>/SKILL.md` を直接読み、合うものがあれば先に使う。`.claude/`（`.claude/skills/` は `.agents/skills/` へのリンクだけ）は Claude Code が自動で読むための入口で、消してもよい（会社の PC では消して使う）。
コマンドの例は、Vault のルートで実行する形で、Mac でも Windows でもそのまま動くように書く（`python`。`python` が無い Mac では `python3`。一時ファイルは `/tmp` ではなく `.handoff/` の下。`&&` でつながない）。

| 依頼 | スキル |
|---|---|
| ノートを作る（書く前に RAG で関連ノートを探す） | `note-create` |
| チャットで分かったこと・調べた結果をノートに残す | `knowledge-capture` |
| 図を作る | `excalidraw-diagram` |
| メール（Outlook のメール、`.msg`・`.eml`）と添付から、頼まれた範囲のノートを作る（「自分のタスクだけ抜き出して」も。OpenCode では、Outlook のメールは先に子 `outlook` で `.msg` に保存する） | `mail-to-note` |
| ノートへの指摘（チャット、Dagnetz Review のコメント）を反映し、矛盾する過去のノートと note-create も直す | `note-feedback` |
| ノートのタグを整理する（まとめて書き換えるときは、案を見せて確認を取ってから） | `tag-organizer` |
| 自作プラグイン・Templater スクリプト・CSS スニペットを直す | `obsidian-plugin-dev` |

OpenCode で使うとき: 会話で教わった用語・略称・社内の決まりは、ノートではなく LLM wiki の「教わったこと」に入れる（ハーネスのスキル `llm-wiki`）。ノートに残すのは、「ノートにして」「残して」と頼まれたときだけ（`note-create`・`knowledge-capture`）。日時は `python .agents/scripts/now_jst.py` で取る（推測しない）。

## 置き場所
- ユーザーに作ってと言われた md は、必ず今日（JST）の `01_data/YYYY/MM/DD/` に作る（例: `01_data/2026/12/09/`）。聞き返さない。フォルダが無ければ作る。
- ノートからのリンク先が新しいファイル（画像、`.msg`、図、添付など）なら、サブフォルダを作らず、同じ今日のフォルダにフラットに置いて、ノートからリンクを付ける。
- 途中成果物とログは、Vault の `.handoff/` に置く（Git に入れない。ノートからはリンクしない。消すのは人）。
- `01_data/000_適宜移す/` は仮置き場。頼まれない限り、ここへ置かない・ここから動かさない。

## ファイル名
- 日本語の話題名にする。日付は入れない（日付はフォルダと `created` が持つ）。
- 区切りは半角スペース。銘柄は `証券コード 社名`（例: `4027 テイカ`）。補足は括弧で足す（例: `名古屋城の駐車場（路上駐車エリアと時間）`）。
- 末尾の `【数字】` はガントチャートのタスクID。自分で付けない。付いているものは消さない・変えない。
- `\ / : * ? " < > | # ^ [ ]` は使わない。同じフォルダに同名があれば、末尾に ` 1`、` 2` を付ける。

## frontmatter
- すべてのノートの先頭に付ける。値は引用符で囲まない。順番は次のとおり。

  ```yaml
  ---
  created: 2026-12-09 10:15:00
  modified: 2026-12-09 10:15:00
  ai_generated: claude-code
  ai_reviewed: false
  tags:
    - 開発
    - obsidian
  ---
  ```

- `created` と `modified` は JST の `YYYY-MM-DD HH:mm:ss`。作るときは同じ値にする。以後の `modified` はスクリプトが更新するので、手で書き換えない。
- AI が新しく作ったノートには `ai_generated`（`claude-code` / `codex` / `gemini-cli` / `opencode`）と `ai_reviewed: false` を付ける。既存のノートを直したときは `ai_edited: <日時>` と `ai_reviewed: false` を足す。`ai_reviewed` を `true` にするのは人だけ。
- 既存のノートの frontmatter の他のキー（`Search Query:`、`mindmap-plugin:` など）は消さない。

## タグ
- frontmatter の `tags` に YAML のリスト形式で書く。本文に `#タグ` は書かない。
- 階層タグ（`a/b`）は使わない。1ノートに1〜4個。広いジャンル（`株`、`開発`、`生活`、`AI`）と具体的な話題を組み合わせる。
- タグは基本的に既存のものを使う。付ける前に必ず既存のタグ一覧を確かめる: `python .agents/scripts/list_tags.py`（`… list_tags.py サーバ` で絞り込み）。
- 同じ意味のタグ（言い換え、英語と日本語、`サーバ`/`サーバー` のような揺れ）があれば、その綴りを使う（揺れているときは件数の多い方）。
- 新しいタグは、どうしても合うものが無いときだけ作る。作ったら返答で「新しいタグ: `○○`（近い既存のタグ `△△` を使わなかった理由）」と報告する。
- `top` は話題の入口のノート（dataviewjs のノート一覧を持つ）専用。普通のノートには付けない。

## 本文
- frontmatter の直後から本題を書く。ファイル名を繰り返す見出し1は付けない。
- 頼まれた範囲だけを書く。「自分のタスクだけ」「○○だけ」と頼まれたら、それ以外（全体の要約、経緯、ほかの人の担当）を足さない。やることは、利用者本人の分だけを書く。
- 書く前に、自作の RAG で関連ノートを探して読む: `python .agents/scripts/rag_search.py "話題の語" "別の言い方" "固有名"`（語は別々の引用符で 3〜6 個。Local-fulltext-search が動いている必要がある）。使った関連ノートはリンクにする。
- 節は `#`（見出し1）で、`# 概要` → `# やること`（タスクがあるときだけ、`- [ ]`）→ `# 結論`（1〜3文）→ 本文の節 → `# リンク`（関連ノートと Web）の順。細かい区切りは `##` 以下。
- 短いメモ（300字程度まで）でも `# 概要`・`# 結論`・`# リンク` は付ける（本文の節は省いてよい）。書いたら `python .agents/scripts/check_note.py <ノート>` で確かめ、NG を直す。
- 箇条書きを主体にし、比較・一覧は表にする。手順は番号付きリストにする。ToDo は `- [ ]`。
- callout は注意（`> [!warning]`）と出典の情報（`> [!NOTE]`）だけに使う。
- 書かれていないことを足さない。確かめていないことは「未確認」と書く。数値・価格には「いつ時点か」を添える。

## 文体（AI が書く部分）
- ノートの本文はである調（チャットでの返答の話し方は、各ツールの決まりに従う）。句読点は全角の「、。」。
- 人が書いた既存の文（体言止め、です・ます調、半角の「､｡」、「、、、」）は、頼まれない限り直さない。

## リンク
- Vault のノートは `[[ノート名]]`（拡張子・パスなし）。同名のノートが複数あるときだけ `[[01_data/2026/11/07/ノート名]]`。実在するノートだけをリンクにする。
- 根拠に使ったノートは、文の中で `（[[ノート名]]）` と示す。
- Web は `[ページタイトル](URL)`。URL をそのまま置かない。ローカルのファイルは `[名前](file:///絶対パス)`。
- 表の中では `[[名前|別名]]` を使わない（`|` で表が崩れる）。

## 画像・図
- 画像と図は `![[ファイル名|幅]]` で埋め込む（画像は `500`、`600`、図は `1475` が多い）。パスや `<img>` に書き換えない。
- 図は `図_話題.excalidraw.md` という名前で、使うノートと同じフォルダに置く。ガントのタスクのノートの図は `【ID】` まで同じにする（例: `図_優待注文の自動化をしたい【107】`）。作り方は `note-create` の「図の作り方」（`excalidraw-diagram` で作り、`.agents/scripts/excalidraw_to_md.py` で変える）。埋め込みは `![[図_話題.excalidraw|1475]]`。
- 既存の `.excalidraw.md` は文章として編集しない（圧縮データが壊れる）。直すときは新しい図として作り直す。

## 触らないもの（頼まれない限り）
- 変更しない: `00_templates/`、`80_script/`、`90_batch/`、`70_gantt_csv/`（自動生成）、`11_common_prompt/`、`04_pptx/`、`01_data/common_image/`、`Excalidraw/`、`Analysis/`、`Parts/`、`Media/`。
- 開かない・変更しない: `.obsidian/`、`.smart-env/`、`.excalidraw-cache/`、`.claudian/`、`.trash/`、`.skills/`。
- ノートの中の dataviewjs・Templater のコード（` ```dataviewjs `、`<% %>`）と、`top` ノートの一覧。
- `.md` 以外の添付ファイル（画像、PDF、CAD）。削除しない。
- 削除は人が行う。名前の変更・移動は Obsidian の中で行う（リンクが自動で直る）。シェルの `mv`・`move` などで直接動かさない（Obsidian CLI の `move`・`rename` は Obsidian の中で動くので可）。

## Windows の PC で使うとき
- `.claude/` を消して使う PC（会社）では、次の2つは要らない。
- `.claude/skills/` の中は `.agents/skills/` へのシンボリックリンク。Windows の git は既定（`core.symlinks=false`）だと、リンクの代わりに中身がパス1行だけの普通のファイルを作るため、Claude Code がスキルを読めない。
- 直し方（Vault のルートで、一度だけ）: Windows の「開発者モード」をオンにするか管理者のターミナルで、`git config core.symlinks true` を実行してから `git checkout -- .claude/skills` で作り直す。`dir .claude\skills` で `<SYMLINKD>`（または `<SYMLINK>`）と出れば直っている。
- 出力は UTF-8 で出すので、文字化けするときはターミナルを UTF-8 にする（PowerShell は `[Console]::OutputEncoding = [Text.Encoding]::UTF8`）。
