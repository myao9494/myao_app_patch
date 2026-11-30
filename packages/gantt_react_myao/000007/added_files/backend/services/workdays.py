"""
稼働日の計算。

稼働日は、土日でも休日（backend/data/holidays.txt）でもない日。出張日は稼働日に含める。
タスクの終了日は「最終日の翌日」で保存しているので、期間は [開始日, 終了日) の半開区間で扱う。
"""
from datetime import date, datetime, timedelta
from typing import Iterable

from services import calendar_files

# 休日の書き間違いなどで稼働日が見つからないとき、無限に探し続けないための上限（約10年）
MAX_SEARCH_DAYS = 3660
ONE_DAY = timedelta(days=1)


def load_holiday_set() -> set[date]:
    """休日ファイルの休日を date の集合で返す。"""
    holidays, _ = calendar_files.load_holidays()
    return to_date_set(holidays)


def to_date_set(values: Iterable[str]) -> set[date]:
    return {parse_date(value) for value in values}


def parse_date(value: str) -> date:
    """'YYYY-MM-DD' または 'YYYY-MM-DD HH:mm:ss' を date にする。"""
    return datetime.strptime(value.strip()[:10], "%Y-%m-%d").date()


def format_datetime(value: date) -> str:
    """タスクの日付の形（'YYYY-MM-DD 00:00:00'）にする。"""
    return f"{value.isoformat()} 00:00:00"


def is_workday(value: date, holidays: set[date]) -> bool:
    return value.weekday() < 5 and value not in holidays


def roll_forward(value: date, holidays: set[date]) -> date:
    """value が稼働日ならそのまま、休みなら次の稼働日を返す。"""
    current = value
    for _ in range(MAX_SEARCH_DAYS):
        if is_workday(current, holidays):
            return current
        current += ONE_DAY
    raise ValueError("稼働日が見つかりません（休日の設定を確認してください）")


def skip_workdays(value: date, count: int, holidays: set[date]) -> date:
    """value（から始まる稼働日）を起点に、稼働日を count 日飛ばした先の稼働日を返す。"""
    current = roll_forward(value, holidays)
    for _ in range(count):
        current = roll_forward(current + ONE_DAY, holidays)
    return current


def end_after_workdays(start: date, workdays: int, holidays: set[date]) -> date:
    """start（稼働日）から稼働日を workdays 日使ったときの終了日（最終日の翌日）を返す。"""
    last = skip_workdays(start, max(1, workdays) - 1, holidays)
    return last + ONE_DAY


def count_workdays(start: date, end: date, holidays: set[date]) -> int:
    """[start, end) に含まれる稼働日の数（end が start 以前なら 0）。"""
    count = 0
    current = start
    while current < end:
        if is_workday(current, holidays):
            count += 1
        current += ONE_DAY
    return count
