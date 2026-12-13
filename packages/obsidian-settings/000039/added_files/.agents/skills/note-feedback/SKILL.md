---
name: note-feedback
description: ユーザーがノートを読んで出した指摘（チャット、または Dagnetz Review のコメント .handoff/reviews/….review.md）を、そのノートに反映する。続けて、反映した内容と矛盾する過去のノートを RAG とキーワード検索で探し、「古い記述・新しい内容・直し方の案」を1件ずつ見せて、直すと言われたものだけ書き換える。最後に、指摘から note-create に足す注意点を作り、了承されたものだけ足す（機械で確かめられるものは check_note.py に検査とテストも足す）。「この指摘を反映して」「レビューファイルのコメントを元に直して」「ノートのここが違う」と言われたときに使う。
---

# note-feedback

ノートへの指摘を、(1) そのノート、(2) 矛盾する過去のノート、(3) 書く側のスキル（note-create）の3か所に反映する。決まり（置き場所、frontmatter、タグ、リンク、触らないもの）は AGENTS.md と `note-create` に従う。

機械でできる部分は `scripts/feedback_tool.py` で行う（標準ライブラリだけ。Vault のルートで実行。Windows は python3 を python に読み替える）。以下 `FT` は `python3 .agents/skills/note-feedback/scripts/feedback_tool.py` の略。

| 目的 | コマンド |
|---|---|
| レビューファイルの未対応のコメント | `FT review "01_data/…/ノート.md"`（`--all` で全部） |
| コメントの状態と AI の返答を書く | `FT resolve "01_data/…/ノート.md" --id rv-… --status 対応済み --reply "何をしたか"` |
| 矛盾しそうなノートを探す | `FT search --query "RAG の文" --keyword 語 --exclude "01_data/…/ノート.md"` |
| 直す前の写し（`.handoff/note-feedback/snapshots/`） | `FT snapshot "01_data/…/ノート.md" …` |
| `ai_edited`・`ai_reviewed: false` を足す | `FT mark-edited "01_data/…/ノート.md" …` |
| 最後の検査 | `FT verify 古いノート… --target "01_data/…/ノート.md" --gone "古い記述" --present "新しい記述"` |
| note-create に足した注意点 | `FT rules` / `FT add-rule "文" --source "ノート名"`（了承の後だけ） |

テスト: `python3 -m unittest discover -s .agents/skills/note-feedback/tests`（Vault のルートから）

汎用にした版が OpenCode の大元のスキル `conflict-finder`（矛盾探し）・`feedback-rules`（指摘から注意点を足す）にある（会社の PC 向け）。この Vault ではこのスキルを使う。スクリプトは OpenCode に頼らず、Vault だけで動く（Dagnetz Review のレビューファイルと Vault の決まりも扱うため）。

## 手順

### 1. 指摘をそのノートに反映する

1. **指摘を集める**: チャットの指摘と、レビューファイルのコメント（`FT review "ノート"`）を合わせて一覧にする。レビューファイルは `.handoff/reviews/<ノートのパス>.review.md`（自作プラグイン Dagnetz Review が書く。冒頭の「AI への依頼」にも従う）。
   - 図の中の範囲へのコメント（「範囲」の行があるもの）は、`FT review` が出す「印付きの画像」（番号はレビューファイルの `## ` の番号）と「切り出した画像」を Read で開いて、どこの指摘かを見てから直す。画像そのもの（画面写真など）は直せないので、撮り直し・差し替えが要るものは `見送り` にして、何をすればよいかを返答に書く。
   - 指摘ごとに「事実の訂正」「書き方の注意」「両方」を分けておく（手順2は事実の訂正、手順3は書き方の注意から作る）。
   - 指摘の意味が分からない、または直し方が2通り以上あるときは、直す前に聞く。
2. **写しを取る**: `FT snapshot "ノート"`（最後の検査で、直す前と比べるため）。
3. **直す**: 指摘のとおりに本文を直す。`note-create` の「ノートの形」と AGENTS.md の文体・リンク・タグの決まりに合わせる。
   - 指摘に無いところは変えない。人が書いた文の言い回し（体言止め、です・ます調、半角の「､｡」）は、指摘が無ければ直さない。
   - 新しい内容に出典や日付（いつ時点か）があれば書く。確かめていないことは「未確認」と書く。
   - `.excalidraw.md` は文章として編集しない（直すときは `note-create` の「図の作り方」で新しい図を作る）。dataviewjs・Templater のコード、`top` ノートの一覧は変えない。
4. **印を付ける**: `FT mark-edited "ノート"`（`ai_edited: <日時>` と `ai_reviewed: false`。他のキーは変えない）。
5. **レビューファイルに返す**（コメントから直したとき）: コメントごとに `FT resolve … --status 対応済み --reply "何をしたか"`。直さないと決めたものは `--status 見送り --reply "理由"`。レビューファイルを手で書き換えない（id と `## ` の区切りを壊さないため）。

### 2. 矛盾する過去のノートを探して、聞いてから直す

1. **探す**: 事実の訂正ごとに、RAG とキーワードの両方で探す。RAG の文は言い換えて2〜3個、キーワードは古い言い方・新しい言い方・固有名・数値を入れる。
   ```bash
   FT search --query "楽天証券 手数料" --query "株の売買の手数料" --keyword 手数料 --keyword "100円" --exclude "01_data/…/ノート.md"
   ```
   - 出力は RAG とキーワードの両方で出たもの（`rag+keyword`）が先。各候補に、一致した行（`L行番号`）、`created`、AI が書いたノートか（`ai_reviewed`）が付く。広く探すときは `--all-vault`、件数は `--top`。
   - RAG に接続できないとき（終了コード 2、`RAG: 接続できない`）は、キーワードの結果だけで続けてよいかを依頼者に聞く。黙って省かない（起動は `~/000_work/app/Local-fulltext-search` の `start_dev.sh`）。RAG は今あるインデックスから探すので、直したばかりのノートは出ないことがある。
2. **読む**: 候補を開いて、本当に新しい内容と食い違う記述だけを選ぶ。言い方が違うだけ、別の時点の記録として正しい（例: 日記・作業記録に書いた当時の値）ものは矛盾にしない。
3. **見せて聞く**: 1件ずつ次の形で並べ、直すかどうかを聞く。勝手に直さない。
   ```markdown
   ### 1. [[古いノート名]]（01_data/2026/01/01/古いノート名.md L12）
   - 古いノートの記述: 「手数料は 100 円かかる。」
   - 新しい内容: 2026年12月から 0 円（[[指摘を受けたノート]]）
   - 直し方の案: 「手数料は 0 円（2026年12月から。それまでは 100 円）。」に書き換える
   ```
   - 最後に「直すものの番号を教えてください（全部・一部・なし）」と聞く。候補が0件なら、探した語とともにそう伝える。
4. **直す**（直すと言われたものだけ）: `FT snapshot` → 古い記述を**書き換える**（新しいノートへのリンクを足すだけ・追記だけにしない）→ `FT mark-edited`。直し方を変えるように言われたら、その言い方で直す。

### 3. note-create に足す注意点を作る

1. **案を作る**: 手順1の「書き方の注意」から、次にノートを書くときに守る文を作る。1つの注意を1文にし、何をするか（しないか）が分かる形にする。そのノートだけの事情（固有の事実の訂正）は注意点にしない。
   - 先に `FT rules` と `.agents/skills/note-create/SKILL.md` を読み、同じことが書いてあれば案にしない。
   - 機械で確かめられるか（ファイル名・frontmatter・見出し・決まった言い回しなど、正規表現や数えることで分かるもの）も添える。
2. **見せて聞く**: 足す文を、そのままの形で見せる。
   ```markdown
   note-create に足す注意点の案（足してよいものを教えてください）:
   1. 価格・手数料は、いつ時点の値かを同じ文に書く。（機械の検査: できない）
   2. ファイル名に「まとめ」「メモ」だけの名前を付けない。（機械の検査: できる → check_note.py に足す）
   ```
3. **足す**（了承されたものだけ。言い方を直されたら直された文で）: `FT add-rule "文" --source "ノート名"`。note-create の「## 指摘から足した注意点」の節に入る（無ければ「## してはいけないこと」の前に作る）。
4. **機械で確かめられるもの**: 了承されたものだけ、`.agents/scripts/check_note.py` の `check()` に検査を1つ足し（NG か WARN。人が書いた古いノートが一斉に NG にならないかも見る）、`.agents/scripts/tests/test_check_note.py` に「通る例」と「NG になる例」のテストを足す。note-create の手順9の「機械で見る項目」の文にも足す。
   ```bash
   python3 -m unittest discover -s .agents/scripts/tests
   ```

### 4. 最後の検査（NG が無くなるまで直す）

```bash
FT verify "01_data/…/古いノート1.md" "01_data/…/古いノート2.md" --target "01_data/…/ノート.md" --gone "古い記述" --present "新しい記述"
python3 -m unittest discover -s .agents/skills/note-feedback/tests     # スクリプトを直したとき
python3 -m unittest discover -s .agents/scripts/tests                  # check_note.py を直したとき
```

- `verify` が見るもの: `ai_edited`（JST の日時）と `ai_reviewed: false`、写しにあった frontmatter のキーが消えていないか（`Search Query:` など）、dataview・Templater のコード・ノートの一覧が変わっていないか、`--gone` の古い記述が古いノートに残っていないか、`--present` の記述があるか、行を足しただけで古い記述を消していないか（WARN）、レビューファイルに未対応が残っていないか、`--target` が AI の作ったノートなら `check_note.py` の NG。
- `--gone`・`--present` は、古いノートを渡したときは古いノートで、渡さないときは `--target` で見る。
- WARN は内容を見て、直すか報告に書く。

### 5. 報告

- 直したノート（`[[ノート名]]`）と、指摘ごとに何をしたか。
- 矛盾の候補の数、直したもの、直さなかったもの（理由）。探した語。
- note-create に足した注意点、check_note.py に足した検査とテスト。
- `verify` とテストの結果。未確認の点。

## してはいけないこと
- 矛盾する古いノートを、聞かずに直す。リンクや追記で済ませる（直すと言われたら書き換える）。
- 了承の前に note-create・check_note.py に足す。
- 指摘に無いところを直す。人が書いた文体を直す。
- `.excalidraw.md` を文章として編集する。AGENTS.md の「触らないもの」を直す（スクリプトも断る）。
- `ai_reviewed` を `true` にする（人だけが行う）。
- レビューファイルや `.handoff/` のファイルを消す（消すのは人）。
