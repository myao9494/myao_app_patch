"""
今の日本時間（JST）を、frontmatter の created・modified・ai_edited と同じ形（YYYY-MM-DD HH:mm:ss）で 1 行出す。

使い方（Vault のルートで実行）:
    python .agents/scripts/now_jst.py

Mac・Windows（PowerShell・cmd）・Linux のどれでも同じ結果になる（`TZ=Asia/Tokyo date …` は Windows で動かないため、これを使う）。
PC の時刻帯の設定に関わらず、UTC+9 で出す。読み取りだけで、ファイルは変えない。
"""
import datetime

JST = datetime.timezone(datetime.timedelta(hours=9))


def now_jst(now: datetime.datetime | None = None) -> str:
    """JST の YYYY-MM-DD HH:mm:ss（now を渡せば、その時刻を JST に直す）"""
    moment = (now or datetime.datetime.now(datetime.timezone.utc)).astimezone(JST)
    return moment.strftime("%Y-%m-%d %H:%M:%S")


def main() -> int:
    print(now_jst())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
