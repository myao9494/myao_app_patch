"""
ノートが Vault の決まり（AGENTS.md と note-create スキル）どおりかを、機械で確かめる。読むだけで、ファイルは変更しない。

使い方（Vault のルートで実行）:
    python .agents/scripts/check_note.py 01_data/2026/12/09/ノート名.md
    python .agents/scripts/check_note.py test/x.md --no-location     # 01_data の外の試しのノート（置き場所の項目を飛ばす）

出力: 項目ごとに OK / NG / WARN（警告。終了コードには影響しない）。NG が1つでもあれば終了コード 1。
"""
import argparse
import os
import re
import sys

VAULT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SKIP_DIRS = {"node_modules"}
AI_TOOLS = {"claude-code", "codex", "gemini-cli", "opencode"}  # opencode: 会社の PC の OpenCode (vault-notes・mail-to-note)
DATETIME_RE = re.compile(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$")
FORBIDDEN_NAME_CHARS = set('\\/:*?"<>|#^[]')


class Report:
    def __init__(self):
        self.rows = []

    def add(self, status, item, msg=""):
        self.rows.append((status, item, msg))

    def ok(self, item, msg=""):
        self.add("OK", item, msg)

    def ng(self, item, msg):
        self.add("NG", item, msg)

    def warn(self, item, msg):
        self.add("WARN", item, msg)

    def print(self):
        for status, item, msg in self.rows:
            print(f"{status:<4} {item}" + (f": {msg}" if msg else ""))
        ng = sum(1 for s, _, _ in self.rows if s == "NG")
        warn = sum(1 for s, _, _ in self.rows if s == "WARN")
        print(f"--- NG {ng} 件、WARN {warn} 件")
        return ng


def split_frontmatter(text):
    m = re.match(r"---\r?\n(.*?)\r?\n---[ \t]*\r?\n?", text, re.S)
    if not m:
        return None, text
    return m.group(1), text[m.end():]


def fm_value(fm, key):
    m = re.search(rf"^{re.escape(key)}:[ \t]*(.*)$", fm, re.M)
    return m.group(1).strip().strip("\"'") if m else None


def fm_tags(fm):
    """tags を (形式, 値の一覧) で返す。形式は list / inline / empty / none。"""
    m = re.search(r"^tags:[ \t]*(.*)\n((?:[ \t]+-.*\n?)*)", fm + "\n", re.M)
    if not m:
        return "none", []
    items = [v.strip().strip("\"'") for v in re.findall(r"^[ \t]+-[ \t]*(.*)$", m.group(2), re.M)]
    inline = m.group(1).strip()
    if inline:
        return "inline", [v.strip().strip("\"'") for v in re.split(r"\s*,\s*", inline.strip("[]")) if v.strip()]
    if items:
        return "list", [v for v in items if v]
    return "empty", []


def iter_vault_md():
    for dirpath, dirnames, filenames in os.walk(VAULT):
        dirnames[:] = [d for d in dirnames if not d.startswith(".") and d not in SKIP_DIRS]
        for name in filenames:
            yield os.path.join(dirpath, name)


def existing_tags(exclude_path):
    tags = set()
    for path in iter_vault_md():
        if not path.endswith(".md") or os.path.abspath(path) == exclude_path:
            continue
        if os.sep + "00_templates" + os.sep in path:
            continue
        try:
            with open(path, encoding="utf-8", errors="ignore") as f:
                fm, _ = split_frontmatter(f.read(4000))
        except OSError:
            continue
        if fm:
            tags.update(t.lstrip("#") for t in fm_tags(fm)[1])
    return tags


def file_index():
    names, rels = set(), set()
    for path in iter_vault_md():
        rel = os.path.relpath(path, VAULT).replace(os.sep, "/")
        base = os.path.basename(path)
        rels.add(rel)
        names.add(base)
        if base.endswith(".md"):
            rels.add(rel[:-3])
            names.add(base[:-3])
    return names, rels


def link_exists(target, names, rels):
    target = target.split("|", 1)[0].split("#", 1)[0].strip()
    if not target:
        return True  # 同じノートの見出しへのリンク
    return target in rels or target in names or (target + ".md") in names


def strip_code(text):
    text = re.sub(r"^```.*?^```", "", text, flags=re.S | re.M)
    return re.sub(r"`[^`\n]*`", "", text)


def sections(body):
    """見出し1ごとに (見出し名, 中身) を返す。最初の見出し1より前は名前 None。"""
    parts = []
    current, buf = None, []
    in_code = False
    for line in body.split("\n"):
        if line.startswith("```"):
            in_code = not in_code
        m = None if in_code else re.match(r"^#\s+(.+?)\s*#*\s*$", line)
        if m:
            parts.append((current, "\n".join(buf)))
            current, buf = m.group(1).strip(), []
        else:
            buf.append(line)
    parts.append((current, "\n".join(buf)))
    return parts


def count_sentences(text):
    lines = []
    for line in text.split("\n"):
        s = line.strip()
        if not s or s.startswith(("![[", ">")) or re.fullmatch(r"\[[^\]]*\]\([^)]*\)", s):
            continue
        lines.append(re.sub(r"^([-*+]|\d+\.)\s+", "", s))
    joined = "\n".join(lines)
    pieces = [p for p in re.split(r"[。！？!?]+|\n", joined) if p.strip()]
    return len(pieces)


def check(path, no_location):
    r = Report()
    abspath = os.path.abspath(path)
    rel = os.path.relpath(abspath, VAULT).replace(os.sep, "/")
    name = os.path.basename(abspath)
    stem = name[:-3] if name.endswith(".md") else name

    # 1. 置き場所
    if no_location:
        r.warn("置き場所", f"--no-location のため確かめていない（{rel}）")
    else:
        m = re.match(r"^01_data/(\d{4})/(\d{2})/(\d{2})/[^/]+\.md$", rel)
        if m and 1 <= int(m.group(2)) <= 12 and 1 <= int(m.group(3)) <= 31:
            r.ok("置き場所", f"01_data/{m.group(1)}/{m.group(2)}/{m.group(3)}/")
        else:
            r.ng("置き場所", f"01_data/YYYY/MM/DD/ の直下ではない（{rel}）")

    # 2. ファイル名
    if not name.endswith(".md") or name.endswith(".excalidraw.md"):
        r.ng("ファイル名", "Markdown のノート（.md、図以外）ではない")
    if re.search(r"(19|20)\d{2}[-_./]?(0[1-9]|1[0-2])[-_./]?(0[1-9]|[12]\d|3[01])", stem):
        r.ng("ファイル名", f"日付が入っている（{stem}）")
    elif any(c in FORBIDDEN_NAME_CHARS for c in stem):
        r.ng("ファイル名", f"使えない文字がある（{stem}）")
    else:
        r.ok("ファイル名", "日付・使えない文字なし")

    try:
        with open(abspath, encoding="utf-8") as f:
            text = f.read()
    except OSError as e:
        r.ng("読み込み", str(e))
        return r
    fm, body = split_frontmatter(text)

    # 3. frontmatter
    if fm is None:
        r.ng("frontmatter", "先頭に --- で囲んだ frontmatter が無い")
        fm = ""
    created = fm_value(fm, "created")
    if created and DATETIME_RE.match(created):
        r.ok("created", created)
    else:
        r.ng("created", f"YYYY-MM-DD HH:mm:ss の形ではない（{created!r}）")
    modified = fm_value(fm, "modified")
    if modified is None:
        r.warn("modified", "無い（作るときは created と同じ値を付ける。AGENTS.md の frontmatter）")
    elif not DATETIME_RE.match(modified):
        r.ng("modified", f"YYYY-MM-DD HH:mm:ss の形ではない（{modified!r}）")

    ai = fm_value(fm, "ai_generated")
    if ai is None:
        r.warn("ai_generated", "無い（人が書いたノートとして扱う。AI が作ったノートなら付ける）")
    elif ai in AI_TOOLS:
        reviewed = fm_value(fm, "ai_reviewed")
        if reviewed in ("true", "false"):
            r.ok("ai_generated", f"{ai}、ai_reviewed: {reviewed}")
        else:
            r.ng("ai_reviewed", f"ai_generated があるのに ai_reviewed が true/false でない（{reviewed!r}）")
    else:
        r.ng("ai_generated", f"値が {sorted(AI_TOOLS)} のどれでもない（{ai!r}）")

    # 4. タグ
    kind, tags = fm_tags(fm)
    if kind == "list" and 1 <= len(tags) <= 4:
        r.ok("tags の形", f"リスト形式で {len(tags)} 個")
    elif kind == "list":
        r.ng("tags の形", f"1〜4個にする（{len(tags)} 個）")
    else:
        r.ng("tags の形", {"none": "tags が無い", "empty": "tags が空", "inline": "[a, b] ではなくリスト形式（- a）で書く"}[kind])
    bad = [t for t in tags if "/" in t or t.startswith("#") or " " in t or t.isdigit()]
    if bad:
        r.ng("タグの文字", f"階層（/）・#・空白・数字だけのタグがある: {bad}")
    if "top" in tags:
        r.warn("タグ", "top は話題の入口のノート専用")
    if tags:
        known = existing_tags(abspath)
        new = [t for t in tags if t.lstrip("#") not in known]
        if new:
            r.warn("新しいタグ", f"既存のタグに無い（作った理由を報告する）: {new}")
        else:
            r.ok("既存のタグ", "すべて既存のタグ")

    # 5. 本文のタグ
    plain = strip_code(body)
    plain = re.sub(r"\[[^\]]*\]\([^)]*\)|https?://\S+|\[\[[^\]]*\]\]", "", plain)
    inline_tags = [
        t for t in re.findall(r"(?:^|[\s(（、。,])#([^\s#\[\](){}、。,.!?！？]+)", plain, re.M)
        if not re.fullmatch(r"[0-9a-fA-F]{3,8}", t)
    ]
    if inline_tags:
        r.ng("本文のタグ", f"本文に #タグ がある: {sorted(set(inline_tags))[:10]}")
    else:
        r.ok("本文のタグ", "なし")

    # 6. 見出しの順番
    secs = sections(body)
    h1 = [n for n, _ in secs if n is not None]
    content = {n: c for n, c in secs if n is not None}
    before_first = secs[0][1].strip()
    if not h1:
        r.ng("見出し", "# の見出しが無い")
    else:
        order_ok = True
        if h1[0] != "概要":
            r.ng("見出し", f"最初の見出しが「# 概要」ではない（{h1[0]}）")
            order_ok = False
        if before_first:
            r.warn("見出し", "最初の見出しより前に本文がある")
        if "結論" not in h1:
            r.ng("見出し", "「# 結論」が無い")
            order_ok = False
        if h1[-1] != "リンク":
            r.ng("見出し", f"最後の見出しが「# リンク」ではない（{h1[-1]}）")
            order_ok = False
        if "結論" in h1 and h1[0] == "概要":
            i = h1.index("結論")
            between = h1[1:i]
            if between not in ([], ["やること"]):
                r.ng("見出し", f"概要と結論の間は「# やること」だけにする（{between}）")
                order_ok = False
            if "リンク" in h1 and h1.index("リンク") == len(h1) - 1 and i + 1 >= len(h1) - 1:
                r.warn("見出し", "結論とリンクの間に本文の節が無い（短いメモなら可）")
        if stem in h1:
            r.ng("見出し", "ファイル名と同じ見出しがある")
        if order_ok:
            r.ok("見出し", " → ".join(h1))

    # 7. やること
    if "やること" in content:
        if re.search(r"^\s*- \[[ xX]\] ", content["やること"], re.M):
            r.ok("やること", "チェックボックスあり")
        else:
            r.ng("やること", "「- [ ]」のチェックボックスが無い")

    # 8. 結論の長さ
    if "結論" in content:
        n = count_sentences(content["結論"])
        if 1 <= n <= 3:
            r.ok("結論の長さ", f"{n} 文")
        else:
            r.ng("結論の長さ", f"1〜3文にする（{n} 文）")

    # 9. リンク
    names, rels = file_index()
    if "リンク" in content:
        links = re.findall(r"(?<!!)\[\[([^\]]+)\]\]", content["リンク"])
        if not links:
            r.ng("リンクの節", "[[ノート名]] が1つも無い（関連ノートへのリンクを入れる）")
        else:
            missing = [l for l in links if not link_exists(l, names, rels)]
            if missing:
                r.ng("リンクの節", f"実在しないノートを指している: {missing}")
            else:
                r.ok("リンクの節", f"[[...]] {len(links)} 件、すべて実在")
    other = re.findall(r"(?<!!)\[\[([^\]]+)\]\]", strip_code(body))
    missing_other = sorted({l for l in other if not link_exists(l, names, rels)})
    if missing_other:
        r.warn("本文のリンク", f"実在しないノートを指している: {missing_other}")

    # 10. 図の埋め込み
    embeds = re.findall(r"!\[\[([^\]]*\.excalidraw(?:\.md)?(?:\|[^\]]*)?)\]\]", strip_code(body))
    for e in embeds:
        target, _, size = e.partition("|")
        exists = link_exists(target, names, rels) or link_exists(target + ".md", names, rels)
        if not exists:
            r.ng("図の埋め込み", f"図のファイルが無い: {target}")
        elif size.strip() != "1475":
            r.ng("図の埋め込み", f"幅を 1475 にする（{e}）")
        else:
            r.ok("図の埋め込み", e)
    if embeds and "結論" in content and not re.search(r"!\[\[[^\]]*\.excalidraw", content["結論"]):
        r.warn("図の場所", "図が「# 結論」の直後（結論の節の中）に無い")

    # 11. 画像・ファイルの埋め込み（図以外）: 埋め込んだ先が Vault に実在するか
    others = [e for e in re.findall(r"!\[\[([^\]]+)\]\]", strip_code(body)) if ".excalidraw" not in e.split("|", 1)[0]]
    missing_embeds = sorted({e.split("|", 1)[0] for e in others if not link_exists(e, names, rels)})
    if missing_embeds:
        r.ng("埋め込み", f"埋め込んだファイルが無い: {missing_embeds}")
    elif others:
        r.ok("埋め込み", f"{len(others)} 件、すべて実在")
    return r


def main():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")  # Windows の標準出力の文字化けを防ぐ (tag_tool.py と同じ)
    parser = argparse.ArgumentParser()
    parser.add_argument("paths", nargs="+")
    parser.add_argument("--no-location", action="store_true", help="置き場所（01_data/YYYY/MM/DD/）を確かめない")
    args = parser.parse_args()
    total_ng = 0
    for p in args.paths:
        print(f"## {p}")
        total_ng += check(p, args.no_location).print()
    sys.exit(1 if total_ng else 0)


if __name__ == "__main__":
    main()
