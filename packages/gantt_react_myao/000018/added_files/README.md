# Gantt Chart Application

React + FastAPI + SQLite で構築した、個人用のガントチャートアプリケーション。

[myao9494/gantt_chart_myao](https://github.com/myao9494/gantt_chart_myao)（DHTMLX Gantt + Node.js）をベースに再実装したものです。

## 主な機能

- **ガントチャート**: タスクの階層表示、依存関係（リンク）、進捗、ドラッグでの日程変更・並び替え、Undo/Redo
- **右クリックメニューとキーボードショートカット**: 追加・複製・進捗・色・オーナー・固定などを素早く操作
- **スケジュール**: タスクのバー上に日付付きのメモ（📌）を置く
- **検索・フィルター**: タスク名/ID検索（同義語対応）、プロジェクト、完了、期間、種別、オーナー、固定
- **グリッド編集**: Excel風の表でまとめて編集し、差分を確認してから反映
- **Obsidian連携**: タスクからノートを作成してリンク、VaultへのCSV定期保存
- **CSVインポート/エクスポート**、過去のエクスポートとの差分比較
- **休日・出張日の表示**、ダークモード、印刷モード、PWA

詳しくは [docs/SPECIFICATION.md](docs/SPECIFICATION.md) を参照してください。

## 技術スタック

| 層 | 技術 |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, 自作のガントチャート（`components/CustomGantt/`）, Univer |
| Backend | FastAPI, SQLAlchemy, SQLite |
| Package Manager | npm (Frontend), uv / pip (Backend。版は `backend/uv.lock`、uv の無い Windows は `backend/requirements-lock.txt`) |

## セットアップと起動

前提: Node.js 20以上、Python 3.14（3.14.9）。Mac で [uv](https://docs.astral.sh/uv/) があれば使い、なければ pip で入れます。

バックエンドは常に `backend/.venv` の Python で動きます。起動スクリプトが自動で用意しますが、先に作っておくこともできます:

```bash
./backend/ensure_venv.sh   # macOS
setup_windows.bat          # Windows（uv 不要。pip で backend\requirements-lock.txt を入れる）
```

### 普段使い（ビルドして1つのサーバーで動かす）

```bash
./start_app.sh
```

フロントエンドをビルドし、バックエンドが http://localhost:8000 で配信します。
Windows では `start_app.bat` を使います（コミット済みのビルド結果 `frontend/dist` を配信します。`backend\.venv` が無ければ先に `setup_windows.bat` を実行します）。サーバーは起動した窓の中で動きます（別の窓は開きません。止めるときは窓を閉じるか Ctrl+C）。

### 開発（ホットリロード）

```bash
./start_dev.sh
```

- フロントエンド: http://localhost:5172
- バックエンド: http://localhost:8000（APIドキュメント: http://localhost:8000/docs）

初回起動時に `backend/gantt.db` が自動で作成されます。

### ほかの PC から使う（接続元の制限）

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

### 社内の Redmine（Windows 認証・社内の証明書）

社内の Redmine が Windows 認証（NTLM）で守られていると、API キーだけでは 401 になります。
Windows では `requests-negotiate-sspi` が入っていれば（`setup_windows.bat` が入れます。既に環境がある PC でも、`start_app.bat` / `start_dev.bat` が無いことに気づいて `setup_windows.bat` を実行し直します。pip が PyPI に届く必要があります）、
いまログインしている Windows のアカウントで自動的に認証します。Mac では入らず、今まで通り API キーだけで通信します。
社内の証明書で接続に失敗するときは、「Redmine の設定」の「サーバー証明書を確かめる」を外してください（詳しくは `docs/SPECIFICATION.md` の 5.5）。

### Redmine の設定を環境変数で渡す（excalidraw の WIP ボードと共通）

次の環境変数があれば、「Redmine の設定」で保存した値より優先します（空なら保存した値を使います。変えたらバックエンドを起動し直してください）。
excalidraw の WIP ボードの「API キーを設定」で入れた `REDMINE_API_KEY` も、そのまま使えます。

| 環境変数 | 中身 |
| --- | --- |
| `REDMINE_URL` | Redmine の URL |
| `REDMINE_API_KEY` | API キー（個人設定の「API アクセスキー」） |
| `REDMINE_VERIFY_SSL` | `0` / `false` / `no` / `off` ならサーバー証明書を確かめない |

環境変数から読んでいる項目は、設定の画面では変えられず、DB にも保存しません。

設定の画面で URL を別の Redmine に変えたら、前の API キー（保存したもの・`REDMINE_URL` 無しで渡した `REDMINE_API_KEY`）は新しい URL へ送らず、キーを入れ直すまで使いません。

## ディレクトリ構成

```
gantt_react_myao/
├── frontend/          React アプリケーション（src/ がソース、dist/ がビルド結果）
├── backend/           FastAPI アプリケーション（routers/ がAPI、services/ が処理、tests/ がテスト）
├── docs/
│   └── SPECIFICATION.md   仕様書
└── CLAUDE.md          開発ガイド（テスト、データ保護、コードの場所）
```

## テスト

```bash
cd backend && .venv/bin/python -m pytest
cd frontend && npx vitest run
```

バックエンドのテストは一時DBを使うので、実データ（`backend/gantt.db`）には触れません。
開発時のルールは [CLAUDE.md](CLAUDE.md) を参照してください。

## ライセンス

個人利用を目的としています。
