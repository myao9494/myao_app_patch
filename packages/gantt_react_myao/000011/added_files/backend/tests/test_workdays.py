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


# --- 土日も稼働日にする（家で使うとき） ---

def test_holiday_set_can_count_weekends_as_workdays():
    home = workdays.HolidaySet(HOLIDAYS, weekends_off=False)
    assert workdays.is_workday(date(2024, 1, 6), home)
    assert workdays.is_workday(date(2024, 1, 7), home)
    assert not workdays.is_workday(date(2024, 1, 8), home)  # 休日は休みのまま
    # 金曜から3稼働日: 金・土・日 → 終了日は月曜
    assert workdays.end_after_workdays(date(2024, 1, 5), 3, home) == date(2024, 1, 8)
    assert workdays.count_workdays(date(2024, 1, 5), date(2024, 1, 10), home) == 4


def test_workday_settings_api_saves_per_database(client):
    assert client.get("/api/workday-settings").json() == {"weekends_off": True}

    response = client.put("/api/workday-settings", json={"weekends_off": False})

    assert response.status_code == 200
    assert response.json() == {"weekends_off": False}
    assert client.get("/api/workday-settings").json() == {"weekends_off": False}


def test_weekend_setting_changes_how_new_steps_are_scheduled(client):
    calendar_files.save_holidays([])
    row = client.post(
        "/api/tasks",
        json={"text": "家の用事", "start_date": "2024-01-05 00:00:00", "end_date": "2024-01-06 00:00:00", "parent": 0},
    ).json()
    client.put("/api/workday-settings", json={"weekends_off": False})

    response = client.post(f"/api/process-rows/{row['id']}/steps", json={"text": "片付け", "duration": 3})

    assert response.status_code == 200, response.text
    step = next(task for task in response.json()["tasks"] if task["text"] == "片付け")
    # 金・土・日の3日（土日を休みにしていると、金・月・火になる）
    assert (step["start_date"][:10], step["end_date"][:10]) == ("2024-01-05", "2024-01-08")
