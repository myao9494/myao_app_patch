---
name: excalidraw-diagram
description: Vault の Excalidraw の図(コンテナ・フロー・時系列・比較など9種類)を作る。描く前に種類と粒度を聞く。「図にして」や、note-create で図が要るときに使う
---

# excalidraw-diagram

AGENTS.md の「画像・図」と note-create の「図の作り方」に従って、図を1つ作る。図は文章の言い直しではなく、流れ・構成・関係を見せるために作る。

## 決まり（AGENTS.md・note-create と同じ）

- 名前は `図_話題.excalidraw.md`。使うノートと同じフォルダに置く。ガントのタスクのノートの図は `【ID】` まで同じにする（例: `図_優待注文の自動化をしたい【107】.excalidraw.md`）。
- 作業用のファイル（仕様の JSON、`.excalidraw`、PNG）は **`.handoff/excalidraw/`**（Vault のルートからの相対。git で無視され、Obsidian にも出ない。無ければ build が作る）か、Vault の外の一時フォルダに置く。例はどれも Vault のルートで実行し、Mac でも Windows でもそのまま動く。ノートの場所に置くのは、最後の `.excalidraw.md` だけ。
- Vault に入れるのは必ず `.agents/scripts/excalidraw_to_md.py` で行う（frontmatter・`ai_generated`・埋め込みの行を出す。同名があれば止まり、上書きしない）。テキストの id もここで8文字にそろえる（Excalidraw プラグインは8文字の id しか読まず、8文字とそれ以外が混ざると、8文字の要素に他の要素の文字が積み重なって表示される）。
- ノートには、スクリプトが出す2行（`http://localhost:3001/?filepath=…` の Excalidraw のアプリへのリンクと `![[図_話題.excalidraw|1475]]`）を貼る。リンクのパスはホームの下なら `~/…` になり、Mac でも Windows でも開ける（Excalidraw のアプリがそのマシンのホームに読み替える）。
- 既存の `.excalidraw.md` は文章として編集しない（圧縮データが壊れる）。直すときは新しい図として作り直す（古い図の削除は人が行う）。
- 絵文字は使わない（フォントによっては表示されない）。

## コマンド早見表（Vault のルートで実行）

| 目的 | コマンド |
|---|---|
| 選べる図の種類を見る（利用者に聞くとき） | `python .agents/skills/excalidraw-diagram/scripts/excalidraw_cli.py types` |
| 粒度の質問と、仕様の見本を出す | `python .agents/skills/excalidraw-diagram/scripts/excalidraw_cli.py template <種類>` |
| 仕様を試す（作らずに、箱の数・折り返し・注意を見る） | `python .agents/skills/excalidraw-diagram/scripts/excalidraw_cli.py build .handoff/excalidraw/diagram_話題.json --out .handoff/excalidraw/図_話題.excalidraw --dry-run` |
| 仕様から図を作る | `python .agents/skills/excalidraw-diagram/scripts/excalidraw_cli.py build .handoff/excalidraw/diagram_話題.json --out .handoff/excalidraw/図_話題.excalidraw` |
| 図の構造を点検する（`.excalidraw` / `.excalidraw.md`） | `python .agents/skills/excalidraw-diagram/scripts/excalidraw_cli.py check <図>` |
| PNG に描く | `uv run --project .agents/skills/excalidraw-diagram/references python .agents/skills/excalidraw-diagram/references/render_excalidraw.py .handoff/excalidraw/図_話題.excalidraw --output .handoff/excalidraw/図_話題.png` |
| Vault の形にする | `python .agents/scripts/excalidraw_to_md.py .handoff/excalidraw/図_話題.excalidraw "01_data/2026/12/09/図_話題.excalidraw.md" --ai-generated <使っているツール>` |

- `excalidraw_cli.py` は標準ライブラリだけで動く（Python 3.10 以上）。`--out` は `.excalidraw` だけで、Vault の中は断る。同名があれば `_2` を付ける。
- **会社の PC では、PNG に描かない。** `uv`・Chromium は入れない（`pip` 以外の導入は禁止。描画の部品も外部サイトから読むので動かない）。構造を `check` で点検し、見た目は人が Obsidian で確かめる、と報告に書く。どちらの PC か分からないときは、`uv --version` が通れば描き、通らなければ入れずに会社の PC と同じにする。
- 自宅では、PNG の描画に Playwright を使う。初回だけ、Vault のルートで `uv sync --project .agents/skills/excalidraw-diagram/references` と `uv run --project .agents/skills/excalidraw-diagram/references playwright install chromium` を順に実行する。

## 手順

**1 と 2 は省かない。返事が来るまで描かない。** ノートを作る途中なら、ノートを先に仕上げ、図は返事をもらってから足す。

1. **種類を聞く。** 元のノートや会話を読み、`types` の一覧から合うものを 2〜3 個選んで、おすすめを先頭に、理由つきで聞く。
   ```
   どの図にしますか？
   1. コンテナ図（おすすめ: 部・課・プロジェクトの「何が何の中か」を見せたいので）
   2. ツリー（上から下への枝分かれで見せる）
   3. ほかの種類
   ```
   - 利用者がもう種類を言っていたら、聞き直さず、2 の頭に「コンテナ図で描きます」と書いて確かめる。
2. **粒度を聞く。** `template <種類>` が出す「粒度の質問」を、おすすめの答えを添えて **1 回で** 聞く。コンテナ図なら、見取り図（字下げの文字）も見せる。
   ```
   コンテナ図で描きます。細かさを確かめさせてください。
   1. 箱にするもの: 部・課・プロジェクト（入れ子は 3 段）でよいですか？
   2. 行にするもの: 担当者と納期を、プロジェクトの箱の中に書きますか？
   3. どこまで書くか: 進行中のプロジェクトだけにしますか？
   見取り図:
     [部] 設計部
       [課] 第一課
         [プロジェクト] プロジェクトA
           ・担当: 山田
   この形でよいですか？（直すところがあれば教えてください）
   ```
   - **失敗の例（2026-12-22）:** 部の中に課、課の中にプロジェクトの**箱**を置いてほしかったのに、プロジェクトを課の箱の中の**行**に書いた。「それは箱か、行か」を、段ごとに必ず確かめる。
3. **仕様を書く。** `template <種類>` の見本を `.handoff/excalidraw/diagram_話題.json` に写し、中身だけを、2 で決めたとおりに書き換える。
4. **試す。** `build --dry-run`。コンテナ図は「見取り図」が出るので、2 で決めた形と 1 行ずつ見比べる。「注意」「メモ」が出たら直す（下の表）。
5. **作る。** `build`。最後の行が `検査: OK` であること。
   - `検査: NG` で終了コード 4（点検のエラー）なら、仕様を直して作り直す。終了コード 6（書けていない）なら、やり直さずにそのまま報告する。
6. **PNG に描いて見る**（会社の PC では `check` だけにして 7 へ進む）。早見表のコマンドで PNG にし、Read で開いて見る。文字のはみ出し・重なり・矢印の行き先・余白の偏りを確かめ、仕様を直して描き直す（2〜4 回が目安）。作り直した `.excalidraw` は `_2` が付くので、最新のものを使う。
7. **Vault の形にする。** `excalidraw_to_md.py` で、使うノートと同じフォルダに `図_話題.excalidraw.md` を作る。同名があれば止まるので、名前を変える（末尾に ` 1`、` 2`）。
8. **ノートに貼る。** スクリプトが出す2行を、note-create の決まりどおり `# 結論` の直後（図が本文の一部の説明なら、その節の中か `# 図` の節）に貼る。ノートを直したら `python .agents/scripts/check_note.py <ノート>` で、図の埋め込み（`|1475`・実在）を確かめる。
9. **報告する**: 作った図（`[[図_話題.excalidraw]]`）、決めた種類と粒度、残った注意。Obsidian で開いて保存するとプラグインが圧縮形式に書き直すこと、見た目の最終確認は人が Obsidian で行うことを添える。

## 種類（どれも、位置はスクリプトが計算する）

| 種類 | 見せるもの | 使う場面の例 |
|---|---|---|
| `container` コンテナ図 | 何が何の中にあるか（入れ子の箱。何段でも） | 部・課・プロジェクト、システムの構成 |
| `flow` フローチャート | 手順と、判断の分かれ道 | 申請の流れ |
| `swimlane` スイムレーン | だれが何をするか | 部署をまたぐ手順 |
| `sequence` シーケンス図 | 人・部署・システムの間のやり取りの順番 | 依頼と回答、システムの連携 |
| `timeline` 時系列 | いつ何が起きるか | 工程の節目、不具合の経緯 |
| `compare` 比較 | 案や製品を同じ観点で比べる | 案の選定 |
| `matrix` 4象限 | 2 つの軸の高い・低い | 緊急度と重要度 |
| `tree` ツリー | 上から下への枝分かれ | 部品の構成、分類 |
| `mindmap` マインドマップ | 1 つの話題からの広がり | 発想、要点の整理 |

- 迷いやすいもの: 「中にある」を見せるなら `container`、「分かれる」を見せるなら `tree`。担当ごとの作業の流れは `swimlane`、担当の間の受け渡しの順番は `sequence`。
- どれにも合わないとき（技術的な説明図など）だけ、JSON を直接書く。[references/design-methodology.md](references/design-methodology.md)・[references/color-palette.md](references/color-palette.md)・[references/element-templates.md](references/element-templates.md)・[references/json-schema.md](references/json-schema.md) に沿って `.handoff/excalidraw/図_話題.excalidraw` を書き、`check` で点検する。位置を手で計算するので崩れやすい。先に、近い種類で描けないかを利用者に聞く。
- 仕様の共通の項目: `title`、`direction`（`TB` 上から下 / `LR` 左から右）、`font`（既定 `virgil`。ほかに `excalifont`、`helvetica`、`cascadia`、`nunito`）、`routing`（`elbow` 既定 / `straight`。flow・swimlane）、`background`。どれも任意。

## 設計のルール

- **1つの箱には、1つの考え。** `label` は短く（目安 15 文字以内。長ければ自動で折り返されるが、箱が大きくなる）。補足は `detail` に1行で。
- **箱の数は 15 個前後まで**（上限は 80。30 を超える図は読みにくいので、分けるかを利用者に聞く）。
- **色には意味を持たせ、図の中で統一する。**

  | 色 | 意味 |
  |---|---|
  | `blue` | 入力、データソース、主要な処理 |
  | `green` | 成功、出力、完了、承認 |
  | `orange` | 警告、保留、外部への依存 |
  | `purple` | 処理中、ミドルウェア、特殊な項目 |
  | `red` | エラー、重要、差し戻し |
  | `yellow` | 注記、判断、計画 |
  | `cyan` | 保存先、データ、キャッシュ |
  | `pink` | 分析、指標 |
  | `gray` | 開始・終了、補助 |

- 判断（分岐）は `diamond`、開始・終了は `ellipse`、処理は角丸の長方形。分岐の条件（「はい」「いいえ」）は矢印の `label` に書く。
- 文字は全角・半角が混ざってよい。`"` を含めるときは JSON のエスケープ（`\"`）にする。

## `build` の注意の意味

| 注意 | 対処 |
|---|---|
| 箱が重なっています | 図が込み入っている。箱を減らすか、`direction` を変える |
| 矢印が、箱 X を横切っています | `routing: "straight"` に変える、ノードの順序・関係を見直す |
| 文字が箱からはみ出しそうです | `label` を短くする |
| 「…の箱が 1 つもありません」（エラー） | 箱にすると決めたものを、行（`rows`）に書いている。`children` の箱に直す |
| `メモ:` 「…には行だけがあり、中に箱がありません」 | 行に、箱にするはずのものを書いていないかを確かめる。担当者や納期だけなら、そのままでよい |
| 文字が小さすぎます / 絵文字 | 文字を直す |
| ほかの `メモ:` | 知らせだけ。直さなくてよい |

注意が残ったまま作る場合は、報告にその内容を書く。

## うまくいかないとき

| 症状 | 対処 |
|---|---|
| 「仕様が正しくありません: …」 | メッセージのとおり仕様を直す（`id` の重複、存在しない `from`/`to`、使えない色・形など） |
| 「--out は、Vault の .handoff/excalidraw/ か、Vault の外の一時フォルダにしてください」 | `.handoff/excalidraw/` に作る。ノートの場所に置くのは `excalidraw_to_md.py` |
| 「--out は .excalidraw にしてください」 | `.excalidraw.md` は `excalidraw_to_md.py` が作る |
| 「既にある: …（上書きしない）」（`excalidraw_to_md.py`） | 名前の末尾に ` 1`、` 2` を付ける。既存の図は上書きしない |
| `uv` や Playwright が無く PNG に描けない | 自宅なら、初回の準備（上の早見表の下）をする。会社の PC なら入れずに `check` だけにし、PNG を見ていないことを報告に書く |

## 参考

- [references/spec-builder.md](references/spec-builder.md): 仕様から図を作るしくみ（配置、矢印、日本語の幅、点検）と限界
- [references/design-methodology.md](references/design-methodology.md): JSON を直接書く図の設計手法（coleam00/excalidraw-diagram-skill）
- [NOTICE.md](NOTICE.md): 出典とライセンス
- テスト: `python -m unittest discover -s .agents/skills/excalidraw-diagram/tests`（Vault のルートから）
