# セキュリティ設計

本アプリはファイル操作・プログラム実行・ターミナル（シェル）を提供するため、
**利用者がブラウザで開いた別のWebサイトから本アプリを操作されないこと**を重視しています。
ログインはありません。待ち受けは開けたまま（ほかの PC から Tailscale で使うため）、使える相手を絞ります。

実装: `backend/app/security.py`（中身は `backend/app/access_control.py`。gantt・excalidraw・Local-fulltext-search と同じファイル）、
テスト: `backend/tests/test_security.py`・`backend/tests/test_access_control.py`

## 0. 接続元の制限（ほかの PC から使う）

待ち受けはほかの PC にも開いていますが、使える相手を絞っています（`access_control.py`。gantt・excalidraw・file_manager・Local-fulltext-search で同じ書き方）。

- 既定で使えるのは、この PC（`127.0.0.1`・`::1`）と Tailscale（`100.64.0.0/10`・`fd7a:115c:a1e0::/48`）からだけです。家の LAN の IP（`192.168.…`）などからは 403 になります。この PC 自身の IP（自分の PC から自分の LAN の IP で開いたとき）は設定にかかわらず使えます。
- ブラウザの URL のホスト名は、`localhost`・IP アドレス・`*.ts.net`（Tailscale の MagicDNS）・この PC のホスト名が使えます
- 変えるときは、リポジトリの直下の `access.example.json` を `access.local.json` という名前でコピーして書き換えます（Git に入れません。書き換えると次のリクエストから効き、再起動は要りません。書き方を間違えると既定に戻り、ログに理由が出ます）

```json
{
  "allowedClients": ["127.0.0.1", "::1", "100.64.0.0/10", "fd7a:115c:a1e0::/48", "192.168.1.0/24"],
  "extraHosts": ["mac-mini"],
  "extraOrigins": []
}
```

- `allowedClients`: 使ってよい接続元の IP・範囲（書いたもので既定を置き換えます。空にはできません）
- `extraHosts`: ブラウザの URL に使うほかのホスト名（例: Tailscale の短い名前が PC のホスト名と違うとき）
- `extraOrigins`: ほかの画面から書き込みさせるときのオリジン（例: `app://obsidian.md`）

前からの環境変数 `FILE_MANAGER_ALLOWED_ORIGINS`・`FILE_MANAGER_ALLOWED_HOSTS` も、`extraOrigins`・`extraHosts` に足して効きます
（`FILE_MANAGER_ALLOWED_HOSTS=*` で Host の検証を止めることはできなくなりました）。

## 1. Origin 検証（CSRF / WebSocket 乗っ取り対策）

書き込み系メソッド（POST / PUT / PATCH / DELETE）と WebSocket（ターミナル）が対象です。
ブラウザが付ける `Origin` ヘッダーが次のいずれかでなければ 403（WebSocket はコード 1008 で切断）にします。

- 同一オリジン（`Origin` のホスト:ポートが `Host` ヘッダーと一致）
- ホストが `localhost`・`allowedClients` の中の IP（既定はこの PC と Tailscale）・`*.ts.net`・この PC のホスト名（任意のポート）
- `access.local.json` の `extraOrigins` と、環境変数 `FILE_MANAGER_ALLOWED_ORIGINS`（カンマ区切り）に列挙したオリジン

`Origin` ヘッダーのないリクエスト（curl・スクリプトなどブラウザ以外）は接続元の IP で絞ります（0.）。

**追加が必要な例**: LAN の IP アドレスで開いた Quick アプリから Tailscale 名のサーバーを呼ぶ場合
```env
FILE_MANAGER_ALLOWED_ORIGINS=http://192.168.1.20:8001
```

## 2. Host 検証（DNS リバインディング対策）

すべてのリクエストが対象です。`Host` ヘッダーが次のいずれかでなければ 403 にします。

- `localhost`、IP アドレス（LAN・Tailscale の IP を含む）
- `*.ts.net`（Tailscale MagicDNS）
- この PC のホスト名（`hostname` / FQDN / `hostname.local`）
- `access.local.json` の `extraHosts` と、環境変数 `FILE_MANAGER_ALLOWED_HOSTS`（カンマ区切り）

社内 DNS 名でアクセスする場合は `FILE_MANAGER_ALLOWED_HOSTS=fileserver.corp.example` のように追加します。

## 3. CORS

1. の Origin 検証で許可するオリジンにだけ CORS ヘッダーを返します（全許可はしません）。
本体・Quick アプリは同一オリジン（ポート 8001）から配信されるため CORS は不要です。

## 3.5 危険な操作のトークン

許可した相手でも、次の操作には起動ごとに変わるトークンが要ります（無い・違うときは 403、WebSocket は 1008 で切断）。

- ターミナル（`WS /api/terminal/ws?token=`。ブラウザの WebSocket はヘッダーを付けられないのでクエリ）
- プログラムの実行（`POST /api/open/execute`）、OS の既定アプリで開く（`POST /api/open/default`・`/api/open/smart`・`/api/open-path`・`/api/fullpath/open`）

トークンは `GET /api/session` で受け取り（同じオリジンの画面と、Origin の無いリクエストにだけ返す）、`X-Session-Token` ヘッダーで送ります。
画面（`frontend/src/utils/sessionToken.ts`）は同じオリジンの `/api/` への書き込みすべてに付け、403 なら取り直して1回だけ送り直します。

**リンクで開く（`GET /api/fullpath`・`GET /api/open-path`）は、どこから来たリンクかで分けます**。フォルダ・内蔵のビューア・エディタ・専用アプリの http の URL（Excalidraw など）は
今までどおりそこへ移します。OS のアプリを起動するもの（既定のアプリ・Obsidian・VS Code など）は:

- 自分のアプリ・ブックマーク・ほかのアプリからのリンクなら、そのまま開きます（`app/security.py` の `opened_from_trusted_page`）。
  ブラウザが付ける `Sec-Fetch-Site` が `none`（ブックマーク・アドレスバー・Obsidian などほかのアプリから。ページからは偽れない）・
  `same-origin`・`same-site`（localhost の別のポートの gantt・Excalidraw など）のとき、または `Referer` のオリジンが
  接続元の許可リスト（localhost・許可した IP・`*.ts.net` など。1. と同じ `access.local.json`）に入っているとき
- それ以外（知らないサイトからのリンク、どこから来たか分からないとき）は「開く」ボタンのある確かめるページを返します。
  押すとトークンを受け取って `POST /api/fullpath/open`（または `POST /api/open-path`）で開きます

## 4. パス

- API は絶対パスをそのまま受け付けます（ファイルマネージャーとしてPC内の任意の場所を扱うため）。
- 相対パスはベースディレクトリ（`FILE_MANAGER_BASE_DIR`）基準で解決し、`..` でベースの外へ出るものは 403 にします。
- 静的配信（`/` と `/quick/`）は配信フォルダの外のファイルを返しません。
- ZIP 解凍は展開先の外へ書き込むエントリ（Zip Slip）を拒否します。
- アップロードは `..`・絶対パス・ドライブ指定を含む相対パスを拒否します。
- Excalidraw の代替 SVG に埋め込むファイル名はエスケープします。

## 5. 待ち受けアドレス

- `./start.sh` と `start_windows_prod.bat` は `0.0.0.0`（全インターフェース）で待ち受けます。
  同じネットワーク上の端末からアクセスできるため、会社の LAN などでは利用範囲に注意してください。
- `./start_dev.sh` は `127.0.0.1` で待ち受けます。
