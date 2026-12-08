# メール（MSG・RTF・TNEF・表の変換）

元は保管庫の CLAUDE.md にあった仕様（そのまま移した）。仕様と実装が食い違うときは実装を正とし、ここを直す。

## 仕様書: メール読み込み時の文字化け防止 & 表（テーブル）展開（Local-fulltext-search準拠）

### 概要
OutlookのMSGファイル読み込み時およびサマリー作成時において、日本語メールの文字化け（CP932/Windows-31J）の自動復元、およびHTMLメール内の表（テーブル）構造（ネストテーブル・セル内改行・レイアウト枠展開）を破壊せず正確にMarkdownテーブルとして展開する。

### 課題と原因
1. **文字化け**:
   - MSGファイルのコードページが未指定またはcp1252と誤認されている場合、日本語バイト列（CP932）がASCII/Latin1でデコードされて文字化けしていた。
   - `TextDecoder("utf-8")` は例外を投げないため、Shift-JISバイト列が置換文字（`\ufffd`）や文字化けのまま通過していた。
2. **表（テーブル）の崩壊**:
   - Outlook特有のネストされたテーブル（入れ子表）に対し、単純な非貪欲正規表現 `/<table\b[\s\S]*?<\/table>/` を適用したことで外側と内側の境界が壊れ、タグ残骸の露出やセルの異常結合が発生していた。
   - セル内の改行（`<p>`, `<br>`）が生の `\n` で出力されたり、テーブル変換後に段落正規表現によって1行のセル途中に `\n\n` が差し込まれ、Markdownテーブルが分断・破壊されていた。
   - 単なる1行1セルの装飾枠用テーブルまで無意味に表化されていた。

### 仕様詳細
1. **多層防御デコードと文字化けスコア判定 (`mojibakeScore`, `decodeBestEffortText`)**:
   - `mojibakeScore`: 不正文字（`\ufffd` ペナルティ20）、典型化け文字（`[ÃÂã¢縺繧譁謚ｭｱ]` ペナルティ5）、日本語文字（ボーナス-1）による自然言語判定。
   - `decodeBestEffortText`: メタタグcharsetまたはCP932/Windows-31Jを最優先とし、UTF-8やEUC-JP等の候補から最も自然な日本語を採用。
   - `MsgReader`: `parserConfig = { ansiEncoding: "windows-31j" }` を指定。プロパティ取得時に `recoverStringIfGarbled` で文字化けを検知・自動復旧。
   - HTMLデコード（`decodeHtmlBytes`）にもベストエフォートデコードを適用。
2. **ネスト対応・ボトムアップテーブル変換 (`convertHtmlTablesToMarkdown`)**:
   - 最深部のテーブル（内側に `table` を含まないテーブル）から順に内側から外側へ置換（ボトムアップ処理）。
   - レイアウト用の枠は表化せず中身を順に展開（アンラップ）: 1列だけの表（1行1セルの枠線、複数行を縦に並べた枠）、およびセルの中に別の表を含む表（Markdownでは表のセルに表を入れられないため）。
   - 余白用の空セルだけでできた列・行は取り除いてから判定する。すべて空の表は出力しない。
   - セル内の複数行要素（`<p>`, `<br>`, `<div>`, `<li>`）を空白/インラインに正規化し、セル内のパイプ `|` を `\|` にエスケープ。生の `\n` をセル内に出力しない。
   - 内側テーブルのMarkdown変換結果をプレースホルダー（`__NESTED_TABLE_PLACEHOLDER__`）に一時退避し、外側セルのパイプエスケープによる破壊を防止。復元は番号の大きい順（外側から）に行い、何重に入れ子になっていてもプレースホルダーを出力に残さない。
3. **サマリー本文処理におけるMarkdownテーブル保護**:
   - `renderMsgBodyWithImages` および `htmlToPlainText` において、テーブル変換後のMarkdownテーブル全体をプレースホルダー（`__MD_TABLE_HOLDER__`）に退避し、後続の段落改行置換やタグ除去処理によるテーブル行分断を完全防止。
4. **実装対象**:
   - ※ 文字化け判定・表変換・RTF抽出の実装はプラグイン側（`msgParser.ts` / `tnefParser.ts`）のみ。`RegisterCustomCommands.md` は `window._sidebarExplorerMailHelpers` 経由でそれを呼び出し、サマリー本文への組み込み（サニタイズ、画像の配置、Markdownテーブルの保護）を担当する。
   - [.obsidian/plugins/obsidian-sidebar-explorer-tag/msgParser.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer-tag/msgParser.ts)
   - [00_templates/RegisterCustomCommands.md](file:///Users/mine/000_work/obsidian-dagnetz/00_templates/RegisterCustomCommands.md)

---

## 仕様書: サマリー作成時のOutlookメール（MSG）クリーン展開（文字化け・タグ露出防止）

### 概要
「サマリーを作る」機能でノートにリンクされたOutlookメール（`.msg`）を収集・展開する際、一部のメールで発生していたOfficeメタデータや条件付きコメント（`<!--[if ...]>`、`<xml>`、`<o:p>` 等）の残骸による「< >」タグの大量露出および文字化けを防止する。

### 仕様詳細
1. **Officeメタデータ・コメントの完全除去（`sanitizeOutlookHtml`）**:
   - `<!--[\s\S]*?-->`（条件付きコメント含む全コメント）を完全消去。
   - `<(head|style|script|xml|title)>` ブロックを内部テキスト含めて完全消去。
   - `<!DOCTYPE ...>`、`<\/?xml...>`、`<\/?\w+:[^>]*>`（`<o:p>` 等のOffice名前空間タグ）を除去。
2. **プレーンテキスト本文の優先利用**:
   - メール内に埋め込み画像が存在せず、かつプレーンテキスト本文（`parsed.Body`）が存在する場合は、タグ混入の恐れがないプレーンテキストを最優先で利用。
3. **安全なMarkdown出力**:
   - タグ除去後の生山括弧を再エスケープする際、不要なタグ残骸が存在しない状態で安全に処理し、本文テキストを美しく保つ。
4. **実装対象**:
   - [RegisterCustomCommands.md](file:///Users/mine/000_work/obsidian-dagnetz/00_templates/RegisterCustomCommands.md)
   - [.obsidian/plugins/obsidian-sidebar-explorer-tag/msgParser.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer-tag/msgParser.ts)
5. **ドキュメント・テスト**:
   - 仕様書: [msg_summary_sanitization_spec.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/msg_summary_sanitization_spec.md)
   - 構成図: [msg_summary_flow.excalidraw.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/msg_summary_flow.excalidraw.md)
   - テスト: [test_create_summary.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_create_summary.js)

---

## 仕様書: リッチテキスト（RTF）メールおよびTNEF（winmail.dat）のサマリー展開対応

### 概要
Outlookのリッチテキスト（RTF）形式のメールおよび添付・カプセル化されるTNEF（`winmail.dat`）から、日本語（Shift-JIS/CP932/Unicode）本文・メタデータ・添付ファイルを抽出し、「サマリーを作る」実行時に文字化けや欠落なくAPPENDIXに正常展開する。

### 仕様詳細
1. **純粋RTFからのプレーンテキスト抽出（`extractPlainTextFromRtf`）**:
   - `\fromhtml`（HTMLカプセル化）を持たない純粋なRTFドキュメントから、フォントテーブル（`fonttbl`）やカラーテーブル（`colortbl`）等の制御語を除去。
   - `\'xx`（Shift-JIS/CP932）および `\uN`（Unicode）をデコードして日本語テキストを正常抽出。
   - `Body` や `HtmlBody` が空の場合のフォールバックとして採用。
2. **TNEF（winmail.dat）バイナリパーサー（`tnefParser.ts`）**:
   - MS-OXTNEF仕様に準拠し、シグネチャ `0x223E9F78` を検証。
   - TNEF属性（件名、送信者、送信日時、本文。文字列は `attOemCodepage` の文字コードで読む）およびMAPIプロパティ（`attMsgProps` の `PR_BODY`, `PR_HTML`, `PR_RTF_COMPRESSED` 等、`attAttachment` の添付情報）を解析。
   - TNEF内に含まれる添付ファイル（画像や文書）を展開。
3. **サマリー作成連携**:
   - MSGファイル内の添付 `winmail.dat` を自動検出し、本文と添付ファイルをマージ。
   - ノートにリンクされた `winmail.dat`（または `.dat`）を自動収集し、サマリー末尾の APPENDIX にメール情報として展開。
   - プラグインは MSG 用の `window._sidebarExplorerParseMsgFile`、TNEF 用の `window._sidebarExplorerParseTnefFile`、本文の変換ヘルパー `window._sidebarExplorerMailHelpers` を公開し（`mailGlobals.ts` / `mailHelpers.ts`）、テンプレートの `parseMsgFile` などがそれらを使う。
   - メールの解析と本文の変換（表のMarkdown変換、RTF抽出、文字化け判定）はプラグインに一本化してあり、テンプレートは `window._sidebarExplorerMailHelpers` などの公開関数を呼び出すだけで、解析処理を持たない。サマリー作成でメールを展開するにはプラグインが有効である必要がある。
4. **実装対象**:
   - [.obsidian/plugins/obsidian-sidebar-explorer-tag/mailGlobals.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer-tag/mailGlobals.ts)
   - [.obsidian/plugins/obsidian-sidebar-explorer-tag/tnefParser.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer-tag/tnefParser.ts)
   - [.obsidian/plugins/obsidian-sidebar-explorer-tag/msgParser.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer-tag/msgParser.ts)
   - [.obsidian/plugins/obsidian-sidebar-explorer-tag/main.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer-tag/main.ts)
   - [RegisterCustomCommands.md](file:///Users/mine/000_work/obsidian-dagnetz/00_templates/RegisterCustomCommands.md)
5. **ドキュメント・テスト**:
   - 仕様書: [docs/tnef_and_rtf_support_spec.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/tnef_and_rtf_support_spec.md)
   - 構成図: [docs/tnef_and_rtf_flow.excalidraw.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/tnef_and_rtf_flow.excalidraw.md)
   - テスト: [.obsidian/plugins/obsidian-sidebar-explorer-tag/tnefParser.test.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer-tag/tnefParser.test.ts)
   - サマリーテスト: [scratch/test_create_summary.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_create_summary.js)

---

## 仕様書: メール本文（HTML/RTF）の表（テーブル）Markdown変換対応

### 概要
Outlookのメール（`.msg`、`winmail.dat` 等）を「サマリーを作る」で取り込む際、メール本文に含まれる表（テーブル）が単なる改行テキストに平坦化されて崩れる問題を解消し、Markdown形式のテーブル（`| 列1 | 列2 |` および `| --- | --- |`）としてサマリー内に展開する。

### 仕様詳細
1. **HTMLテーブルのMarkdown変換（`convertHtmlTablesToMarkdown`）**:
   - `<table\b[^>]*>[\s\S]*?<\/table>` を解析し、各 `<tr>` から `<th>` / `<td>` を抽出。
   - セル内の不要なタグを除去し、改行をスペースへ正規化、パイプ記号 `|` をエスケープ。
   - 最大列数に合わせてヘッダー行、区切り線（`| --- |`）、データ行を組み立ててMarkdownテーブルとして出力。
2. **テーブル存在時のHTML本文優先**:
   - 画像添付がない場合でも、HTML内に `<table\b` が含まれていれば、表構造のない平坦なプレーンテキスト（`parsed.Body`）で上書きせず、Markdownテーブルに変換されたHTML本文を優先採用。
3. **RTFテーブルのサポート（`extractPlainTextFromRtf`）**:
   - リッチテキスト形式（RTF）における表制御語（`\cell`, `\row`）を解析し、RTFメール内の表もMarkdownテーブルへ復元。
4. **実装対象**:
   - ※ 文字化け判定・表変換・RTF抽出の実装はプラグイン側（`msgParser.ts` / `tnefParser.ts`）のみ。`RegisterCustomCommands.md` は `window._sidebarExplorerMailHelpers` 経由でそれを呼び出し、サマリー本文への組み込み（サニタイズ、画像の配置、Markdownテーブルの保護）を担当する。
   - [.obsidian/plugins/obsidian-sidebar-explorer-tag/msgParser.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer-tag/msgParser.ts)
   - [.obsidian/plugins/obsidian-sidebar-explorer-tag/tnefParser.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer-tag/tnefParser.ts)
   - [RegisterCustomCommands.md](file:///Users/mine/000_work/obsidian-dagnetz/00_templates/RegisterCustomCommands.md)
5. **ドキュメント・テスト**:
   - 仕様書: [docs/email_table_to_markdown_spec.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/email_table_to_markdown_spec.md)
   - 構成図: [docs/email_table_to_markdown_flow.excalidraw.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/email_table_to_markdown_flow.excalidraw.md)
   - テスト: [.obsidian/plugins/obsidian-sidebar-explorer-tag/tnefParser.test.ts](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/plugins/obsidian-sidebar-explorer-tag/tnefParser.test.ts)
   - サマリーテスト: [scratch/test_create_summary.js](file:///Users/mine/000_work/obsidian-dagnetz/scratch/test_create_summary.js)
