次の5段階で調べるのがおすすめです。PowerShell で順に確認し、結果を教えてもらえれば次の手を決めます。

**前提：「Zスケーラーのブラウザ」の正体**
Zscaler はふつう、ブラウザではありません。PC 全体の通信を会社経由に通す仕組み（Zscaler Client Connector）です。その場合、中身は普通の MS Edge なので、ハーネスの browser-session スキル（Edge を専用プロファイルで起動し、ポート 9222 で操作する）がそのまま使える見込みが高いです。まずはここを確かめます。

### 1. Zscaler の種類と Edge の exe の場所を調べる
いつもの Edge を開いた状態で実行します。
```powershell
Get-Process | Where-Object { $_.ProcessName -match 'zscaler|zsa|edge|chrome' } | Select-Object ProcessName, Path -Unique
```
- `msedge.exe` が `C:\Program Files (x86)\Microsoft\Edge\Application\` にある → 普通の Edge です。設定は不要です（スキルが自動で探します）。
- 別の場所の exe や Zscaler 独自のブラウザが出る → その exe のパスを `config.local.json` の `executable` に書きます（手順 3）。
- `ZSATray` などが出る → Client Connector 型（PC 全体を通す型）です。

### 2. 会社のポリシーで遠隔操作が禁止されていないか調べる
ここで「禁止」になっていると、ポートを開けても操作できません。いちばん大事な確認です。
- Edge のアドレス欄に `edge://policy` と入力し、次の2つを探してください。
  - `RemoteDebuggingAllowed`：`false` なら禁止
  - `DeveloperToolsAvailability`：`2` なら開発者ツール禁止
- レジストリでも確かめられます。
```powershell
Get-ItemProperty 'HKLM:\SOFTWARE\Policies\Microsoft\Edge' -ErrorAction SilentlyContinue | Select-Object RemoteDebuggingAllowed, DeveloperToolsAvailability
```
何も出なければ、設定されていない（＝許可）です。

### 3. ポートが空いているか調べる
```powershell
netstat -ano | findstr :9222
```
何も出なければ空いています。使われていたら、`config.local.json` で別の番号（例：9333）を指定します。

`skills\browser-session\config.local.json` は手順 1・3 で必要になった場合だけ作ります。中身は次の形です。
```json
{ "browser": "edge", "port": 9222, "executable": "", "profile_dir": "" }
```

### 4. ハーネスから起動してみる
opencode のフォルダで実行します。
```powershell
skills\browser-session\run.bat start
skills\browser-session\run.bat status
```
- 「起動しました: Edge/… (127.0.0.1:9222)」と出れば成功です。
- 確認用に、次でも同じ情報が返ってきます。
```powershell
curl.exe http://127.0.0.1:9222/json/version
```
- 起動はするのにつながらない場合は、手順 2 のポリシーで禁止されている可能性が高いです。

注意：このスキルは**いつもの Edge とは別の専用プロファイル**で起動します。そのため、最初は社内サイトなどに一度ログインし直す必要があるかもしれません（ログインはそのプロファイルに残ります）。

### 5. その Edge が Zscaler を通っているか確かめる
```powershell
skills\browser-session\run.bat open https://ip.zscaler.com
skills\browser-session\run.bat text
```
- 「You are accessing this host via a Zscaler proxy」のように表示されれば、Zscaler 経由です。
- Zscaler のログイン画面が出たら、その画面で一度ログインしてください。

### 結果ごとの次の一手
| 結果 | 次にやること |
| --- | --- |
| 1〜5 がすべて通る | 検索の段階へ進めます（`AGENTS.md` と検索コマンドの追加） |
| 手順 2 で禁止されている | ハーネスからの操作は不可です。情報システム部門への相談が必要です |
| 独自ブラウザの exe だった | `executable` に指定して手順 4 からやり直します。ただし Edge/Chrome 系でないと動きません |
| 起動するが、ログインや Zscaler 認証で止まる | 専用プロファイルで一度手動ログインします |

**会社のルールについて**
ブラウザの自動操作が社内規程で許されているかは、念のため確認しておくと安心です。ポリシーで禁止されていない場合でも、規程は別に決まっていることがあります。

まずは手順 1 と 2 の結果（出てきた exe のパスと、ポリシーの2項目の値）を教えてください。