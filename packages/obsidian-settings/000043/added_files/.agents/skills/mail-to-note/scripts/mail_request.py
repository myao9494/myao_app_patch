"""利用者の依頼に合わせるための部品 (mail_note.py から使う。標準ライブラリだけ。通信もファイルの読み書きもしない)。

  - 依頼の言葉から、ノートの形 (tasks / focus / full) を決める
  - 本人がだれか・宛先のどこにいるかを決める
  - やることの手がかりの行を、本文と添付から拾う
  - 参考を探す語の候補を出す
  - 下書きが依頼に合っているか (余計な節、根拠の引用、参考の理由) を確かめる

「自分のタスクだけ」と頼んでもメールの全部を書いてしまう、参考を探せていない、という指摘 (2026-12-22) から作った。
会社のモデルは小さく、手順書の文だけでは守られにくいので、守ってほしいことはここで機械的に確かめる。
"""
from __future__ import annotations

import re
import unicodedata
import urllib.parse
from typing import Any

SHAPES = {
    "tasks": "利用者本人がすることだけ",
    "focus": "頼まれた点だけ",
    "full": "メールと添付の全体のまとめ",
}
HEADINGS = {  # この形のノートに置いてよい見出し 1 (full は決めない)
    "tasks": ("概要", "やること", "結論", "確認が必要なこと", "注意点", "リンク"),
    "focus": ("概要", "やること", "結論", "抜き出したこと", "確認が必要なこと", "注意点", "リンク"),
}
OVERVIEW_MAX = 200  # tasks・focus の「# 概要」の長さ。長いと、メールの要約になっている
QUOTE_MIN = 4
CLUES_PER_SOURCE = 30
CLUE_CHARS = 200
UNREAD = ("読めなかった", "指定待ち", "対象外", "一部だけ読めた")

TASK_WORD = r"(?:タスク|やること|すること|作業|todo|to-do|宿題|対応事項|アクション)"
TASK = re.compile(TASK_WORD, re.I)
TASK_ALSO = re.compile(TASK_WORD + r"\s*(?:も|と(?:一緒|合わせ|あわせ))", re.I)
ONLY = re.compile(r"だけ|のみ|抜き出|抜粋|ピックアップ|絞っ|絞り|拾っ|拾い")
NOT_ONLY = re.compile(r"(?:だけ|のみ)(?:で|じゃ)は?な(?:く|い)")
WHOLE = re.compile(r"全部|全体|すべて|全て|まるごと|要約")

SIGNAL = re.compile(
    r"ください|下さい|お願い|願いま|いただけ|頂け|いただきた|頂きた|までに|迄に|期限|締切|締め切|〆切|必着|提出|回答|返信|返答|連絡|確認|対応|担当|宿題|依頼"
    r"|アクション|todo|please|deadline|\bdue\b|action item", re.I)
GREETING = re.compile(r"^(?:以上、?|何卒、?|どうぞ、?|引き続き、?)*(?:よろしく|宜しく)\s*(?:お願い|御願い)[^。]*。?$")
OLD_MAIL = re.compile(r"^\s*(?:-{3,}\s*(?:Original Message|Forwarded message|元のメッセージ|転送メッセージ)|(?:From|差出人)\s*[:：])", re.I)
NOT_A_PERSON = re.compile(r"各位|全員|一同|御中|グループ|チーム|(?:部|課|室|係|店|社)$|\b(?:all|info|list|team|group|ml)\b", re.I)
HONORIFIC = re.compile(r"(?:さん|さま|様|氏|くん|君)$")

WORD = re.compile(r"[A-Za-z0-9一-龥々〆ァ-ヶー]+")
STOP_WORDS = {
    "件", "送付", "結果", "連絡", "確認", "依頼", "資料", "共有", "報告", "案内", "外部", "社外", "社内", "重要", "至急", "転送", "返信", "回答", "質問",
    "添付", "最終", "最新", "修正", "打合", "会議", "メモ", "議事録", "御中", "メール", "ファイル", "について", "今後", "今回", "先日", "日程", "RE", "FW", "FWD", "Re", "Fw", "Fwd", "copy", "コピー",
}


# ---------------------------------------------------------------------------
# 依頼と本人
# ---------------------------------------------------------------------------

def one_line(text: str) -> str:
    return " ".join((text or "").split())


def guess_shape(request: str) -> str:
    """依頼の言葉から、ノートの形を決める。迷うものは AI が --shape で選び直せる。"""
    text = NOT_ONLY.sub("も", unicodedata.normalize("NFKC", request))
    if TASK.search(text) and (ONLY.search(text) or not (TASK_ALSO.search(text) or WHOLE.search(text))):
        return "tasks"
    return "focus" if ONLY.search(text) else "full"


def key(text: str) -> str:
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", text or "")).casefold()


def parties(field: str) -> list[str]:
    """宛先の欄を、人ごとの表示名 (無ければアドレス) に分ける。"""
    names = []
    for part in re.split(r'[;；]|,(?=(?:[^"]*"[^"]*")*[^"]*$)', field or ""):
        name = re.sub(r"<[^>]*>", "", part).strip(" \t\"'")
        name = name or part.strip(" \t\"'<>")
        if name:
            names.append(name)
    return names


def unique(items: list[str]) -> list[str]:
    return [i for i in dict.fromkeys(x.strip() for x in items) if i]


def parse_self(output: str) -> list[str]:
    """ハーネスの `people who --self` の出力から、本人の氏名と呼び方を取り出す。人物ノートが無ければ空。"""
    lines = output.splitlines()
    start = next((i for i, line in enumerate(lines) if line.startswith("## ")), None)
    if start is None:
        return []
    names = [re.split(r" \(| \[| — ", lines[start][3:])[0]]
    for line in lines[start + 1:]:
        if line.startswith("## "):
            break
        match = re.match(r"^- .*?呼び方: (.+?)(?: / |$)", line)
        if match:
            names += [HONORIFIC.sub("", n.strip()) for n in match.group(1).split("、")]
    return unique(names)


def guess_me(to: str) -> str | None:
    """宛先が 1 人だけで、人の名前らしいときだけ、その人を本人とみなす (部署・メーリングリストは除く)。"""
    people = parties(to)
    if len(people) != 1:
        return None
    name = re.split(r"[/／(（]", people[0])[0].strip()
    return None if not name or NOT_A_PERSON.search(name) else name


def role_of(names: list[str], mail: dict[str, Any]) -> str:
    """本人が、宛先・CC・差出人のどこにいるか。"""
    for name in names:
        if len(key(name)) < 2:
            continue
        for field, label in (("to", "宛先(To)"), ("cc", "CC"), ("from", "差出人")):
            if key(name) in key(mail.get(field, "")):
                return label
    return "宛先にも CC にも名前が無い"


def me_label(me: dict[str, Any] | None) -> str:
    if not me:
        return "分からない。利用者に氏名を聞く"
    return me["names"][0] + ("。推定" if "推定" in me["source"] else "")


# ---------------------------------------------------------------------------
# 手がかりと、探す語
# ---------------------------------------------------------------------------

def mention_keys(me: dict[str, Any] | None) -> list[str]:
    """本文で本人を指す書き方 (氏名、名字、呼び方)。1 文字のものは、ほかの語に当たるので使わない。"""
    names = list(me["names"]) if me else []
    names += [n.split()[0] for n in names if len(n.split()) > 1]
    return [k for k in unique([key(n) for n in names]) if len(k) >= 2]


def clues(text: str, me: dict[str, Any] | None) -> tuple[list[str], int]:
    """依頼・期限・本人の名前がある行を「L行番号: 文」で返す (多ければ本人の行を先に残す)。もう 1 つは、省いた数。"""
    mentions = mention_keys(me)
    rows: list[tuple[bool, int, str]] = []
    old = False
    for number, line in enumerate(text.splitlines(), start=1):
        old = old or bool(OLD_MAIL.search(line))
        flat = one_line(line)
        if not flat or flat.startswith("<!--") or GREETING.search(flat):
            continue
        mine = any(m in key(flat) for m in mentions)
        signal = SIGNAL.search(flat)
        if not (mine or signal):
            continue
        start = max(0, signal.start() - CLUE_CHARS // 2) if signal and len(flat) > CLUE_CHARS else 0
        shown = ("…" if start else "") + flat[start:start + CLUE_CHARS] + ("…" if len(flat) > start + CLUE_CHARS else "")
        past = "(過去のやり取り) " if old or flat.startswith(">") else ""
        rows.append((mine and not past, number, f"L{number}: {'★ ' if mine else ''}{past}{shown}"))
    kept = sorted(sorted(rows, key=lambda r: (not r[0], r[1]))[:CLUES_PER_SOURCE], key=lambda r: r[1])
    return [r[2] for r in kept], len(rows) - len(kept)


def term_candidates(subject: str, attachment_names: list[str], sender: str) -> list[str]:
    """参考を探す語の候補。件名と添付の名前の、漢字・カタカナ・英数字のかたまり。"""
    texts = [subject] + [name.rsplit(".", 1)[0] for name in attachment_names]
    words = [w for text in texts for w in WORD.findall(unicodedata.normalize("NFKC", text))]
    words += [name.split()[0] for name in parties(sender)[:1]]
    return unique([w for w in words if len(w) >= 2 and not w.isdigit() and w not in STOP_WORDS])[:10]


def finder_rows(output: str) -> list[dict[str, str]]:
    """ハーネスの file-finder の `content` の出力を、パス・更新日・印・抜粋に分ける。"""
    rows: list[dict[str, str]] = []
    for line in output.splitlines():
        match = re.match(r"^\[\d+\] (.+?) \| ([\d-]*) \| ([^|]*?)((?: \| .*)?)$", line)
        if match:
            rows.append({"path": match.group(1), "modified": match.group(2), "marks": match.group(4).strip(" |"), "snippet": ""})
        elif line.startswith("    ") and rows and not rows[-1]["snippet"]:
            rows[-1]["snippet"] = line.strip()
    return rows


def file_link(path: str) -> str:
    """Vault の外のファイルへのリンク (AGENTS.md の `[名前](file:///絶対パス)`)。リンクを壊す文字だけを %xx にする。"""
    slashed = path.replace("\\", "/")
    name = slashed.rsplit("/", 1)[-1].replace("[", "［").replace("]", "］")
    escaped = re.sub(r"[%\s()<>#?\[\]]", lambda m: urllib.parse.quote(m.group(0), safe=""), slashed)
    prefix = "file:" if escaped.startswith("//") else "file://" if escaped.startswith("/") else "file:///"
    return f"[{name}]({prefix}{escaped})"


# ---------------------------------------------------------------------------
# 下書き・ノートが、依頼に合っているか
# ---------------------------------------------------------------------------

def squash(text: str) -> str:
    """引用と原文を照らすための形 (空白、全角と半角、表や強調の記号の違いを除く)。"""
    return re.sub(r"[\s|*`\\]+", "", unicodedata.normalize("NFKC", text)).casefold()


def quote_matches(quote: str, source: str) -> bool:
    parts = [p for p in re.split(r"\.{3,}|\((?:中)?略\)", squash(quote)) if p]
    return sum(map(len, parts)) >= QUOTE_MIN and all(p in source for p in parts)


def quoted_in(text: str, source: str) -> bool:
    """「」の引用があり、どれも原文 (squash 済み) にあるか。"""
    for line in text.splitlines():
        inner = re.findall(r"「([^「」]+)」", line)
        outer = re.search(r"「(.+)」", line)
        if (inner and all(quote_matches(q, source) for q in inner)) or (outer and quote_matches(outer.group(1), source)):
            return True
    return False


def other_owner(evidence: str, source: str, others: list[str], mentions: list[str]) -> str:
    """根拠の引用が、「田中様: …」「田中さんは、…」のように、ほかの人の名前で始まる行から取られていれば、その人。本人も名指しの行は除く。"""
    quotes = [squash(q)[:40] for q in re.findall(r"「([^「」]+)」", evidence)]
    for line in source.splitlines():
        flat = squash(line)
        if not any(len(q) >= QUOTE_MIN and q in flat for q in quotes) or any(m in flat for m in mentions):
            continue
        for person in others:
            names = [n for n in (squash(person), squash(person.split()[0])) if len(n) >= 2]
            if any(re.match(r"^[^\w]*(?:\d+[.)])?[^\w]*" + re.escape(n) + r"(?:さん|さま|様|氏|殿)?(?:は|が|[:】\]、,→)])", flat) for n in names):
                return person
    return ""


def split_sections(text: str) -> list[tuple[str, str]]:
    """見出し 1 ごとの (名前, 中身)。frontmatter とコードブロックの中は見出しにしない。"""
    body = re.sub(r"\A---\r?\n.*?\r?\n---[ \t]*\r?\n", "", text, flags=re.S)
    result: list[tuple[str, list[str]]] = []
    fenced = False
    for line in body.splitlines():
        fenced = fenced != line.startswith("```")
        match = None if fenced else re.match(r"^# +(.+?)\s*$", line)
        if match:
            result.append((match.group(1), []))
        elif result:
            result[-1][1].append(line)
    return [(name, "\n".join(lines)) for name, lines in result]


def items_of(section: str, marker: str) -> list[str]:
    """字下げの無い箇条書き 1 つと、その下の字下げした行を、1 件にまとめる。"""
    items: list[list[str]] = []
    for line in section.splitlines():
        if re.match(marker, line):
            items.append([line])
        elif items and re.match(r"^\s+\S", line):
            items[-1].append(line)
        elif line.strip() and items:
            items.append([])  # 箇条書きの外の文。次の字下げを前の件に足さない
    return ["\n".join(i) for i in items if i]


def note_problems(text: str, manifest: dict[str, Any], source: str) -> list[str]:
    """下書き・ノートが依頼に合っていない所を、直し方つきで返す。source は、本文と添付の文字。"""
    raw, source = source, squash(source)
    me, mail = manifest.get("me"), manifest.get("mail", {})
    mentions = mention_keys(me)
    others = [p for field in ("to", "cc", "from") for p in parties(mail.get(field, "")) if not any(m in key(p) for m in mentions)] if me else []
    shape, request = manifest.get("shape", "full"), manifest.get("request", "")
    sections = split_sections(text)
    by_name = dict(sections)
    images = [i["name"] for i in manifest.get("images", [])]
    problems = []

    allowed = HEADINGS.get(shape)
    if allowed:
        extra = [name for name, _ in sections if name not in allowed]
        if extra:
            problems.append(f"依頼は「{request}」({SHAPES[shape]})なのに、頼まれていない節がある: {'、'.join('# ' + e for e in extra)}。節ごと消す")
        length = len(re.sub(r"\s+", "", by_name.get("概要", "")))
        if length > OVERVIEW_MAX:
            problems.append(f"「# 概要」が長い({length} 文字)。だれからの何の件かだけを 1〜2 文({OVERVIEW_MAX} 文字まで)にする。メールの要約は書かない")

    def supported(item: str) -> bool:
        return quoted_in(item, source) or any(name in item for name in images)  # 画像から読んだものは、画像の名前を根拠にする

    for item in items_of(by_name.get("やること", ""), r"^- \[[ xX]\] "):
        evidence = "\n".join(line for line in item.splitlines()[1:] if "根拠" in line)
        if not supported(evidence):
            why = "「」の引用が、本文にも添付にも無い" if "「" in evidence else "根拠の行が無い"
            problems.append(f"やること「{item.splitlines()[0][6:46]}」の根拠を確かめられない({why})。すぐ下に、字下げして「- 根拠: 「原文をそのまま」(本文 / 添付 2)」と書く。原文に無いなら、このやることを消す")
            continue
        owner = other_owner(evidence, raw, others, mentions)
        if owner:
            problems.append(f"やること「{item.splitlines()[0][6:46]}」は、{owner} の担当に見える(根拠の行が、その人の名前で始まる)。本人({me['names'][0]})のことでなければ消す。本人にも関わるなら「# 確認が必要なこと」に書く")

    if shape == "focus":
        extracted = by_name.get("抜き出したこと", "")
        for item in items_of(extracted, r"^[-*] ") or [extracted]:
            if not supported(item) and not re.search(r"書かれていない|記載(が|は)?(無|な)", item):
                problems.append(f"抜き出したこと「{one_line(item)[:40]}」に、原文の引用「」が無いか、引用が本文にも添付にも無い")

    links = by_name.get("リンク", "")
    related = []
    for line in links.splitlines():
        targets = [t for t in re.findall(r"(?<!!)\[\[([^\]]+)\]\]", line) if not t.lower().endswith((".msg", ".eml", "{{msg}}"))]
        files = re.findall(r"\]\(file:[^)]*\)", line)
        if not targets and not files:
            continue
        related.append(line)
        reason = re.sub(r"\[\[[^\]]+\]\]|\[[^\]]*\]\([^)]*\)|[\s\-—–:：、。()（）]+", "", line)
        if len(reason) < 4:
            problems.append(f"「# リンク」の {one_line(line)} に理由が無い。「- [[ノート名]] — 何の参考になるか」の形で書く。書けないなら、役に立たないので消す")
    if not related and "見つからなかった" not in links:
        problems.append("「# リンク」に参考のノート・資料が無い。related.md から役に立つものを足すか、無ければ「- 関連するノートは見つからなかった(探した語: …)。」と書く")

    for entry in manifest.get("attachments", []):
        if entry.get("status") in UNREAD and entry["name"] not in text and entry["name"].replace("#", "＃") not in text:
            problems.append(f"「{entry['status']}」の添付 {entry['name']} のことが書かれていない。「# 注意点」に残す(見落としになるため)")
    return problems
