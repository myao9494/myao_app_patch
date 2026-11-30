"""
稼働日の計算（services/workdays.py）のテスト。
稼働日は土日でも休日でもない日。終了日は「最終日の翌日」（半開区間）。
2024-01-05 は金曜、2024-01-06/07 は土日。
"""
from datetime import date

import pytest

from services import calendar_files, workdays

HOLIDAYS = {date(2024, 1, 8)}  # 月曜の休日


def test_is_workday_skips_weekends_and_holidays():
    assert workdays.is_workday(date(2024, 1, 5), HOLIDAYS)
    assert not workdays.is_workday(date(2024, 1, 6), HOLIDAYS)
    assert not workdays.is_workday(date(2024, 1, 7), HOLIDAYS)
    assert not workdays.is_workday(date(2024, 1, 8), HOLIDAYS)
    assert workdays.is_workday(date(2024, 1, 9), HOLIDAYS)


def test_roll_forward_moves_to_next_workday():
    assert workdays.roll_forward(date(2024, 1, 5), HOLIDAYS) == date(2024, 1, 5)
    assert workdays.roll_forward(date(2024, 1, 6), HOLIDAYS) == date(2024, 1, 9)


def test_end_after_workdays_counts_only_workdays():
    # 金曜から3稼働日: 金・火・水 → 最終日は水曜(10日)、終了日はその翌日
    assert workdays.end_after_workdays(date(2024, 1, 5), 3, HOLIDAYS) == date(2024, 1, 11)
    assert workdays.end_after_workdays(date(2024, 1, 5), 1, HOLIDAYS) == date(2024, 1, 6)


def test_skip_workdays():
    assert workdays.skip_workdays(date(2024, 1, 5), 0, HOLIDAYS) == date(2024, 1, 5)
    assert workdays.skip_workdays(date(2024, 1, 5), 1, HOLIDAYS) == date(2024, 1, 9)
    # 起点が休みなら、まず次の稼働日へ
    assert workdays.skip_workdays(date(2024, 1, 6), 0, HOLIDAYS) == date(2024, 1, 9)


def test_count_workdays():
    assert workdays.count_workdays(date(2024, 1, 5), date(2024, 1, 11), HOLIDAYS) == 3
    assert workdays.count_workdays(date(2024, 1, 6), date(2024, 1, 9), HOLIDAYS) == 0
    assert workdays.count_workdays(date(2024, 1, 11), date(2024, 1, 5), HOLIDAYS) == 0


def test_parse_and_format_dates():
    assert workdays.parse_date("2024-01-05 00:00:00") == date(2024, 1, 5)
    assert workdays.parse_date("2024-01-05") == date(2024, 1, 5)
    assert workdays.format_datetime(date(2024, 1, 5)) == "2024-01-05 00:00:00"
    with pytest.raises(ValueError):
        workdays.parse_date("01/05/2024")


def test_load_holiday_set_reads_the_holiday_file():
    calendar_files.save_holidays(["2024-01-08"])
    assert workdays.load_holiday_set() == HOLIDAYS


def test_roll_forward_gives_up_when_every_day_is_a_holiday():
    every_day = {date.fromordinal(date(2024, 1, 1).toordinal() + offset) for offset in range(workdays.MAX_SEARCH_DAYS + 7)}
    with pytest.raises(ValueError):
        workdays.roll_forward(date(2024, 1, 1), every_day)
