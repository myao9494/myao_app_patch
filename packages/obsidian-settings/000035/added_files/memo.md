

set REDMINE_API_KEY=（Redmine の個人設定 → API アクセスキー）
backend\.venv\Scripts\python.exe -m backend.wip_board.site_check --drawing \\server\share\チーム.excalidraw

```
"""
会社で 1 回動かす確認スクリプト（WIP ボードが、この PC・この共有フォルダ・この Redmine で使えるか）

結果は画面に出し、同じ内容をテキストファイル（既定は今のフォルダの wip_site_check_日時.txt）にも保存する。
NG が 0 件なら使える。NG・注意の行に、何が足りないかと直し方を書く。API キーの値は表示しない。

    # Windows（コマンドプロンプト。このプロジェクトのフォルダで）
    set REDMINE_API_KEY=（Redmine の個人設定 → API アクセスキー）
    backend\\.venv\\Scripts\\python.exe -m backend.wip_board.site_check --drawing \\\\server\\share\\チーム.excalidraw

    # Redmine に書き込んで確かめる（テスト用のチケットを 2 枚作り、最後に消す。消せなければ番号を表示する）
    backend\\.venv\\Scripts\\python.exe -m backend.wip_board.site_check --drawing \\\\server\\share\\チーム.excalidraw --write

--drawing は WIP ボードにする図面のパス（隣に <図面名>.wip.json を置いておく。図面のファイルはなくてもよい）。

確かめること:
1. 環境: Python の版、環境変数 REDMINE_API_KEY、プロキシの環境変数
2. 設定ファイル: 図面の隣の .wip.json が読めて、形が正しいか
3. Redmine の読み取り: API キー、列のステータス名、人がプロジェクトのメンバーか、トラッカー・カスタムフィールド、
   未完了のチケットをすべて取れるか、チケットをまとめて問い合わせられるか、アプリの取り込みの処理
4. 共有フォルダ: 書き込めるか、二重登録を防ぐロックが同時に 1 つしか取れないか、ファイルの置き換え・古いロックの片付け
5. 書き込み（--write のときだけ）: アプリの登録・書き戻しの処理で、登録（担当者あり・なし）・二重登録の防止・担当者の変更・
   担当者を外す・各列のステータス・注記・件名・Done を本物の Redmine に対して確かめる
"""
import argparse
import datetime
import multiprocessing
import os
import platform
import shutil
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import HTTPException

from . import router
from .config import ConfigError, WipConfig, config_path_for, load_config
from .issues import fetch_issues_by_ids
from .redmine_client import API_KEY_ENV, RedmineClient, RedmineError, api_key_from_env
from .registry import (
    RegistryLockTimeout, STALE_LOCK_SECONDS, load_registry, lock_path, registry_lock, registry_path, save_registry,
)

COLUMN_LABELS = {"todo": "ToDo", "wip": "WIP", "pending": "ペンディング", "done": "Done"}
LOCK_PROBE_NAME = "wip-site-check-lock.excalidraw"  # 本物の登録の記録に触れないよう、確認専用の名前を使う


@dataclass
class Report:
    entries: list[tuple[str, str]] = field(default_factory=list)

    def section(self, title: str) -> None:
        self.entries.append(("section", title))

    def ok(self, text: str) -> None:
        self.entries.append(("ok", text))

    def ng(self, text: str) -> None:
        self.entries.append(("ng", text))

    def warn(self, text: str) -> None:
        self.entries.append(("warn", text))

    def info(self, text: str) -> None:
        self.entries.append(("info", text))

    @property
    def ng_count(self) -> int:
        return sum(1 for level, _ in self.entries if level == "ng")

    @property
    def warn_count(self) -> int:
        return sum(1 for level, _ in self.entries if level == "warn")

    def lines(self) -> list[str]:
        prefix = {"ok": "[OK] ", "ng": "[NG] ", "warn": "[注意] ", "info": "     "}
        out: list[str] = []
        for level, text in self.entries:
            out.append(f"\n■ {text}" if level == "section" else prefix[level] + text)
        return out


def _detail(exc: Exception) -> str:
    return str(exc.detail) if isinstance(exc, HTTPException) else str(exc)


def _hide_password(url: str) -> str:
    parts = urlsplit(url)
    if parts.password:
        return url.replace(f":{parts.password}@", ":****@")
    return url


# ---------------------------------------------------------------- 1. 環境

def check_environment(report: Report) -> bool:
    report.section("1. 環境")
    report.info(f"Python {platform.python_version()}（{platform.system()} {platform.release()}）、実行場所 {sys.executable}")
    if sys.version_info < (3, 12):
        report.warn("Python が古いです。backend\\.venv の Python（3.14）で動かしてください")
    api_key = api_key_from_env()
    if api_key:
        report.ok(f"環境変数 {API_KEY_ENV} があります（{len(api_key)} 文字。値は表示しません）")
    else:
        report.ng(f"環境変数 {API_KEY_ENV} がありません。Redmine の個人設定 → API アクセスキーを、"
                  f"`set {API_KEY_ENV}=...`（この窓だけ）か `setx {API_KEY_ENV} \"...\"`（次に開く窓から）で設定してください")
    proxies = {name: os.environ.get(name) for name in ("HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy")}
    used = {k: _hide_password(v) for k, v in proxies.items() if v}
    report.info("プロキシの環境変数: " + (", ".join(f"{k}={v}" for k, v in used.items()) or "なし（直接つなぐ）"))
    return api_key is not None


# ---------------------------------------------------------------- 2. 設定ファイル

def check_config(report: Report, drawing: Path) -> WipConfig | None:
    report.section("2. 設定ファイル")
    path = config_path_for(drawing)
    try:
        config = load_config(drawing)
    except ConfigError as exc:
        report.ng(str(exc))
        return None
    if config is None:
        report.ng(f"設定ファイルが見つかりません: {path}（docs/wip-board.md の例をもとに置いてください）")
        return None
    report.ok(f"設定ファイルを読めました: {path}")
    report.info(f"Redmine: {config.redmine.url}、取り込むプロジェクト: {', '.join(config.redmine.projects)}")
    report.info("人: " + "、".join(f"{m.name}（Redmine のユーザー ID {m.redmineUserId}、WIP 上限 {m.wipLimit}）" for m in config.members))
    if urlsplit(config.redmine.url).scheme not in ("http", "https"):
        report.ng(f"Redmine の URL が http:// か https:// で始まっていません: {config.redmine.url}")
    return config


# ---------------------------------------------------------------- 3. Redmine の読み取り

def check_redmine_read(report: Report, drawing: Path, config: WipConfig) -> tuple[RedmineClient | None, list[int]]:
    report.section("3. Redmine の読み取り（何も書き込みません）")
    try:
        client = router.make_client(config)
        user = client.get("/users/current.json")["user"]
    except (HTTPException, RedmineError, KeyError) as exc:
        report.ng(f"接続と API キー: {_detail(exc)}")
        return None, []
    is_admin = bool(user.get("admin"))
    report.ok(f"接続と API キー: {user.get('login')}（ユーザー ID {user.get('id')}{'、管理者' if is_admin else ''}）")

    try:
        statuses = client.get("/issue_statuses.json").get("issue_statuses", [])
        names = {s["name"]: s for s in statuses}
        for key, name in config.columns.items():
            label = COLUMN_LABELS.get(key, key)
            if name in names:
                report.ok(f"ステータス「{name}」（{label} の列）が Redmine にあります")
            else:
                report.ng(f"ステータス「{name}」（{label} の列）が Redmine にありません。あるのは: {', '.join(names)}。設定の columns を直してください")
        done = names.get(config.columns.get("done", ""))
        if done is not None and not done.get("is_closed"):
            report.warn(f"Done の列のステータス「{done['name']}」は完了扱いではありません（Done の付箋は取り込みません。片付けた付箋は戻りません）")
    except RedmineError as exc:
        report.ng(f"ステータスの一覧を読めません: {exc}")

    sample_ids: list[int] = []
    for project in config.redmine.projects:
        try:
            data = client.get(f"/projects/{project}.json", {"include": "trackers,issue_custom_fields"})["project"]
        except (RedmineError, KeyError) as exc:
            report.ng(f"プロジェクト {project}: {_detail(exc)}")
            continue
        report.ok(f"プロジェクト {project}（ID {data.get('id')}: {data.get('name')}）を読めました")
        tracker_ids = {t["id"] for t in data.get("trackers", [])}
        if config.redmine.trackerId is not None:
            if config.redmine.trackerId in tracker_ids:
                report.ok(f"トラッカー ID {config.redmine.trackerId} はプロジェクト {project} で使えます")
            else:
                report.ng(f"トラッカー ID {config.redmine.trackerId} はプロジェクト {project} にありません（あるのは: "
                          + ", ".join(f"{t['id']}: {t['name']}" for t in data.get("trackers", [])) + "）")
        field_ids = {str(f["id"]) for f in data.get("issue_custom_fields", [])}
        for field_id in config.redmine.customFields:
            if field_id in field_ids:
                report.ok(f"カスタムフィールド ID {field_id} はプロジェクト {project} にあります")
            else:
                report.ng(f"カスタムフィールド ID {field_id}（設定の customFields）はプロジェクト {project} にありません")
        try:
            memberships = client.get(f"/projects/{project}/memberships.json", {"limit": 100}).get("memberships", [])
            member_ids = {m["user"]["id"] for m in memberships if "user" in m}
            for member in config.members:
                if member.redmineUserId is None:
                    report.warn(f"{member.name} の Redmine のユーザー ID が設定にありません（その人の段のタスクは登録できません）")
                elif member.redmineUserId in member_ids:
                    report.ok(f"{member.name}（ユーザー ID {member.redmineUserId}）はプロジェクト {project} のメンバーです")
                else:
                    report.ng(f"{member.name}（ユーザー ID {member.redmineUserId}）はプロジェクト {project} のメンバーではありません"
                              "（担当者にできません。グループ経由のメンバーなら、--write で実際に確かめてください）")
        except RedmineError as exc:
            report.warn(f"プロジェクト {project} のメンバーを読めません: {exc}")
        try:
            total = int(client.get("/issues.json", {"project_id": project, "status_id": "open", "limit": 1}).get("total_count", 0))
            got = list(client.iter_open_issues(project))
            if len(got) >= total:
                report.ok(f"プロジェクト {project} の未完了のチケット {total} 件をすべて取れました（ページをたどる取り方）")
            else:
                report.ng(f"プロジェクト {project} の未完了のチケットが {total} 件のうち {len(got)} 件しか取れません")
            sample_ids += [issue["id"] for issue in got[:3]]
        except RedmineError as exc:
            report.ng(f"プロジェクト {project} のチケットを読めません: {exc}")

    if is_admin:
        try:
            fields = client.get("/custom_fields.json").get("custom_fields", [])
            missing = [f for f in fields if f.get("customized_type") == "issue" and f.get("is_required")
                       and str(f["id"]) not in config.redmine.customFields]
            if missing:
                report.ng("必須のカスタムフィールドに既定値がありません（ボードから登録できません）: "
                          + ", ".join(f"ID {f['id']}: {f['name']}" for f in missing) + "。設定の customFields に「ID=値」を書いてください")
            else:
                report.ok("必須のカスタムフィールドは、すべて設定に既定値があります（またはありません）")
        except RedmineError as exc:
            report.warn(f"カスタムフィールドの一覧を読めません: {exc}")
    else:
        report.warn("必須のカスタムフィールドは管理者のキーでないと分かりません。--write で実際に登録して確かめてください")

    sample_ids = sorted(set(sample_ids))[:3]
    if len(sample_ids) >= 2:
        try:
            got_ids = sorted(issue["id"] for issue in client.issues_by_ids(sample_ids))
            if got_ids == sample_ids:
                report.ok(f"チケットをまとめて問い合わせられます（issue_id={','.join(map(str, sample_ids))}）")
            else:
                report.ng(f"チケットをまとめて問い合わせ（issue_id={','.join(map(str, sample_ids))}）が効きません。"
                          f"返ってきた ID: {got_ids}（Redmine が古い可能性があります）")
        except RedmineError as exc:
            report.ng(f"チケットをまとめて問い合わせられません: {exc}")
    else:
        report.warn("未完了のチケットが 2 件未満なので、まとめての問い合わせは確かめていません（--write で確かめられます）")

    try:
        result = router.pull(router.PullRequest(filepath=str(drawing), boardIds=sample_ids))
        report.ok(f"アプリの取り込みの処理が動きます（ボードに載せる候補 {len(result['issues'])} 件、"
                  f"ボード上のチケットとして {len(result['boardIssues'])} 件）")
    except HTTPException as exc:
        report.ng(f"アプリの取り込みの処理が失敗しました: {_detail(exc)}")
    return client, sample_ids


# ---------------------------------------------------------------- 4. 共有フォルダ

def _hold_lock(drawing: str, hold: float) -> bool:
    """別のプロセスでロックを取りに行き、取れたら hold 秒持つ（ロックの取り合いを確かめる）"""
    try:
        with registry_lock(Path(drawing), timeout=0.5):
            time.sleep(hold)
            return True
    except RegistryLockTimeout:
        return False


def check_shared_folder(report: Report, drawing: Path) -> None:
    report.section("4. 共有フォルダ（図面のフォルダ）")
    folder = drawing.parent
    probe = folder / LOCK_PROBE_NAME
    try:
        test_file = folder / f".wip-site-check-{os.getpid()}.tmp"
        test_file.write_text("確認", encoding="utf-8")
        test_file.unlink()
        report.ok(f"図面のフォルダに書き込めます: {folder}")
    except OSError as exc:
        report.ng(f"図面のフォルダに書き込めません: {folder}（{exc}）")
        return
    try:
        context = multiprocessing.get_context("spawn")
        with context.Pool(2) as pool:
            results = pool.starmap(_hold_lock, [(str(probe), 2.0), (str(probe), 2.0)])
        if sorted(results) == [False, True]:
            report.ok("二重登録を防ぐロック: 2 つのプロセスが同時に取りに行っても、取れたのは 1 つだけでした")
        else:
            report.ng(f"二重登録を防ぐロックが効いていません（同時に取れた数: {results.count(True)}）。"
                      "このフォルダでは、2 人が同時に同期すると同じタスクが二重に登録されるおそれがあります")
    except Exception as exc:  # noqa: BLE001  確認できなかったことを報告する
        report.warn(f"ロックの取り合いを確かめられませんでした: {exc}")
    try:
        save_registry(probe, {"site-check": 1})
        save_registry(probe, {"site-check": 2})
        if load_registry(probe) == {"site-check": 2}:
            report.ok("登録の記録の書き込みと置き換えができます")
        else:
            report.ng("登録の記録を置き換えられません")
        lock = lock_path(probe)
        lock.write_text("old", encoding="utf-8")
        old = time.time() - STALE_LOCK_SECONDS - 60
        os.utime(lock, (old, old))
        with registry_lock(probe, timeout=1.0):
            pass
        report.ok("落ちた PC が残した古いロックを片付けられます（更新日時を変えられます）")
    except (OSError, RegistryLockTimeout) as exc:
        report.ng(f"登録の記録・ロックのファイルを扱えません: {exc}")
    finally:
        registry_path(probe).unlink(missing_ok=True)
        lock_path(probe).unlink(missing_ok=True)


# ---------------------------------------------------------------- 5. 書き込み

def check_redmine_write(report: Report, drawing: Path, config: WipConfig, client: RedmineClient, project: str | None) -> None:
    report.section("5. Redmine への書き込み（アプリと同じ処理で、テスト用のチケットを作って最後に消す）")
    project = project or config.redmine.defaultProject or config.redmine.projects[0]
    assignable = [m for m in config.members if m.redmineUserId is not None]
    if not assignable:
        report.ng("Redmine のユーザー ID がある人が設定にいないので、書き込みを確かめられません")
        return
    first, second = assignable[0], assignable[1] if len(assignable) > 1 else assignable[0]
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    work = drawing.parent / f".wip-site-check-{stamp}"
    work.mkdir()
    check_drawing = work / "site-check.excalidraw"
    shutil.copy(config_path_for(drawing), config_path_for(check_drawing))
    subject = f"[WIP ボード接続テスト] 削除してかまいません {stamp}"
    created: list[int] = []
    columns = config.columns

    def current(issue_id: int) -> dict | None:
        found = fetch_issues_by_ids(client, [issue_id])
        return found[0] if found else None

    def create(element_id: str, assignee: int | None, status: str | None) -> dict:
        item = router.CreateItem(elementId=element_id, subject=subject, project=project, assigneeId=assignee, statusName=status)
        return router.create(router.CreateRequest(filepath=str(check_drawing), items=[item]))["results"][0]

    def push(issue_id: int, **changes) -> dict:
        update = router.PushUpdate(id=issue_id, **changes)
        return router.push(router.PushRequest(filepath=str(check_drawing), updates=[update]))["results"][0]

    try:
        report.info(f"プロジェクト {project} に「{subject}」を作ります")
        result = create("site-check-a", first.redmineUserId, columns.get("todo"))
        if not result["ok"]:
            report.ng(f"担当者ありで登録できません: {result['error']}（必須のカスタムフィールドなら、設定の customFields に既定値を書く）")
            return
        a = result["issue"]["id"]
        created.append(a)
        report.ok(f"担当者ありで登録できました（#{a}、{first.name}の担当、ステータス「{result['issue'].get('statusName')}」）")

        again = create("site-check-a", first.redmineUserId, columns.get("todo"))
        if again["ok"] and again["existed"] and again["issue"]["id"] == a:
            report.ok("同じ付箋をもう一度登録しても、新しいチケットはできません（二重登録の防止）")
        else:
            report.ng(f"同じ付箋の二度目の登録で、新しいチケットができました: {again}")
            if again.get("issue"):
                created.append(again["issue"]["id"])

        unassigned = create("site-check-b", None, None)
        if unassigned["ok"]:
            created.append(unassigned["issue"]["id"])
            report.ok(f"担当者なしで登録できました（#{unassigned['issue']['id']}、共通の領域に置いたタスクの登録）")
        else:
            report.ng(f"担当者なしで登録できません: {unassigned['error']}")

        def step(label: str, changes: dict, expect) -> None:
            outcome = push(a, **changes)
            if not outcome["ok"]:
                report.ng(f"{label}: Redmine に受け付けてもらえません（{outcome['error']}）")
                return
            now = current(a)
            if now is not None and expect(now):
                report.ok(f"{label}: できました")
            else:
                report.ng(f"{label}: 受け付けられましたが、Redmine の値が変わっていません（今の値: {now}）")

        step(f"担当者を替える（{first.name} → {second.name}）", {"assigneeId": second.redmineUserId},
             lambda now: now["assigneeId"] == second.redmineUserId)
        step("担当者を外す（共通の領域へ移したとき）", {"assigneeId": None}, lambda now: now["assigneeId"] is None)
        for key in ("wip", "pending"):
            name = columns.get(key)
            if name:
                step(f"ステータス「{name}」に変える（{COLUMN_LABELS[key]} の列へ移したとき）", {"statusName": name},
                     lambda now, n=name: now["statusName"] == n)
        note = f"待ち: 接続テストの注記 {stamp}"
        outcome = push(a, notes=note)
        if outcome["ok"]:
            journals = client.get(f"/issues/{a}.json", {"include": "journals"})["issue"].get("journals", [])
            if any(j.get("notes") == note for j in journals):
                report.ok("注記（ペンディングの待ちの理由）を足せました。注記が残っています")
            else:
                report.ng("注記を送りましたが、チケットの履歴に残っていません")
        else:
            report.ng(f"注記を足せません: {outcome['error']}")
        step("件名を変える", {"subject": subject + "（件名を変更）"}, lambda now: now["subject"].endswith("（件名を変更）"))
        done = columns.get("done")
        if done:
            step(f"ステータス「{done}」に変える（Done の列へ移したとき）", {"statusName": done}, lambda now: now["statusName"] == done)
        board = router.pull(router.PullRequest(filepath=str(check_drawing), boardIds=created))
        if sorted(i["id"] for i in board["boardIssues"]) == sorted(created):
            report.ok("アプリの取り込みで、完了したものも含めてボード上のチケットとして読めます")
        else:
            report.ng(f"ボード上のチケットとして読めないものがあります（読めた ID: {[i['id'] for i in board['boardIssues']]}）")
    except (HTTPException, RedmineError) as exc:
        report.ng(f"書き込みの確認の途中で失敗しました: {_detail(exc)}")
    finally:
        _clean_up(report, client, created, work)


def _clean_up(report: Report, client: RedmineClient, created: list[int], work: Path) -> None:
    deleted, left = [], []
    for issue_id in created:
        try:
            client.delete(f"/issues/{issue_id}.json")
            deleted.append(issue_id)
        except RedmineError as exc:
            left.append((issue_id, str(exc)))
    if deleted:
        report.ok("テスト用のチケットを消しました（" + "、".join(f"#{i}" for i in deleted) + "）")
    for issue_id, reason in left:
        report.warn(f"テスト用のチケット #{issue_id} を消せませんでした（{reason}）。Redmine で手で消してください")
    shutil.rmtree(work, ignore_errors=True)


# ---------------------------------------------------------------- まとめ

def run_site_check(drawing: Path, *, write: bool, project: str | None = None) -> Report:
    report = Report()
    report.info(f"WIP ボードの確認 {datetime.datetime.now():%Y-%m-%d %H:%M}、図面: {drawing}")
    has_key = check_environment(report)
    config = check_config(report, drawing)
    client = None
    if config and has_key:
        client, _ = check_redmine_read(report, drawing, config)
    check_shared_folder(report, drawing)
    if not write:
        report.section("5. Redmine への書き込み")
        report.info("書き込みの確認は飛ばしました（--write を付けると、テスト用のチケットを作って確かめ、最後に消します）")
    elif config and client:
        check_redmine_write(report, drawing, config, client, project)
    report.section("まとめ")
    if report.ng_count == 0:
        report.ok(f"NG はありません（注意 {report.warn_count} 件）。この環境で WIP ボードを使えます"
                  + ("" if write else "。登録・書き戻しまで確かめるには --write を付けて動かしてください"))
    else:
        report.ng(f"NG が {report.ng_count} 件あります（注意 {report.warn_count} 件）。上の [NG] の行を直すか、このファイルを報告してください")
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="WIP ボードが、この PC・共有フォルダ・Redmine で使えるかを確かめる")
    parser.add_argument("--drawing", required=True, help="WIP ボードにする図面のパス（隣に <図面名>.wip.json を置く）")
    parser.add_argument("--write", action="store_true", help="Redmine にテスト用のチケットを作って、登録・書き戻しまで確かめる（最後に消す）")
    parser.add_argument("--project", help="--write でテスト用のチケットを作るプロジェクト（既定は設定の defaultProject）")
    parser.add_argument("--yes", action="store_true", help="--write の確認を飛ばす")
    parser.add_argument("--report", help="結果を保存するファイル（既定は今のフォルダの wip_site_check_日時.txt）")
    args = parser.parse_args(argv)

    write = args.write
    if write and not args.yes:
        answer = input("Redmine にテスト用のチケットを 2 枚作り、担当者・ステータス・注記・件名を変えてから消します。"
                       "よろしいですか？（yes と入力）: ")
        if answer.strip().lower() != "yes":
            print("書き込みの確認はやめて、読み取りだけ確かめます")
            write = False

    report = run_site_check(Path(args.drawing), write=write, project=args.project)
    text = "\n".join(report.lines()).lstrip("\n") + "\n"
    print(text)
    out = Path(args.report or f"wip_site_check_{datetime.datetime.now():%Y%m%d_%H%M%S}.txt")
    out.write_text(text, encoding="utf-8")
    print(f"結果を保存しました: {out.resolve()}")
    return 0 if report.ng_count == 0 else 1


if __name__ == "__main__":
    sys.exit(main())

```