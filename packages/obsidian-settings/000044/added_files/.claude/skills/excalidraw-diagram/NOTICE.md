# 出典とライセンス

このスキルは2つの部分からなる。

- **仕様から図を作るスクリプト**（`scripts/`、`tests/`、`references/spec-builder.md`）: OpenCode のハーネス（open_code_gpt）の `excalidraw-diagram` から移した（2026-12-09）。出典は下のとおり。
- **JSON を直接書く手法と PNG の描画**（`references/design-methodology.md`、`references/` のほかのファイル、`README.md`）: coleam00/excalidraw-diagram-skill をもとにしたもの（移す前からこの Vault にあったもの）。

以下は、仕様から図を作るスクリプトの出典。

## 土台にしたもの (MIT ライセンス)

**axtonliu/axton-obsidian-visual-skills** の `excalidraw-diagram` — https://github.com/axtonliu/axton-obsidian-visual-skills
Copyright (c) 2025 Axton Liu (MIT License。全文は [LICENSE-axton-obsidian-visual-skills.txt](LICENSE-axton-obsidian-visual-skills.txt))

そこから取り入れたもの:

- 配色の役割(塗りの色の hex と、使い分けの意味)
- デザインのルール(フォントサイズの下限、線の太さ、余白、角丸、最小の箱の大きさ、絵文字を使わない)
- Obsidian の `.excalidraw.md` の出力形式(frontmatter、警告文、`## Drawing` の ```json フェンス、`%%`)
- 矢印の結合、箱の中の文字(`containerId`)の考え方
- `frameId`、`index`、`versionNonce`、`rawText` を出さないという注意

元のスキルは、LLM が座標を直接書く方式。このスキルは、LLM は図の仕様(ノードと矢印)だけを書き、座標・箱の大きさ・矢印の経路・日本語の幅は、スクリプトが計算する方式に変えた。コードは、すべて新しく書いた(元のスキルには、スクリプトが無い)。

## 参考にしたもの (考え方だけ。コードは取り入れていない)

- github/awesome-copilot の `excalidraw-diagram-generator`(MIT License, Copyright GitHub, Inc.) — スイムレーン図の構成(レーンの見出しと本体、ステップの置き方)、テンプレートの種類。2026-12-22: 種類の選び方(「種類を決める → 要素を洗い出す」の順)と、シーケンス図の要素(登場するもの・縦の線・矢印。返事は点線)
- coleam00/excalidraw-diagram-skill — 図で主張を見せるという設計の考え方(描画の確認は、このスキルでは Obsidian の PNG 化で行う)
