"""
WIP ボードを始めるときの下書き（設定のない図面で、設定画面に入れる値を Redmine から読む）

読むだけで、Redmine には書かない。API キーは各 PC の環境変数 REDMINE_API_KEY（このファイルでは扱わない）。
"""
from .redmine_client import RedmineClient, RedmineError

PAGE_SIZE = 100


def _all_pages(client: RedmineClient, path: str, key: str) -> list[dict]:
    """offset をたどって一覧をすべて読む"""
    items: list[dict] = []
    offset = 0
    while True:
        data = client.get(path, {"limit": PAGE_SIZE, "offset": offset})
        page = data.get(key, [])
        items.extend(page)
        offset += len(page)
        if not page or offset >= int(data.get("total_count", offset)):
            return items


def _last_first(user: dict) -> str:
    """姓 名 の順の名前（接続の結果と段の名前はこの並びにそろえる）"""
    return " ".join(part for part in (user.get("lastname"), user.get("firstname")) if part) or user.get("login", "")


def probe(client: RedmineClient) -> dict:
    """API キーの持ち主・見えるプロジェクト・ステータス名・トラッカー"""
    user = client.get("/users/current.json")["user"]
    projects = _all_pages(client, "/projects.json", "projects")
    statuses = client.get("/issue_statuses.json").get("issue_statuses", [])
    try:
        trackers = client.get("/trackers.json").get("trackers", [])
    except RedmineError:
        trackers = []  # 読めなくても接続はできる（登録は Redmine の既定のトラッカーになる）
    return {
        "me": {"id": user.get("id"), "login": user.get("login"), "name": _last_first(user)},
        "projects": [{"identifier": p["identifier"], "name": p.get("name", p["identifier"])} for p in projects],
        "statuses": [s["name"] for s in statuses],
        "trackers": [{"id": t["id"], "name": t.get("name", str(t["id"]))} for t in trackers],
    }


def _swap_two_words(name: str) -> str:
    words = name.split(" ")
    return f"{words[1]} {words[0]}" if len(words) == 2 and all(words) else name


def _in_last_first_order(client: RedmineClient, members: dict[int, dict]) -> dict[int, dict]:
    """メンバー一覧の名前は Redmine の表示形式の並び。API キーの持ち主の名前で「名 姓」と分かれば、2 語の名前を入れ替える。
    分からないとき（持ち主がメンバーにいない・読めない）はそのまま"""
    try:
        me = client.get("/users/current.json")["user"]
    except (RedmineError, KeyError):
        return members
    first, last = me.get("firstname"), me.get("lastname")
    shown = (members.get(me.get("id")) or {}).get("name")
    if not first or not last or first == last or shown != f"{first} {last}":
        return members
    return {uid: {**m, "name": _swap_two_words(m["name"])} for uid, m in members.items()}


def list_members(client: RedmineClient, projects: list[str]) -> list[dict]:
    """選んだプロジェクトのメンバー（人だけ。グループは除く。重ねない。最初に出た順。名前は 姓 名 の順）"""
    members: dict[int, dict] = {}
    for project in projects:
        for membership in _all_pages(client, f"/projects/{project}/memberships.json", "memberships"):
            user = membership.get("user")
            if user and user["id"] not in members:
                members[user["id"]] = {"id": user["id"], "name": user.get("name", str(user["id"]))}
    return list(_in_last_first_order(client, members).values())
