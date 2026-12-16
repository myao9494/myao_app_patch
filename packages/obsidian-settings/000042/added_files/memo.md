通常の Edge と Zscaler 用の Edge が別々にあるなら、違いはそのショートカットの中身にあります。まずショートカットを開いて、「何を・どんなオプションで」起動しているかを調べます。

### 1. ショートカットの中身を読む
1. デスクトップかスタートメニューで Zscaler 用のショートカットを右クリックし、「プロパティ」を開きます。
   - スタートメニューの場合は「ファイルの場所を開く」でショートカット本体に移動してから、プロパティを開きます。
2. 「リンク先」欄の文字列を全部コピーしてください。
3. 長くて欄に収まらない場合は、PowerShell で読み出せます。パスは実際のショートカットの場所に置き換えてください。
```powershell
$s = (New-Object -ComObject WScript.Shell).CreateShortcut("C:\Users\<あなた>\Desktop\<ショートカット名>.lnk")
$s.TargetPath; $s.Arguments; $s.WorkingDirectory
```

`TargetPath` と `Arguments` の2つを教えてください。会社のサーバー名などが含まれていたら、伏せてもらってかまいません。

### 2. よくある形と、ハーネスでの対応
| リンク先の形 | 意味 | 対応 |
| --- | --- | --- |
| 別の場所の `msedge.exe` | Zscaler 用の別の Edge | `config.local.json` の `executable` にそのパスを書くだけ |
| `msedge.exe --proxy-server=…` や `--proxy-pac-url=…` | 同じ Edge に Zscaler のプロキシを指定している | 今のスキルは追加オプションを渡せないので、小さな改修が必要 |
| `msedge.exe --profile-directory=…` や `--user-data-dir=…` | 別のプロファイル（設定）で起動している | プロキシ設定がプロファイル側にあるか、追加で確認が必要 |

### 3. 改修の前に、手で試す方法
スキルの `start` は、9222 番でもう Edge が動いていれば、新しく起動せずにその Edge を使います。この仕組みを使うと、コードを直さずに試せます。

1. Edge を全部閉じます。
2. ショートカットと同じ「リンク先」に、オプションを足して PowerShell から起動します。
```powershell
& "<TargetPath>" <Arguments> --remote-debugging-port=9222 --remote-debugging-address=127.0.0.1 --user-data-dir="$env:LOCALAPPDATA\.opencode-browser\edge-profile" --no-first-run
```
3. opencode のフォルダで、次を実行します。
```powershell
skills\browser-session\run.bat start
skills\browser-session\run.bat open https://ip.zscaler.com
skills\browser-session\run.bat text
```
- `start` で「起動しています…そのまま使います」と出れば、ハーネスから Zscaler 用の Edge を操作できています。
- `text` に Zscaler 経由と分かる文が出れば、Zscaler を通っています。

ただし、ショートカットに `--user-data-dir` が入っている場合は、手順 2 で私が足した `--user-data-dir` と2つになります。その場合は手順 2 を実行する前に結果を見せてください。

うまくいけば、ショートカットのオプションを `config.local.json` に書けるようにスキルを直します。設定例：`"extra_args": ["--proxy-pac-url=…"]`。これでいつもの `run.bat start` だけで済むようになります。まずはリンク先を教えてください。