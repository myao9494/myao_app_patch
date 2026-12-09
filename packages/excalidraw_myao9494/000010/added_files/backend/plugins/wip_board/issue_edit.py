"""
「タスクの編集」画面（付箋の右クリック → タスクの編集）のチケットの読み書き

- 読む: 1 件のチケットの編集できる項目（題名・開始日・期日・担当者・ステータス・進捗率・説明）と、選べるステータス。
  Redmine 5 以降は include=allowed_statuses でワークフローが許すステータスだけを返すので、それを使う
  （返さない古い Redmine では、すべてのステータス）
- 書く: 変えた項目だけを PUT する。画面を開いた後にほかの人が変えていたら（updated_on が違う）上書きしない。
  書いた後に読み直し、Redmine が黙って無視した項目（ワークフロー・割り当てられない担当者・ステータスで決まる進捗率など）を
  warning で返す。返すチケットは読み直した実際の値（付箋はこれにそろえる）

通信は RedmineClient（Windows では Windows 認証（NTLM）をいっしょに送る。redmine_client.py）だけを使う。
"""
import datetime as dt
import re

from pydantic import BaseModel

from .issues import normalize_issue
from .redmine_client import RedmineClient, RedmineError

_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class EditInputError(ValueError):
    """書く前に分かる入力の誤り（メッセージはそのまま画面に出す）"""


class EditConflictError(Exception):
    """画面を開いた後に Redmine でほかの人が変えた"""


class IssueChanges(BaseModel):
    """変える項目だけを送る（startDate / dueDate / assigneeId の null は「なし」にする）"""

    subject: str | None = None
    startDate: str | None = None
    dueDate: str | None = None
    assigneeId: int | None = None
    statusId: int | None = None
    doneRatio: int | None = None
    description: str | None = None


def normalize_detail(raw: dict, client: RedmineClient, high_priorities: frozenset[int] = frozenset()) -> dict:
    """ボードの形（normalize_issue）に、編集画面だけで使う項目を足す。"""
    return {
        **normalize_issue(raw, client, high_priorities),
        "doneRatio": raw.get("done_ratio") or 0,
        "description": raw.get("description") or "",
    }


def _statuses(client: RedmineClient, raw: dict) -> tuple[list[dict], bool]:
    allowed = raw.get("allowed_statuses")
    if isinstance(allowed, list) and allowed:
        found = [{"id": s["id"], "name": s["name"]} for s in allowed]
        current = raw.get("status") or {}
        if current.get("id") is not None and all(s["id"] != current["id"] for s in found):
            found.insert(0, {"id": current["id"], "name": current.get("name", "")})
        return found, True
    every = client.get("/issue_statuses.json").get("issue_statuses", [])
    return [{"id": s["id"], "name": s["name"]} for s in every], False


def read_issue(client: RedmineClient, issue_id: int, high_priorities: frozenset[int]) -> dict:
    """編集画面に出すチケットと、選べるステータス。"""
    raw = client.get(f"/issues/{issue_id}.json", {"include": "allowed_statuses"})["issue"]
    statuses, limited = _statuses(client, raw)
    return {"issue": normalize_detail(raw, client, high_priorities), "statuses": statuses, "statusesLimited": limited}


def _check_date(value: str | None, label: str) -> None:
    if value is None:
        return
    try:
        if not _DATE.match(value):
            raise ValueError
        dt.date.fromisoformat(value)
    except ValueError as exc:
        raise EditInputError(f"{label}「{value}」を日付として読めません（YYYY-MM-DD）") from exc


def build_payload(changes: IssueChanges, current: dict) -> dict:
    """送られた項目だけの PUT の中身。書く前に分かる誤りは EditInputError。"""
    sent = changes.model_fields_set
    issue: dict = {}
    if "subject" in sent:
        subject = (changes.subject or "").strip()
        if not subject:
            raise EditInputError("題名を入れてください")
        issue["subject"] = subject
    if "startDate" in sent:
        _check_date(changes.startDate, "開始日")
        issue["start_date"] = changes.startDate or ""
    if "dueDate" in sent:
        _check_date(changes.dueDate, "期日")
        issue["due_date"] = changes.dueDate or ""
    start = changes.startDate if "startDate" in sent else current.get("start_date")
    due = changes.dueDate if "dueDate" in sent else current.get("due_date")
    if start and due and due < start:
        raise EditInputError(f"期日（{due}）が開始日（{start}）より前です")
    if "assigneeId" in sent:
        issue["assigned_to_id"] = changes.assigneeId if changes.assigneeId is not None else ""
    if "statusId" in sent and changes.statusId is not None:
        issue["status_id"] = changes.statusId
    if "doneRatio" in sent and changes.doneRatio is not None:
        if not 0 <= changes.doneRatio <= 100:
            raise EditInputError("進捗率は 0〜100 で入れてください")
        issue["done_ratio"] = changes.doneRatio
    if "description" in sent:
        issue["description"] = changes.description or ""
    return issue


def _ignored(payload: dict, actual: dict) -> list[str]:
    """書いたのに変わらなかった項目（Redmine は許されない変更をエラーにせず黙って無視する）。"""
    problems = []
    if "status_id" in payload and (actual.get("status") or {}).get("id") != payload["status_id"]:
        problems.append(f"ステータスを変えられませんでした（ワークフローで許されていない可能性があります。今は「{(actual.get('status') or {}).get('name', '')}」）")
    if "assigned_to_id" in payload:
        wanted = payload["assigned_to_id"] or None
        if (actual.get("assigned_to") or {}).get("id") != wanted:
            problems.append("担当者を変えられませんでした（割り当てられない人の可能性があります）")
    if "start_date" in payload and (actual.get("start_date") or None) != (payload["start_date"] or None):
        problems.append(f"開始日を変えられませんでした（今は {actual.get('start_date') or 'なし'}）")
    if "due_date" in payload and (actual.get("due_date") or None) != (payload["due_date"] or None):
        problems.append(f"期日を変えられませんでした（今は {actual.get('due_date') or 'なし'}）")
    if "done_ratio" in payload and (actual.get("done_ratio") or 0) != payload["done_ratio"]:
        problems.append(f"進捗率を変えられませんでした（ステータスで決まる設定の可能性があります。今は {actual.get('done_ratio') or 0}%）")
    if "subject" in payload and actual.get("subject") != payload["subject"]:
        problems.append("題名を変えられませんでした")
    return problems


def update_issue(
    client: RedmineClient,
    issue_id: int,
    updated_on: str | None,
    changes: IssueChanges,
    high_priorities: frozenset[int],
) -> dict:
    """変えた項目だけを書き、読み直したチケットと、反映されなかった項目の説明（warning）を返す。"""
    current = client.get(f"/issues/{issue_id}.json")["issue"]
    if updated_on and current.get("updated_on") and current["updated_on"] != updated_on:
        raise EditConflictError(
            f"画面を開いた後に、Redmine で #{issue_id} が変更されました。上書きしないよう保存をやめました。閉じて開き直してください"
        )
    payload = build_payload(changes, current)
    if not payload:
        return {"issue": normalize_detail(current, client, high_priorities), "warning": None}
    client.put(f"/issues/{issue_id}.json", {"issue": payload})
    try:
        actual = client.get(f"/issues/{issue_id}.json")["issue"]
        problems = _ignored(payload, actual)
    except (RedmineError, KeyError):
        # 書けたが読み直せない。確かめずに書く前の値で返す（付箋は次の同期で Redmine の実際の値にそろう）
        actual, problems = current, []
    return {"issue": normalize_detail(actual, client, high_priorities), "warning": "、".join(problems) or None}
