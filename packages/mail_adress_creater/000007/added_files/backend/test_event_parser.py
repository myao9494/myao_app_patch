"""自然文の予定解析（event_parser）のテスト。"""
from __future__ import annotations

import unittest
from typing import Any
from datetime import datetime
from zoneinfo import ZoneInfo

from backend.event_parser import parse_event_text


class EventParserTest(unittest.TestCase):
    def test_prefers_explicit_date_over_subject_keywords(self) -> None:
        base = datetime(2026, 7, 14, 9, 0, tzinfo=ZoneInfo("Asia/Tokyo"))

        event = parse_event_text(
            "2026年7月14日 15:00〜17:00 今日から始めるxxx( 7/17)", base
        )

        self.assertEqual(event.start.isoformat(timespec="minutes"), "2026-07-14T15:00+09:00")
        self.assertEqual(event.end.isoformat(timespec="minutes"), "2026-07-14T17:00+09:00")
        self.assertEqual(event.subject, "今日から始めるxxx( 7/17)")
        self.assertFalse(event.all_day)

    def test_extracts_weekday_time_range(self) -> None:
        base = datetime(2026, 5, 18, 9, 0, tzinfo=ZoneInfo("Asia/Tokyo"))

        event = parse_event_text("今週の水曜日 １５：００から１６：３０ 調整会議", base)

        self.assertEqual(event.start.isoformat(timespec="minutes"), "2026-05-20T15:00+09:00")
        self.assertEqual(event.end.isoformat(timespec="minutes"), "2026-05-20T16:30+09:00")
        self.assertEqual(event.duration_minutes, 90)
        self.assertEqual(event.subject, "調整会議")
        self.assertFalse(event.all_day)

    def test_extracts_spaces_around_colon(self) -> None:
        base = datetime(2026, 5, 18, 9, 0, tzinfo=ZoneInfo("Asia/Tokyo"))

        event = parse_event_text("2026年 5 月 28 日 (木)  15 : 00 〜 16 : 00 会議 @ aa", base)

        self.assertEqual(event.start.isoformat(timespec="minutes"), "2026-05-28T15:00+09:00")
        self.assertEqual(event.end.isoformat(timespec="minutes"), "2026-05-28T16:00+09:00")
        self.assertEqual(event.duration_minutes, 60)
        self.assertEqual(event.subject, "会議")
        self.assertEqual(event.location, "aa")
        self.assertFalse(event.all_day)

    def test_comprehensive_patterns(self) -> None:
        base = datetime(2026, 5, 18, 9, 0, tzinfo=ZoneInfo("Asia/Tokyo"))

        cases: list[dict[str, Any]] = [
            {
                "input": "5 / 28 15:00-16:00 会議",
                "start": "2026-05-28T15:00+09:00",
                "end": "2026-05-28T16:00+09:00",
                "duration": 60,
                "subject": "会議",
                "location": "",
                "all_day": False,
            },
            {
                "input": "2026.5.28 15:00 会議",
                "start": "2026-05-28T15:00+09:00",
                "end": "2026-05-28T16:00+09:00",
                "duration": 60,
                "subject": "会議",
                "location": "",
                "all_day": False,
            },
            {
                "input": "２０２６年５月２８日 １５：００から１６：００ 会議",
                "start": "2026-05-28T15:00+09:00",
                "end": "2026-05-28T16:00+09:00",
                "duration": 60,
                "subject": "会議",
                "location": "",
                "all_day": False,
            },
            {
                "input": "5/28木 15:00 会議",
                "start": "2026-05-28T15:00+09:00",
                "end": "2026-05-28T16:00+09:00",
                "duration": 60,
                "subject": "会議",
                "location": "",
                "all_day": False,
            },
            {
                "input": "来週木曜日 15:00 会議",
                "start": "2026-05-28T15:00+09:00",
                "end": "2026-05-28T16:00+09:00",
                "duration": 60,
                "subject": "会議",
                "location": "",
                "all_day": False,
            },
            {
                "input": "あした 15:00 定例",
                "start": "2026-05-19T15:00+09:00",
                "end": "2026-05-19T16:00+09:00",
                "duration": 60,
                "subject": "定例",
                "location": "",
                "all_day": False,
            },
            {
                "input": "5/28 １５　：　３０ 会議",
                "start": "2026-05-28T15:30+09:00",
                "end": "2026-05-28T16:30+09:00",
                "duration": 60,
                "subject": "会議",
                "location": "",
                "all_day": False,
            },
            {
                "input": "5/28 15時30分 会議",
                "start": "2026-05-28T15:30+09:00",
                "end": "2026-05-28T16:30+09:00",
                "duration": 60,
                "subject": "会議",
                "location": "",
                "all_day": False,
            },
            {
                "input": "5/28 15時半 会議",
                "start": "2026-05-28T15:30+09:00",
                "end": "2026-05-28T16:30+09:00",
                "duration": 60,
                "subject": "会議",
                "location": "",
                "all_day": False,
            },
            {
                "input": "5/28 15 時 30 分 会議",
                "start": "2026-05-28T15:30+09:00",
                "end": "2026-05-28T16:30+09:00",
                "duration": 60,
                "subject": "会議",
                "location": "",
                "all_day": False,
            },
            {
                "input": "5/28 午後 3:00 会議",
                "start": "2026-05-28T15:00+09:00",
                "end": "2026-05-28T16:00+09:00",
                "duration": 60,
                "subject": "会議",
                "location": "",
                "all_day": False,
            },
            {
                "input": "5/28 夕方 5 時 会議",
                "start": "2026-05-28T17:00+09:00",
                "end": "2026-05-28T18:00+09:00",
                "duration": 60,
                "subject": "会議",
                "location": "",
                "all_day": False,
            },
            {
                "input": "5/28 夜 8:30 会議",
                "start": "2026-05-28T20:30+09:00",
                "end": "2026-05-28T21:30+09:00",
                "duration": 60,
                "subject": "会議",
                "location": "",
                "all_day": False,
            },
            {
                "input": "5/28 正午 会議",
                "start": "2026-05-28T12:00+09:00",
                "end": "2026-05-28T13:00+09:00",
                "duration": 60,
                "subject": "会議",
                "location": "",
                "all_day": False,
            },
            {
                "input": "5/28 15:00 会議 @ 会議室A",
                "start": "2026-05-28T15:00+09:00",
                "end": "2026-05-28T16:00+09:00",
                "duration": 60,
                "subject": "会議",
                "location": "会議室A",
                "all_day": False,
            },
            {
                "input": "5/28 15:00 於 会議室B 会議",
                "start": "2026-05-28T15:00+09:00",
                "end": "2026-05-28T16:00+09:00",
                "duration": 60,
                "subject": "会議",
                "location": "会議室B",
                "all_day": False,
            },
            {
                "input": "5/28 15:00 会議 会場： オンライン",
                "start": "2026-05-28T15:00+09:00",
                "end": "2026-05-28T16:00+09:00",
                "duration": 60,
                "subject": "会議",
                "location": "オンライン",
                "all_day": False,
            },
            {
                "input": "5/28 15:00 【定例】進捗確認会議 @ 会議室1",
                "start": "2026-05-28T15:00+09:00",
                "end": "2026-05-28T16:00+09:00",
                "duration": 60,
                "subject": "【定例】進捗確認会議",
                "location": "会議室1",
                "all_day": False,
            },
        ]

        for i, c in enumerate(cases):
            with self.subTest(i=i, text=c["input"]):
                event = parse_event_text(c["input"], base)
                self.assertEqual(event.start.isoformat(timespec="minutes"), c["start"])
                self.assertEqual(event.end.isoformat(timespec="minutes"), c["end"])
                self.assertEqual(event.duration_minutes, c["duration"])
                self.assertEqual(event.subject, c["subject"])
                self.assertEqual(event.location, c["location"])
                self.assertEqual(event.all_day, c["all_day"])

    def test_extracts_slash_date_hyphen_time_range(self) -> None:
        base = datetime(2026, 5, 18, 9, 0, tzinfo=ZoneInfo("Asia/Tokyo"))

        event = parse_event_text("5/20 14:00ー15:00 会議", base)

        self.assertEqual(event.start.isoformat(timespec="minutes"), "2026-05-20T14:00+09:00")
        self.assertEqual(event.end.isoformat(timespec="minutes"), "2026-05-20T15:00+09:00")
        self.assertEqual(event.duration_minutes, 60)
        self.assertEqual(event.subject, "会議")
        self.assertFalse(event.all_day)

    def test_supports_various_time_range_delimiters(self) -> None:
        base = datetime(2026, 5, 18, 9, 0, tzinfo=ZoneInfo("Asia/Tokyo"))

        patterns = [
            "13:00-15:00 会議",
            "13:00 - 15:00 会議",
            "13:00ー15:00 会議",
            "13:00 ー 15:00 会議",
            "13:00―15:00 会議",
            "13:00 ― 15:00 会議",
            "13:00to15:00 会議",
            "13:00 to 15:00 会議",
            "13:00TO15:00 会議",
            "13:00 TO 15:00 会議",
            "13:00To15:00 会議",
            "13:00 To 15:00 会議",
            "13:00～15:00 会議",
            "13:00 ～ 15:00 会議",
            "13:00〜15:00 会議",
            "13:00 〜 15:00 会議",
            "１３：００－１５：００ 会議",
            "１３：００ー１５：００ 会議",
            "１３：００―１５：００ 会議",
            "１３：００ｔｏ１５：００ 会議",
            "１３：００ ＴＯ １５：００ 会議",
            "１３：００～１５：００ 会議",
            "13時ー15時 会議",
            "13時―15時 会議",
            "13時to15時 会議",
            "13時 TO 15時 会議",
            "13時～15時 会議",
            "13時-15時 会議",
            "13:00　to　15:00 会議",
            "13:00　ー　15:00 会議",
            "13:00　～　15:00 会議",
            "午後1:00-午後3:00 会議",
            "午後1:00to午後3:00 会議",
            "午後1:00ー午後3:00 会議",
            "午後1:00～午後3:00 会議",
            "午後1:00 - 3:00 会議",
            "午後1:00 to 3:00 会議",
            "午後1:00 ー 3:00 会議",
            "午後1:00 ～ 3:00 会議",
        ]

        for text in patterns:
            with self.subTest(text=text):
                event = parse_event_text(text, base)
                self.assertEqual(event.start.isoformat(timespec="minutes"), "2026-05-18T13:00+09:00")
                self.assertEqual(event.end.isoformat(timespec="minutes"), "2026-05-18T15:00+09:00")
                self.assertEqual(event.duration_minutes, 120)
                self.assertEqual(event.subject, "会議")
                self.assertFalse(event.all_day)

        date_patterns = [
            "5/20 13:00-15:00 会議",
            "5/20 13:00ー15:00 会議",
            "5/20 13:00―15:00 会議",
            "5/20 13:00to15:00 会議",
            "5/20 13:00 TO 15:00 会議",
            "5/20 13:00～15:00 会議",
            "5/20 13:00〜15:00 会議",
        ]
        for text in date_patterns:
            with self.subTest(text=text):
                event = parse_event_text(text, base)
                self.assertEqual(event.start.isoformat(timespec="minutes"), "2026-05-20T13:00+09:00")
                self.assertEqual(event.end.isoformat(timespec="minutes"), "2026-05-20T15:00+09:00")
                self.assertEqual(event.duration_minutes, 120)
                self.assertEqual(event.subject, "会議")
                self.assertFalse(event.all_day)

    def test_preserves_katakana_chouon_in_subject(self) -> None:
        base = datetime(2026, 5, 18, 9, 0, tzinfo=ZoneInfo("Asia/Tokyo"))
        cases = [
            ("13:00-15:00 セミナー", "セミナー"),
            ("13:00to15:00 ユーザーミーティング", "ユーザーミーティング"),
            ("13:00ー15:00 リーダー会議", "リーダー会議"),
        ]
        for text, expected_subject in cases:
            with self.subTest(text=text):
                event = parse_event_text(text, base)
                self.assertEqual(event.subject, expected_subject)
                self.assertEqual(event.start.isoformat(timespec="minutes"), "2026-05-18T13:00+09:00")
                self.assertEqual(event.end.isoformat(timespec="minutes"), "2026-05-18T15:00+09:00")

    def test_uses_one_hour_for_start_time_only(self) -> None:
        base = datetime(2026, 5, 18, 9, 0, tzinfo=ZoneInfo("Asia/Tokyo"))

        event = parse_event_text("5/20 14:00 会議", base)

        self.assertEqual(event.start.isoformat(timespec="minutes"), "2026-05-20T14:00+09:00")
        self.assertEqual(event.end.isoformat(timespec="minutes"), "2026-05-20T15:00+09:00")
        self.assertEqual(event.duration_minutes, 60)
        self.assertFalse(event.all_day)

    def test_treats_date_only_input_as_all_day(self) -> None:
        base = datetime(2026, 5, 18, 9, 0, tzinfo=ZoneInfo("Asia/Tokyo"))

        event = parse_event_text("明日、東京出張", base)

        self.assertEqual(event.start.isoformat(timespec="minutes"), "2026-05-19T00:00+09:00")
        self.assertEqual(event.duration_minutes, 1440)
        self.assertEqual(event.subject, "東京出張")
        self.assertEqual(event.location, "東京")
        self.assertTrue(event.all_day)

    def test_does_not_treat_room_number_as_time(self) -> None:
        base = datetime(2026, 5, 18, 9, 0, tzinfo=ZoneInfo("Asia/Tokyo"))

        event = parse_event_text("明日 第2会議室で定例", base)

        self.assertEqual(event.start.isoformat(timespec="minutes"), "2026-05-19T00:00+09:00")
        self.assertEqual(event.subject, "第2会議室で定例")
        self.assertTrue(event.all_day)

    def assert_events(self, cases: list[tuple[str, str, str, str]]) -> None:
        """(入力, 開始, 終了, 件名) を、2026-05-18（月）9:00 に入力したものとして確かめる。"""
        base = datetime(2026, 5, 18, 9, 0, tzinfo=ZoneInfo("Asia/Tokyo"))
        for text, start, end, subject in cases:
            with self.subTest(text=text):
                event = parse_event_text(text, base)
                actual = (f"{event.start:%m/%d %H:%M}", f"{event.end:%m/%d %H:%M}", event.subject)
                self.assertEqual(actual, (start, end, subject))

    def test_reads_duration_after_start_time(self) -> None:
        self.assert_events([
            ("明日15時から1時間 定例会議", "05/19 15:00", "05/19 16:00", "定例会議"),
            ("明日15時から30分 打合せ", "05/19 15:00", "05/19 15:30", "打合せ"),
            ("明日15時から20分 打合せ", "05/19 15:00", "05/19 15:20", "打合せ"),
            ("明日15時から1時間半の会議", "05/19 15:00", "05/19 16:30", "会議"),
            ("明日15時から1時間30分 会議", "05/19 15:00", "05/19 16:30", "会議"),
            ("明日15時から1.5時間 会議", "05/19 15:00", "05/19 16:30", "会議"),
            ("明日 15:00 90分 会議", "05/19 15:00", "05/19 16:30", "会議"),
            ("明日15時30分から45分間 面談", "05/19 15:30", "05/19 16:15", "面談"),
            ("明日15時から2時間ほど打合せ", "05/19 15:00", "05/19 17:00", "打合せ"),
        ])

    def test_keeps_words_that_only_look_like_duration(self) -> None:
        self.assert_events([
            ("明日 1時間の会議", "05/19 00:00", "05/20 00:00", "1時間の会議"),
            ("明日 15:00 30分前集合の遠足", "05/19 15:00", "05/19 16:00", "30分前集合の遠足"),
            ("明日 10:00 2時間目の授業参観", "05/19 10:00", "05/19 11:00", "2時間目の授業参観"),
            ("明日 9時 10分前集合", "05/19 09:00", "05/19 10:00", "10分前集合"),
        ])

    def test_reads_day_without_month(self) -> None:
        self.assert_events([
            ("28日 13時から14時 打合せ", "05/28 13:00", "05/28 14:00", "打合せ"),
            ("28日(木) 13時 打合せ", "05/28 13:00", "05/28 14:00", "打合せ"),
            ("28日の会議", "05/28 00:00", "05/29 00:00", "会議"),
            ("会議 28日 13時から", "05/28 13:00", "05/28 14:00", "会議"),
            ("定例会議 28日", "05/28 00:00", "05/29 00:00", "定例会議"),
            ("28日 13時 今日の振り返り", "05/28 13:00", "05/28 14:00", "今日の振り返り"),
            # 今日より前の日は翌月、その月に無い日はある月まで進める
            ("5日 10時 会議", "06/05 10:00", "06/05 11:00", "会議"),
            ("来月5日 10時 会議", "06/05 10:00", "06/05 11:00", "会議"),
            ("再来月の5日 10時 会議", "07/05 10:00", "07/05 11:00", "会議"),
        ])
        june = datetime(2026, 6, 10, 9, 0, tzinfo=ZoneInfo("Asia/Tokyo"))
        self.assertEqual(parse_event_text("31日 会議", june).start.date().isoformat(), "2026-07-31")
        with self.assertRaises(ValueError) as context:
            parse_event_text("来月31日 会議", datetime(2026, 5, 18, 9, 0, tzinfo=ZoneInfo("Asia/Tokyo")))
        self.assertIn("日付が正しくありません", str(context.exception))

    def test_keeps_words_that_only_look_like_day(self) -> None:
        self.assert_events([
            ("明日 2日間の研修", "05/19 00:00", "05/20 00:00", "2日間の研修"),
            ("15:00 28日締め切りの件", "05/18 15:00", "05/18 16:00", "28日締め切りの件"),
            ("15:00 28日の精算の相談", "05/18 15:00", "05/18 16:00", "28日の精算の相談"),
            ("3日後 10時 会議", "05/21 10:00", "05/21 11:00", "会議"),
        ])

    def test_hour_range_is_not_a_month_and_day(self) -> None:
        self.assert_events([
            ("10-12時 会議", "05/18 10:00", "05/18 12:00", "会議"),
            ("13-15時 会議", "05/18 13:00", "05/18 15:00", "会議"),
            ("9-10:30 朝会", "05/18 09:00", "05/18 10:30", "朝会"),
            ("15:05-15:30 朝会", "05/18 15:05", "05/18 15:30", "朝会"),
        ])

    def test_subject_keeps_characters_that_look_like_weekday_or_particle(self) -> None:
        self.assert_events([
            ("5/28 金型検査", "05/28 00:00", "05/29 00:00", "金型検査"),
            ("5/28 日本酒の会", "05/28 00:00", "05/29 00:00", "日本酒の会"),
            ("5/28月次報告 15:00", "05/28 15:00", "05/28 16:00", "月次報告"),
            ("5/28 15:00 はじめての会議", "05/28 15:00", "05/28 16:00", "はじめての会議"),
            ("5/28 15:00 がん検診", "05/28 15:00", "05/28 16:00", "がん検診"),
            ("明日 10時 からあげ会", "05/19 10:00", "05/19 11:00", "からあげ会"),
        ])

    def test_removes_particles_attached_to_date_and_time(self) -> None:
        self.assert_events([
            ("今日の17時から 飲み会", "05/18 17:00", "05/18 18:00", "飲み会"),
            ("明日 13時から14時まで会議", "05/19 13:00", "05/19 14:00", "会議"),
            ("明日 13時から14時までの会議", "05/19 13:00", "05/19 14:00", "会議"),
            ("明日の15時からの会議", "05/19 15:00", "05/19 16:00", "会議"),
            ("明日 14:00 から会議", "05/19 14:00", "05/19 15:00", "会議"),
            ("会議 明日の15時から", "05/19 15:00", "05/19 16:00", "会議"),
            ("15時〜 会議", "05/18 15:00", "05/18 16:00", "会議"),
            ("5/28: 定例会議 10時", "05/28 10:00", "05/28 11:00", "定例会議"),
        ])

    def test_all_day_word_is_not_part_of_the_subject(self) -> None:
        self.assert_events([
            ("明日 終日 研修", "05/19 00:00", "05/20 00:00", "研修"),
            ("明日終日研修", "05/19 00:00", "05/20 00:00", "研修"),
            ("明日 終日 展示会 10時集合", "05/19 00:00", "05/20 00:00", "展示会 10時集合"),
        ])

    def test_impossible_calendar_date_is_rejected_with_a_clear_message(self) -> None:
        base = datetime(2026, 5, 18, 9, 0, tzinfo=ZoneInfo("Asia/Tokyo"))

        for text in ("2026/2/30 15:00 会議", "4/31 会議", "2027/2/29 会議"):
            with self.subTest(text=text), self.assertRaises(ValueError) as context:
                parse_event_text(text, base)
            self.assertIn("日付が正しくありません", str(context.exception))

    def test_end_time_before_start_time_means_next_day(self) -> None:
        base = datetime(2026, 5, 18, 9, 0, tzinfo=ZoneInfo("Asia/Tokyo"))

        event = parse_event_text("2026/5/20 23:00〜1:00 夜間作業", base)

        self.assertEqual(event.start.isoformat(timespec="minutes"), "2026-05-20T23:00+09:00")
        self.assertEqual(event.end.isoformat(timespec="minutes"), "2026-05-21T01:00+09:00")
        self.assertEqual(event.duration_minutes, 120)

    def test_past_month_day_without_year_rolls_to_next_year(self) -> None:
        base = datetime(2026, 5, 18, 9, 0, tzinfo=ZoneInfo("Asia/Tokyo"))

        event = parse_event_text("3/1 15:00 会議", base)

        self.assertEqual(event.start.date().isoformat(), "2027-03-01")


if __name__ == "__main__":
    unittest.main()
