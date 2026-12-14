---
name: excalidraw-diagram
description: この Vault のノートに付ける Excalidraw の図を作る。フロー図・スイムレーン・ツリー・マインドマップは、仕様（ノードと矢印の JSON）を書けばスクリプトが配置・矢印・日本語の幅を計算する。それ以外の図は、座標つきの JSON を直接書く。どちらも PNG に描いて見直し、excalidraw_to_md.py で 図_話題.excalidraw.md にして |1475 で埋め込む。「図にして」「フローチャートを作って」「構成図・マインドマップを描いて」と頼まれたとき、note-create で図が要るときに使う。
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
| 仕様を試す（作らずに、箱の数・折り返し・注意を見る） | `python .agents/skills/excalidraw-diagram/scripts/excalidraw_cli.py build .handoff/excalidraw/diagram_話題.json --out .handoff/excalidraw/図_話題.excalidraw --dry-run` |
| 仕様から図を作る | `python .agents/skills/excalidraw-diagram/scripts/excalidraw_cli.py build .handoff/excalidraw/diagram_話題.json --out .handoff/excalidraw/図_話題.excalidraw` |
| 図の構造を点検する（`.excalidraw` / `.excalidraw.md`） | `python .agents/skills/excalidraw-diagram/scripts/excalidraw_cli.py check <図>` |
| PNG に描く | `uv run --project .agents/skills/excalidraw-diagram/references python .agents/skills/excalidraw-diagram/references/render_excalidraw.py .handoff/excalidraw/図_話題.excalidraw --output .handoff/excalidraw/図_話題.png` |
| Vault の形にする | `python .agents/scripts/excalidraw_to_md.py .handoff/excalidraw/図_話題.excalidraw "01_data/2026/12/09/図_話題.excalidraw.md" --ai-generated claude-code` |

- `excalidraw_cli.py` は標準ライブラリだけで動く（Python 3.10 以上）。`--out` は `.excalidraw` だけで、Vault の中は断る。同名があれば `_2` を付ける。
- PNG の描画は Playwright を使う。初回だけ、Vault のルートで `uv sync --project .agents/skills/excalidraw-diagram/references` と `uv run --project .agents/skills/excalidraw-diagram/references playwright install chromium` を順に実行する。

## 手順

1. **内容を決める。** 何を見せる図か（流れ・担当・階層・発想の整理・それ以外）を1文で言えるようにする。元のノートがあれば読む。
2. **作り方を選ぶ。**

   | 図の種類 | 向く内容 | 作り方 |
   |---|---|---|
   | `flow` | 手順、判断を含む処理の流れ、状態の遷移 | A. 仕様から作る |
   | `swimlane` | 担当（部署・システム・役割）ごとの流れ | A. 仕様から作る |
   | `tree` | 階層、構成、分類 | A. 仕様から作る |
   | `mindmap` | 発想の整理、要点の放射状の整理 | A. 仕様から作る |
   | 上のどれにも合わない（関係図、比較、時系列、シーケンス、技術的な説明図） | | B. JSON を直接書く |

   まず A で表せないかを考える（座標を手で計算しないので、矢印が切れず、日本語の幅も正しい）。無理なときだけ B にする。
3. **A. 仕様から作る**: 下の「仕様の書き方」で `.handoff/excalidraw/diagram_話題.json` を書き、`build --dry-run` で注意と折り返しを見て直し、`build` で `.handoff/excalidraw/図_話題.excalidraw` を作る。最後の行が `検査: OK` であること。
   - `検査: NG` で終了コード 4（点検のエラー）なら、仕様を直して作り直す。終了コード 6（書けていない）なら、やり直さずにそのまま報告する。
   - 「注意」が出たら、下の「`build` の注意の意味」に沿って仕様を直す。
4. **B. JSON を直接書く**: [references/design-methodology.md](references/design-methodology.md)（図で主張を見せる設計の手法、パターン、品質の確認項目）と、[references/color-palette.md](references/color-palette.md)・[references/element-templates.md](references/element-templates.md)・[references/json-schema.md](references/json-schema.md) に沿って `.handoff/excalidraw/図_話題.excalidraw` を書く。書いたら `check` で構造を点検する（手で書いた図は「注意」が多く出てもおかしくない。エラーは直す）。
5. **PNG に描いて見る（A・B とも必ず行う）。** 上の早見表のコマンドで PNG にし、Read で開いて見る。文字のはみ出し・重なり・矢印の行き先・ラベルの位置・余白の偏りを確かめ、直して描き直す（2〜4 回が目安）。A なら仕様を、B なら JSON を直す。作り直した `.excalidraw` は `_2` が付くので、最新のものを使う。
6. **Vault の形にする。** `excalidraw_to_md.py` で、使うノートと同じフォルダに `図_話題.excalidraw.md` を作る。同名があれば止まるので、名前を変える（末尾に ` 1`、` 2`）。
7. **ノートに貼る。** スクリプトが出す2行を、note-create の決まりどおり `# 結論` の直後（図が本文の一部の説明なら、その節の中か `# 図` の節）に貼る。ノートを直したら `python .agents/scripts/check_note.py <ノート>` で、図の埋め込み（`|1475`・実在）を確かめる。
8. **報告する**: 作った図（`[[図_話題.excalidraw]]`）、作り方（A / B）、残った注意。Obsidian で開いて保存するとプラグインが圧縮形式に書き直すこと、見た目の最終確認は人が Obsidian で行うことを添える。

## 仕様の書き方（A）

共通: `type`（`flow` / `swimlane` / `tree` / `mindmap`）、`title`（任意）、`direction`（`TB` 上から下 / `LR` 左から右。`swimlane` の既定は `LR`）、`font`（任意。既定は Vault の既存の図に合わせた `virgil`。ほかに `excalifont`、`helvetica`、`cascadia`、`nunito`）、`routing`（`elbow` 既定 / `straight`）、`background`（任意）。

- ノード: `id`、`label`（必須。短く）、`detail`（任意。見出しの下の説明）、`shape`（`round` 角丸の長方形・既定 / `rect` / `ellipse` / `diamond`）、`color`、`dashed`（任意）。ひし形は角が丸くならない。
- 矢印: `from`、`to`、`label`（任意。「はい」「いいえ」など）、`dashed`、`arrow`（`end` 既定 / `both` / `none`）。
- 色: `blue`、`green`、`orange`、`purple`、`red`、`yellow`、`cyan`、`pink`、`gray`、`white`、`none`、または `#rrggbb`。

**flow（フロー図）**

```json
{"type": "flow", "title": "申請フロー", "direction": "TB",
 "nodes": [{"id": "a", "label": "申請を受け付ける", "shape": "ellipse", "color": "green"},
           {"id": "b", "label": "内容を確認", "detail": "必須項目の漏れがないか"},
           {"id": "c", "label": "問題なし?", "shape": "diamond", "color": "yellow"},
           {"id": "d", "label": "承認する", "color": "green"}, {"id": "e", "label": "差し戻す", "color": "red"}],
 "edges": [{"from": "a", "to": "b"}, {"from": "b", "to": "c"}, {"from": "c", "to": "d", "label": "はい"},
           {"from": "c", "to": "e", "label": "いいえ"}, {"from": "e", "to": "b", "label": "再提出"}]}
```

戻る矢印（`e` → `b`）は、自動で横を回り込む。ひし形から複数の矢印が出るときは、左右の頂点からも出る。

**swimlane（スイムレーン）**: `lanes` に担当（上から下、または左から右の順）、各ノードに `lane`（レーンの id）を書く。流れの向きは矢印から決まる。レーンの色は自動で割り当てられる（ノードの `color` で上書きできる）。

```json
{"type": "swimlane", "title": "経費精算", "direction": "LR",
 "lanes": [{"id": "u", "label": "申請者"}, {"id": "k", "label": "経理"}],
 "nodes": [{"id": "s", "label": "開始", "shape": "ellipse", "lane": "u"}, {"id": "i", "label": "経費を入力", "lane": "u"},
           {"id": "p", "label": "支払処理", "lane": "k"}],
 "edges": [{"from": "s", "to": "i"}, {"from": "i", "to": "p"}]}
```

**tree（ツリー）・mindmap（マインドマップ）**: `root` に、入れ子で `children` を書く。矢印は自動で作られる（ツリーの矢じりは `"edge_arrows": true` で付く）。`mindmap` は根を中央に置き、第1階層を左右に振り分け、枝ごとに色を変える。

```json
{"type": "tree", "title": "システム構成", "direction": "TB",
 "root": {"label": "業務システム", "children": [
   {"label": "フロントエンド", "children": [{"label": "ログイン画面"}, {"label": "一覧画面", "detail": "検索と並べ替え"}]},
   {"label": "バックエンド", "children": [{"label": "認証API"}, {"label": "データAPI"}]}]}}
```

## 設計のルール（A・B 共通）

- **1つの箱には、1つの考え。** `label` は短く（目安 15 文字以内。長ければ自動で折り返されるが、箱が大きくなる）。補足は `detail` に1行で。
- **箱の数は 15 個前後まで**（A の上限は 80。30 を超える図は読みにくいので、分ける）。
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
| 文字が小さすぎます / 絵文字 | 文字を直す |
| `メモ:` | 知らせだけ。直さなくてよい |

注意が残ったまま作る場合は、報告にその内容を書く。

## うまくいかないとき

| 症状 | 対処 |
|---|---|
| 「仕様が正しくありません: …」 | メッセージのとおり仕様を直す（`id` の重複、存在しない `from`/`to`、使えない色・形など） |
| 「--out は、Vault の .handoff/excalidraw/ か、Vault の外の一時フォルダにしてください」 | `.handoff/excalidraw/` に作る。ノートの場所に置くのは `excalidraw_to_md.py` |
| 「--out は .excalidraw にしてください」 | `.excalidraw.md` は `excalidraw_to_md.py` が作る |
| 「既にある: …（上書きしない）」（`excalidraw_to_md.py`） | 名前の末尾に ` 1`、` 2` を付ける。既存の図は上書きしない |
| `uv` や Playwright が無く PNG に描けない | 初回の準備（上の早見表の下）をする。できなければ PNG を見ていないことを報告に書く |

## 参考

- [references/spec-builder.md](references/spec-builder.md): 仕様から図を作るしくみ（配置、矢印、日本語の幅、点検）と限界
- [references/design-methodology.md](references/design-methodology.md): JSON を直接書く図の設計手法（coleam00/excalidraw-diagram-skill）
- [NOTICE.md](NOTICE.md): 出典とライセンス
- テスト: `python -m unittest discover -s .agents/skills/excalidraw-diagram/tests`（Vault のルートから）
