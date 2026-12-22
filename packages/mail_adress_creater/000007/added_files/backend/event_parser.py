"""自然言語の予定入力からOutlook予定に必要な情報を抽出する。"""
from __future__ import annotations

import calendar
import re
from collections.abc import Callable
from dataclasses import asdict, dataclass
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

JST = ZoneInfo("Asia/Tokyo")
WEEKDAYS = {
    "月": 0,
    "火": 1,
    "水": 2,
    "木": 3,
    "金": 4,
    "土": 5,
    "日": 6,
}


# 全角の英数記号（！〜～の範囲）を半角へ
FULLWIDTH_TO_HALFWIDTH = str.maketrans({chr(0xFF01 + i): chr(0x21 + i) for i in range(94)})
# 時間範囲の区切りとして使われる各種ダッシュを半角ハイフンへ（長音符「ー」は件名の語を壊すので含めない）
DASH_TO_HYPHEN = str.maketrans(dict.fromkeys("－−–—―‐‑‒", "-"))

# 日付直後の曜日（除去する）。例: (木) / 木曜日 / 木
# 括弧も「曜」も無い 1 文字は、後ろに語が続くなら件名の一部とみなす（5/28 金型検査、5/28 日本酒の会）
WEEKDAY_SUFFIX = r"(?:\s*(?:[(（][月火水木金土日](?:曜日?)?[)）]|[月火水木金土日](?:曜日?|(?=[\s\d、,]|$))))?"

# 明示的な日付。例: 2026年5月28日(木) / 2026/5/28 / 2026.5.28 / 5-28木（年と曜日は省略可）
DATE_PATTERN = re.compile(
    r"(?<!\d)(?:(20\d{2})\s*[年/\-.])?"  # 年（省略可）
    r"\s*(1[0-2]|0?[1-9])\s*[月/\-.]"  # 月
    r"\s*(3[01]|[12]\d|0?[1-9])(?!\d|\s*時|\s*:\s*\d)"  # 日（10-12時 や 9-10:30 は時間の範囲なので除く）
    # 離れた「日」は、語の始まり（5/28 日本酒の会）でないときだけ
    r"(?:日|\s+日(?=$|[\s\d(（、,のはに]|[月火水木金土日]曜))?"
    + WEEKDAY_SUFFIX
)

TIME_PREFIX = r"午前|午後|夕方|夜|昼"

# 月を省いた日付。例: 28日 / 28日(木) / 来月5日（「28日間」「28日締切」のような語は含めない）
DAY_PATTERN = re.compile(
    r"(?:(今月|来月|再来月)\s*の?\s*)?(?<!\d)(3[01]|[12]\d|0?[1-9])\s*日"
    + WEEKDAY_SUFFIX
    + rf"(?=$|[\s\d、,のはに]|{TIME_PREFIX}|正午)"
)
TIME_START_PATTERN = re.compile(rf"\s*(?:(?:{TIME_PREFIX})?\s*\d{{1,2}}\s*[:時]|正午)")
MONTH_OFFSETS = {"今月": 0, "来月": 1, "再来月": 2}

WEEKDAY_PATTERN = re.compile(r"(再来週|来週|今週|次)?(?:の)?([月火水木金土日])曜(?:日)?")

# 開始時刻と、時間範囲なら終了時刻。「15時から1時間」の 1 や「15時から20分」の 20 は終了時刻とみなさない
TIME_PATTERN = re.compile(
    rf"(?<!\d)(?:({TIME_PREFIX})\s*)?([01]?\d|2[0-3])(?::([0-5]?\d))?"
    r"(?:\s*(?:から|より|to|[-－ー―—–−‐‑‒~～〜∼])\s*"
    rf"(?:({TIME_PREFIX})\s*)?([01]?\d|2[0-3])(?::([0-5]?\d))?(?!\d|\.\d|\s*時間|\s*分))?"
    r"(?!\d)",
    re.IGNORECASE,
)

# 開始時刻に続く所要時間。例: から1時間 / 1時間半 / 1時間30分 / 1.5時間 / 90分（「2時間目」「30分前」は件名に残す）
DURATION_PATTERN = re.compile(
    r"\s*(?:から|より|[~〜～∼-])?\s*"
    r"(?:(\d{1,2}(?:\.\d+)?)\s*時間(?!目)(?:(半)|\s*(\d{1,2})\s*分)?|(\d{1,3})\s*分(?!前))"
    r"間?(?:ほど|程度|くらい|ぐらい)?"
)

ALL_DAY_PATTERN = re.compile(r"終日|一日中|1日中")

# 日付・時刻と一緒に取り除く、直後の助詞。例: 明日の / 15時からの / 14時まで / 15時 から会議
# 空白を挟んで件名が始まっているときは残す（15:00 はじめての会議、10時 からあげ会）
_PARTICLES = r"(?:から|まで|より)[のにはがをへ]?|[のにはがをへ]|\s+(?:から|まで|より)(?:の|(?![ぁ-ん]))"
DATE_TAIL = re.compile(rf"{_PARTICLES}|\s*:(?!\d)")  # 5/28: 定例会議
TIME_TAIL = re.compile(rf"{_PARTICLES}|\s*[~〜～∼-]")  # 15時〜 会議


@dataclass(frozen=True)
class TimeRange:
    """本文から抽出した時刻。時刻が無い（終日）場合は start_time が None。"""

    text: str
    start_time: time | None
    duration_minutes: int


@dataclass(frozen=True)
class ParsedEvent:
    start: datetime
    end: datetime
    subject: str
    location: str
    body: str
    all_day: bool
    duration_minutes: int
    normalized_text: str

    def to_dict(self) -> dict[str, object]:
        payload = asdict(self)
        payload["start"] = self.start.isoformat(timespec="minutes")
        payload["end"] = self.end.isoformat(timespec="minutes")
        return payload


def normalize_text(text: str) -> str:
    normalized = text.translate(FULLWIDTH_TO_HALFWIDTH)
    normalized = normalized.replace("　", " ")
    normalized = re.sub(r"\s+", " ", normalized)
    return normalized.strip(" ,、。")


def parse_event_text(text: str, base_time: datetime | None = None) -> ParsedEvent:
    normalized = normalize_text(text)
    if not normalized:
        raise ValueError("予定内容を入力してください")

    base = base_time or datetime.now(JST)
    if base.tzinfo is None:
        base = base.replace(tzinfo=JST)

    date_value, without_date = extract_date(normalized, base)
    all_day_match = ALL_DAY_PATTERN.search(without_date)
    if all_day_match:
        text_without_all_day = remove_span(without_date, all_day_match.span())
        time_result = TimeRange(text=text_without_all_day, start_time=None, duration_minutes=0)
    else:
        time_result = extract_time_range(without_date)
    subject_source = time_result.text.strip(" ,、。")
    subject, location = extract_subject_and_location(subject_source)

    if not subject:
        raise ValueError("予定名を読み取れませんでした")

    if time_result.start_time is None:
        start = datetime.combine(date_value, time.min, tzinfo=base.tzinfo)
        end = start + timedelta(days=1)
        all_day = True
    else:
        start = datetime.combine(date_value, time_result.start_time, tzinfo=base.tzinfo)
        end = start + timedelta(minutes=time_result.duration_minutes)
        all_day = False

    return ParsedEvent(
        start=start,
        end=end,
        subject=subject,
        location=location,
        body="",
        all_day=all_day,
        duration_minutes=max(1, int((end - start).total_seconds() // 60)),
        normalized_text=normalized,
    )


def extract_date(text: str, base: datetime) -> tuple[date, str]:
    # 件名に含まれる「今日」や補足用の日付より、先頭の明示的な日付を優先する。
    # 例: "2026年7月14日 15:00 今日から始めるxxx(7/17)"。
    match = DATE_PATTERN.search(text)
    if match:
        year = int(match.group(1) or base.year)
        month = int(match.group(2))
        day = int(match.group(3))
        try:
            value = date(year, month, day)
            if match.group(1) is None and value < base.date():
                value = date(year + 1, month, day)
        except ValueError:
            raise ValueError(f"日付が正しくありません: {month}月{day}日") from None
        return value, remove_span(text, match.span())

    day_match = find_day_without_month(text)
    if day_match and day_match.start() == 0:
        return resolve_day(base.date(), day_match), remove_span(text, day_match.span())

    patterns: list[tuple[str, Callable[[re.Match[str]], date]]] = [
        (r"明後日|あさって", lambda _m: base.date() + timedelta(days=2)),
        (r"明日|あした", lambda _m: base.date() + timedelta(days=1)),
        (r"今日|本日", lambda _m: base.date()),
        (r"(\d{1,3})日後", lambda m: base.date() + timedelta(days=int(m.group(1)))),
        (r"(\d{1,3})週間?後", lambda m: base.date() + timedelta(weeks=int(m.group(1)))),
    ]
    for pattern, resolver in patterns:
        match = re.search(pattern, text)
        if match:
            return resolver(match), remove_span(text, match.span())

    match = WEEKDAY_PATTERN.search(text)
    if day_match and (match is None or day_match.start() < match.start()):
        return resolve_day(base.date(), day_match), remove_span(text, day_match.span())
    if match:
        value = resolve_weekday(base, match.group(2), match.group(1) or "")
        return value.date(), remove_span(text, match.span())

    match = re.search(r"月末", text)
    if match:
        last_day = calendar.monthrange(base.year, base.month)[1]
        return base.replace(day=last_day).date(), remove_span(text, match.span())

    return base.date(), text


def find_day_without_month(text: str) -> re.Match[str] | None:
    """「28日」のような日付を探す。件名の中の語と取り違えないよう、文の初め・終わりか、直後に時刻があるものだけを使う。"""
    for match in DAY_PATTERN.finditer(text):
        if match.start() == 0 or match.end() == len(text) or TIME_START_PATTERN.match(text, match.end()):
            return match
    return None


def resolve_day(today: date, match: re.Match[str]) -> date:
    """月を省いた日付を決める。月の指定が無ければ、今日以降で最初にその日がある月にする。"""
    month_name, day = match.group(1), int(match.group(2))
    offsets = [MONTH_OFFSETS[month_name]] if month_name else range(3)
    for offset in offsets:
        year, month_index = divmod(today.year * 12 + today.month - 1 + offset, 12)
        if day > calendar.monthrange(year, month_index + 1)[1]:
            continue
        value = date(year, month_index + 1, day)
        if month_name or value >= today:
            return value
    raise ValueError(f"日付が正しくありません: {month_name or ''}{day}日")


def resolve_weekday(base: datetime, weekday_char: str, prefix: str) -> datetime:
    target_weekday = WEEKDAYS[weekday_char]
    start_of_week = base - timedelta(days=base.weekday())
    if prefix == "再来週":
        return start_of_week + timedelta(days=target_weekday, weeks=2)
    if prefix == "来週":
        return start_of_week + timedelta(days=target_weekday, weeks=1)
    if prefix in {"今週", "次"}:
        candidate = start_of_week + timedelta(days=target_weekday)
        if candidate.date() < base.date():
            return candidate + timedelta(weeks=1)
        return candidate

    days_ahead = (target_weekday - base.weekday()) % 7
    if days_ahead == 0:
        days_ahead = 7
    return base + timedelta(days=days_ahead)


def extract_time_range(text: str) -> TimeRange:
    working = text.replace("正午", "12:00")
    working = working.translate(DASH_TO_HYPHEN)
    working = re.sub(r"\s*:\s*", ":", working)
    working = re.sub(r"([0-2]?\d)\s*時半", r"\1:30", working)
    working = re.sub(r"([0-2]?\d)\s*時\s*([0-5]?\d)\s*分(?!前)", r"\1:\2", working)
    working = re.sub(r"([0-2]?\d)\s*時(?!\d|間)", r"\1:00", working)

    match = next((candidate for candidate in TIME_PATTERN.finditer(working) if looks_like_time(candidate)), None)
    if not match:
        return TimeRange(text=text, start_time=None, duration_minutes=0)

    start_hour = adjust_hour(int(match.group(2)), match.group(1))
    start_minute = int(match.group(3) or 0)
    start_time = time(start_hour, start_minute)
    duration_minutes = 60
    end_position = match.end()

    if match.group(5):
        end_hour = adjust_hour(int(match.group(5)), match.group(4) or match.group(1))
        end_minute = int(match.group(6) or 0)
        # 日付は関係ない（日をまたぐかの判定だけ）ので、固定の日付で比較する
        reference_day = date(2000, 1, 1)
        start_dt = datetime.combine(reference_day, start_time)
        end_dt = datetime.combine(reference_day, time(end_hour, end_minute))
        if end_dt <= start_dt:
            end_dt += timedelta(days=1)
        duration_minutes = int((end_dt - start_dt).total_seconds() // 60)
    elif duration_match := DURATION_PATTERN.match(working, match.end()):
        duration_minutes = max(1, read_duration_minutes(duration_match))
        end_position = duration_match.end()

    return TimeRange(
        text=remove_span(working, (match.start(), end_position), TIME_TAIL),
        start_time=start_time,
        duration_minutes=duration_minutes,
    )


def read_duration_minutes(match: re.Match[str]) -> int:
    hours, half, extra_minutes, minutes_only = match.groups()
    if minutes_only:
        return int(minutes_only)
    return round(float(hours) * 60) + (30 if half else int(extra_minutes or 0))


def looks_like_time(match: re.Match[str]) -> bool:
    return bool(match.group(1) or match.group(3) is not None or match.group(5))


def adjust_hour(hour: int, prefix: str | None) -> int:
    if prefix in {"午後", "夕方", "夜"} and hour < 12:
        return hour + 12
    return hour


def extract_subject_and_location(text: str) -> tuple[str, str]:
    cleaned = re.sub(r"^(?:(?:から|まで|より|[のにはがをへ])\s+)+", "", text)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ,、。")
    location = ""
    location_match = re.search(r"(?:場所|会場|於|@)\s*[:：]?\s*([^,、。\s]+)", cleaned)
    if location_match:
        location = location_match.group(1).strip()
        cleaned = (cleaned[: location_match.start()] + cleaned[location_match.end() :]).strip(" ,、。")
    elif "出張" in cleaned:
        trip_match = re.match(r"(.+?)出張", cleaned)
        if trip_match:
            location = trip_match.group(1).strip(" ,、。")

    return cleaned, location


def remove_span(text: str, span: tuple[int, int], tail_pattern: re.Pattern[str] = DATE_TAIL) -> str:
    """読み取った日付・時刻を、直後の助詞ごと取り除く。"""
    start, end = span
    tail = tail_pattern.match(text, end)
    return (text[:start] + " " + text[tail.end() if tail else end :]).strip()
