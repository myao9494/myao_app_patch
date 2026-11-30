# 自作ガントチャート版への切り替え手順

`feat/custom-gantt` ブランチ（自作のガントチャート）を `main` に入れ、普段使いのアプリを切り替えるときの手順。自作前との違いは [CUSTOM_GANTT_COMPARISON.md](CUSTOM_GANTT_COMPARISON.md)。

## 切り替えると起きること

- 起動したときに、データベースを自動で移行する（1回目だけ。2回目以降は何も変えない）。
  - テーブルを足す: `task_occurrences`・`grid_occurrences`・`owners`・`task_templates`・`id_counters`・`trash_entries`
  - `links` / `grid_links` に `label` 列を足す
  - 親のあるタスクごとに、親子の関係（`task_occurrences`）を作る
  - オーナーの既定の4つ（自分・待・サイン取・他）を入れる
- タスクの数・中身は変わらない。2026-11-30 に本番DBのコピーで試した結果: タスク 162件はそのまま、親子の関係を 148件作成、種別も変化なし。
- **移行したDBを自作前の版で開くのは避ける**（自作前の版は新しいテーブルと工程行を知らない）。戻すときは、下の手順で退避したDBに戻す。
- Python のパッケージ・起動スクリプト（`start_app.*`・`setup_windows.bat`）は変わっていない。Windows でも pull して起動するだけでよい。

## Mac（このPC）

1. 動いているアプリ（`./start_app.sh`、ポート 8000）を止める。
2. データベースを退避する:
   ```bash
   cp backend/gantt.db backend/gantt.db.before-custom-gantt
   ```
3. `main` にマージする（`/Users/mine/000_work/app/gantt_react_myao` で）:
   ```bash
   git merge feat/custom-gantt
   ```
4. `./start_app.sh` で起動する。起動したときに移行が走る。
5. ブラウザーで開き、一度 `Cmd + Shift + R` で読み込み直す（古い画面がキャッシュに残っていることがあるため）。
6. 下の「確かめること」を見る。

## 会社の Windows PC

1. 動いているアプリを止める。
2. `backend\gantt.db` を別名でコピーして退避する（例: `gantt.db.before-custom-gantt`）。
3. `git pull` する。`frontend/dist` もコミットしてあるので、ビルドは要らない。
4. `start_app.bat` で起動する。起動したときに移行が走る。
5. ブラウザーで開き、`Ctrl + Shift + R` で読み込み直す。
6. 下の「確かめること」を見る。

## 確かめること

- [ ] タスクの数と、プロジェクトの下の並びが前と同じ
- [ ] タスクのバーをドラッグして動かし、`Ctrl + Z` で戻せる
- [ ] タスクを1つ削除し、`Ctrl + Z` かハンバーガーメニューの「ゴミ箱」から戻せる
- [ ] 編集画面・期間設定・スケジュール（📌）の入力で、日本語入力の確定の Enter で閉じない
- [ ] グリッド画面が開き、反映できる
- [ ] CSV の書き出しと、Obsidian への CSV 保存ができる
- [ ] 工程と Obsidian のタスクリストの同期（仕様書 5.4）: Vault の `.obsidian/plugins/gantt-sync/` に Gantt Sync プラグインがあり、Obsidian の設定で有効になっている。工程行のノートでチェックを入れると、ガントの工程が完了になる
- [ ] ほかのアプリ（ハーネスなど）からエコシステム API が今までどおり読める

## うまくいかないとき（元に戻す）

1. アプリを止める。
2. 退避したDBに戻す:
   ```bash
   cp backend/gantt.db.before-custom-gantt backend/gantt.db
   ```
3. コードをマージの前に戻す（Mac）:
   ```bash
   git reset --hard ORIG_HEAD
   ```
   `ORIG_HEAD` はマージの直前を指す。マージのあとに別の pull やマージをしていたら、`git log` でマージの前のコミット（`b5428be` など）を確かめてから、そのコミットを指定する。Windows は、Mac で戻した `main` を pull する。
4. 起動し直す。

切り替えてから戻すまでの間に入れたデータは、退避したDBには入っていない。戻す前に CSV を書き出しておけば、中身を見て入れ直せる。
