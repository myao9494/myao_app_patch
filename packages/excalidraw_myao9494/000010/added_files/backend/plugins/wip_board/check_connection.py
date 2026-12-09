"""
Redmine の接続確認（読み取りだけ。Redmine には何も書き込まない）

会社の PC で 1 回実行して、WIP ボードが使えるか・設定に書く値（ユーザー ID・ステータス名など）を確かめる。

    # Windows（コマンドプロンプト）
    set REDMINE_API_KEY=（個人設定の API アクセスキー）
    backend\\.venv\\Scripts\\python.exe -m backend.plugins.wip_board.check_connection --url http://redmine.example --project team

    # 社内の証明書で HTTPS に失敗するなら、証明書を確かめない（Windows 認証（NTLM）は requests-negotiate-sspi があれば自動で送る）
    set REDMINE_VERIFY_SSL=0

    # 設定ファイル（図面の隣の .wip.json）があれば、URL とプロジェクトはそこから読める
    backend\\.venv\\Scripts\\python.exe -m backend.plugins.wip_board.check_connection --config \\\\server\\share\\チーム.wip.json
"""
import argparse
import json
import sys
from pathlib import Path

from .redmine_client import API_KEY_ENV, RedmineClient, RedmineError, api_key_from_env


def _user_name(user: dict) -> str:
    full = f"{user.get('lastname', '')} {user.get('firstname', '')}".strip()
    return f"{user.get('login', '')}（{full}）" if full else str(user.get("login", ""))


def _check_project(client: RedmineClient, project: str, lines: list[str]) -> None:
    try:
        data = client.get(f"/projects/{project}.json", {"include": "trackers,issue_custom_fields"})["project"]
    except RedmineError as exc:
        lines.append(f"[NG] プロジェクト {project}: {exc}")
        return
    lines.append(f"[OK] プロジェクト {project}（ID {data.get('id')}: {data.get('name')}）")
    trackers = ", ".join(f"{t['id']}: {t['name']}" for t in data.get("trackers", []))
    lines.append(f"     使えるトラッカー: {trackers or '（なし）'}")
    fields = ", ".join(f"{f['id']}: {f['name']}" for f in data.get("issue_custom_fields", []))
    lines.append(f"     チケットのカスタムフィールド: {fields or '（なし）'}")
    try:
        members = client.get(f"/projects/{project}/memberships.json", {"limit": 100}).get("memberships", [])
        users = ", ".join(f"{m['user']['id']}: {m['user']['name']}" for m in members if "user" in m)
        lines.append(f"     メンバー（設定の redmineUserId に書く ID）: {users or '（なし）'}")
    except RedmineError as exc:
        lines.append(f"     メンバーを読めません: {exc}")
    try:
        total = client.get("/issues.json", {"project_id": project, "status_id": "open", "limit": 1}).get("total_count", 0)
        lines.append(f"     未完了のチケット {total} 件")
    except RedmineError as exc:
        lines.append(f"     チケットを読めません: {exc}")


def run_checks(client: RedmineClient, projects: list[str]) -> list[str]:
    """確認結果を 1 行ずつ返す。"""
    lines: list[str] = []
    try:
        user = client.get("/users/current.json")["user"]
    except (RedmineError, KeyError) as exc:
        lines.append(f"[NG] 接続と API キー: {exc}")
        return lines
    is_admin = bool(user.get("admin"))
    lines.append(f"[OK] 接続と API キー: {_user_name(user)}、ユーザー ID {user.get('id')}{'、管理者' if is_admin else ''}")

    try:
        statuses = client.get("/issue_statuses.json").get("issue_statuses", [])
        lines.append("[OK] ステータス（設定の columns に書く名前）: " + ", ".join(
            f"{s['id']}: {s['name']}{'（完了扱い）' if s.get('is_closed') else ''}" for s in statuses))
    except RedmineError as exc:
        lines.append(f"[NG] ステータス: {exc}")
    try:
        trackers = client.get("/trackers.json").get("trackers", [])
        lines.append("[OK] トラッカー（設定の trackerId に書く ID）: " + ", ".join(f"{t['id']}: {t['name']}" for t in trackers))
    except RedmineError as exc:
        lines.append(f"[NG] トラッカー: {exc}")

    for project in projects:
        _check_project(client, project, lines)

    if is_admin:
        try:
            fields = client.get("/custom_fields.json").get("custom_fields", [])
            required = [f for f in fields if f.get("customized_type") == "issue" and f.get("is_required")]
            lines.append("[OK] チケット作成で必須のカスタムフィールド: " + (
                ", ".join(f"必須: {f['id']}: {f['name']}" for f in required) or "なし"))
        except RedmineError as exc:
            lines.append(f"[NG] カスタムフィールド: {exc}")
    else:
        lines.append("[--] 必須のカスタムフィールドは管理者でないと API で分かりません。"
                     "Redmine の新しいチケット画面で * の付いた独自の項目を確認してください（あれば設定の customFields に既定値を書きます）")
    return lines


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="WIP ボード用に Redmine への接続を確かめる（読み取りだけ）")
    parser.add_argument("--config", help="図面の隣の .wip.json（URL とプロジェクトをここから読む）")
    parser.add_argument("--url", help="Redmine の URL（例: http://redmine.example）")
    parser.add_argument("--project", action="append", default=[], help="プロジェクトの識別子（複数指定可）")
    args = parser.parse_args(argv)

    url, projects = args.url, list(args.project)
    if args.config:
        raw = json.loads(Path(args.config).read_text(encoding="utf-8"))
        url = url or raw.get("redmine", {}).get("url")
        redmine = raw.get("redmine", {})
        projects = projects or [*redmine.get("projects", []), *redmine.get("subProjects", [])]
    if not url:
        parser.error("--url か --config を指定してください")
    api_key = api_key_from_env()
    if not api_key:
        print(f"[NG] 環境変数 {API_KEY_ENV} が設定されていません（Redmine の個人設定 → API アクセスキー）")
        return 1

    lines = run_checks(RedmineClient(url, api_key), projects)
    print("\n".join(lines))
    return 1 if any(line.startswith("[NG]") for line in lines) else 0


if __name__ == "__main__":
    sys.exit(main())
