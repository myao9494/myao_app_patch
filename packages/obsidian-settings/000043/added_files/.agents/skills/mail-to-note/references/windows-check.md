# mail-to-note の作業フォルダと、会社の PC での確かめ方

ふだんの作業では読まなくてよい。スクリプトを直すときと、会社の PC に入れたときに使う。

## 作業フォルダ（`.handoff/mail-note/<日時>_<ハッシュ>/`）

| ファイル | 中身 |
|---|---|
| `mail.msg` / `mail.eml` | 元のメールのコピー |
| `.handoff/converted/` | メール・添付の Markdown、取り出した添付、PDF |
| `images/` | 画像の候補（`a<添付の番号>_…`） |
| `digest.md` | LLM が読む手がかり（依頼・本人・本文・やることの手がかり・添付の目次・探す語の候補） |
| `related.md` | 参考の候補（related を実行するたびに足される） |
| `note_draft.md` | ノートの下書き（依頼の形ごとに節が違う） |
| `manifest.json` | 依頼・形・本人、添付ごとの結果・読み方・ハッシュ、探した語 |
| `log.txt` | 外部コマンドの出力を全部（文字化けしたら元のバイトも） |
| `verify.json` | 検査の結果 |

作業フォルダは Git に入れない。消すのは人。

## verify が確かめること

- **依頼に合っているか**: 形に無い節が無い、`# 概要` が長すぎない（`tasks`・`focus`）、やること・抜き出したことの引用が原文にある、ほかの人の名前で始まる行を本人のやることにしていない、参考に理由がある（無ければ「見つからなかった」と書いてある）、読めなかった添付が書いてある。
- **機械的なこと**: 元のメールが変わっていない（ハッシュ）、添付を全部取り出した、添付ごとの結果、置いた原本、置き場所、`check_note.py`、原本へのリンク、画像の埋め込みの先、書き残し、ノートが finish の後に変わったか（WARN）、参考探しの方法（WARN）、外部送信をするコードが無いか。
- **`full` のときだけ**: 添付が全部ノートにある、「読めた」と「正しい」の区別の注記。

確かめられないこと: 本人がすることの**漏れ**、参考が本当に役に立つか。人がノートを読んで確かめる。

## 使う道具

| 道具 | 置き場所 | すること |
|---|---|---|
| `mail_note.py` / `mail_request.py` | このスキルの `scripts/` | 全体の流れ / 依頼に合わせる部分 |
| `rag_search.py` | Vault の `.agents/scripts/` | Vault のノートを、複数の語でまとめて探す |
| `outlook-mail` の `mail-save` | ハーネス（子 `outlook`） | Outlook のメールを `.msg` で `.handoff/mail/` に保存する |
| `doc-convert`（`--json`） | ハーネス | メール・添付・PDF・Excel を Markdown にする。画像を取り出す |
| `office-pdf`（`--json`） | ハーネス | Word・PowerPoint を、会社の Office で PDF（スライドは PNG も）にする |
| `people` の `who --self` | ハーネス | 本人の氏名と呼び方 |
| `file-finder` の `content` | ハーネス | Vault の外の資料 |
| `llm-wiki` の `search` | ハーネス | 用語・教わったこと |

テスト: `python -m unittest discover -s .agents/skills/mail-to-note/tests`（Vault のルートから）

## 会社の PC（Windows 11）で確かめる

Mac では Outlook と Office を動かせないので、サンプルのファイルでしか試していない。

1. ハーネスを 1.10.0 以上にし、`skills\office-pdf\run.bat check`・`skills\outlook-mail\run.bat check`・`skills\file-finder\run.bat check` が OK になる。
2. `skills\people\run.bat who --self` で自分が出る。出なければ、OpenCode で `/people` を実行して自分を登録する（登録しておくと、「本人はだれか」を聞かれない）。
3. OpenCode が、このスキルを見つけるか確かめる（Vault のフォルダで `opencode` を起動し、「mail-to-note のスキルはある？」と聞く）。見つからないときは、OpenCode のリポジトリの `docs/obsidian.md` の 12 章のとおり、`mklink /J` で `%USERPROFILE%\.config\opencode\skills\mail-to-note` に繋ぐ。
4. 複数の人への依頼が混ざった実際のメールで、「自分のタスクだけを抜き出してまとめて」と頼む。
   - ノートに、自分のやること・期限・根拠・参考だけがある。ほかの人の担当やメールの要約が無い。
   - 参考のノートが、そのやることに役立つ。
5. 自分あてのテスト用メール（Word・PowerPoint・2シート以上の Excel・画像の添付つき）で、「このメールをノートにして」と頼む。
   - `mail-save` の後、Outlook でメールの既読・未読が変わっていない。
   - Word・PowerPoint の読み方が「office-pdf … → doc-convert」になっている（直接読んだときは、理由が注意に出る）。
   - Excel が「指定待ち」になり、`--sheets` でやり直すと「読めた」になる。
   - `log.txt` に文字化けが無い（あれば、その行と元のバイトが残っている）。
6. 今日のフォルダにノート・`.msg`・画像だけが増え、Obsidian でノートを開くと、画像が表示され、`.msg` のリンクが開ける。最後の行が `検査: OK`。
