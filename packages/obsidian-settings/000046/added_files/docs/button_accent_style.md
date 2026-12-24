# ボタン・UI要素の「黄色座布団＋黒文字」統一スタイル仕様書

設定画面、モーダルダイアログ、コミュニティテーマ/プラグインブラウザ内のボタン、選択中カード、バッジ、およびトグルスイッチ（スライドバー）の視認性を高め、デザインを「黄色座布団（アクセントカラー `--interactive-accent`）＋ 黒文字（`#111111`）/ 白つまみ＋黒枠線（`#ffffff` + `1.5px solid #111111`）」に統一するスタイルの仕様書です。

## 適用CSSスニペット
[button-accent-style.css](file:///Users/mine/000_work/obsidian-dagnetz/.obsidian/snippets/button-accent-style.css)

## 課題と解決策

### 課題
1. **ボタンの文字色不可視問題**:
   - テーマブラウザの「このテーマの使用を停止」「アンインストール」ボタンなどで、背景色が黄色であるにもかかわらず文字色が白になり、読めなくなっていた。
2. **選択中カードの可読性低下**:
   - テーマ一覧で選択されたカード（黄色背景）内のタイトルやテキストが白っぽくなり、見づらくなっていた。
3. **トグルスイッチ（スライドバー）の視認性低下**:
   - 有効状態（ON）の黄色背景に対して丸いつまみが白色のままだと、同化して輪郭がぼやけていた。
4. **ボタンごとのデザイン不統一**:
   - CTAボタン（`.mod-cta`）や通常ボタン（`button`）、モーダル内ボタンで背景色（座布団）や文字色がバラバラだった。

5. **Hover Editor のタイトルの文字色**:
   - 前面のウィンドウのタイトルバー（黄色背景）の文字を、プラグインが白（`--he-text-on-accent-active: #fff`）に固定していて読みにくかった。

### 解決策
- CSS変数 `--text-on-accent` を `#111111` に固定。
- Hover Editor の変数 `--he-text-on-accent-active` を `#111111` に上書き（タイトルと、ホバー中・オンのアイコンが黒になる。プラグイン本体は変更しない）。
- 設定画面・モーダル・ブラウザ内の全ボタンに対して、背景色 `var(--interactive-accent)` と文字色 `#111111` を強制適用。
- 選択中カード（`.community-item.is-selected`）内の各要素の文字色を `#111111` に明示指定。
- トグルスイッチ（`.checkbox-container:after`）およびスライダーのつまみ（ノブ）に白背景（`#ffffff`）＋黒枠線（`1.5px solid #111111`）を適用し、黄色背景との境界を鮮明化。

## スタイルの詳細

| UI要素 | 対象セレクタ | 適用スタイル |
| :--- | :--- | :--- |
| **文字色・トグル変数** | `body, .theme-dark, .theme-light` | `--text-on-accent: #111111 !important`<br>`--toggle-thumb-color: #ffffff !important`<br>`--slider-thumb-bg: #ffffff !important` |
| **Hover Editor のタイトルバー（前面）** | `body` の変数 | `--he-text-on-accent-active: #111111 !important` |
| **ボタン全般** | `.setting-item-control > button`<br>`.modal button`<br>`.community-theme-details button`<br>`button.mod-cta`, `button.mod-warning` | 背景色: `var(--interactive-accent)`<br>文字色: `#111111`<br>枠線: `1px solid rgba(0, 0, 0, 0.15)` |
| **ボタンホバー時** | `button:hover`, `button:focus-visible` | 不透明度: `0.88` |
| **選択中テーマ/プラグインカード** | `.community-item.is-selected` 内の全テキスト | 文字色: `#111111` |
| **バッジ** | `.flair.mod-pop`, `.flair` | 背景色: `var(--interactive-accent)`<br>文字色: `#111111` |
| **トグルスイッチ / スライダー** | `.checkbox-container:after`<br>`input[type="range"]::-webkit-slider-thumb` | つまみ背景: `#ffffff !important`<br>枠線: `1.5px solid #111111 !important` |

## テスト
- [scratch/test_hover_editor_title_color.js](../scratch/test_hover_editor_title_color.js)（Hover Editor のタイトルバー）

## 関連図解
- [button_accent_style_diagram.excalidraw.md](file:///Users/mine/000_work/obsidian-dagnetz/docs/button_accent_style_diagram.excalidraw.md)
