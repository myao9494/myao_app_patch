# CAD Viewer

元は保管庫の CLAUDE.md にあった仕様（そのまま移した）。仕様と実装が食い違うときは実装を正とし、ここを直す。

## 仕様書: CAD Viewer（旧 STEP Viewer 独自魔改造）

### 概要
3D CADモデル（`.step`, `.stp`, `.fcstd`, `.obj`, `.stl`）を閲覧・操作・編集記録する独自プラグイン **Dagnetz CAD Viewer**（ID: `dagnetz-cad-viewer`、旧名 CAD Viewer / `cad-viewer`）。
従来のSTEP-viewerから大幅に拡張され、コードブロックは ````step```` および ````cad```` の双方に対応する。詳細仕様は [docs/cad_viewer_spec.md](../../../../docs/cad_viewer_spec.md)。

### 仕様詳細
1. **CADファイルドロップ連携（キャプチャフェーズ）**:
   - OSまたはVault内からエディタへCADファイルがドロップされた際、キャプチャフェーズリスナー（`document.addEventListener("drop", ..., true)`）でObsidian標準の `[[ファイル名]]` 挿入を完全阻止。
   - 添付ファイル設定に沿ってVaultへ配置後、ドロップ位置にコードブロック（`path`, `height: 800`, `view: iso`）を自動挿入。エディタの上へのドロップだけを扱い、サイドバーなどへのドロップは横取りしない。
   - 万が一エディタに `[[...step]]` が挿入された場合も `editor-change` でコードブロックへ即時自動変換。
2. **固定（ロック）トグル機能（最上部に常時配置）**:
   - ツールバーの**最上部（先頭グループ）**に固定ボタン（ロック時は 🔒 `lock`、解除時は 🔓 `unlock`）を常時配置。ビューアの表示高さを小さくしても隠れず常にアクセス・操作可能。
   - ロック時は3Dモデルの操作（カメラ回転・ズーム・パン・ViewCube・Roll・クリック選択等）を完全フリーズ。
   - ロック解除するまではモデルは動かず、**注記（アノテーション）の編集だけが可能**。
   - 固定実行時に現在の視点・カメラ位置・投影・モデルの回転・断面（位置と傾き）・注記・サイズおよび `locked: true` をコードブロックに保存し、次回起動時もロック状態を復元。
3. **注記（アノテーション）の表示と編集**:
   - 通常時は枠線やツールバーを隠し、引出線の先にテキストのみをクリーンに表示。クリックで編集ボックス（textarea + 保存/取消）がポップアップ展開。
   - 本文クリックがドラッグ処理（pointer capture）に化けないよう分離。`blur` による勝手な編集終了を廃止し、明示的な「保存」「取消」ボタン、および `Ctrl/Cmd+Enter` で確定。日本語IME変換中のEnter確定では保存しない。
   - 文字色（カラーパレット）および文字サイズ（S/M/L/XL）の自由変更に対応（YAML保存・復元）。
   - 黄色背景の保存ボタンは黒文字（`#000000`）、ダークテーマの取消（キャンセル）ボタンは明色文字、右上の削除ボタン（×）はSVGアイコン化し、すべてのボタンの視認性を保証。
   - テキストエリア内での `Ctrl+Z` / `Cmd+Z` Undo & `Ctrl+Y` / `Cmd+Shift+Z` Redo、および注記削除の `Ctrl+Z` 復元に対応。
   - 通常表示選択時に `Delete` / `Backspace` キーで注記を即座に削除可能（入力中は通常文字消去）。
   - 注記カードの横幅は320px。
4. **線・円のワンクリック寸法測定（CADライク測定）**:
   - 直線エッジをクリックすると両端点・長さを一発測定。
   - 円形エッジ（穴・リム）をクリックすると中心・直径（⌀）を一発測定し、ピン留め（Keep）で永続保存。
   - 寸法ピン留めバッジ選択時に `Delete` / `Backspace` キーで削除。
5. **グローバル Delete キー（ノート削除）との共存**:
   - `RegisterCustomCommands.md` の `handleDeleteKey` は、CAD Viewer 内の要素（`.step-viewer-embed` / `[data-type='step-viewer-view']` 配下）にフォーカスがある間は `Delete` を横取りせず、注記・寸法の削除へキー操作を渡す。
6. **擬似ソリッド断面＋斜線ハッチング**:
   - オープンシェル等の非密閉メッシュでも切断面とメッシュ三角形の交線からポリゴンを生成し、斜線ハッチングテクスチャで断面を塞ぎ表示。
7. **枠ドラッグによる幅・高さ変更（リサイズ）とコードブロック自動保存**:
   - 埋め込みDOM構造をラッパー（`.step-viewer-embed-wrapper`）とホスト（`.step-viewer-embed-host`）に分離。
   - `this.host.empty()` による再描画・モデルマウント時でも消去されないよう、右端（`mod-right`）、下端（`mod-bottom`）、右下隅（`mod-corner`）のリサイズハンドルをラッパー直下に常駐化。
   - ドラッグ操作中はホストに `pointer-events: none` を適用して Three.js キャンバスの誤操作やイベント抜けを防止。
   - 最小サイズ（250px × 200px）および親要素幅の制限を適用（`clampEmbedSize`）。
   - ドラッグ終了時に、確定したサイズを Markdown ノート内のコードブロック（`width`, `height`）へ自動保存。
8. **複数配置時の個別特定・独立更新（他ブロックとの同期防止）**:
   - 同一ノート内に複数のコードブロック（同一ファイルまたは別ファイル）が存在する場合、`ctx.getSectionInfo(containerEl)` による行番号範囲（`lineStart` / `lineEnd`）および保持する `originalSource` を照合。
   - 対象ブロックの1箇所のみを置換し、ノート内の他ブロックのサイズや視点が同期して書き換わる不具合を防止。
9. **データの保存先**:
   - コードブロック（YAML）: 埋め込みごとのサイズ、ロック状態、カメラ、断面、注記。
   - プラグインの `data.json`: 設定、CADファイルのパスをキーにした注記（`annotations`）とピン留め寸法（`measurements`）。
   - 設定の保存は、最新の `data.json` を読み直して設定のキーだけを書き戻す（`pickStoredSettings` / `writeSettingsToPluginData`）。設定を変更しても注記・寸法を上書きしない。
   - コードブロックの注記とビューアの注記は `annotationConfigToStored` / `storedAnnotationToConfig` で変換し、文字色・文字サイズを含む全項目を引き継ぐ。
10. **注記の自動保存（コードブロックへの反映）**:
   - コードブロックが注記の保存先になっている埋め込み（ロック中、またはコードブロックに `annotations` がある）では、注記を編集するたびに、現在の視点・断面・ロック状態・注記をコードブロックへ自動保存する（`annotationAutoSave.ts`）。
   - 最後の変更から0.6秒後にまとめて保存し、注記のテキスト編集中は保留する（保存による再描画で編集ボックスを閉じない）。ビューア破棄時は保留中の変更をその場で保存する。
   - 固定も注記の保存もしていない埋め込みと、CADファイルを直接開いたビューは対象外（従来どおり `data.json` のみに保存）。
   - 保存時は `width` / `height` / `quality` / `annotations: false` の指定を引き継ぐ（`carryOverEmbedSettings`）。
11. **CADファイルの移動・改名への追従**:
   - コードブロックの `path` を書き換え（`replaceCadPathInMarkdown`）、`data.json` の注記・寸法を新しいパスへ付け替える（`moveCadFileData`）。
12. **埋め込みで表示できるファイル**:
   - 埋め込みでも STEP / OBJ / STL / FCStd を表示する（`loadNonStepModel`）。
13. **HTML 出力・PDF 出力・印刷**:
   - コードブロックを白背景の画像（PNG）にして本文へ差し込む（`replaceCadCodeBlocksForHtmlExport` → プラグインの `renderEmbedImage`）。画面外に作ったビューアで描くため、ノートの表示に依存しない。
   - 大きさはコードブロックの `width` / `height` を踏襲する（`width` が無いときは700px）。視点・断面・注記（全文、文字色、文字サイズ、引出線）・寸法・座標軸（左下の X/Y/Z）を描く。白い背景で読めない文字色は濃い色にする。
   - 画像を作れなくても出力は止めず、その位置に案内を残す。Obsidian 標準の「PDFにエクスポート」は対象外。
   - コードブロックに `name` があれば、画像の下にキャプションとして出す。
14. **埋め込みの名前（`name`）**:
   - 外部アプリが埋め込みを見分けるため、コードブロックに `name` を持たせる。同じノートの中で同じ名前は不可。
   - 名前の無い埋め込みと、名前が重なった埋め込み（2つ目以降）には、描画時に `3D-<番号>`（使用中の最大の番号の次）を自動で付ける。ドロップで入れる埋め込みには挿入時に付ける。全ノートへまとめて付けるコマンドもある。
   - 埋め込みの下の中央に、図のキャプションと同じ見た目で名前を表示する。
   - 埋め込みをクリックして選択し、`R` キーで名前を変更する（空・改行・同じノートの他の名前は不可）。書き換えるのは `name:` の行だけ（`embedNames.ts` / `EmbedNameManager.ts`）。
15. **表示が変わったときだけ描画する**:
   - 3D のビュー（本体と ViewCube）は毎フレーム描画せず、カメラ・モデルが動いたとき、ビューアの中で操作があったとき、表示を変えるメソッドが呼ばれたとき（`requestRender`）、大きさが変わったときだけ描画する。どれにも当たらなくても 500ms ごとに1回描画する（`renderScheduler.ts`）。
   - 表示を変える公開メソッドを `ViewerController` に足すときは、先頭で `this.requestRender()` を呼ぶ。

### コードブロック（YAML形式）仕様（```step または ```cad）
```step
path: 01_data/2026/10/06/CBES (50kg to 2000kg).step
name: 3D-1
height: 800
view: custom
camera:
  position: [120.5, 45.2, -80.1]
  target: [0.0, 10.5, 0.0]
  zoom: 1.0
section:
  enabled: true
  axis: z
  offset: 0.5
  flipped: false
annotations:
  - id: annot-1
    x: 23.61
    y: -30.60
    z: 17.32
    text: "注記テキスト"
    color: "#ffc531"
    textColor: "#000000"
    fontSize: 16
    part: "Component1"
    ox: 140
    oy: -96
    leader: true
```

### 実装対象
- [.obsidian/plugins/dagnetz-cad-viewer/src/main.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/main.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/settings.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/settings.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/dropHandler.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/dropHandler.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/ui/AnnotationLayer.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/ui/AnnotationLayer.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/ui/MeasurementLayer.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/ui/MeasurementLayer.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/ui/Toolbar.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/ui/Toolbar.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/viewer/ViewerController.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/viewer/ViewerController.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/viewer/mountViewer.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/viewer/mountViewer.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/viewer/renderScheduler.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/viewer/renderScheduler.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/viewer/meshGeometry.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/viewer/meshGeometry.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/viewer/edgeMeasurement.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/viewer/edgeMeasurement.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/embed/StepEmbed.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/embed/StepEmbed.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/embed/StepCodeBlockUtils.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/embed/StepCodeBlockUtils.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/embed/annotationAutoSave.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/embed/annotationAutoSave.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/embed/embedFile.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/embed/embedFile.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/embed/embedNames.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/embed/embedNames.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/embed/EmbedNameManager.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/embed/EmbedNameManager.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/viewer/printImage.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/viewer/printImage.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/viewer/printCompose.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/viewer/printCompose.ts)
- [.obsidian/plugins/dagnetz-cad-viewer/src/viewer/printLayout.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/src/viewer/printLayout.ts)
- [80_script/register_custom_commands/24_html_pdf_export.js](file:///Users/mine/000_work/obsidian-dagnetz/80_script/register_custom_commands/24_html_pdf_export.js)（`replaceCadCodeBlocksForHtmlExport`）
- [.obsidian/plugins/dagnetz-cad-viewer/styles.css](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/dagnetz-cad-viewer/styles.css)

### ドキュメント・テスト
- 仕様書: [docs/cad_viewer_spec.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/cad_viewer_spec.md)（機能仕様、データの保存先、ソース構成、テスト一覧）
- 構成図: [docs/step_viewer_architecture.excalidraw.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/step_viewer_architecture.excalidraw.md)
- テスト: `.obsidian/plugins/dagnetz-cad-viewer` で `npm test`（`src/**/*.test.ts`、全165件）。コードブロックの画像への置き換えは [scratch/test_export_cad_code_blocks.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_export_cad_code_blocks.js)
